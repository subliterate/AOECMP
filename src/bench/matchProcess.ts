import { ChildProcess, fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { Budget, Spending } from './budget';
import type { MatchJob, MatchResult } from './matchWorker';

type ToWorker = { type: 'start'; job: MatchJob } | { type: 'held'; id: number; error: string | null };
type FromWorker =
  | { type: 'ready' }
  | { type: 'hold'; id: number; worstUsd: number }
  | { type: 'settle'; worstUsd: number; actualUsd: number }
  | { type: 'result'; result: MatchResult };

/** The part of a process that carries messages; both ends of the link have it */
export interface Link {
  send(message: unknown): void;
  onMessage(listener: (message: never) => void): void;
}

/** Worker side: spending is decided by the parent, which sees every match at once. */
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
    hold: (worstUsd) =>
      new Promise((resolve, reject) => {
        pending.set(nextId, { resolve, reject });
        link.send({ type: 'hold', id: nextId++, worstUsd } satisfies FromWorker);
      }),
    settle: (worstUsd, actualUsd) => link.send({ type: 'settle', worstUsd, actualUsd } satisfies FromWorker),
  };
}

/** Parent side. The returned function closes the account when the worker is gone. */
export function serveSpending(link: Link, budget: Budget): () => void {
  const outstanding: number[] = [];
  let closed = false;
  link.onMessage((m: FromWorker) => {
    if (m.type === 'hold') {
      const { id, worstUsd } = m;
      budget.hold(worstUsd).then(
        () => {
          if (closed) return budget.settle(worstUsd, 0); // Never sent
          outstanding.push(worstUsd);
          link.send({ type: 'held', id, error: null } satisfies ToWorker);
        },
        (e: Error) => {
          if (!closed) link.send({ type: 'held', id, error: e.message } satisfies ToWorker);
        }
      );
    } else if (m.type === 'settle') {
      outstanding.splice(outstanding.indexOf(m.worstUsd), 1);
      budget.settle(m.worstUsd, m.actualUsd);
    }
  });
  return () => {
    closed = true;
    // A crashed worker may have had calls in flight that were still billed
    for (const worstUsd of outstanding.splice(0)) budget.settle(worstUsd, worstUsd);
  };
}

function linkTo(child: ChildProcess): Link {
  return {
    // The worker may exit between a request and its answer; its exit is handled separately
    send: (m) => void (child.connected && child.send(m as object, () => {})),
    onMessage: (listener) => void child.on('message', listener as (m: unknown) => void),
  };
}

/**
 * Play one match in a process of its own. Sharing one would let a match's computing delay another
 * match's replies, and reply time counts in the game.
 */
export function playInProcess(job: MatchJob, budget: Budget): Promise<MatchResult> {
  return new Promise((resolve, reject) => {
    const viteNode = createRequire(import.meta.url).resolve('vite-node/vite-node.mjs');
    const child = fork(viteNode, ['src/bench/matchWorker.ts']);
    const link = linkTo(child);
    const closeAccount = serveSpending(link, budget);
    let result: MatchResult | null = null;
    link.onMessage((m: FromWorker) => {
      if (m.type === 'ready') link.send({ type: 'start', job } satisfies ToWorker);
      if (m.type === 'result') result = m.result;
    });
    child.on('error', reject);
    // 'close' comes after the last message has been delivered
    child.on('close', (code, signal) => {
      closeAccount();
      if (result) resolve(result);
      else reject(new Error(`The match process stopped unexpectedly (${signal ?? `exit code ${code}`})`));
    });
  });
}

/**
 * Run tasks with at most `limit` at once, starting them in order. Once `run` returns false no more
 * are started, but those already running are finished, since they may have been paid for.
 */
export async function runPool<T>(tasks: T[], limit: number, run: (task: T) => Promise<boolean>): Promise<void> {
  let next = 0;
  let stopped = false;
  const lane = async () => {
    while (!stopped && next < tasks.length) {
      if (!(await run(tasks[next++]))) stopped = true;
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, lane));
}
