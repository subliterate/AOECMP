import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { CIVILIZATIONS } from '../data/civilizations';
import { createDefaultConfig } from '../data/presets';
import { CivId, CompetitionConfig } from '../engine/types';
import { Budget } from './budget';
import {
  inspectSavedMatchFiles,
  renderMatchChains,
  resolveInspectFiles,
  shouldWriteHtmlDirectory,
  writeChainsOutput,
  writeHtmlPagesOutput,
} from './chainCli';
import { planBenchCli } from './cliPlan';
import { playInProcess, runPool } from './matchProcess';
import type { MatchResult } from './matchWorker';
import { fetchKeyLimit, fetchModelList, fetchModels, worstCaseUsd } from './openrouter';
import { SYSTEM_PROMPT } from './prompt';
import { parseSavedMatch, SavedMatch, SavedMatchSummary } from './replay';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function benchConfig(seed: string, civ: CivId, minutes: number, players: string[]): CompetitionConfig {
  const config = createDefaultConfig();
  config.name = 'Benchmark match';
  config.seed = seed;
  // The score target ends matches within about 4 minutes, before strategy can matter
  config.victory = { ...config.victory, scoreTargetEnabled: false, timeLimitEnabled: true, timeLimitMinutes: minutes };
  config.slots.forEach((slot, i) => {
    slot.civ = civ in CIVILIZATIONS ? civ : 'britons';
    slot.displayName = players[i];
  });
  return config;
}

/** The list the web page shows. Rebuilt from the folder each time, so deleted files drop out. */
function writeIndex(): void {
  const list = readdirSync('bench-results')
    .filter((f) => f.endsWith('.json') && f !== 'index.json')
    .sort()
    .reverse()
    .flatMap((file): SavedMatchSummary[] => {
      try {
        const m = parseSavedMatch(readFileSync(join('bench-results', file), 'utf8'));
        const { savedAt, players, winner, aborted, spentUsd } = m;
        const calls = m.calls ?? [];
        const cotTurns = calls.filter((c) => typeof c.reasoning === 'string' && c.reasoning.trim().length > 0).length;
        const reasoningTokens = calls.reduce((s, c) => s + (c.reasoningTokens ?? 0), 0);
        return [
          {
            file,
            savedAt,
            players,
            winner,
            aborted,
            spentUsd,
            seconds: m.ticks * m.simDt,
            cotTurns,
            totalCalls: calls.length,
            reasoningTokens,
          },
        ];
      } catch {
        return []; // Not a match this version can replay
      }
    });
  writeFileSync(join('bench-results', 'index.json'), JSON.stringify(list, null, 1));
}

