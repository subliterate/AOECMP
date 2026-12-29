import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createDefaultConfig } from '../data/presets';
import { SIM_DT } from '../engine/simulation';
import { baselinePolicy } from './baselinePolicy';
import { Budget } from './budget';
import {
  ChainCliOptions,
  inspectSavedMatchFiles,
  rebuildBenchIndex,
  renderMatchChains,
  summarizeSavedMatch,
  syncBenchIndex,
  writeHtmlPagesOutput,
} from './chainCli';
import {
  inspectSavedMatchFilesParallel,
  renderMatchChainsAsync,
  writeHtmlPagesOutputParallel,
} from './chainParallel';
import { planBenchCli } from './cliPlan';
import {
  availableCharacteristics,
  buildPool,
  Context,
  everyCombination,
  everyCombinationTiers,
  findGroups,
  GroupOptions,
} from './lineup';
import { everyCombinationParallel, everyCombinationTiersParallel, findGroupsParallel } from './lineupParallel';
import { Link, MatchWorkerPool, playInProcess, remoteSpending, runPool, serveSpending } from './matchProcess';
import type { MatchJob, MatchResult } from './matchWorker';
import { fetchModels, OpenRouterModel } from './openrouter';
import type { SavedMatch } from './replay';
import { runMatch } from './runMatch';

vi.setConfig({ testTimeout: 60_000 });

const CTX: Context = { promptChars: 20_000, maxTokens: 4000 };

function makeModel(id: string, extra: Partial<OpenRouterModel> = {}): OpenRouterModel {
  return {
    id,
    name: extra.name ?? id,
    canonical_slug: extra.canonical_slug ?? id.replace(/^~/, '').split(':')[0],
    is_open_weight: extra.is_open_weight ?? false,
    created: extra.created ?? 1_760_000_000,
    context_length: extra.context_length ?? 128_000,
    pricing: extra.pricing ?? { prompt: '0.000001', completion: '0.000004' },
    top_provider: extra.top_provider ?? { context_length: 128_000, max_completion_tokens: 16_384, is_moderated: false },
    supported_parameters: extra.supported_parameters ?? ['max_tokens', 'structured_outputs', 'temperature'],
    architecture: extra.architecture ?? {
      input_modalities: ['text'],
      output_modalities: ['text'],
      tokenizer: 'Other',
    },
    ...extra,
  };
}

function makeShortJob(seed: string): MatchJob {
  const config = createDefaultConfig();
  config.seed = seed;
  config.victory = { ...config.victory, scoreTargetEnabled: false, timeLimitEnabled: true, timeLimitMinutes: 1 };
  const lineup = ['baseline', 'baseline', 'bot'];
  config.slots.forEach((slot, i) => {
    slot.civ = 'britons';
    slot.displayName = lineup[i];
  });
  return {
    config,
    lineup,
    models: {},
    effort: 'low',
    maxTokens: 4000,
    every: 15,
    minutes: 1,
  };
}

