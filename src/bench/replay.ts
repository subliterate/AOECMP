import { pushEvent } from '../engine/aiController';
import { createWorld } from '../engine/mapGen';
import { applyOrders } from '../engine/orders';
import { SIM_DT, stepSimulation } from '../engine/simulation';
import { CompetitionConfig, OrderLogEntry, VictoryResult, WorldState } from '../engine/types';
import type { CallRecord } from './openrouter';

/** The parts of a bench-results file needed to watch it again. */
export interface SavedMatch {
  savedAt: string;
  players: string[];
  winner: string | null;
  /** Why the match stopped early, if it did */
  aborted: string | null;
  spentUsd: number;
  standings: { slot: number; score: number }[];
  simDt: number;
  ticks: number;
  config: CompetitionConfig;
  orderLog: OrderLogEntry[];
  calls?: CallRecord[];
  victory?: VictoryResult | null;
  settings?: {
    effort?: string;
    maxTokens?: number;
    every?: number;
    minutes?: number;
    maxUsd?: number;
    games?: number;
    parallel?: number;
    maxPerModel?: number;
  };
}

/** One line of the saved match list */
export interface SavedMatchSummary {
  file: string;
  savedAt: string;
  players: string[];
  winner: string | null;
  aborted: string | null;
  seconds: number;
  spentUsd: number;
  /** Turns with captured full Chain-of-Thought text (present in newer index.json files) */
  cotTurns?: number;
  /** Total model API calls recorded */
  totalCalls?: number;
  /** Total reasoning tokens reported across all calls */
  reasoningTokens?: number;
}

/** Read a result file, with an explanation when it is something else. */
export function parseSavedMatch(text: string): SavedMatch {
  let m: Partial<SavedMatch> | null = null;
  try {
    m = JSON.parse(text);
  } catch {
    // Reported below
  }
  if (
    !m ||
    !Array.isArray(m.players) ||
    !Array.isArray(m.standings) ||
    !Array.isArray(m.orderLog) ||
    !Number.isInteger(m.ticks) ||
    m.config?.slots?.length !== 3
  ) {
    throw new Error('This is not a saved benchmark match. Choose a .json file from the bench-results folder.');
  }
  if (m.simDt !== SIM_DT) throw new Error('This match was saved by a version of the game with a different time step, so it cannot be replayed.');
  return m as SavedMatch;
}

export type ReplayMatch = Pick<SavedMatch, 'config' | 'orderLog' | 'ticks'> & Partial<SavedMatch>;

/** Re-runs a saved match from its config and orders. No model is called. */
export class Replay {
  constructor(readonly match: ReplayMatch) {}

  start(): WorldState {
    const world = createWorld(structuredClone(this.match.config));
    // Feature pitches are random and scripted, so they were never said by the models being watched
    world.nextAutoProposalAtSec = Infinity;
    return world;
  }

  finished(world: WorldState): boolean {
    return Boolean(world.victory) || world.tickCount >= this.match.ticks;
  }

  /** Arrow function so it can be handed to SimClock */
  step = (world: WorldState): void => {
    const log = this.match.orderLog;
    // The world's own log says how far this replay has got, so rewinding only needs a new world
    while (log[world.orderLog.length]?.tick === world.tickCount) {
      const { tick: _tick, ...entry } = log[world.orderLog.length];
      applyOrders(world, entry);
      const { accepted, rejected, usage } = entry;
      const player = world.players[entry.playerId];
      pushEvent(world, {
        playerId: entry.playerId,
        kind: 'ai_thought',
        title: `${player.model.shortName}: new orders`,
        detail: [
          accepted.note || (Object.keys(accepted).length > 0 ? 'No note given.' : 'No usable orders.'),
          rejected.length > 0 ? `Rejected: ${rejected.join('; ')}` : '',
        ]
          .filter(Boolean)
          .join(' '),
        latencyMs: Math.round(usage.latencyMs),
        tokens: usage.inputTokens + usage.outputTokens,
      });
    }
    stepSimulation(world);
  };

  /** False when a finished replay ended differently, because the game's rules changed since it was saved. */
  matchesSaved(world: WorldState): boolean {
    return (
      world.tickCount === this.match.ticks &&
      (this.match.standings ?? []).every((s) => world.players[s.slot]?.score === s.score)
    );
  }
}

/** Rebuild a finished match in one go. */
export function replayMatch(config: CompetitionConfig, orderLog: OrderLogEntry[], ticks: number): WorldState {
  const replay = new Replay({ config, orderLog, ticks });
  const world = replay.start();
  while (!replay.finished(world)) replay.step(world);
  return world;
}