async function main(): Promise<void> {
  const plan = await planBenchCli(process.argv.slice(2), () => fetchModelList(), (ids, effort) => fetchModels(ids, effort));
  if (plan.kind === 'chains') {
    const files = resolveInspectFiles(plan.target);
    if (shouldWriteHtmlDirectory(plan.chainOptions)) {
      const res = writeHtmlPagesOutput(files, plan.chainOptions);
      console.log(`Wrote index page: ${res.indexPath}`);
      console.log(`Wrote ${res.pagePaths.length} separate full-page HTML match report${res.pagePaths.length === 1 ? '' : 's'} in ${res.outDir}`);
      return;
    }
    const rendered = inspectSavedMatchFiles(files, plan.chainOptions);
    if (plan.chainOptions.outPath) {
      writeChainsOutput(plan.chainOptions.outPath, rendered);
      console.log(`Wrote ${files.length} match chain report${files.length === 1 ? '' : 's'} (${plan.chainOptions.format}) to ${plan.chainOptions.outPath}`);
    } else {
      console.log(rendered);
    }
    return;
  }
  if (plan.output) console.log(plan.output);
  if (plan.kind !== 'play') return;

  const { players, models, settings, grouping, chainOptions } = plan;
  const { maxUsd, games, parallel, minutes, every, effort, maxTokens, civ, seed: baseSeed, dryRun } = settings;

  for (const m of models.values()) {
    // About 1,000 tokens of game state on top of the rules
    const worst = worstCaseUsd(m, SYSTEM_PROMPT.length + 4000, maxTokens);
    console.log(
      `${m.id}: $${(m.promptPrice * 1e6).toFixed(2)} in / $${(m.completionPrice * 1e6).toFixed(2)} out per 1M tokens, at most about $${worst.toFixed(3)} per decision`
    );
  }
  if (models.size > 0) {
    console.log(`Up to ${Math.ceil((minutes * 60) / every)} decisions per model. Cap: $${maxUsd.toFixed(2)} for ${games === 1 ? 'the match' : `all ${games} matches together`}.`);
  }
  if (dryRun) return;

  if (models.size > 0) {
    if (!process.env.OPENROUTER_API_KEY && existsSync('.env')) process.loadEnvFile('.env');
    const apiKey = process.env.OPENROUTER_API_KEY ?? '';
    if (!apiKey) fail('Set OPENROUTER_API_KEY in your environment or in a .env file.');
    const left = await fetchKeyLimit(apiKey);
    if (left !== null) console.log(`Key limit remaining: $${left.toFixed(2)}`);
  }

  const budget = new Budget(maxUsd);
  const wins = new Map(players.map((p) => [p, 0]));
  const failures: string[] = [];
  const savedFiles: string[] = [];
  let finished = 0;

  const playGame = async (game: number): Promise<boolean> => {
    // Every three games share a map, with each player taking each slot once
    const lineup = [0, 1, 2].map((slot) => players[(slot + game) % 3]);
    const seed = `${baseSeed}-${Math.floor(game / 3) + 1}`;
    const title = `Match ${game + 1}/${games} on ${seed}: ${lineup.join(' vs ')}`;
    console.log(`Started ${title}`);
    let result: MatchResult;
    try {
      result = await playInProcess(
        {
          config: benchConfig(seed, civ, minutes, lineup),
          lineup,
          models: Object.fromEntries(models),
          effort,
          maxTokens,
          every,
          minutes,
        },
        budget
      );
    } catch (e) {
      failures.push(`Match ${game + 1}: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }

    const { winner, aborted, victory, ticks, simDt } = result;
    const savedAt = new Date().toISOString();
    mkdirSync('bench-results', { recursive: true });
    const file = join('bench-results', `${savedAt.replace(/[:.]/g, '-')}-${seed.replace(/[^\w-]/g, '_')}-game${game + 1}.json`);
    const savedSettings = { effort, maxTokens, every, minutes, maxUsd, games, parallel, ...(grouping ? { grouping } : {}) };
    const savedMatch: SavedMatch & Record<string, unknown> = { savedAt, settings: savedSettings, ...result };
    writeFileSync(file, JSON.stringify(savedMatch, null, 1));
    writeIndex();
    savedFiles.push(file);

    console.log(`\nFinished ${title}`);
    console.log(aborted ? `NO RESULT: ${aborted}` : `Winner: ${winner ?? 'none'} (${victory?.reason ?? 'time ran out'}) after ${Math.round(ticks * simDt)}s of game time`);
    console.table(result.standings.map((s) => ({ ...s, costUsd: s.costUsd.toFixed(4) })));
    console.log(`Spent $${result.spentUsd.toFixed(4)}. Saved ${file}`);
    if (chainOptions?.enabled && !chainOptions.outPath && chainOptions.format !== 'html-pages') {
      const { rendered } = renderMatchChains(savedMatch, chainOptions, basename(file));
      console.log(`\n${rendered}\n`);
    } else if (!chainOptions?.enabled) {
      console.log(`Inspect full CoT & decision chains: npm run chains -- ${basename(file)}`);
    }
    if (aborted) {
      failures.push(`Match ${game + 1}: ${aborted}`);
      return false;
    }
    if (winner) wins.set(winner, wins.get(winner)! + 1);
    finished++;
    return true;
  };

  await runPool(Array.from({ length: games }, (_, i) => i), parallel, playGame);

  if (chainOptions && (chainOptions.outPath || chainOptions.format === 'html-pages') && savedFiles.length > 0) {
    if (shouldWriteHtmlDirectory(chainOptions)) {
      const res = writeHtmlPagesOutput(savedFiles.sort(), chainOptions);
      console.log(`Wrote index page (${res.indexPath}) and ${res.pagePaths.length} separate full-page HTML report(s) in ${res.outDir}`);
    } else if (chainOptions.outPath) {
      const combined = inspectSavedMatchFiles(savedFiles.sort(), chainOptions);
      writeChainsOutput(chainOptions.outPath, combined);
      console.log(`Wrote decision chains (${chainOptions.format}) to ${chainOptions.outPath}`);
    }
  }

  console.log(`\n${finished} of ${games} matches finished. Spent $${budget.spentUsd.toFixed(4)} of $${maxUsd.toFixed(2)}.`);
  if (games > 1) console.log('Wins:', Object.fromEntries(wins));
  console.log('To watch a match, run "npm run dev" and pick it under "Watch a saved match".');
  if (failures.length > 0) fail(`\nStopped early, because later matches would probably fail the same way.\n${failures.join('\n')}`);
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
