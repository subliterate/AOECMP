import { createWorld } from '../engine/mapGen';
import { submitOrders } from '../engine/orders';
import { SIM_DT, stepSimulation } from '../engine/simulation';
import { CompetitionConfig, ReplyUsage, WorldState } from '../engine/types';
import { buildObservation, Observation } from './observation';

export interface PolicyReply extends ReplyUsage {
  /** Untrusted: an object or JSON text straight from the model */
  orders: unknown;
}
export type Policy = (obs: Observation, meta?: { tick: number }) => PolicyReply | Promise<PolicyReply>;
/** One per slot; null leaves the slot to the original scripted bot */
export type Policies = [Policy | null, Policy | null, Policy | null];

export interface MatchOptions {
  /** Game seconds between requests to the same player */
  decisionEverySec?: number;
  /** Stop without a winner after this many game seconds */
  maxSec?: number;
  /**
   * Yield to the event loop every N ticks so matches multiplexed onto one worker thread cannot
   * block each other's API response timers. 0 (default) runs without yielding.
   */
  yieldEveryTicks?: number;
}

/** Thrown when a match cannot be finished fairly; carries the match so far. */
export class MatchAborted extends Error {
  constructor(
    message: string,
    readonly world: WorldState
  ) {
    super(message);
    this.name = 'MatchAborted';
  }
}

/** Fog is first computed a few ticks in, so ask once there is something to see */
const FIRST_ASK_TICK = 20;
const PLAYER_IDS = [0, 1, 2] as const;

function toTicks(sec: number): number {
  return Math.ceil(sec / SIM_DT - 1e-9);
}

const yieldEventLoop: () => Promise<void> =
  typeof setImmediate === 'function'
    ? () => new Promise((resolve) => setImmediate(resolve))
    : () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Play a match headlessly. The game waits while a model thinks, then charges the reply's latency in
 * game time: orders based on what the model saw at tick T take effect at T + latency. Slow models
 * therefore act on stale information, but a slow test machine changes nothing.
 */
export async function runMatch(
  config: CompetitionConfig,
  policies: Policies,
  { decisionEverySec = 15, maxSec = 3600, yieldEveryTicks = 0 }: MatchOptions = {}
): Promise<WorldState> {
  const matchConfig = structuredClone(config);
  for (const id of PLAYER_IDS) matchConfig.slots[id].control = policies[id] ? 'orders' : 'scripted';
  const world = createWorld(matchConfig);
  const nextAsk = [FIRST_ASK_TICK, FIRST_ASK_TICK, FIRST_ASK_TICK];
  const pending: ({ tick: number; reply: PolicyReply } | null)[] = [null, null, null];
  const maxTicks = toTicks(maxSec);
  const yieldStep = Math.max(0, Math.floor(yieldEveryTicks));
  let ticksSinceYield = 0;

  while (!world.victory && world.tickCount < maxTicks) {
    const now = world.tickCount;
    const asking = PLAYER_IDS.filter((id) => policies[id] && world.players[id].alive && !pending[id] && now >= nextAsk[id]);
    if (asking.length > 0) {
      // All observations are taken first, so no player gains from being asked last
      const requests = asking.map((id) => ({ id, obs: buildObservation(world, id) }));
      // Wait for every reply even if one fails, so no paid call is left running unrecorded
      const settled = await Promise.allSettled(requests.map(async ({ id, obs }) => policies[id]!(obs, { tick: now })));
      const replies = settled.map((s) => {
        if (s.status === 'fulfilled') return s.value;
        throw new MatchAborted(s.reason instanceof Error ? s.reason.message : String(s.reason), world);
      });
      requests.forEach(({ id }, i) => {
        const reply = replies[i];
        for (const key of ['latencyMs', 'inputTokens', 'outputTokens', 'costUsd'] as const) {
          if (!Number.isFinite(reply[key]) || reply[key] < 0) throw new Error(`Player ${id} policy returned invalid ${key}`);
        }
        pending[id] = { tick: now + toTicks(reply.latencyMs / 1000), reply };
        nextAsk[id] = now + toTicks(decisionEverySec);
      });
      ticksSinceYield = 0;
    }
    for (const id of PLAYER_IDS) {
      const due = pending[id];
      if (!due || due.tick > now) continue;
      pending[id] = null;
      const { orders, latencyMs, inputTokens, outputTokens, costUsd } = due.reply;
      if (world.players[id].alive) submitOrders(world, id, orders, { latencyMs, inputTokens, outputTokens, costUsd });
    }
    stepSimulation(world);
    if (yieldStep > 0 && ++ticksSinceYield >= yieldStep) {
      ticksSinceYield = 0;
      await yieldEventLoop();
    }
  }
  return world;
}
