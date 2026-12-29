import { existsSync, mkdirSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { CIVILIZATIONS } from '../data/civilizations';
import { createDefaultConfig } from '../data/presets';
import { CivId, CompetitionConfig } from '../engine/types';
import { Budget } from './budget';
import {
  deleteSavedMatchFiles,
  resolveDeleteTargets,
  resolveInspectFiles,
  shouldWriteHtmlDirectory,
  summarizeSavedMatch,
  syncBenchIndex,
  writeChainsOutput,
} from './chainCli';
import {
  inspectSavedMatchFilesParallel,
  renderMatchChainsAsync,
  writeHtmlPagesOutputParallel,
} from './chainParallel';
import { planBenchCli } from './cliPlan';
import { MatchWorkerPool, runPool } from './matchProcess';
import type { MatchResult } from './matchWorker';
import { fetchKeyLimit, fetchModelList, fetchModels, worstCaseUsd } from './openrouter';
import { SYSTEM_PROMPT } from './prompt';
import { SavedMatch } from './replay';
import { defaultParallelism } from './workerRuntime';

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

/** Incrementally refreshes bench-results/index.json without stalling parallel match workers. */
function updateIndex(file: string, savedMatch: SavedMatch): void {
  const name = basename(file);
  syncBenchIndex('bench-results', new Map([[name, summarizeSavedMatch(name, savedMatch)]]));
}

async function main(): Promise<void> {
  const plan = await planBenchCli(process.argv.slice(2), () => fetchModelList(), (ids, effort) => fetchModels(ids, effort));
  if (plan.kind === 'delete') {
    const targets = resolveDeleteTargets(plan.target);
    if (plan.dryRun) {
      console.log(`Dry run — would delete ${targets.length} saved match${targets.length === 1 ? '' : 'es'} from bench-results/:`);
      for (const f of targets) console.log(`  - ${f}`);
      return;
    }
    const res = deleteSavedMatchFiles(targets);
    console.log(`Deleted ${res.deleted.length} saved match${res.deleted.length === 1 ? '' : 'es'} from bench-results/:`);
    for (const f of res.deleted) console.log(`  - ${f}`);
    console.log(`Rebuilt bench-results/index.json (${res.remaining.length} saved match${res.remaining.length === 1 ? '' : 'es'} remaining).`);
    return;
  }
  if (plan.kind === 'chains') {
    const files = resolveInspectFiles(plan.target);
    if (shouldWriteHtmlDirectory(plan.chainOptions)) {
      const res = await writeHtmlPagesOutputParallel(files, plan.chainOptions, undefined, plan.parallel);
      console.log(`Wrote index page: ${res.indexPath}`);
      console.log(`Wrote ${res.pagePaths.length} separate full-page HTML match report${res.pagePaths.length === 1 ? '' : 's'} in ${res.outDir}`);
      return;
    }
    const rendered = await inspectSavedMatchFilesParallel(files, plan.chainOptions, plan.parallel);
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

  const { matchups, models, settings, chainOptions } = plan;
  const { maxUsd, games, parallel, maxPerModel, minutes, every, effort, maxTokens, civ, seed: baseSeed, dryRun } = settings;
  const totalMatches = matchups.length * games;

  for (const m of models.values()) {
    // About 1,000 tokens of game state on top of the rules
    const worst = worstCaseUsd(m, SYSTEM_PROMPT.length + 4000, maxTokens);
    console.log(
      `${m.id}: $${(m.promptPrice * 1e6).toFixed(2)} in / $${(m.completionPrice * 1e6).toFixed(2)} out per 1M tokens, at most about $${worst.toFixed(3)} per decision`
    );
  }
  if (models.size > 0) {
    const matchScope =
      matchups.length > 1
        ? `all ${totalMatches} matches (${matchups.length} trios × ${games} game${games === 1 ? '' : 's'}) together`
        : totalMatches === 1
          ? 'the match'
          : `all ${totalMatches} matches together`;
    console.log(`Up to ${Math.ceil((minutes * 60) / every)} decisions per model. Cap: $${maxUsd.toFixed(2)} for ${matchScope}.`);
  }
  if (dryRun) return;

  if (models.size > 0) {
    if (!process.env.OPENROUTER_API_KEY && existsSync('.env')) process.loadEnvFile('.env');
    const apiKey = process.env.OPENROUTER_API_KEY ?? '';
    if (!apiKey) fail('Set OPENROUTER_API_KEY in your environment or in a .env file.');
    const left = await fetchKeyLimit(apiKey);
    if (left !== null) console.log(`Key limit remaining: $${left.toFixed(2)}`);
  }

  const budget = new Budget(maxUsd, maxPerModel);
  const wins = new Map([...new Set(matchups.flatMap((m) => m.players))].map((p) => [p, 0]));
  const failures: string[] = [];
  const savedFiles: string[] = [];
  let finished = 0;

  interface ScheduledGame {
    globalIdx: number;
    trioIdx: number;
    gameInTrio: number;
  }
  const schedule: ScheduledGame[] = [];
  for (let trioIdx = 0; trioIdx < matchups.length; trioIdx++) {
    for (let gameInTrio = 0; gameInTrio < games; gameInTrio++) {
      schedule.push({ globalIdx: schedule.length, trioIdx, gameInTrio });
    }
  }

  const cpuThreads = defaultParallelism();
  const logicalConcurrency = Math.max(1, Math.min(parallel, schedule.length));
  const workerCount = Math.max(1, Math.min(logicalConcurrency, cpuThreads));
  const multiplexed = logicalConcurrency > workerCount;
  const yieldEveryTicks = multiplexed ? 25 : 0;
  const perModelTag = maxPerModel !== undefined ? `, --max-per-model ${maxPerModel}` : '';
  if (multiplexed) {
    console.log(
      `Running ${totalMatches} matches (${logicalConcurrency} concurrent multiplexed across ${workerCount} CPU worker thread${workerCount === 1 ? '' : 's'}${perModelTag}).`
    );
  } else if (totalMatches > 1 || maxPerModel !== undefined) {
    console.log(
      `Running ${totalMatches} match${totalMatches === 1 ? '' : 'es'} across ${workerCount} CPU worker thread${workerCount === 1 ? '' : 's'} (--parallel ${parallel}/${cpuThreads}${perModelTag}).`
    );
  }

  const pool = await MatchWorkerPool.create(workerCount, budget);
  const serializedModels = Object.fromEntries(models);

  const playGame = async ({ globalIdx, trioIdx, gameInTrio }: ScheduledGame, laneIdx: number): Promise<boolean> => {
    const matchup = matchups[trioIdx];
    // Every three games of a trio share a map, with each player taking each slot once
    const lineup = [0, 1, 2].map((slot) => matchup.players[(slot + gameInTrio) % 3]);
    const seed = `${baseSeed}-${Math.floor(gameInTrio / 3) + 1}`;
    const trioTag = matchups.length > 1 ? ` [Trio ${trioIdx + 1}/${matchups.length} ${matchup.label}]` : '';
    const title = `Match ${globalIdx + 1}/${totalMatches}${trioTag} on ${seed}: ${lineup.join(' vs ')}`;
    console.log(`Started ${title}`);
    let result: MatchResult;
    try {
      result = await pool.runOnLane(laneIdx, {
        config: benchConfig(seed, civ, minutes, lineup),
        lineup,
        models: serializedModels,
        effort,
        maxTokens,
        every,
        minutes,
        yieldEveryTicks,
      });
    } catch (e) {
      failures.push(`Match ${globalIdx + 1}${trioTag}: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }

    const { winner, aborted, victory, ticks, simDt } = result;
    const savedAt = new Date().toISOString();
    mkdirSync('bench-results', { recursive: true });
    const trioFilePart = matchups.length > 1 ? `-trio${trioIdx + 1}` : '';
    const file = join(
      'bench-results',
      `${savedAt.replace(/[:.]/g, '-')}-${seed.replace(/[^\w-]/g, '_')}${trioFilePart}-game${gameInTrio + 1}.json`
    );
    const savedSettings = {
      effort,
      maxTokens,
      every,
      minutes,
      maxUsd,
      games,
      parallel,
      ...(maxPerModel !== undefined ? { maxPerModel } : {}),
      ...(matchup.grouping ? { grouping: matchup.grouping } : {}),
    };
    const savedMatch: SavedMatch & Record<string, unknown> = { savedAt, settings: savedSettings, ...result };
    const tmpFile = `${file}.tmp`;
    await writeFile(tmpFile, JSON.stringify(savedMatch, null, 1));
    await rename(tmpFile, file);
    updateIndex(file, savedMatch);
    savedFiles.push(file);

    const renderedLiveChains =
      chainOptions?.enabled && !chainOptions.outPath && chainOptions.format !== 'html-pages'
        ? await renderMatchChainsAsync(savedMatch, chainOptions, basename(file), workerCount > 1)
        : null;

    console.log(`\nFinished ${title}`);
    console.log(aborted ? `NO RESULT: ${aborted}` : `Winner: ${winner ?? 'none'} (${victory?.reason ?? 'time ran out'}) after ${Math.round(ticks * simDt)}s of game time`);
    console.table(result.standings.map((s) => ({ ...s, costUsd: s.costUsd.toFixed(4) })));
    console.log(`Spent $${result.spentUsd.toFixed(4)}. Saved ${file}`);
    if (renderedLiveChains !== null) {
      console.log(`\n${renderedLiveChains}\n`);
    } else if (!chainOptions?.enabled) {
      console.log(`Inspect full CoT & decision chains: npm run chains -- ${basename(file)}`);
    }
    if (aborted) {
      failures.push(`Match ${globalIdx + 1}${trioTag}: ${aborted}`);
      return false;
    }
    if (winner) wins.set(winner, (wins.get(winner) ?? 0) + 1);
    finished++;
    return true;
  };

  try {
    await runPool(schedule, logicalConcurrency, playGame);
  } finally {
    await pool.close();
  }

  const exportWorkers = Math.min(parallel, cpuThreads);
  if (chainOptions && (chainOptions.outPath || chainOptions.format === 'html-pages') && savedFiles.length > 0) {
    if (shouldWriteHtmlDirectory(chainOptions)) {
      const res = await writeHtmlPagesOutputParallel(savedFiles.sort(), chainOptions, undefined, exportWorkers);
      console.log(`Wrote index page (${res.indexPath}) and ${res.pagePaths.length} separate full-page HTML report(s) in ${res.outDir}`);
    } else if (chainOptions.outPath) {
      const combined = await inspectSavedMatchFilesParallel(savedFiles.sort(), chainOptions, exportWorkers);
      writeChainsOutput(chainOptions.outPath, combined);
      console.log(`Wrote decision chains (${chainOptions.format}) to ${chainOptions.outPath}`);
    }
  }

  console.log(`\n${finished} of ${totalMatches} matches finished. Spent $${budget.spentUsd.toFixed(4)} of $${maxUsd.toFixed(2)}.`);
  if (totalMatches > 1) console.log('Wins:', Object.fromEntries(wins));
  console.log('To watch a match, run "npm run dev" and pick it under "Watch a saved match".');
  if (failures.length > 0) fail(`\nStopped early, because later matches would probably fail the same way.\n${failures.join('\n')}`);
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
