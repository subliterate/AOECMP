import type { CallRecord } from '../bench/openrouter';
import { Replay, SavedMatch } from '../bench/replay';
import { getResourceBagTotal, UNIT_DEFS } from '../engine/constants';
import { AgeId, Orders, ResourceBag, ResourceType, TechId, UnitType, VictoryResult, WorldState } from '../engine/types';

/** Raise when the shape or meaning of GameRecord changes, so stored results are worked out again */
export const EXTRACT_VERSION = 2;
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
  reasoningChars: number;
  reasoningWords: number;
  hasReasoning: boolean;
  retried: boolean;
  finishReason: string | null;
}

export interface OrderRecord {
  sec: number;
  stance: Stance;
  topPriority: string;
  /** Share of order fields that differ from this player's previous orders, 0 to 1 */
  changed: number;
  rejected: number;
  target: number | null;
  advanceAge: boolean;
  collectRelics: boolean;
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
  /** Total unspent resources at each sample */
  resourcesFloat: number[];
  /** Population used at each sample */
  popUsed: number[];
}

export interface ScoreBreakdown {
  military: number;
  economy: number;
  technology: number;
  society: number;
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
  scoreBreakdown: ScoreBreakdown;
  series: PlayerSeries;
  ages: Partial<Record<AgeId, number>>;
  trained: Partial<Record<UnitType, number>>;
  gathered: number;
  gatheredByResource: ResourceBag;
  idleVillagerRate: number | null;
  kills: number;
  losses: number;
  razed: number;
  buildingsLost: number;
  damage: number;
  techs: number;
  techList: TechId[];
  buildings: number;
  relicsMax: number;
  relicGoldGenerated: number;
  exploredShare: number;
  peakPopUsed: number;
  popCapHitRate: number;
  firstAttackSec: number | null;
  stanceSwitches: number;
  targetSwitches: number;
  /** When attacking, share of attack samples aimed at the rival with the highest live score */
  targetLeaderShare: number | null;
  collectRelicsShare: number | null;
  blockedShare: number | null;
  priorityCounts: Record<string, number>;
  totalRejected: number;
  orders: OrderRecord[];
  replies: ReplyRecord[];
}

export interface GameRecord {
  file: string;
  savedAt: string;
  seed: string;
  effort: string;
  maxTokens: number;
  grouping: string | null;
  durationSec: number;
  /** Null when the match was stopped early and has no result */
  winnerSlot: number | null;
  reason: VictoryResult['reason'] | null;
  /** False when today's game no longer reproduces this match; it is then left out of the analysis */
  replayOk: boolean;
  players: PlayerRecord[];
}

/** What a result file holds beyond the parts needed to watch it */
export type FullMatch = SavedMatch & {
  victory?: VictoryResult | null;
  calls?: CallRecord[];
  settings?: { effort?: string; maxTokens?: number };
  grouping?: { label?: string } | null;
};

const ORDER_FIELDS: (keyof Orders)[] = ['gather', 'villagers', 'research', 'build', 'army', 'priority', 'stance', 'target'];

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function toReply(c: CallRecord): ReplyRecord {
  const service = c.problem !== null && /^(HTTP|connection failed|no reply within)/.test(c.problem);
  const usable = !service && c.problem === null && c.content !== '';
  const reasoning = typeof c.reasoning === 'string' ? c.reasoning : '';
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
    reasoningChars: reasoning.length,
    reasoningWords: countWords(reasoning),
    hasReasoning: reasoning.trim().length > 0,
    retried: Boolean(c.retried),
    finishReason: c.finishReason ?? null,
  };
}

