import type { CallRecord } from '../bench/openrouter';
import { Replay, SavedMatch } from '../bench/replay';
import { getResourceBagTotal, UNIT_DEFS } from '../engine/constants';
import { AgeId, Orders, ResourceType, UnitType, VictoryResult, WorldState } from '../engine/types';

/** Raise when the shape or meaning of GameRecord changes, so stored results are worked out again */
export const EXTRACT_VERSION = 1;
/** Game seconds between samples */
export const SAMPLE_SEC = 5;

export type Stance = Orders['stance'];
export type PlayerKind = 'model' | 'baseline' | 'bot';

export interface ReplyRecord {
  gameSec: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
  host: string;
  /** ok: usable. unusable: the model's own fault. service: OpenRouter or the network failed */
  outcome: 'ok' | 'unusable' | 'service';
  problem: string | null;
}

export interface OrderRecord {
  sec: number;
  stance: Stance;
  topPriority: string;
  /** Share of order fields that differ from this player's previous orders, 0 to 1 */
  changed: number;
  rejected: number;
}

export interface PlayerSeries {
  score: number[];
  army: number[];
  villagers: number[];
  gathered: number[];
  kills: number[];
  age: number[];
  /** Standing orders; empty for the scripted bot, which takes none */
  stance: Stance[];
  gather: Record<ResourceType, number>[];
  /** Slot under attack, or null when not on the attack */
  target: (number | null)[];
}

export interface PlayerRecord {
  slot: number;
  name: string;
  kind: PlayerKind;
  won: boolean;
  /** 1 = first. Winner, then survivors by score, then the eliminated by how long they lasted */
  place: number;
  eliminatedSec: number | null;
  score: number;
  series: PlayerSeries;
  ages: Partial<Record<AgeId, number>>;
  trained: Partial<Record<UnitType, number>>;
  gathered: number;
  kills: number;
  losses: number;
  razed: number;
  damage: number;
  techs: number;
  buildings: number;
  relicsMax: number;
  exploredShare: number;
  orders: OrderRecord[];
  replies: ReplyRecord[];
}

export interface GameRecord {
  file: string;
  savedAt: string;
  seed: string;
  effort: string;
  maxTokens: number;
  durationSec: number;
  /** Null when the match was stopped early and has no result */
  winnerSlot: number | null;
  reason: VictoryResult['reason'] | null;
  /** False when today's game no longer reproduces this match; it is then left out of the analysis */
  replayOk: boolean;
  players: PlayerRecord[];
}

/** What a result file holds beyond the parts needed to watch it */
type FullMatch = SavedMatch & { victory?: VictoryResult | null; calls?: CallRecord[]; settings?: { effort?: string; maxTokens?: number } };

const ORDER_FIELDS: (keyof Orders)[] = ['gather', 'villagers', 'research', 'build', 'army', 'priority', 'stance', 'target'];

function toReply(c: CallRecord): ReplyRecord {
  const service = c.problem !== null && /^(HTTP|connection failed)/.test(c.problem);
  const usable = !service && c.problem === null && c.content !== '';
  return {
    gameSec: c.gameSec,
    latencyMs: c.latencyMs,
    inputTokens: c.inputTokens,
    outputTokens: c.outputTokens,
    reasoningTokens: c.reasoningTokens,
    costUsd: c.costUsd,
    host: c.provider ?? 'unknown',
    outcome: service ? 'service' : usable ? 'ok' : 'unusable',
    problem: c.problem,
  };
}

