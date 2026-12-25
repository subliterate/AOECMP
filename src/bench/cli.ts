import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createDefaultConfig } from '../data/presets';
import { CivId, CompetitionConfig, WorldState } from '../engine/types';
import { CIVILIZATIONS } from '../data/civilizations';
import { SIM_DT } from '../engine/simulation';
import { baselinePolicy } from './baselinePolicy';
import { Budget, CallRecord, fetchKeyLimit, fetchModels, openRouterPolicy, worstCaseUsd } from './openrouter';
import { parseSavedMatch, SavedMatch, SavedMatchSummary } from './replay';
import { SYSTEM_PROMPT } from './prompt';
import { MatchAborted, Policies, Policy, runMatch } from './runMatch';

const HELP = `Play benchmark matches between models on OpenRouter.

  npm run bench -- --players <a>,<b>,<c> [options]

Players: an OpenRouter model id (such as anthropic/claude-haiku-5.5), "baseline" or "bot".
Reads OPENROUTER_API_KEY from the environment or from a .env file.

  --max-usd <n>     spending cap per match            (default 2)
  --games <n>       matches to play, rotating slots   (default 1; use multiples of 3)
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
  const minutes = positive('minutes', values.minutes);
  const every = positive('every', values.every);
  const maxTokens = positive('max-tokens', values['max-tokens'], true);
  if (!Object.hasOwn(CIVILIZATIONS, values.civ)) fail(`--civ must be one of ${Object.keys(CIVILIZATIONS).join(', ')}`);

  const modelIds = players.filter((p) => p !== 'baseline' && p !== 'bot');
  const models = modelIds.length > 0 ? await fetchModels(modelIds, values.effort) : new Map();
  for (const m of models.values()) {
    // About 1,000 tokens of game state on top of the rules
    const worst = worstCaseUsd(m, SYSTEM_PROMPT.length + 4000, maxTokens);
    console.log(
      `${m.id}: $${(m.promptPrice * 1e6).toFixed(2)} in / $${(m.completionPrice * 1e6).toFixed(2)} out per 1M tokens, at most about $${worst.toFixed(3)} per decision`
    );
  }
  if (models.size > 0) {
    console.log(`Up to ${Math.ceil((minutes * 60) / every)} decisions per model. Cap: $${maxUsd} per match, $${(maxUsd * games).toFixed(2)} in total.`);
  }
  if (values['dry-run']) return;

  let apiKey = '';
  if (models.size > 0) {
    if (!process.env.OPENROUTER_API_KEY && existsSync('.env')) process.loadEnvFile('.env');
    apiKey = process.env.OPENROUTER_API_KEY ?? '';
    if (!apiKey) fail('Set OPENROUTER_API_KEY in your environment or in a .env file.');
    const left = await fetchKeyLimit(apiKey);
    if (left !== null) console.log(`Key limit remaining: $${left.toFixed(2)}`);
  }

  const wins = new Map(players.map((p) => [p, 0]));
  for (let game = 0; game < games; game++) {
    // Every three games share a map, with each player taking each slot once
    const lineup = [0, 1, 2].map((slot) => players[(slot + game) % 3]);
    const seed = `${values.seed}-${Math.floor(game / 3) + 1}`;
    const config = benchConfig(seed, values.civ as CivId, minutes, lineup);
    const budget = new Budget(maxUsd);
    const calls: CallRecord[] = [];
    const policies = lineup.map((name): Policy | null => {
      if (name === 'bot') return null;
      if (name === 'baseline') {
        return (obs) => ({ orders: baselinePolicy(obs), latencyMs: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
      }
      return openRouterPolicy({ apiKey, model: models.get(name)!, effort: values.effort, maxTokens, budget, calls });
    }) as Policies;

    console.log(`\nMatch ${game + 1}/${games} on ${seed}: ${lineup.join(' vs ')}`);
    let world: WorldState;
    let aborted: string | null = null;
    try {
      world = await runMatch(config, policies, { decisionEverySec: every, maxSec: minutes * 60 + 5 });
    } catch (e) {
      if (!(e instanceof MatchAborted)) throw e;
      world = e.world;
      aborted = e.message;
    }

    const winner = aborted || !world.victory ? null : lineup[world.victory.winnerId];
    if (winner) wins.set(winner, wins.get(winner)! + 1);
    console.log(aborted ? `NO RESULT: ${aborted}` : `Winner: ${winner ?? 'none'} (${world.victory?.reason ?? 'time ran out'}) after ${Math.round(world.timeSec)}s of game time`);
    const standings = world.players.map((p, slot) => {
      const mine = calls.filter((c) => c.playerId === slot);
      return {
        slot,
        player: lineup[slot],
        score: p.score,
        age: p.age,
        alive: p.alive,
        kills: p.telemetry.unitsKilled,
        losses: p.telemetry.unitsLost,
        decisions: p.telemetry.decisionsMade,
        avgLatencyMs: p.telemetry.avgLatencyMs,
        repliesWithErrors: world.orderLog.filter((e) => e.playerId === slot && e.rejected.length > 0).length,
        costUsd: mine.reduce((s, c) => s + c.costUsd, 0),
      };
    });
    console.table(standings.map((s) => ({ ...s, costUsd: s.costUsd.toFixed(4) })));

    mkdirSync('bench-results', { recursive: true });
    const file = join('bench-results', `${new Date().toISOString().replace(/[:.]/g, '-')}-${seed.replace(/[^\w-]/g, '_')}.json`);
    writeFileSync(
      file,
      JSON.stringify(
        {
          savedAt: new Date().toISOString(),
          players: lineup,
          winner,
          aborted,
          victory: world.victory,
          settings: { effort: values.effort, maxTokens, every, minutes, maxUsd },
          spentUsd: budget.spentUsd,
          standings,
          simDt: SIM_DT,
          ticks: world.tickCount,
          config: world.config,
          orderLog: world.orderLog,
          calls,
        } satisfies SavedMatch & Record<string, unknown>,
        null,
        1
      )
    );
    writeIndex();
    console.log(`Spent $${budget.spentUsd.toFixed(4)}. Saved ${file}\nTo watch it, run "npm run dev" and pick it under "Watch a saved match".`);
    if (aborted) fail('Stopping, because later matches would probably fail the same way.');
  }
  if (games > 1) console.log('\nWins:', Object.fromEntries(wins));
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
