import { parentPort } from 'node:worker_threads';
import { SIM_DT } from '../engine/simulation';
import { CompetitionConfig, WorldState } from '../engine/types';
import { baselinePolicy } from './baselinePolicy';
import { Spending } from './budget';
import { FromWorker, Link, remoteSpending, ToWorker } from './budgetLink';
import { CallRecord, ModelInfo, openRouterPolicy } from './openrouter';
import type { SavedMatch } from './replay';
import { MatchAborted, Policies, Policy, runMatch } from './runMatch';

export interface MatchJob {
  config: CompetitionConfig;
  lineup: string[];
  /** By id, for the players that are real models */
  models: Record<string, ModelInfo>;
  effort: string;
  maxTokens: number;
  every: number;
  minutes: number;
  /** Cooperative event-loop yield cadence when multiple matches are multiplexed on one worker thread */
  yieldEveryTicks?: number;
}

export type MatchResult = Omit<SavedMatch, 'savedAt' | 'standings'> & {
  victory: WorldState['victory'];
  standings: (SavedMatch['standings'][number] & Record<string, string | number | boolean> & { costUsd: number })[];
  calls: CallRecord[];
};

async function play(job: MatchJob, budget: Spending): Promise<MatchResult> {
  const { config, lineup, models, effort, maxTokens, every, minutes, yieldEveryTicks = 0 } = job;
  const apiKey = process.env.OPENROUTER_API_KEY ?? '';
  const calls: CallRecord[] = [];
  const policies = lineup.map((name): Policy | null => {
    if (name === 'bot') return null;
    if (name === 'baseline') {
      return (obs) => ({ orders: baselinePolicy(obs), latencyMs: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
    }
    return openRouterPolicy({ apiKey, model: models[name], effort, maxTokens, budget, calls });
  }) as Policies;

  let world: WorldState;
  let aborted: string | null = null;
  try {
    world = await runMatch(config, policies, {
      decisionEverySec: every,
      maxSec: minutes * 60 + 5,
      yieldEveryTicks,
    });
  } catch (e) {
    if (!(e instanceof MatchAborted)) throw e;
    world = e.world;
    aborted = e.message;
  }

  const cost = (list: CallRecord[]) => list.reduce((s, c) => s + c.costUsd, 0);
  return {
    players: lineup,
    winner: aborted || !world.victory ? null : lineup[world.victory.winnerId],
    aborted,
    victory: world.victory,
    spentUsd: cost(calls),
    standings: world.players.map((p, slot) => ({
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
      costUsd: cost(calls.filter((c) => c.playerId === slot)),
    })),
    simDt: SIM_DT,
    ticks: world.tickCount,
    config: world.config,
    orderLog: world.orderLog,
    calls,
  };
}

const inWorkerThread = parentPort !== null;

// Started by MatchWorkerPool (worker_threads) or child_process.fork fallback
const link: Link = inWorkerThread
  ? {
      send: (m) => parentPort!.postMessage(m),
      onMessage: (listener) => void parentPort!.on('message', listener as (m: unknown) => void),
    }
  : {
      send: (m) => void process.send!(m),
      onMessage: (listener) => void process.on('message', listener as (m: unknown) => void),
    };

// Without the parent nothing enforces the spending cap, so stop at once
if (!inWorkerThread) {
  process.on('disconnect', () => process.exit(1));
}

// One shared remoteSpending client per persistent worker avoids leaking message listeners across jobs
const budget = remoteSpending(link);

link.onMessage((m: ToWorker) => {
  if (m.type === 'shutdown') {
    if (inWorkerThread) parentPort!.close();
    else process.exit(0);
    return;
  }
  if (m.type !== 'start') return;
  const jobId = m.jobId ?? 0;
  play(m.job, budget).then(
    (result) => {
      link.send({ type: 'result', jobId, result } satisfies FromWorker);
    },
    (e) => {
      link.send({
        type: 'error',
        jobId,
        message: e instanceof Error ? e.message : String(e),
      } satisfies FromWorker);
    }
  );
});

link.send({ type: 'ready' } satisfies FromWorker);