/** Replay a saved match and record what every player did. Takes a second or two, so run it in a worker. */
export function extractGame(file: string, match: FullMatch): GameRecord {
  const replay = new Replay(match);
  const world = replay.start();
  const ids = world.players.map((p) => p.id);
  const series = ids.map((): PlayerSeries => ({ score: [], army: [], villagers: [], gathered: [], kills: [], age: [], stance: [], gather: [], target: [] }));
  const trained = ids.map((): Partial<Record<UnitType, number>> => ({}));
  const relicsMax = ids.map(() => 0);
  const orders = ids.map((): OrderRecord[] => []);
  const previous = ids.map((id) => structuredClone(world.players[id].command?.orders ?? null));
  let newestUnit = Math.max(0, ...world.units.map((u) => u.id));
  let logged = 0;
  const secTicks = Math.round(1 / match.simDt);

  const sample = (w: WorldState) => {
    const army = [0, 0, 0];
    const villagers = [0, 0, 0];
    for (const u of w.units) {
      if (u.type === 'villager') villagers[u.ownerId]++;
      else army[u.ownerId] += getResourceBagTotal(UNIT_DEFS[u.type].cost);
    }
    for (const p of w.players) {
      const s = series[p.id];
      s.score.push(p.score);
      s.army.push(army[p.id]);
      s.villagers.push(villagers[p.id]);
      s.gathered.push(Math.round(getResourceBagTotal(p.telemetry.totalGathered)));
      s.kills.push(p.telemetry.unitsKilled);
      s.age.push(p.age);
      if (p.command) {
        s.stance.push(p.command.orders.stance);
        s.target.push(p.alive && p.command.orders.stance === 'attack' ? p.command.orders.target : null);
        const g = p.command.orders.gather;
        const total = g.food + g.wood + g.gold + g.stone || 1;
        s.gather.push({ food: g.food / total, wood: g.wood / total, gold: g.gold / total, stone: g.stone / total });
      }
      relicsMax[p.id] = Math.max(relicsMax[p.id], p.relicsHeld);
    }
  };

  while (!replay.finished(world)) {
    if (world.tickCount % (SAMPLE_SEC * secTicks) === 0) sample(world);
    replay.step(world);
    if (world.tickCount % secTicks === 0) {
      let newest = newestUnit;
      for (const u of world.units) {
        if (u.id <= newestUnit) continue;
        trained[u.ownerId][u.type] = (trained[u.ownerId][u.type] ?? 0) + 1;
        newest = Math.max(newest, u.id);
      }
      newestUnit = newest;
    }
    for (; logged < world.orderLog.length; logged++) {
      const e = world.orderLog[logged];
      // Later fields override earlier ones, exactly as the game applies them
      const before = previous[e.playerId]!;
      const now = { ...before, ...e.accepted };
      orders[e.playerId].push({
        sec: e.tick * match.simDt,
        stance: now.stance,
        topPriority: now.priority[0] ?? 'none',
        changed: ORDER_FIELDS.filter((f) => JSON.stringify(now[f]) !== JSON.stringify(before[f])).length / ORDER_FIELDS.length,
        rejected: e.rejected.length,
      });
      previous[e.playerId] = now;
    }
  }

  const winnerSlot = match.aborted ? null : (match.victory?.winnerId ?? null);
  const placed = [...world.players].sort(
    (a, b) =>
      Number(b.id === winnerSlot) - Number(a.id === winnerSlot) ||
      Number(b.alive) - Number(a.alive) ||
      (a.alive ? b.score - a.score : (b.eliminatedAt ?? 0) - (a.eliminatedAt ?? 0))
  );

  return {
    file,
    savedAt: match.savedAt,
    seed: match.config.seed,
    effort: match.settings?.effort ?? 'unknown',
    maxTokens: match.settings?.maxTokens ?? 0,
    durationSec: match.ticks * match.simDt,
    winnerSlot,
    reason: match.aborted ? null : (match.victory?.reason ?? null),
    replayOk: replay.matchesSaved(world),
    players: world.players.map((p) => {
      const name = match.players[p.id];
      const t = p.telemetry;
      return {
        slot: p.id,
        name,
        kind: name === 'bot' || name === 'baseline' ? name : 'model',
        won: p.id === winnerSlot,
        place: placed.indexOf(p) + 1,
        eliminatedSec: p.eliminatedAt,
        score: p.score,
        series: series[p.id],
        ages: t.ageTimings,
        trained: trained[p.id],
        gathered: getResourceBagTotal(t.totalGathered),
        kills: t.unitsKilled,
        losses: t.unitsLost,
        razed: t.buildingsRazed,
        damage: t.damageDealt,
        techs: p.researchedTechs.length,
        buildings: t.buildingsBuilt,
        relicsMax: relicsMax[p.id],
        exploredShare: p.fogGrid.filter((c) => c > 0).length / p.fogGrid.length,
        orders: orders[p.id],
        replies: (match.calls ?? []).filter((c) => c.playerId === p.id).map(toReply),
      };
    }),
  };
}