describe('All-cores --parallel default and CLI parsing', () => {
  const run = (argv: string[], maxParallel = 12) =>
    planBenchCli(
      argv,
      async () => [],
      async () => new Map(),
      maxParallel
    );

  it('defaults --parallel to all available CPU cores/threads for play and inspect modes', async () => {
    const playPlan = await run(['--players', 'baseline,baseline,bot', '--games', '6'], 12);
    expect(playPlan.kind).toBe('play');
    if (playPlan.kind === 'play') {
      expect(playPlan.settings.parallel).toBe(12);
    }

    const chainsPlan = await run(['--inspect', 'all'], 12);
    expect(chainsPlan.kind).toBe('chains');
    if (chainsPlan.kind === 'chains') {
      expect(chainsPlan.parallel).toBe(12);
    }
  });

  it('accepts all/max/auto aliases, explicit counts, and rejects invalid or oversubscribed values', async () => {
    for (const alias of ['all', 'MAX', 'Auto']) {
      const plan = await run(['--players', 'baseline,baseline,bot', '--parallel', alias], 8);
      expect(plan.kind).toBe('play');
      if (plan.kind === 'play') expect(plan.settings.parallel).toBe(8);
    }

    const capped = await run(['--players', 'baseline,baseline,bot', '--parallel', '3'], 8);
    expect(capped.kind).toBe('play');
    if (capped.kind === 'play') expect(capped.settings.parallel).toBe(3);

    const chainsCapped = await run(['--inspect', 'all', '--parallel', '2'], 8);
    expect(chainsCapped.kind).toBe('chains');
    if (chainsCapped.kind === 'chains') expect(chainsCapped.parallel).toBe(2);

    await expect(run(['--players', 'baseline,baseline,bot', '--parallel', '9'], 8)).rejects.toThrow('at most 8');
    await expect(run(['--players', 'baseline,baseline,bot', '--parallel', '2x'], 8)).rejects.toThrow('at most 8');
    await expect(run(['--inspect', 'all', '--parallel', '9'], 8)).rejects.toThrow('at most 8');
    await expect(run(['--players', 'baseline,baseline,bot', '--parallel', '0'], 8)).rejects.toThrow('positive whole number');
    await expect(run(['--players', 'baseline,baseline,bot', '--parallel', '0x'], 8)).rejects.toThrow('multiplier');
    await expect(run(['--players', 'baseline,baseline,bot', '--parallel', 'bogus'], 8)).rejects.toThrow('positive whole number');
    await expect(run(['--players', 'baseline,baseline,bot', '--max-per-model', '0'], 8)).rejects.toThrow('positive whole number');
  });

  it('allows --parallel above CPU count (including Nx multipliers) and --max-per-model for OpenRouter runs', async () => {
    const catalog: OpenRouterModel[] = [
      makeModel('lab-a/m1'),
      makeModel('lab-b/m2'),
      makeModel('lab-c/m3'),
    ];
    const runApi = (argv: string[], maxParallel = 12) =>
      planBenchCli(
        argv,
        async () => catalog,
        async (ids, effort) =>
          fetchModels(ids, effort, async () => new Response(JSON.stringify({ data: catalog }), { status: 200 })),
        maxParallel
      );

    const directMult = await runApi(
      ['--players', 'lab-a/m1,lab-b/m2,lab-c/m3', '--parallel', '4x', '--max-per-model', '6', '--dry-run'],
      12
    );
    expect(directMult.kind).toBe('play');
    if (directMult.kind === 'play') {
      expect(directMult.settings.parallel).toBe(48);
      expect(directMult.settings.maxPerModel).toBe(6);
    }

    const byMult = await runApi(
      ['--by', 'cost', '--parallel', '48', '--max-per-model', '4', '--dry-run'],
      12
    );
    expect(byMult.kind).toBe('play');
    if (byMult.kind === 'play') {
      expect(byMult.settings.parallel).toBe(48);
      expect(byMult.settings.maxPerModel).toBe(4);
    }
  });
});

