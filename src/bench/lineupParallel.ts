import { Worker } from 'node:worker_threads';
import {
  buildSpace,
  Candidate,
  Characteristic,
  CombinationRow,
  CombinationTierRow,
  compareCandidates,
  Entry,
  everyCombination,
  everyCombinationTiers,
  findGroups,
  Group,
  GroupOptions,
  GroupResult,
  MAX_COMBINATION_CHARACTERISTICS,
  subsets,
  TierResult,
  toGroup,
  Value,
} from './lineup';
import type {
  CompactGroup,
  LineupWorkerInit,
  LineupWorkerRequest,
  LineupWorkerResponse,
  SerializedChar,
  SerializedEntry,
} from './lineupWorker';
import { compileWorkerCode, defaultParallelism } from './workerRuntime';

const LINEUP_WORKER_URL = new URL('./lineupWorker.ts', import.meta.url);

function serializeInit(pool: Entry[], chars: Map<string, Characteristic>, opts: GroupOptions): LineupWorkerInit {
  const keys = new Set<string>([
    ...opts.by.map((w) => w.key),
    ...opts.differ,
    ...opts.tiebreak.map((t) => t.key),
  ]);
  const serializedChars: SerializedChar[] = [];
  for (const key of keys) {
    const c = chars.get(key);
    if (c) serializedChars.push({ key: c.key, kind: c.kind, unit: c.unit, log: c.log, about: c.about });
  }
  const keyList = serializedChars.map((c) => c.key);
  const serializedEntries: SerializedEntry[] = pool.map((e) => ({
    id: e.id,
    values: keyList.map((k): [string, Value] => [k, e.values.get(k) ?? null]),
  }));
  return { entries: serializedEntries, chars: serializedChars, opts };
}

function hydrateGroup(g: CompactGroup, byId: Map<string, Entry>): Group {
  return {
    members: g.memberIds.map((id) => byId.get(id)!),
    score: g.score,
    spreads: g.spreads,
    alike: g.alike,
  };
}

async function runWorkerTasks<Req extends Exclude<LineupWorkerRequest, { type: 'shutdown' }>>(
  init: LineupWorkerInit,
  requests: Req[],
  workerCount: number,
  onResponse: (msg: Exclude<LineupWorkerResponse, { type: 'error' }>) => void
): Promise<void> {
  const count = Math.max(1, Math.min(workerCount, requests.length));
  const code = await compileWorkerCode(LINEUP_WORKER_URL);
  const workers: Worker[] = [];
  let nextIdx = 0;
  let failed = false;

  try {
    await new Promise<void>((resolve, reject) => {
      let remaining = requests.length;
      let settled = false;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        failed = true;
        reject(err);
      };

      const dispatch = (worker: Worker) => {
        if (failed || nextIdx >= requests.length) return;
        worker.postMessage(requests[nextIdx++]);
      };

      for (let i = 0; i < count; i++) {
        const worker = new Worker(code, { eval: true, workerData: init });
        workers.push(worker);
        worker.on('message', (msg: LineupWorkerResponse) => {
          if (settled) return;
          if (msg.type === 'error') {
            fail(new Error(msg.message));
            return;
          }
          onResponse(msg);
          remaining--;
          if (remaining === 0) {
            settled = true;
            resolve();
            return;
          }
          dispatch(worker);
        });
        worker.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));
        worker.on('exit', (exitCode) => {
          if (!settled && exitCode !== 0) {
            fail(new Error(`Lineup worker stopped unexpectedly (exit code ${exitCode})`));
          }
        });
        dispatch(worker);
      }
    });
  } finally {
    await Promise.allSettled(
      workers.map((w) => {
        try {
          w.postMessage({ type: 'shutdown' } satisfies LineupWorkerRequest);
        } catch {
          // Ignore if already terminated
        }
        return w.terminate();
      })
    );
  }
}

/**
 * Parallel `--every-combination`: distributes all 2^k - 1 characteristic subsets across worker
 * threads using Longest-Processing-Time-first work stealing, returning exact canonical order.
 */
