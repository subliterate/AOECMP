import { UNIT_DEFS } from '../engine/constants';
import { AgeId, UnitType } from '../engine/types';
import { GameRecord, PlayerRecord, PlayerSeries, SAMPLE_SEC } from './extract';
import { mean, median, sum } from './stats';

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
}

const whole = (v: number) => Math.round(v).toLocaleString('en-US');
const one = (v: number) => v.toFixed(1);
const pct = (v: number) => `${Math.round(v * 100)}%`;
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

const at = (key: keyof Pick<PlayerSeries, 'army' | 'villagers' | 'gathered' | 'score'>, sec: number) => (p: PlayerRecord) =>
  p.series[key][sec / SAMPLE_SEC] ?? null;
/** Never reaching an age counts as the length of the match, so slow players are not left out */
const ageTime = (age: AgeId) => (p: PlayerRecord, g: GameRecord) => p.ages[age] ?? g.durationSec;
const lifeMin = (p: PlayerRecord, g: GameRecord) => (p.eliminatedSec ?? g.durationSec) / 60;

/** Share of standing orders over the time the player was in the match */
function ordered(p: PlayerRecord, g: GameRecord, test: (i: number) => number): number | null {
  if (p.kind === 'bot') return null;
  const n = Math.min(p.series.stance.length, Math.ceil((p.eliminatedSec ?? g.durationSec) / SAMPLE_SEC));
  return n === 0 ? null : mean(Array.from({ length: n }, (_, i) => test(i)));
}
const answered = (p: PlayerRecord) => p.replies.filter((r) => r.outcome !== 'service');
const perReply = (p: PlayerRecord, f: (r: PlayerRecord['replies'][number]) => number) => {
  const r = answered(p);
  return r.length === 0 ? null : mean(r.map(f));
};