describe('Per-model concurrency limiter (--max-per-model) in Budget and worker IPC', () => {
  function linkPair(): [Link, Link] {
    const ends: ((m: never) => void)[][] = [[], []];
    const end = (mine: number): Link => ({
      send: (m) => void setTimeout(() => ends[1 - mine].forEach((f) => f(structuredClone(m) as never))),
      onMessage: (f) => void ends[mine].push(f),
    });
    return [end(0), end(1)];
  }

  it('caps in-flight calls per model without head-of-line blocking other models, and frees slots on crash', async () => {
    const budget = new Budget(10, 2);
    const workers = [0, 1, 2].map(() => {
      const [parent, child] = linkPair();
      return { close: serveSpending(parent, budget), spending: remoteSpending(child) };
    });

    const active: Record<string, number> = { 'lab/a': 0, 'lab/b': 0 };
    const peak: Record<string, number> = { 'lab/a': 0, 'lab/b': 0 };
    const order: string[] = [];

    // Fire 6 calls to lab/a (slow) and 4 calls to lab/b (fast): lab/b must not be blocked behind lab/a's queue
    await Promise.all([
      ...Array.from({ length: 6 }, async (_, i) => {
        const { spending } = workers[i % 3];
        await spending.hold(0.1, 'lab/a');
        active['lab/a']++;
        peak['lab/a'] = Math.max(peak['lab/a'], active['lab/a']);
        await new Promise((r) => setTimeout(r, 15));
        active['lab/a']--;
        order.push('a');
        spending.settle(0.1, 0.01, 'lab/a');
      }),
      ...Array.from({ length: 4 }, async (_, i) => {
        const { spending } = workers[i % 3];
        await spending.hold(0.1, 'lab/b');
        active['lab/b']++;
        peak['lab/b'] = Math.max(peak['lab/b'], active['lab/b']);
        await new Promise((r) => setTimeout(r, 3));
        active['lab/b']--;
        order.push('b');
        spending.settle(0.1, 0.01, 'lab/b');
      }),
    ]);

    expect(peak['lab/a']).toBe(2);
    expect(peak['lab/b']).toBe(2);
    // All 4 fast lab/b calls complete before the last slow lab/a call (no head-of-line blocking)
    expect(order.lastIndexOf('b')).toBeLessThan(order.lastIndexOf('a'));

    // Verify a crashed worker releases its per-model slot so waiting calls proceed without deadlock
    const crashBudget = new Budget(10, 1);
    const [p1, c1] = linkPair();
    const [p2, c2] = linkPair();
    const close1 = serveSpending(p1, crashBudget);
    const close2 = serveSpending(p2, crashBudget);
    const s1 = remoteSpending(c1);
    const s2 = remoteSpending(c2);

    await s1.hold(0.2, 'lab/solo');
    let secondAdmitted = false;
    const waitingSecond = s2.hold(0.2, 'lab/solo').then(() => {
      secondAdmitted = true;
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(secondAdmitted).toBe(false);

    // Worker 1 crashes -> close1() settles worst-case AND frees lab/solo slot for worker 2
    close1();
    await waitingSecond;
    expect(secondAdmitted).toBe(true);
    s2.settle(0.2, 0.02, 'lab/solo');
    await new Promise((r) => setTimeout(r, 10));
    close2();
    expect(crashBudget.spentUsd).toBeCloseTo(0.22);
  });

  it('rejects unaffordable calls immediately even when that model is currently at maxPerModel', async () => {
    const budget = new Budget(0.5, 1);
    await budget.hold(0.3, 'lab/a');
    await expect(budget.hold(0.6, 'lab/a')).rejects.toThrow('Spending cap reached');
    budget.settle(0.3, 0.05, 'lab/a');
  });
});

describe('Persistent MatchWorkerPool across worker threads', () => {
  it('executes multiple matches in parallel across worker threads with exact determinism', async () => {
    const seeds = ['PAR-A', 'PAR-B', 'PAR-C', 'PAR-D', 'PAR-E', 'PAR-F'];
    const budget = new Budget(2);
    const pool = await MatchWorkerPool.create(3, budget);
    const results = new Map<string, MatchResult>();
    const lanesUsed = new Set<number>();

    try {
      await runPool(seeds, 3, async (seed, laneIdx) => {
        lanesUsed.add(laneIdx);
        const res = await pool.runOnLane(laneIdx, makeShortJob(seed));
        results.set(seed, res);
        return true;
      });
    } finally {
      await pool.close();
    }

    expect(results.size).toBe(seeds.length);
    expect(lanesUsed.size).toBe(3);

    // Verify exact determinism against direct in-process runMatch
    const refJob = makeShortJob('PAR-A');
    const policy = (obs: Parameters<typeof baselinePolicy>[0]) => ({
      orders: baselinePolicy(obs),
      latencyMs: 0,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
    });
    const refWorld = await runMatch(refJob.config, [policy, policy, null], { decisionEverySec: 15, maxSec: 65 });
    const workerRes = results.get('PAR-A')!;
    expect(workerRes.ticks).toBe(refWorld.tickCount);
    expect(workerRes.standings.map((s) => s.score)).toEqual(refWorld.players.map((p) => p.score));
    expect(workerRes.orderLog).toEqual(refWorld.orderLog);

    // Verify playInProcess single-match helper matches identically
    const singleRes = await playInProcess(makeShortJob('PAR-A'), new Budget(2));
    expect(singleRes.standings.map((s) => s.score)).toEqual(refWorld.players.map((p) => p.score));
  });

  it('multiplexes 8 concurrent matches onto 2 worker threads with cooperative yielding and exact determinism', async () => {
    const seeds = ['MUX-1', 'MUX-2', 'MUX-3', 'MUX-4', 'MUX-5', 'MUX-6', 'MUX-7', 'MUX-8'];
    const pool = await MatchWorkerPool.create(2, new Budget(2));
    const results = new Map<string, MatchResult>();
    let activeNow = 0;
    let peakConcurrent = 0;

    try {
      expect(pool.workerCount).toBe(2);
      await runPool(seeds, 8, async (seed, laneIdx) => {
        activeNow++;
        peakConcurrent = Math.max(peakConcurrent, activeNow);
        const res = await pool.runOnLane(laneIdx, { ...makeShortJob(seed), yieldEveryTicks: 25 });
        activeNow--;
        results.set(seed, res);
        return true;
      });
    } finally {
      await pool.close();
    }

    expect(results.size).toBe(8);
    expect(peakConcurrent).toBe(8);

    // Cooperative yielding must produce bit-for-bit identical simulation results
    const refJob = makeShortJob('MUX-1');
    const policy = (obs: Parameters<typeof baselinePolicy>[0]) => ({
      orders: baselinePolicy(obs),
      latencyMs: 0,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
    });
    const refWorld = await runMatch(refJob.config, [policy, policy, null], { decisionEverySec: 15, maxSec: 65 });
    const muxRes = results.get('MUX-1')!;
    expect(muxRes.ticks).toBe(refWorld.tickCount);
    expect(muxRes.standings.map((s) => s.score)).toEqual(refWorld.players.map((p) => p.score));
    expect(muxRes.orderLog).toEqual(refWorld.orderLog);
  });
});

describe('Parallel combinatorial model grouping exactness', () => {
  const labs = ['anthropic', 'openai', 'google', 'qwen', 'deepseek', 'mistralai'];
  const catalog: OpenRouterModel[] = Array.from({ length: 36 }, (_, idx) => {
    const lab = labs[idx % labs.length];
    const p = (1 + ((idx * 13) % 23) * 0.7) * 1e-7;
    const sizeB = [7, 8, 14, 24, 32, 35, 70, 72, 120][idx % 9];
    const intel = idx % 6 === 0 ? null : 38 + ((idx * 11) % 35);
    return makeModel(`${lab}/model-${idx}-${sizeB}b`, {
      is_open_weight: idx % 2 === 0,
      context_length: [64_000, 128_000, 256_000, 1_000_000][idx % 4],
      pricing: { prompt: String(p), completion: String(p * 4) },
      benchmarks: {
        artificial_analysis: { intelligence_index: intel },
        design_arena: [{ category: 'gamedev', elo: 1200 + ((idx * 37) % 300), rank: 1 + ((idx * 7) % 60) }],
      },
    });
  });
  const chars = availableCharacteristics(catalog);
  const pool = buildPool(catalog, chars, CTX, {
    effort: 'low',
    allModels: false,
    variants: false,
    models: [],
    exclude: [],
    where: [],
    keep: [],
  });

  const baseOpts: GroupOptions = {
    by: [
      { key: 'cost', weight: 2 },
      { key: 'size', weight: 1 },
      { key: 'context', weight: 1 },
      { key: 'intelligence', weight: 1 },
    ],
    differ: ['provider'],
    scale: 'auto',
    combine: 'mean',
    tolerance: 0.05,
    tieAt: 2,
    tieMethod: 'cascade',
    tiebreak: [{ key: 'arena-rank', desc: false }],
    tieSeed: 'PAR-TEST',
    maxSpread: null,
    missing: 'exclude',
    with: [],
    top: 5,
  };

  it('findGroupsParallel matches single-threaded findGroups identically across missing & combine modes', async () => {
    const variants: Partial<GroupOptions>[] = [
      { missing: 'exclude', combine: 'mean' },
      { missing: 'exclude', combine: 'max', maxSpread: 0.4 },
      { missing: 'penalize', combine: 'mean' },
      { missing: 'skip', combine: 'mean' },
    ];
    for (const patch of variants) {
      const opts: GroupOptions = { ...baseOpts, ...patch };
      const expected = findGroups(pool.entries, chars, opts);
      const actual = await findGroupsParallel(pool.entries, chars, opts, 4, true);
      expect(actual).toEqual(expected);
    }
  });

  it('everyCombinationParallel matches single-threaded everyCombination identically', async () => {
    const expected = everyCombination(pool.entries, chars, baseOpts);
    const actual = await everyCombinationParallel(pool.entries, chars, baseOpts, 4, true);
    expect(actual).toEqual(expected);
  });

  it('everyCombinationTiersParallel matches single-threaded everyCombinationTiers identically', async () => {
    const expected = everyCombinationTiers(pool.entries, chars, baseOpts);
    const actual = await everyCombinationTiersParallel(pool.entries, chars, baseOpts, 4, true);
    expect(actual).toEqual(expected);
  });
});

describe('Parallel chain inspection, HTML export, and incremental index sync', () => {
  it('produces byte-for-byte identical reports across all formats and syncs index.json incrementally', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aoecmp-par-chains-'));
    try {
      const matchFiles: string[] = [];
      const savedMatches: SavedMatch[] = [];
      for (let i = 0; i < 4; i++) {
        const job = makeShortJob(`CHAIN-${i + 1}`);
        const policy = (obs: Parameters<typeof baselinePolicy>[0]) => ({
          orders: baselinePolicy(obs),
          latencyMs: 250,
          inputTokens: 1000,
          outputTokens: 120,
          costUsd: 0.002,
        });
        const world = await runMatch(job.config, [policy, policy, null], { decisionEverySec: 15, maxSec: 45 });
        const saved: SavedMatch = {
          savedAt: `2026-12-29T00:0${i}:00.000Z`,
          players: job.lineup,
          winner: null,
          aborted: null,
          spentUsd: 0.01 * (i + 1),
          standings: world.players.map((p) => ({ slot: p.id, score: p.score })),
          simDt: SIM_DT,
          ticks: world.tickCount,
          config: world.config,
          orderLog: world.orderLog,
          calls: [],
          settings: { effort: 'low', maxTokens: 4000, every: 15, minutes: 1 },
        };
        const filePath = join(dir, `2026-12-29T00-0${i}-00-000Z-CHAIN-${i + 1}-game1.json`);
        writeFileSync(filePath, JSON.stringify(saved));
        matchFiles.push(filePath);
        savedMatches.push(saved);
      }

      // Compare every format byte-for-byte between serial and 4-thread parallel runners
      for (const format of ['text', 'markdown', 'json', 'jsonl', 'html'] as const) {
        const opts: ChainCliOptions = {
          enabled: true,
          format,
          problemsOnly: false,
          fullQuestion: false,
          rawReply: false,
        };
        const serial = inspectSavedMatchFiles(matchFiles, opts);
        const parallel = await inspectSavedMatchFilesParallel(matchFiles, opts, 4);
        expect(parallel).toBe(serial);
      }

      // Compare multi-page HTML directory output byte-for-byte
      const serialHtmlDir = join(dir, 'html-serial');
      const parallelHtmlDir = join(dir, 'html-parallel');
      const htmlOpts: ChainCliOptions = {
        enabled: true,
        format: 'html-pages',
        problemsOnly: false,
        fullQuestion: false,
        rawReply: false,
      };
      const serialPages = writeHtmlPagesOutput(matchFiles, htmlOpts, serialHtmlDir);
      const parallelPages = await writeHtmlPagesOutputParallel(matchFiles, htmlOpts, parallelHtmlDir, 4);
      expect(parallelPages.pagePaths.map((p) => basename(p))).toEqual(serialPages.pagePaths.map((p) => basename(p)));
      expect(readFileSync(parallelPages.indexPath, 'utf8')).toBe(readFileSync(serialPages.indexPath, 'utf8'));
      for (let i = 0; i < serialPages.pagePaths.length; i++) {
        expect(readFileSync(parallelPages.pagePaths[i], 'utf8')).toBe(readFileSync(serialPages.pagePaths[i], 'utf8'));
      }

      // Verify renderMatchChainsAsync matches synchronous renderMatchChains
      const liveOpts: ChainCliOptions = {
        enabled: true,
        format: 'text',
        problemsOnly: false,
        fullQuestion: false,
        rawReply: false,
      };
      const syncRendered = renderMatchChains(savedMatches[0], liveOpts, basename(matchFiles[0])).rendered;
      const asyncRendered = await renderMatchChainsAsync(savedMatches[0], liveOpts, basename(matchFiles[0]), true);
      expect(asyncRendered).toBe(syncRendered);

      // Verify syncBenchIndex matches rebuildBenchIndex and handles add/delete/corrupt index cleanly
      const rebuilt = rebuildBenchIndex(dir);
      const synced = syncBenchIndex(dir);
      expect(synced).toEqual(rebuilt);

      // Delete one match file and add a new known summary -> syncBenchIndex drops deleted and inserts new
      unlinkSync(matchFiles[0]);
      const extraFile = '2026-12-29T00-09-00-000Z-CHAIN-9-game1.json';
      writeFileSync(join(dir, extraFile), JSON.stringify(savedMatches[3]));
      const known = new Map([[extraFile, summarizeSavedMatch(extraFile, savedMatches[3])]]);
      const afterDelta = syncBenchIndex(dir, known);
      expect(afterDelta).toEqual(rebuildBenchIndex(dir));
      expect(afterDelta.map((x) => x.file)).toContain(extraFile);
      expect(afterDelta.map((x) => x.file)).not.toContain(basename(matchFiles[0]));

      // Corrupt index.json recovery
      writeFileSync(join(dir, 'index.json'), '{broken');
      expect(syncBenchIndex(dir)).toEqual(rebuildBenchIndex(dir));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