/** Replay a saved match and record what every player did. Takes a second or two, so run it in a worker. */
export function extractGame(file: string, match: FullMatch): GameRecord {
  const replay = new Replay(match);
  const world = replay.start();
  const ids = world.players.map((p) => p.id);
  const series = ids.map((): PlayerSeries => ({
    score: [],
    army: [],
    villagers: [],
    gathered: [],
    kills: [],
    age: [],
    stance: [],
    gather: [],
    target: [],
    resourcesFloat: [],
    popUsed: [],
  }));
  const trained = ids.map((): Partial<Record<UnitType, number>> => ({}));
  const relicsMax = ids.map(() => 0);
  const orders = ids.map((): OrderRecord[] => []);
  const previous = ids.map((id) => structuredClone(world.players[id].command?.orders ?? null));
  const peakPopUsed = ids.map(() => 0);
  const popCapHits = ids.map(() => 0);
  const aliveSamples = ids.map(() => 0);
  const firstAttackSec = ids.map((): number | null => null);
  const stanceSwitches = ids.map(() => 0);
  const targetSwitches = ids.map(() => 0);
  const lastSampleStance = ids.map((): Stance | null => null);
  const lastSampleTarget = ids.map((): number | null => null);
  const attackSamples = ids.map(() => 0);
  const attackLeaderSamples = ids.map(() => 0);
  const collectRelicsSamples = ids.map(() => 0);
  const blockedSamples = ids.map(() => 0);
  const priorityCounts = ids.map((): Record<string, number> => ({}));
  const totalRejected = ids.map(() => 0);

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
      s.resourcesFloat.push(Math.round(getResourceBagTotal(p.resources)));
      s.popUsed.push(p.popUsed);
      peakPopUsed[p.id] = Math.max(peakPopUsed[p.id], p.popUsed);
      if (p.alive) {
        aliveSamples[p.id]++;
        if (p.popUsed >= p.popCap) popCapHits[p.id]++;
      }
      if (p.command) {
        const curStance = p.command.orders.stance;
        const curTarget = p.alive && curStance === 'attack' ? p.command.orders.target : null;
        s.stance.push(curStance);
        s.target.push(curTarget);
        const g = p.command.orders.gather;
        const total = g.food + g.wood + g.gold + g.stone || 1;
        s.gather.push({ food: g.food / total, wood: g.wood / total, gold: g.gold / total, stone: g.stone / total });
        if (p.alive) {
          if (p.command.orders.collectRelics) collectRelicsSamples[p.id]++;
          if (p.command.blocked.length > 0) blockedSamples[p.id]++;
          if (lastSampleStance[p.id] !== null && lastSampleStance[p.id] !== curStance) {
            stanceSwitches[p.id]++;
          }
          lastSampleStance[p.id] = curStance;
          if (curTarget !== null) {
            if (firstAttackSec[p.id] === null) firstAttackSec[p.id] = w.tickCount * match.simDt;
            if (lastSampleTarget[p.id] !== null && lastSampleTarget[p.id] !== curTarget) {
              targetSwitches[p.id]++;
            }
            lastSampleTarget[p.id] = curTarget;
            const rivals = w.players.filter((r) => r.id !== p.id && r.alive);
            if (rivals.length >= 2) {
              const topRivalScore = Math.max(...rivals.map((r) => r.score));
              const leaders = rivals.filter((r) => r.score === topRivalScore);
              if (leaders.length === 1) {
                attackSamples[p.id]++;
                if (leaders[0].id === curTarget) attackLeaderSamples[p.id]++;
              }
            }
          }
        }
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
      const topPriority = now.priority[0] ?? 'none';
      priorityCounts[e.playerId][topPriority] = (priorityCounts[e.playerId][topPriority] ?? 0) + 1;
      totalRejected[e.playerId] += e.rejected.length;
      orders[e.playerId].push({
        sec: e.tick * match.simDt,
        stance: now.stance,
        topPriority,
        changed: ORDER_FIELDS.filter((f) => JSON.stringify(now[f]) !== JSON.stringify(before[f])).length / ORDER_FIELDS.length,
        rejected: e.rejected.length,
        target: now.stance === 'attack' ? now.target : null,
        advanceAge: now.advanceAge,
        collectRelics: now.collectRelics,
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
    grouping: match.grouping?.label ?? null,
    durationSec: match.ticks * match.simDt,
    winnerSlot,
    reason: match.aborted ? null : (match.victory?.reason ?? null),
    replayOk: replay.matchesSaved(world),
    players: world.players.map((p) => {
      const name = match.players[p.id];
      const kind: PlayerKind = name === 'bot' || name === 'baseline' ? name : 'model';
      const t = p.telemetry;
      const aliveN = aliveSamples[p.id];
      return {
        slot: p.id,
        name,
        kind,
        won: p.id === winnerSlot,
        place: placed.indexOf(p) + 1,
        eliminatedSec: p.eliminatedAt,
        score: p.score,
        scoreBreakdown: { ...p.scoreBreakdown },
        series: series[p.id],
        ages: t.ageTimings,
        trained: trained[p.id],
        gathered: getResourceBagTotal(t.totalGathered),
        gatheredByResource: { ...t.totalGathered },
        idleVillagerRate: t.totalVillagerSamples > 0 ? t.idleVillagerSamples / t.totalVillagerSamples : null,
        kills: t.unitsKilled,
        losses: t.unitsLost,
        razed: t.buildingsRazed,
        buildingsLost: t.buildingsLost,
        damage: t.damageDealt,
        techs: p.researchedTechs.length,
        techList: [...p.researchedTechs],
        buildings: t.buildingsBuilt,
        relicsMax: relicsMax[p.id],
        relicGoldGenerated: Math.round(t.relicGoldGenerated),
        exploredShare: p.fogGrid.filter((c) => c > 0).length / p.fogGrid.length,
        peakPopUsed: peakPopUsed[p.id],
        popCapHitRate: aliveN > 0 ? popCapHits[p.id] / aliveN : 0,
        firstAttackSec: firstAttackSec[p.id],
        stanceSwitches: stanceSwitches[p.id],
        targetSwitches: targetSwitches[p.id],
        targetLeaderShare: attackSamples[p.id] > 0 ? attackLeaderSamples[p.id] / attackSamples[p.id] : null,
        collectRelicsShare: kind === 'bot' || aliveN === 0 ? null : collectRelicsSamples[p.id] / aliveN,
        blockedShare: kind === 'bot' || aliveN === 0 ? null : blockedSamples[p.id] / aliveN,
        priorityCounts: priorityCounts[p.id],
        totalRejected: totalRejected[p.id],
        orders: orders[p.id],
        replies: (match.calls ?? []).filter((c) => c.playerId === p.id).map(toReply),
      };
    }),
  };
}
