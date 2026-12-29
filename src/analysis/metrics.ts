import { UNIT_DEFS } from '../engine/constants';
import { AgeId, UnitType } from '../engine/types';
import { GameRecord, PlayerRecord, PlayerSeries, SAMPLE_SEC } from './extract';
import { mean, median, quantile, sum } from './stats';

export type MetricGroup = 'Opening' | 'Economy' | 'Military' | 'Map control' | 'Orders' | 'Thinking';

export interface Metric {
  key: string;
  label: string;
  group: MetricGroup;
  help: string;
  format: (v: number) => string;
  /** Null when it does not apply, for example reply time for a scripted player */
  get: (p: PlayerRecord, g: GameRecord) => number | null;
  /** Known early in a match, so it can cause the result but not be caused by it */
  early?: boolean;
  /** Describes a choice of style rather than success; used for the playstyle map */
  style?: boolean;
  /** Direction of desirability for strength/weakness interpretation (+1 higher is better, -1 lower is better, 0 neutral/style) */
  higherIsBetter?: 1 | -1 | 0;
}

const whole = (v: number) => Math.round(v).toLocaleString('en-US');
const one = (v: number) => v.toFixed(1);
const two = (v: number) => v.toFixed(2);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const pct1 = (v: number) => `${(v * 100).toFixed(1)}%`;
const secs = (v: number) => `${(v / 1000).toFixed(1)}s`;
export const clock = (v: number) => `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}`;

export const EARLY_SEC = 120;

const military = (p: PlayerRecord) =>
  (Object.entries(p.trained) as [UnitType, number][]).filter(([u]) => UNIT_DEFS[u].unitClass !== 'civilian');
export const armyTotal = (p: PlayerRecord) => sum(military(p).map(([, n]) => n));

export const ARMY_CLASSES = ['infantry', 'archer', 'cavalry', 'siege', 'monk'] as const;
export function classShare(p: PlayerRecord, unitClass: string): number | null {
  const total = armyTotal(p);
  return total === 0 ? null : sum(military(p).filter(([u]) => UNIT_DEFS[u].unitClass === unitClass).map(([, n]) => n)) / total;
}

const at = (key: keyof Pick<PlayerSeries, 'army' | 'villagers' | 'gathered' | 'score' | 'resourcesFloat'>, sec: number) => (p: PlayerRecord) =>
  p.series[key][sec / SAMPLE_SEC] ?? null;
/** Never reaching an age counts as the length of the match, so slow players are not left out */
const ageTime = (age: AgeId) => (p: PlayerRecord, g: GameRecord) => p.ages[age] ?? g.durationSec;
const lifeSec = (p: PlayerRecord, g: GameRecord) => Math.max(1, p.eliminatedSec ?? g.durationSec);
const lifeMin = (p: PlayerRecord, g: GameRecord) => lifeSec(p, g) / 60;

/** Share of standing orders over the time the player was in the match */
function ordered(p: PlayerRecord, g: GameRecord, test: (i: number) => number): number | null {
  if (p.kind === 'bot') return null;
  const n = Math.min(p.series.stance.length, Math.ceil((p.eliminatedSec ?? g.durationSec) / SAMPLE_SEC));
  return n === 0 ? null : mean(Array.from({ length: n }, (_, i) => test(i)));
}

function aliveMean(arr: number[], p: PlayerRecord, g: GameRecord): number | null {
  const n = Math.min(arr.length, Math.ceil((p.eliminatedSec ?? g.durationSec) / SAMPLE_SEC));
  return n === 0 ? null : mean(arr.slice(0, n));
}

const answered = (p: PlayerRecord) => p.replies.filter((r) => r.outcome !== 'service');
const perReply = (p: PlayerRecord, f: (r: PlayerRecord['replies'][number]) => number) => {
  const r = answered(p);
  return r.length === 0 ? null : mean(r.map(f));
};

