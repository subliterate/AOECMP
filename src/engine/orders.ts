import { BUILDING_DEFS, TECH_DEFS, UNIT_DEFS } from './constants';
import {
  BuildingType,
  CommandState,
  OrderLogEntry,
  Orders,
  ReplyUsage,
  ResourceType,
  SpendCategory,
  TechId,
  UnitType,
  WorldState,
} from './types';

const RESOURCES: ResourceType[] = ['food', 'wood', 'gold', 'stone'];
const CATEGORIES: SpendCategory[] = ['age', 'research', 'build', 'villagers', 'army'];
const STANCES: Orders['stance'][] = ['defend', 'rally', 'attack'];
const MAX_LIST = 20;
const MAX_NOTE = 280;

/** What a player does until its first valid reply arrives. */
export function createCommandState(): CommandState {
  return {
    orders: {
      gather: { food: 3, wood: 2, gold: 0, stone: 0 },
      villagers: 0,
      advanceAge: false,
      research: [],
      build: [],
      army: {},
      priority: [...CATEGORIES],
      stance: 'defend',
      target: null,
      collectRelics: false,
      note: '',
    },
    rejected: [],
    blocked: [],
    knownBuildings: {},
  };
}

type Checked<T> = { value: T } | { error: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function show(v: unknown): string {
  return (JSON.stringify(v) ?? String(v)).slice(0, 60);
}

function checkBool(v: unknown): Checked<boolean> {
  return typeof v === 'boolean' ? { value: v } : { error: 'must be true or false' };
}

function checkCount(v: unknown, max: number): Checked<number> {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max
    ? { value: v }
    : { error: `must be a whole number from 0 to ${max}` };
}

function checkList<T extends string>(v: unknown, allowed: readonly T[], unique: boolean): Checked<T[]> {
  if (!Array.isArray(v)) return { error: 'must be a list' };
  if (v.length > MAX_LIST) return { error: `has more than ${MAX_LIST} entries` };
  const bad = v.find((x) => !allowed.includes(x as T));
  if (bad !== undefined) return { error: `contains unknown value ${show(bad)}` };
  if (unique && new Set(v).size !== v.length) return { error: 'contains duplicates' };
  return { value: [...v] as T[] };
}

function checkGather(v: unknown): Checked<Orders['gather']> {
  if (!isRecord(v)) return { error: 'must be an object of resource weights' };
  const unknown = Object.keys(v).find((k) => !RESOURCES.includes(k as ResourceType));
  if (unknown !== undefined) return { error: `contains unknown resource ${show(unknown)}` };
  const out = { food: 0, wood: 0, gold: 0, stone: 0 };
  for (const r of RESOURCES) {
    const w = v[r] ?? 0;
    if (typeof w !== 'number' || !Number.isFinite(w) || w < 0 || w > 1000) {
      return { error: `${r} must be a number from 0 to 1000` };
    }
    out[r] = w;
  }
  return RESOURCES.some((r) => out[r] > 0) ? { value: out } : { error: 'needs at least one weight above 0' };
}

function checkArmy(v: unknown, maxPop: number): Checked<Orders['army']> {
  if (!isRecord(v)) return { error: 'must be an object of unit counts' };
  const out: Orders['army'] = {};
  for (const [unit, count] of Object.entries(v)) {
    if (unit === 'villager' || !Object.hasOwn(UNIT_DEFS, unit)) {
      return { error: `contains unknown unit ${show(unit)}` };
    }
    const c = checkCount(count, maxPop);
    if ('error' in c) return { error: `${unit} ${c.error}` };
    out[unit as UnitType] = c.value;
  }
  return { value: out };
}

/**
 * Validate an untrusted reply. Each field is judged on its own, so one mistake does not discard the
 * rest. Bad values are refused rather than corrected, and the reasons are returned to the model.
 */
export function parseOrders(
  raw: unknown,
  world: WorldState,
  playerId: 0 | 1 | 2
): { accepted: Partial<Orders>; rejected: string[] } {
  const accepted: Partial<Orders> = {};
  const rejected: string[] = [];
  let input = raw;
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch {
      return { accepted, rejected: ['reply is not valid JSON'] };
    }
  }
  if (!isRecord(input)) return { accepted, rejected: ['reply must be a JSON object'] };

  const maxPop = world.config.popCap;
  const checks: { [K in keyof Orders]: (v: unknown) => Checked<Orders[K]> } = {
    gather: checkGather,
    villagers: (v) => checkCount(v, maxPop),
    advanceAge: checkBool,
    research: (v) => checkList(v, Object.keys(TECH_DEFS) as TechId[], true),
    build: (v) => checkList(v, Object.keys(BUILDING_DEFS) as BuildingType[], false),
    army: (v) => checkArmy(v, maxPop),
    priority: (v) => {
      const list = checkList(v, CATEGORIES, true);
      // Unlisted categories go last, in default order
      return 'error' in list
        ? list
        : { value: [...list.value, ...CATEGORIES.filter((c) => !list.value.includes(c))] };
    },
    stance: (v) =>
      STANCES.includes(v as Orders['stance'])
        ? { value: v as Orders['stance'] }
        : { error: `must be one of ${STANCES.join(', ')}` },
    target: (v) => {
      if (v === null) return { value: null };
      const rival = world.players.find((p) => p.id === v && p.id !== playerId);
      if (!rival) return { error: 'must be a rival playerId or null' };
      return rival.alive ? { value: rival.id } : { error: 'names an eliminated player' };
    },
    collectRelics: checkBool,
    note: (v) => (typeof v === 'string' ? { value: v.slice(0, MAX_NOTE) } : { error: 'must be text' }),
  };

  const take = <K extends keyof Orders>(key: K, v: unknown) => {
    const result = checks[key](v);
    if ('error' in result) rejected.push(`${key} ${result.error}`);
    else accepted[key] = result.value;
  };
  for (const [key, v] of Object.entries(input)) {
    if (Object.hasOwn(checks, key)) take(key as keyof Orders, v);
    else if (rejected.length < MAX_LIST) rejected.push(`unknown field ${show(key)}`);
  }

  const target = accepted.target !== undefined ? accepted.target : world.players[playerId].command?.orders.target;
  if (accepted.stance === 'attack' && target == null) {
    delete accepted.stance;
    rejected.push('stance attack needs a target');
  }
  return { accepted, rejected };
}

