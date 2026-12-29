import { Worker } from 'node:worker_threads';
import { Budget } from './budget';
import { FromWorker, Link, remoteSpending, runPool, serveSpending, ToWorker } from './budgetLink';
import type { MatchJob, MatchResult } from './matchWorker';
import { compileWorkerCode } from './workerRuntime';

export { remoteSpending, runPool, serveSpending };
export type { Link };

const MATCH_WORKER_URL = new URL('./matchWorker.ts', import.meta.url);

function linkToWorker(worker: Worker): Link {
  return {
    send: (m) => {
      try {
        worker.postMessage(m);
      } catch {
        // Worker already exited; exit/error listener settles any in-flight jobs
      }
    },
    onMessage: (listener) => void worker.on('message', listener as (m: unknown) => void),
  };
}

class MatchWorkerSlot {
  private readonly worker: Worker;
  private readonly link: Link;
  private readonly closeAccount: () => void;
  private readonly ready: Promise<void>;
  private readonly active = new Map<
    number,
    { resolve: (result: MatchResult) => void; reject: (err: Error) => void }
  >();
  private nextJobId = 1;
  private exited = false;
  private exitError: Error | null = null;

  constructor(code: string, budget: Budget) {
    this.worker = new Worker(code, { eval: true });
    this.link = linkToWorker(this.worker);
    this.closeAccount = serveSpending(this.link, budget);

    let resolveReady!: () => void;
    let rejectReady!: (e: Error) => void;
    this.ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });

    this.link.onMessage((m: FromWorker) => {
      if (m.type === 'ready') {
        resolveReady();
        return;
      }
      if (m.type === 'result') {
        const key = m.jobId ?? 0;
        const cur = this.active.get(key);
        if (cur) {
          this.active.delete(key);
          cur.resolve(m.result);
        }
        return;
      }
      if (m.type === 'error') {
        const key = m.jobId ?? 0;
        const cur = this.active.get(key);
        if (cur) {
          this.active.delete(key);
          cur.reject(new Error(m.message));
        }
      }
    });

    const onCrash = (err: Error) => {
      if (this.exited) return;
      this.exited = true;
      this.exitError = err;
      this.closeAccount();
      rejectReady(err);
      for (const cur of this.active.values()) cur.reject(err);
      this.active.clear();
    };

    this.worker.on('error', (err) => onCrash(err instanceof Error ? err : new Error(String(err))));
    this.worker.on('exit', (code) => {
      this.closeAccount();
      if (!this.exited) {
        onCrash(new Error(`The match worker stopped unexpectedly (exit code ${code})`));
      }
    });
  }

  async run(job: MatchJob): Promise<MatchResult> {
    if (this.exited) throw this.exitError ?? new Error('The match worker is no longer running');
    await this.ready;
    if (this.exited) throw this.exitError ?? new Error('The match worker is no longer running');
    const jobId = this.nextJobId++;
    return new Promise<MatchResult>((resolve, reject) => {
      this.active.set(jobId, { resolve, reject });
      this.link.send({ type: 'start', jobId, job } satisfies ToWorker);
    });
  }

  async close(): Promise<void> {
    if (this.exited) {
      this.closeAccount();
      return;
    }
    this.exited = true;
    this.closeAccount();
    for (const cur of this.active.values()) {
      cur.reject(new Error('Match worker pool closed before job finished'));
    }
    this.active.clear();
    this.link.send({ type: 'shutdown' } satisfies ToWorker);
    await this.worker.terminate();
  }
}

/**
 * A persistent pool of OS-level worker threads, up to one per available CPU core/thread.
 * Each worker runs its own V8 isolate and libuv event loop and can either run 1 match at a time
 * (for CPU-bound runs) or multiplex multiple concurrent I/O-bound OpenRouter matches safely using
 * cooperative micro-yielding (`yieldEveryTicks`).
 */
export class MatchWorkerPool {
  private readonly slots: MatchWorkerSlot[];

  private constructor(slots: MatchWorkerSlot[]) {
    this.slots = slots;
  }

  static async create(size: number, budget: Budget): Promise<MatchWorkerPool> {
    const count = Math.max(1, size);
    const code = await compileWorkerCode(MATCH_WORKER_URL);
    const slots = Array.from({ length: count }, () => new MatchWorkerSlot(code, budget));
    return new MatchWorkerPool(slots);
  }

  get workerCount(): number {
    return this.slots.length;
  }

  runOnLane(laneIdx: number, job: MatchJob): Promise<MatchResult> {
    return this.slots[laneIdx % this.slots.length].run(job);
  }

  async close(): Promise<void> {
    await Promise.allSettled(this.slots.map((s) => s.close()));
  }
}

/**
 * Play one match in a dedicated worker thread of its own. Sharing an event loop without
 * cooperative yielding would let one match's computing delay another match's replies, and reply
 * time counts in the game.
 */
export async function playInProcess(job: MatchJob, budget: Budget): Promise<MatchResult> {
  const pool = await MatchWorkerPool.create(1, budget);
  try {
    return await pool.runOnLane(0, job);
  } finally {
    await pool.close();
  }
}
