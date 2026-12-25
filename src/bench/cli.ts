import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createDefaultConfig } from '../data/presets';
import { CivId, CompetitionConfig } from '../engine/types';
import { CIVILIZATIONS } from '../data/civilizations';
import { Budget } from './budget';
import { playInProcess, runPool } from './matchProcess';
import type { MatchResult } from './matchWorker';
import { fetchKeyLimit, fetchModels, ModelInfo, worstCaseUsd } from './openrouter';
import { parseSavedMatch, SavedMatch, SavedMatchSummary } from './replay';
import { SYSTEM_PROMPT } from './prompt';

const HELP = `Play benchmark matches between models on OpenRouter.

  npm run bench -- --players <a>,<b>,<c> [options]

Players: an OpenRouter model id (such as anthropic/claude-haiku-5.5), "baseline" or "bot".
Reads OPENROUTER_API_KEY from the environment or from a .env file.

  --max-usd <n>     spending cap for all matches together (default 2)
  --games <n>       matches to play, rotating slots   (default 1; use multiples of 3)
  --parallel <n>    matches to play at the same time  (default 1)
  --minutes <n>     game time limit                   (default 12)
  --every <n>       game seconds between decisions    (default 15)
  --effort <level>  reasoning effort for every model  (default low)
  --max-tokens <n>  output limit per reply, including reasoning (default 4000)
  --civ <name>      civilization for all players      (default britons)
  --seed <text>     map seed                          (default BENCH)
  --dry-run         check models and show prices, without paid calls`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function positive(name: string, value: string, whole = false): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || (whole && !Number.isInteger(n))) fail(`--${name} must be a positive ${whole ? 'whole ' : ''}number`);
  return n;
}

function benchConfig(seed: string, civ: CivId, minutes: number, players: string[]): CompetitionConfig {
  const config = createDefaultConfig();
  config.name = 'Benchmark match';
  config.seed = seed;
  // The score target ends matches within about 4 minutes, before strategy can matter
  config.victory = { ...config.victory, scoreTargetEnabled: false, timeLimitEnabled: true, timeLimitMinutes: minutes };
  config.slots.forEach((slot, i) => {
    slot.civ = civ;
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
        return [{ file, savedAt, players, winner, aborted, spentUsd, seconds: m.ticks * m.simDt }];
      } catch {
        return []; // Not a match this version can replay
      }
    });
  writeFileSync(join('bench-results', 'index.json'), JSON.stringify(list, null, 1));
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    // npm and vite-node may each leave a "--" in front of the options
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: {
      players: { type: 'string' },
      'max-usd': { type: 'string', default: '2' },
      games: { type: 'string', default: '1' },
      parallel: { type: 'string', default: '1' },
      minutes: { type: 'string', default: '12' },
      every: { type: 'string', default: '15' },
      effort: { type: 'string', default: 'low' },
      'max-tokens': { type: 'string', default: '4000' },
      civ: { type: 'string', default: 'britons' },
      seed: { type: 'string', default: 'BENCH' },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help || !values.players) {
    console.log(HELP);
    return;
  }
  const players = values.players.split(',').map((p) => p.trim());
  if (players.length !== 3 || players.some((p) => !p)) fail('--players needs exactly three names separated by commas');
  const maxUsd = positive('max-usd', values['max-usd']);
  const games = positive('games', values.games, true);
  const parallel = positive('parallel', values.parallel, true);
  // More matches than cores slow each other down without finishing sooner
  if (parallel > availableParallelism()) fail(`--parallel can be at most ${availableParallelism()} on this computer, one per processor core`);
  const minutes = positive('minutes', values.minutes);
  const every = positive('every', values.every);
  const maxTokens = positive('max-tokens', values['max-tokens'], true);
  if (!Object.hasOwn(CIVILIZATIONS, values.civ)) fail(`--civ must be one of ${Object.keys(CIVILIZATIONS).join(', ')}`);

  const modelIds = players.filter((p) => p !== 'baseline' && p !== 'bot');
  const models = modelIds.length > 0 ? await fetchModels(modelIds, values.effort) : new Map<string, ModelInfo>();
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
  if (values['dry-run']) return;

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
  let finished = 0;

  const playGame = async (game: number): Promise<boolean> => {
    // Every three games share a map, with each player taking each slot once
    const lineup = [0, 1, 2].map((slot) => players[(slot + game) % 3]);
    const seed = `${values.seed}-${Math.floor(game / 3) + 1}`;
    const title = `Match ${game + 1}/${games} on ${seed}: ${lineup.join(' vs ')}`;
    console.log(`Started ${title}`);
    let result: MatchResult;
    try {
      result = await playInProcess(
        {
          config: benchConfig(seed, values.civ as CivId, minutes, lineup),
          lineup,
          models: Object.fromEntries(models),
          effort: values.effort,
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
    const settings = { effort: values.effort, maxTokens, every, minutes, maxUsd, games, parallel };
    writeFileSync(file, JSON.stringify({ savedAt, settings, ...result } satisfies SavedMatch & Record<string, unknown>, null, 1));
    writeIndex();

    console.log(`\nFinished ${title}`);
    console.log(aborted ? `NO RESULT: ${aborted}` : `Winner: ${winner ?? 'none'} (${victory?.reason ?? 'time ran out'}) after ${Math.round(ticks * simDt)}s of game time`);
    console.table(result.standings.map((s) => ({ ...s, costUsd: s.costUsd.toFixed(4) })));
    console.log(`Spent $${result.spentUsd.toFixed(4)}. Saved ${file}`);
    if (aborted) {
      failures.push(`Match ${game + 1}: ${aborted}`);
      return false;
    }
    if (winner) wins.set(winner, wins.get(winner)! + 1);
    finished++;
    return true;
  };

  await runPool(Array.from({ length: games }, (_, i) => i), parallel, playGame);

  console.log(`\n${finished} of ${games} matches finished. Spent $${budget.spentUsd.toFixed(4)} of $${maxUsd.toFixed(2)}.`);
  if (games > 1) console.log('Wins:', Object.fromEntries(wins));
  console.log('To watch a match, run "npm run dev" and pick it under "Watch a saved match".');
  if (failures.length > 0) fail(`\nStopped early, because later matches would probably fail the same way.\n${failures.join('\n')}`);
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