/** Put already validated orders into force and log them. Replays call this directly. */
export function applyOrders(world: WorldState, entry: Omit<OrderLogEntry, 'tick'>): void {
  const player = world.players[entry.playerId];
  if (!player.command) throw new Error(`Player ${entry.playerId} is not controlled by orders`);
  const { accepted, rejected, usage } = structuredClone(entry);

  Object.assign(player.command.orders, accepted);
  player.command.rejected = rejected;
  if (accepted.note) player.lastThought = accepted.note;
  player.lastDecisionAt = world.timeSec;
  player.lastDecisionDurationMs = Math.round(usage.latencyMs);

  const t = player.telemetry;
  t.decisionsMade += 1;
  t.totalThinkingMs += usage.latencyMs;
  t.avgLatencyMs = Math.round(t.totalThinkingMs / t.decisionsMade);
  t.tokensUsed += usage.inputTokens + usage.outputTokens;
  t.estimatedCostUsd += usage.costUsd;

  world.orderLog.push({ tick: world.tickCount, ...structuredClone(entry) });
}

/** Validate a model's reply and apply whatever part of it is usable. */
export function submitOrders(world: WorldState, playerId: 0 | 1 | 2, raw: unknown, usage: ReplyUsage): void {
  applyOrders(world, { playerId, ...parseOrders(raw, world, playerId), usage });
}
