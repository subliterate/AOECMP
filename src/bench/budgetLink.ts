import { Budget, Spending } from './budget';
import type { MatchJob, MatchResult } from './matchWorker';

export type ToWorker =
  | { type: 'start'; jobId?: number; job: MatchJob }
  | { type: 'held'; id: number; error: string | null }
  | { type: 'shutdown' };

export type FromWorker =
  | { type: 'ready' }
  | { type: 'hold'; id: number; worstUsd: number; modelId?: string }
  | { type: 'settle'; worstUsd: number; actualUsd: number; modelId?: string }
  | { type: 'result'; jobId?: number; result: MatchResult }
  | { type: 'error'; jobId?: number; message: string };

/** The part of a process or thread link that carries messages; both ends have it. */
export interface Link {
  send(message: unknown): void;
  onMessage(listener: (message: never) => void): void;
}

/** Worker side: spending and per-model concurrency are decided by the parent across all matches. */
export function remoteSpending(link: Link): Spending {
  const pending = new Map<number, { resolve: () => void; reject: (e: Error) => void }>();
  let nextId = 0;
  link.onMessage((m: ToWorker) => {
    if (m.type !== 'held') return;
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (m.error === null) p?.resolve();
    else p?.reject(new Error(m.error));
  });
  return {
    hold: (worstUsd, modelId) =>
      new Promise((resolve, reject) => {
        pending.set(nextId, { resolve, reject });
        link.send({ type: 'hold', id: nextId++, worstUsd, ...(modelId ? { modelId } : {}) } satisfies FromWorker);
      }),
    settle: (worstUsd, actualUsd, modelId) =>
      link.send({ type: 'settle', worstUsd, actualUsd, ...(modelId ? { modelId } : {}) } satisfies FromWorker),
  };
}

/** Parent side. The returned function closes the account and frees model slots when the worker is gone. */
export function serveSpending(link: Link, budget: Budget): () => void {
  const outstanding: { worstUsd: number; modelId?: string }[] = [];
  let closed = false;
  link.onMessage((m: FromWorker) => {
    if (m.type === 'hold') {
      const { id, worstUsd, modelId } = m;
      budget.hold(worstUsd, modelId).then(
        () => {
          if (closed) return budget.settle(worstUsd, 0, modelId); // Never sent
          outstanding.push({ worstUsd, modelId });
          link.send({ type: 'held', id, error: null } satisfies ToWorker);
        },
        (e: Error) => {
          if (!closed) link.send({ type: 'held', id, error: e.message } satisfies ToWorker);
        }
      );
    } else if (m.type === 'settle') {
      if (closed) return;
      const idx = outstanding.findIndex((o) => o.worstUsd === m.worstUsd && o.modelId === m.modelId);
      if (idx >= 0) outstanding.splice(idx, 1);
      budget.settle(m.worstUsd, m.actualUsd, m.modelId);
    }
  });
  return () => {
    if (closed) return;
    closed = true;
    // A crashed worker may have had calls in flight that were still billed
    for (const { worstUsd, modelId } of outstanding.splice(0)) budget.settle(worstUsd, worstUsd, modelId);
  };
}

/**
 * Run tasks with at most `limit` at once, starting them in order. Once `run` returns false no more
 * are started, but those already running are finished, since they may have been paid for.
 */
export async function runPool<T>(
  tasks: T[],
  limit: number,
  run: (task: T, laneIdx: number) => Promise<boolean>
): Promise<void> {
  let next = 0;
  let stopped = false;
  const lanes = Math.max(0, Math.min(limit, tasks.length));
  const lane = async (laneIdx: number) => {
    while (!stopped && next < tasks.length) {
      if (!(await run(tasks[next++], laneIdx))) stopped = true;
    }
  };
  await Promise.all(Array.from({ length: lanes }, (_, i) => lane(i)));
}