export const METRICS: Metric[] = [
  // Opening
  { key: 'villagersEarly', label: 'Villagers at 2:00', group: 'Opening', early: true, style: true, higherIsBetter: 1, format: one, get: at('villagers', EARLY_SEC), help: 'Workers alive two minutes in.' },
  { key: 'armyEarly', label: 'Army value at 2:00', group: 'Opening', early: true, style: true, higherIsBetter: 1, format: whole, get: at('army', EARLY_SEC), help: 'Resource cost of all soldiers alive two minutes in.' },
  { key: 'gatheredEarly', label: 'Gathered by 2:00', group: 'Opening', early: true, higherIsBetter: 1, format: whole, get: at('gathered', EARLY_SEC), help: 'Total food, wood, gold and stone collected in the first two minutes.' },
  { key: 'floatingEarly', label: 'Unspent resources at 2:00', group: 'Opening', early: true, higherIsBetter: -1, format: whole, get: at('resourcesFloat', EARLY_SEC), help: 'Unspent resources sitting in stockpile at 2:00. Lower means tighter early spending.' },
  { key: 'feudal', label: 'Time to age 2', group: 'Opening', style: true, higherIsBetter: -1, format: clock, get: ageTime(2), help: 'When the second age was reached. Counted as the match length if it never was.' },
  { key: 'firstAttack', label: 'First attack timing', group: 'Opening', style: true, higherIsBetter: 0, format: clock, get: (p) => p.firstAttackSec, help: 'First game time the player switched stance to attack (blank if it never attacked).' },

  // Economy
  { key: 'castle', label: 'Time to age 3', group: 'Economy', higherIsBetter: -1, format: clock, get: ageTime(3), help: 'When the third age was reached. Counted as the match length if it never was.' },
  { key: 'income', label: 'Gathered per minute', group: 'Economy', higherIsBetter: 1, format: whole, get: (p, g) => p.gathered / lifeMin(p, g), help: 'Resources collected per minute in the match.' },
  { key: 'villagersPeak', label: 'Most villagers', group: 'Economy', higherIsBetter: 1, format: whole, get: (p) => Math.max(0, ...p.series.villagers), help: 'Largest number of workers alive at once.' },
  { key: 'idleRate', label: 'Idle villager share', group: 'Economy', higherIsBetter: -1, format: pct1, get: (p) => p.idleVillagerRate, help: 'Share of villager time spent idle. Lower means cleaner macro discipline.' },
  { key: 'meanFloat', label: 'Avg unspent resources', group: 'Economy', higherIsBetter: -1, format: whole, get: (p, g) => aliveMean(p.series.resourcesFloat, p, g), help: 'Average unspent stockpile while alive. Lower means faster reinvestment into economy and army.' },
  { key: 'popCapHit', label: 'Time pop-capped', group: 'Economy', higherIsBetter: -1, format: pct, get: (p) => p.popCapHitRate, help: 'Share of time alive sitting at population cap (housed or maxed out).' },
  { key: 'techs', label: 'Techs researched', group: 'Economy', higherIsBetter: 1, format: whole, get: (p) => p.techs, help: 'Number of upgrades finished.' },
  { key: 'buildings', label: 'Buildings built', group: 'Economy', higherIsBetter: 1, format: whole, get: (p) => p.buildings, help: 'Number of buildings completed.' },
  { key: 'ecoScoreShare', label: 'Economy score share', group: 'Economy', style: true, higherIsBetter: 0, format: pct, get: (p) => (p.score > 0 ? p.scoreBreakdown.economy / p.score : null), help: 'Share of final score coming from economy.' },

  // Military
  { key: 'trained', label: 'Soldiers trained per min', group: 'Military', higherIsBetter: 1, format: one, get: (p, g) => armyTotal(p) / lifeMin(p, g), help: 'Military units produced per minute in the match.' },
  { key: 'armyPeak', label: 'Largest army', group: 'Military', higherIsBetter: 1, format: whole, get: (p) => Math.max(0, ...p.series.army), help: 'Highest total cost of soldiers alive at once.' },
  { key: 'exchange', label: 'Kill share', group: 'Military', higherIsBetter: 1, format: pct, get: (p) => (p.kills + p.losses === 0 ? null : p.kills / (p.kills + p.losses)), help: 'Kills as a share of kills plus losses. Above 50% means trading well.' },
  { key: 'kdRatio', label: 'Kill/death ratio', group: 'Military', higherIsBetter: 1, format: two, get: (p) => (p.kills + p.losses === 0 ? null : p.kills / Math.max(1, p.losses)), help: 'Enemy units killed per own unit lost (denominator floored at 1).' },
  { key: 'damagePerMin', label: 'Damage per minute', group: 'Military', higherIsBetter: 1, format: whole, get: (p, g) => p.damage / lifeMin(p, g), help: 'Combat damage dealt per minute alive.' },
  { key: 'damagePerSoldier', label: 'Damage per soldier', group: 'Military', higherIsBetter: 1, format: whole, get: (p) => { const n = armyTotal(p); return n > 0 ? p.damage / n : null; }, help: 'Average combat damage dealt per military unit trained (combat efficiency).' },
  { key: 'razed', label: 'Buildings destroyed', group: 'Military', higherIsBetter: 1, format: whole, get: (p) => p.razed, help: 'Enemy buildings destroyed.' },
  { key: 'buildingsLost', label: 'Buildings lost', group: 'Military', higherIsBetter: -1, format: whole, get: (p) => p.buildingsLost, help: 'Own buildings destroyed by rivals.' },
  { key: 'milScoreShare', label: 'Military score share', group: 'Military', style: true, higherIsBetter: 0, format: pct, get: (p) => (p.score > 0 ? p.scoreBreakdown.military / p.score : null), help: 'Share of final score coming from military.' },
  { key: 'variety', label: 'Army variety', group: 'Military', style: true, higherIsBetter: 0, format: one, help: 'Effective number of unit types: 1 means a single type, 3 means an even mix of three.', get: (p) => {
    const total = armyTotal(p);
    return total === 0 ? null : Math.exp(-sum(military(p).map(([, n]) => (n / total) * Math.log(n / total))));
  } },

  // Map control
  { key: 'relics', label: 'Most relics held', group: 'Map control', higherIsBetter: 1, format: whole, get: (p) => p.relicsMax, help: 'Highest number of relics held at once, out of five.' },
  { key: 'explored', label: 'Map explored', group: 'Map control', higherIsBetter: 1, format: pct, get: (p) => p.exploredShare, help: 'Share of the map seen by the end.' },
  { key: 'relicFocus', label: 'Relic hunt orders', group: 'Map control', style: true, higherIsBetter: 0, format: pct, get: (p) => p.collectRelicsShare, help: 'Share of time alive with relic collection turned on.' },

  // Orders & Strategy
  { key: 'attacking', label: 'Time on attack', group: 'Orders', style: true, higherIsBetter: 0, format: pct, get: (p, g) => ordered(p, g, (i) => Number(p.series.stance[i] === 'attack')), help: 'Share of the match with orders to attack.' },
  { key: 'defending', label: 'Time on defence', group: 'Orders', style: true, higherIsBetter: 0, format: pct, get: (p, g) => ordered(p, g, (i) => Number(p.series.stance[i] === 'defend')), help: 'Share of the match with orders to defend.' },
  { key: 'rallying', label: 'Time holding forward', group: 'Orders', style: true, higherIsBetter: 0, format: pct, get: (p, g) => ordered(p, g, (i) => Number(p.series.stance[i] === 'rally')), help: 'Share of the match holding a forward rally stance.' },
  { key: 'foodFocus', label: 'Workers sent to food', group: 'Orders', style: true, higherIsBetter: 0, format: pct, get: (p, g) => ordered(p, g, (i) => p.series.gather[i].food), help: 'Average share of workers ordered to gather food.' },
  { key: 'woodFocus', label: 'Workers sent to wood', group: 'Orders', style: true, higherIsBetter: 0, format: pct, get: (p, g) => ordered(p, g, (i) => p.series.gather[i].wood), help: 'Average share of workers ordered to gather wood.' },
  { key: 'goldFocus', label: 'Workers sent to gold', group: 'Orders', style: true, higherIsBetter: 0, format: pct, get: (p, g) => ordered(p, g, (i) => p.series.gather[i].gold), help: 'Average share of workers ordered to gather gold.' },
  { key: 'targetLeader', label: 'Targeting the leader', group: 'Orders', style: true, higherIsBetter: 0, format: pct, get: (p) => p.targetLeaderShare, help: 'When attacking with two living rivals, share of attack time aimed at the score leader.' },
  { key: 'stanceSwitches', label: 'Stance switches', group: 'Orders', style: true, higherIsBetter: 0, format: whole, get: (p) => (p.kind === 'bot' ? null : p.stanceSwitches), help: 'Number of times the player changed strategic stance during the match.' },
  { key: 'churn', label: 'Plan changes per reply', group: 'Orders', style: true, higherIsBetter: 0, format: pct, get: (p) => (p.orders.length < 2 ? null : mean(p.orders.slice(1).map((o) => o.changed))), help: 'Share of order fields changed from one reply to the next. High means it keeps adjusting.' },
  { key: 'rejectionRate', label: 'Rejected fields per reply', group: 'Orders', higherIsBetter: -1, format: two, get: (p) => (p.kind === 'bot' || p.orders.length === 0 ? null : p.totalRejected / p.orders.length), help: 'Average number of invalid or rejected order fields per reply (schema/rule discipline).' },
  { key: 'blockedRate', label: 'Time with blocked orders', group: 'Orders', higherIsBetter: -1, format: pct, get: (p) => p.blockedShare, help: 'Share of time alive where requested buildings, units, or techs could not execute due to prerequisites or caps.' },
  { key: 'decisions', label: 'Replies per minute', group: 'Orders', higherIsBetter: 1, format: one, get: (p, g) => (p.kind === 'bot' ? null : p.orders.length / lifeMin(p, g)), help: 'How often new orders arrived. Slow replies mean fewer decisions.' },

  // Thinking & LLM Economics
  { key: 'latency', label: 'Typical reply time', group: 'Thinking', higherIsBetter: -1, format: secs, get: (p) => (answered(p).length === 0 ? null : median(answered(p).map((r) => r.latencyMs))), help: 'Median time to answer. The game keeps running for this long.' },
  { key: 'latencyP90', label: '90th-pct reply time', group: 'Thinking', higherIsBetter: -1, format: secs, get: (p) => (answered(p).length === 0 ? null : quantile(answered(p).map((r) => r.latencyMs), 0.9)), help: 'Slow-tail latency (90th percentile). High spikes freeze strategic adaptation during battles.' },
  { key: 'latencyTax', label: 'Clock spent thinking', group: 'Thinking', higherIsBetter: -1, format: pct, get: (p, g) => (p.replies.length === 0 ? null : Math.min(1, sum(p.replies.map((r) => r.latencyMs / 1000)) / lifeSec(p, g))), help: 'Share of the player’s match clock elapsed while waiting on API replies.' },
  { key: 'throughput', label: 'Output tokens/sec', group: 'Thinking', higherIsBetter: 1, format: one, get: (p) => {
    const r = answered(p).filter((x) => x.latencyMs > 0 && x.outputTokens > 0);
    if (r.length === 0) return null;
    const totalSec = sum(r.map((x) => x.latencyMs)) / 1000;
    return totalSec > 0 ? sum(r.map((x) => x.outputTokens)) / totalSec : null;
  }, help: 'Effective generation speed (output tokens per second including network overhead).' },
  { key: 'unusable', label: 'Unusable replies', group: 'Thinking', higherIsBetter: -1, format: pct, get: (p) => perReply(p, (r) => Number(r.outcome === 'unusable')), help: 'Replies that were empty or cut off, so the previous orders stayed in force.' },
  { key: 'retryRate', label: 'Service/retry rate', group: 'Thinking', higherIsBetter: -1, format: pct1, get: (p) => (p.replies.length === 0 ? null : mean(p.replies.map((r) => Number(r.outcome === 'service' || r.retried)))), help: 'Share of API calls hitting network/provider errors or requiring retries.' },
  { key: 'tokens', label: 'Output tokens per reply', group: 'Thinking', style: true, higherIsBetter: 0, format: whole, get: (p) => perReply(p, (r) => r.outputTokens), help: 'Average length of a reply, including reasoning.' },
  { key: 'reasoning', label: 'Reasoning share', group: 'Thinking', style: true, higherIsBetter: 0, format: pct, get: (p) => {
    const r = answered(p);
    const out = sum(r.map((x) => x.outputTokens));
    return out === 0 ? null : sum(r.map((x) => x.reasoningTokens)) / out;
  }, help: 'Share of output tokens spent thinking before answering.' },
  { key: 'cotWords', label: 'CoT words per reply', group: 'Thinking', style: true, higherIsBetter: 0, format: whole, get: (p) => {
    const r = answered(p).filter((x) => x.hasReasoning);
    return r.length === 0 ? null : median(r.map((x) => x.reasoningWords));
  }, help: 'Median number of readable Chain-of-Thought words when CoT is captured.' },
  { key: 'cost', label: 'Cost per match', group: 'Thinking', higherIsBetter: -1, format: (v) => `$${v.toFixed(3)}`, get: (p) => (p.replies.length === 0 ? null : sum(p.replies.map((r) => r.costUsd))), help: 'What this player cost in one match.' },
];

export const metricByKey = (key: string) => METRICS.find((m) => m.key === key)!;