export async function everyCombinationParallel(
  pool: Entry[],
  chars: Map<string, Characteristic>,
  opts: GroupOptions,
  workers = defaultParallelism(),
  forceParallel = false
): Promise<CombinationRow[]> {
  if (opts.by.length > MAX_COMBINATION_CHARACTERISTICS) {
    throw new Error(
      `--every-combination works with up to ${MAX_COMBINATION_CHARACTERISTICS} characteristics (${2 ** MAX_COMBINATION_CHARACTERISTICS - 1} combinations)`
    );
  }
  const allSubsets = subsets(opts.by);
  if (!forceParallel && (workers <= 1 || allSubsets.length < 4 || pool.length < 15)) {
    return everyCombination(pool, chars, opts);
  }
  // Validate options synchronously before spawning workers
  buildSpace(pool, chars, opts);
  const byId = new Map(pool.map((e) => [e.id, e]));
  const init = serializeInit(pool, chars, opts);
  // Schedule largest subsets first so slow multi-dimensional searches start immediately
  const order = allSubsets.map((_, i) => i).reverse();
  const requests = order.map((id) => ({ type: 'combo' as const, id, by: allSubsets[id] }));
  const rows = new Array<CombinationRow>(allSubsets.length);

  await runWorkerTasks(init, requests, workers, (msg) => {
    if (msg.type !== 'combo-result') return;
    rows[msg.id] = {
      by: allSubsets[msg.id],
      result: {
        groups: msg.result.groups.map((g) => hydrateGroup(g, byId)),
        poolSize: msg.result.poolSize,
        dropped: msg.result.dropped,
        possible: msg.result.possible,
      },
    };
  });
  return rows;
}

/**
 * Parallel `--every-combination --tiers`: evaluates disjoint tier partitions for every subset
 * across worker threads with LPT dynamic work stealing, returning exact canonical order.
 */
export async function everyCombinationTiersParallel(
  pool: Entry[],
  chars: Map<string, Characteristic>,
  opts: GroupOptions,
  workers = defaultParallelism(),
  forceParallel = false
): Promise<CombinationTierRow[]> {
  if (opts.by.length > MAX_COMBINATION_CHARACTERISTICS) {
    throw new Error(
      `--every-combination works with up to ${MAX_COMBINATION_CHARACTERISTICS} characteristics (${2 ** MAX_COMBINATION_CHARACTERISTICS - 1} combinations)`
    );
  }
  if (opts.with.length) throw new Error('--with does not work with --tiers, which places every model');
  const allSubsets = subsets(opts.by);
  if (!forceParallel && (workers <= 1 || allSubsets.length < 2 || pool.length < 12)) {
    return everyCombinationTiers(pool, chars, opts);
  }
  buildSpace(pool, chars, opts);
  const byId = new Map(pool.map((e) => [e.id, e]));
  const init = serializeInit(pool, chars, opts);
  const order = allSubsets.map((_, i) => i).reverse();
  const requests = order.map((id) => ({ type: 'combo-tiers' as const, id, by: allSubsets[id] }));
  const rows = new Array<CombinationTierRow>(allSubsets.length);

  await runWorkerTasks(init, requests, workers, (msg) => {
    if (msg.type !== 'combo-tiers-result') return;
    const res: TierResult = {
      tiers: msg.result.tiers.map((g) => hydrateGroup(g, byId)),
      leftOut: msg.result.leftOutIds.map((id) => byId.get(id)!),
      poolSize: msg.result.poolSize,
      dropped: msg.result.dropped,
    };
    rows[msg.id] = { by: allSubsets[msg.id], result: res };
  });
  return rows;
}

/**
 * Parallel single-combination `findGroups`: partitions the outer C(n, 3) loop across worker threads
 * with strided slices and merges exact top-k candidates via `compareCandidates`.
 */
export async function findGroupsParallel(
  pool: Entry[],
  chars: Map<string, Characteristic>,
  opts: GroupOptions,
  workers = defaultParallelism(),
  forceParallel = false
): Promise<GroupResult> {
  if (workers <= 1 || opts.with.length > 0) {
    return findGroups(pool, chars, opts);
  }
  const space = buildSpace(pool, chars, opts);
  const n = space.entries.length;
  const hasLead = opts.missing === 'exclude' && space.dims.some((d) => d.c.kind === 'number');
  const worthParallel = forceParallel ? n >= 6 : hasLead ? n >= 260 : n >= 180;
  if (!worthParallel) {
    return findGroups(pool, chars, opts);
  }

  const stride = Math.min(workers, Math.max(1, n - 2));
  const init = serializeInit(space.entries, chars, opts);
  const requests = Array.from({ length: stride }, (_, offset) => ({
    type: 'slice' as const,
    id: offset,
    stride,
    offset,
  }));
  const merged: Candidate[] = [];

  await runWorkerTasks(init, requests, stride, (msg) => {
    if (msg.type === 'slice-result') merged.push(...msg.candidates);
  });

  merged.sort((a, b) => compareCandidates(space, a, b));
  const top = merged.slice(0, opts.top);
  return {
    groups: top.map((c) => toGroup(space, c)),
    poolSize: n,
    dropped: space.dropped,
    possible: (n * (n - 1) * (n - 2)) / 6,
  };
}