export const METRICS: Metric[] = [
  { key: 'villagersEarly', label: 'Villagers at 2:00', group: 'Opening', early: true, style: true, format: one, get: at('villagers', EARLY_SEC), help: 'Workers alive two minutes in.' },
  { key: 'armyEarly', label: 'Army value at 2:00', group: 'Opening', early: true, style: true, format: whole, get: at('army', EARLY_SEC), help: 'Resource cost of all soldiers alive two minutes in.' },
  { key: 'gatheredEarly', label: 'Gathered by 2:00', group: 'Opening', early: true, format: whole, get: at('gathered', EARLY_SEC), help: 'Total food, wood, gold and stone collected in the first two minutes.' },
  { key: 'feudal', label: 'Time to age 2', group: 'Opening', style: true, format: clock, get: ageTime(2), help: 'When the second age was reached. Counted as the match length if it never was.' },
  { key: 'castle', label: 'Time to age 3', group: 'Economy', format: clock, get: ageTime(3), help: 'When the third age was reached. Counted as the match length if it never was.' },
  { key: 'income', label: 'Gathered per minute', group: 'Economy', format: whole, get: (p, g) => p.gathered / lifeMin(p, g), help: 'Resources collected per minute in the match.' },
  { key: 'villagersPeak', label: 'Most villagers', group: 'Economy', format: whole, get: (p) => Math.max(...p.series.villagers), help: 'Largest number of workers alive at once.' },
  { key: 'techs', label: 'Techs researched', group: 'Economy', format: whole, get: (p) => p.techs, help: 'Number of upgrades finished.' },
  { key: 'buildings', label: 'Buildings built', group: 'Economy', format: whole, get: (p) => p.buildings, help: 'Number of buildings completed.' },
  { key: 'trained', label: 'Soldiers trained per min', group: 'Military', format: one, get: (p, g) => armyTotal(p) / lifeMin(p, g), help: 'Military units produced per minute in the match.' },
  { key: 'armyPeak', label: 'Largest army', group: 'Military', format: whole, get: (p) => Math.max(...p.series.army), help: 'Highest total cost of soldiers alive at once.' },
  { key: 'exchange', label: 'Kill share', group: 'Military', format: pct, get: (p) => (p.kills + p.losses === 0 ? null : p.kills / (p.kills + p.losses)), help: 'Kills as a share of kills plus losses. Above 50% means trading well.' },
  { key: 'razed', label: 'Buildings destroyed', group: 'Military', format: whole, get: (p) => p.razed, help: 'Enemy buildings destroyed.' },
  { key: 'variety', label: 'Army variety', group: 'Military', style: true, format: one, help: 'Effective number of unit types: 1 means a single type, 3 means an even mix of three.', get: (p) => {
    const total = armyTotal(p);
    return total === 0 ? null : Math.exp(-sum(military(p).map(([, n]) => (n / total) * Math.log(n / total))));
  } },
  { key: 'relics', label: 'Most relics held', group: 'Map control', format: whole, get: (p) => p.relicsMax, help: 'Highest number of relics held at once, out of five.' },
  { key: 'explored', label: 'Map explored', group: 'Map control', format: pct, get: (p) => p.exploredShare, help: 'Share of the map seen by the end.' },
  { key: 'attacking', label: 'Time on attack', group: 'Orders', style: true, format: pct, get: (p, g) => ordered(p, g, (i) => Number(p.series.stance[i] === 'attack')), help: 'Share of the match with orders to attack.' },
  { key: 'defending', label: 'Time on defence', group: 'Orders', style: true, format: pct, get: (p, g) => ordered(p, g, (i) => Number(p.series.stance[i] === 'defend')), help: 'Share of the match with orders to defend.' },
  { key: 'foodFocus', label: 'Workers sent to food', group: 'Orders', style: true, format: pct, get: (p, g) => ordered(p, g, (i) => p.series.gather[i].food), help: 'Average share of workers ordered to gather food.' },
  { key: 'goldFocus', label: 'Workers sent to gold', group: 'Orders', style: true, format: pct, get: (p, g) => ordered(p, g, (i) => p.series.gather[i].gold), help: 'Average share of workers ordered to gather gold.' },
  { key: 'churn', label: 'Plan changes per reply', group: 'Orders', style: true, format: pct, get: (p) => (p.orders.length < 2 ? null : mean(p.orders.slice(1).map((o) => o.changed))), help: 'Share of order fields changed from one reply to the next. High means it keeps adjusting.' },
  { key: 'decisions', label: 'Replies per minute', group: 'Orders', format: one, get: (p, g) => (p.kind === 'bot' ? null : p.orders.length / lifeMin(p, g)), help: 'How often new orders arrived. Slow replies mean fewer decisions.' },
  { key: 'latency', label: 'Typical reply time', group: 'Thinking', format: secs, get: (p) => (answered(p).length === 0 ? null : median(answered(p).map((r) => r.latencyMs))), help: 'Median time to answer. The game keeps running for this long.' },
  { key: 'unusable', label: 'Unusable replies', group: 'Thinking', format: pct, get: (p) => perReply(p, (r) => Number(r.outcome === 'unusable')), help: 'Replies that were empty or cut off, so the previous orders stayed in force.' },
  { key: 'tokens', label: 'Output tokens per reply', group: 'Thinking', format: whole, get: (p) => perReply(p, (r) => r.outputTokens), help: 'Average length of a reply, including reasoning.' },
  { key: 'reasoning', label: 'Reasoning share', group: 'Thinking', format: pct, get: (p) => {
    const r = answered(p);
    const out = sum(r.map((x) => x.outputTokens));
    return out === 0 ? null : sum(r.map((x) => x.reasoningTokens)) / out;
  }, help: 'Share of output tokens spent thinking before answering.' },
  { key: 'cost', label: 'Cost per match', group: 'Thinking', format: (v) => `$${v.toFixed(3)}`, get: (p) => (p.replies.length === 0 ? null : sum(p.replies.map((r) => r.costUsd))), help: 'What this player cost in one match.' },
];

export const metricByKey = (key: string) => METRICS.find((m) => m.key === key)!;
