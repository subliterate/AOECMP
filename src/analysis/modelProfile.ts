import { TECH_DEFS, UNIT_DEFS } from '../engine/constants';
import { ResourceType, UnitType } from '../engine/types';
import { entriesOf, headToHead, HeadToHead, metricValues, modelNames, ModelSummary, summarize } from './analyze';
import { GameRecord, PlayerRecord, SAMPLE_SEC, Stance } from './extract';
import { ARMY_CLASSES, armyTotal, classShare, Metric, METRICS } from './metrics';
import {
  binomialTest,
  bootstrap,
  cliffsDelta,
  cosineSimilarity,
  cv,
  falseDiscovery,
  holm,
  Interval,
  iqr,
  mannWhitneyU,
  mean,
  median,
  plackettLuceFull,
  PlackettLuceFit,
  quantile,
  rankBiserial,
  sd,
  signFlipTest,
  sum,
  wilson,
} from './stats';

export interface RadarPillar {
  key: 'strength' | 'economy' | 'military' | 'tempo' | 'control' | 'efficiency';
  label: string;
  /** 0 to 100 normalized score across the field (50 = field average) */
  score: number;
  fieldMedian: number;
  /** Contributing sub-metrics and their individual 0..100 percentiles */
  details: { label: string; percentile: number; valueText: string }[];
}

export interface MetricScorecardRow {
  metric: Metric;
  n: number;
  median: number;
  mean: number;
  sd: number;
  iqr: number;
  p25: number;
  p75: number;
  min: number;
  max: number;
  cv: number | null;
  fieldMedian: number;
  fieldMean: number;
  zScore: number;
  /** 0..100 percentile among all models (100 = highest raw value) */
  percentile: number;
  /** 1..totalModels rank by raw value (1 = highest raw value) */
  rank: number;
  totalRanked: number;
  /** Non-parametric effect size vs rest of field (-1 to +1) */
  cliffsDelta: number;
  pVsField: number;
  qVsField: number;
}

export interface TraitCallout {
  metric: Metric;
  label: string;
  valueText: string;
  fieldText: string;
  rank: number;
  totalRanked: number;
  percentile: number;
  cliffsDelta: number;
  q: number;
  direction: 'higher' | 'lower';
}

export interface WinLossSplit {
  metric: Metric;
  winN: number;
  lossN: number;
  winMedian: number;
  lossMedian: number;
  diff: number;
  cliffsDelta: number;
  p: number;
}

export interface OpponentRecord {
  opponent: string;
  metDirectly: boolean;
  matches: number;
  ahead: number;
  behind: number;
  aheadRate: number | null;
  p: number | null;
  meanScoreDiff: number | null;
  /** Plackett-Luce model-implied probability that this model beats opponent 1v1 */
  projected1v1: number;
  opponentRating: number;
}

export interface PhaseSnapshot {
  phase: 'opening' | 'midgame' | 'endgame';
  label: string;
  rangeLabel: string;
  n: number;
  score: number;
  fieldScore: number;
  army: number;
  fieldArmy: number;
  villagers: number;
  fieldVillagers: number;
  gathered: number;
  fieldGathered: number;
  resourcesFloat: number;
  fieldFloat: number;
  kills: number;
  fieldKills: number;
  age: number;
  fieldAge: number;
  dominantStance: Stance | null;
  attackShare: number | null;
}

export interface HostBreakdown {
  host: string;
  calls: number;
  medianLatencyMs: Interval;
  unusableRate: number;
  avgCostUsd: number;
}

export interface LlmProfile {
  totalCalls: number;
  answeredCalls: number;
  usableCalls: number;
  cutoffCalls: number;
  otherUnusableCalls: number;
  serviceFailures: number;
  retriedCalls: number;
  usableRate: number | null;
  retryRate: number | null;
  latencyP10Ms: number | null;
  latencyMedianMs: number | null;
  latencyP75Ms: number | null;
  latencyP90Ms: number | null;
  latencyMaxMs: number | null;
  latencyTax: number | null;
  throughputTps: number | null;
  medianInputTokens: number | null;
  medianOutputTokens: number | null;
  medianReasoningTokens: number | null;
  reasoningShare: number | null;
  cotCoverage: number | null;
  medianCotWords: number | null;
  totalCostUsd: number;
  costPerMatch: number;
  costPerWin: number | null;
  hosts: HostBreakdown[];
}

export interface NeighborModel {
  name: string;
  similarity: number;
  rating: number;
  sharedStyle: string;
}

export interface ModelMatchRow {
  file: string;
  savedAt: string;
  seed: string;
  slot: number;
  place: number;
  won: boolean;
  eliminatedSec: number | null;
  score: number;
  scoreMargin: number;
  durationSec: number;
  reason: string | null;
  opponents: string[];
  medianLatencyMs: number | null;
  costUsd: number;
  kills: number;
  losses: number;
}

export interface ModelDossier {
  name: string;
  rank: number;
  totalModels: number;
  summary: ModelSummary;
  archetype: {
    label: string;
    tagline: string;
    tags: string[];
  };
  pillars: RadarPillar[];
  standoutTraits: {
    strengths: TraitCallout[];
    weaknesses: TraitCallout[];
    styleTraits: TraitCallout[];
  };
  winVsLoss: WinLossSplit[];
  scorecard: MetricScorecardRow[];
  opponents: OpponentRecord[];
  projectedRivals: OpponentRecord[];
  phases: PhaseSnapshot[];
  slotPerformance: { slot: number; matches: number; wins: number; winRate: Interval; meanPlace: number }[];
  scoreComposition: {
    military: number;
    economy: number;
    technology: number;
    society: number;
    fieldMilitary: number;
    fieldEconomy: number;
    fieldTechnology: number;
    fieldSociety: number;
  };
  armyComposition: { unitClass: string; share: number; fieldShare: number }[];
  topUnits: { unit: UnitType; label: string; avgPerMatch: number; share: number }[];
  resourceProfile: { resource: ResourceType; orderedShare: number; gatheredShare: number; fieldOrderedShare: number; fieldGatheredShare: number }[];
  stanceProfile: { stance: Stance; share: number; fieldShare: number }[];
  priorityProfile: { priority: string; share: number; fieldShare: number }[];
  techProfile: { tech: string; label: string; rate: number; fieldRate: number }[];
  victoryAnatomy: {
    winReasons: { reason: string; count: number }[];
    lossReasons: { reason: string; count: number }[];
    medianWinMargin: number | null;
    medianLossMargin: number | null;
    medianEliminationSec: number | null;
  };
  llmProfile: LlmProfile;
  neighbors: {
    similar: NeighborModel[];
    contrasting: NeighborModel[];
  };
  matchHistory: ModelMatchRow[];
}

export interface ModelComparisonMetric {
  metric: Metric;
  aMedian: number;
  bMedian: number;
  diff: number;
  /** Unpaired Mann-Whitney across all matches of A vs B */
  cliffsDelta: number;
  pUnpaired: number;
  qUnpaired: number;
  /** Paired test across shared matches (when they met >= 2 times) */
  pairedN: number;
  pairedDiff: Interval | null;
  pairedEffect: number | null;
  pPaired: number | null;
}

export interface ModelComparison {
  a: ModelDossier;
  b: ModelDossier;
  sharedMatches: number;
  aAhead: number;
  bAhead: number;
  h2hP: number | null;
  meanScoreDiffShared: number | null;
  /** Plackett-Luce implied probability that A finishes ahead of B */
  projectedAOverB: number;
  /** Plackett-Luce implied 3-way match win probabilities with an average (1500) 3rd player */
  projected3Way: { a: number; b: number; avgThird: number };
  metrics: ModelComparisonMetric[];
  sharedFiles: string[];
}

export interface AnalysisContext {
  models: ModelSummary[];
  h2h: HeadToHead[];
  pl: PlackettLuceFit;
  allEntries: { game: GameRecord; player: PlayerRecord }[];
  metricByModel: Map<string, Map<string, number[]>>;
  metricFieldAll: Map<string, number[]>;
  styleVectors: Map<string, number[]>;
}

const finishingOrder = (g: GameRecord) => [...g.players].sort((a, b) => a.place - b.place).map((p) => p.name);

export function createAnalysisContext(games: GameRecord[], precomputedModels?: ModelSummary[]): AnalysisContext {
  const models = precomputedModels ?? summarize(games);
  const names = models.map((m) => m.name);
  const pl = plackettLuceFull(games.map(finishingOrder), names);
  const h2h = headToHead(games);
  const allEntries = entriesOf(games);

  const metricByModel = new Map<string, Map<string, number[]>>();
  const metricFieldAll = new Map<string, number[]>();
  for (const m of METRICS) {
    const byModel = new Map<string, number[]>();
    const allVals: number[] = [];
    for (const e of allEntries) {
      const v = m.get(e.player, e.game);
      if (v === null || !Number.isFinite(v)) continue;
      allVals.push(v);
      const arr = byModel.get(e.player.name);
      if (arr) arr.push(v);
      else byModel.set(e.player.name, [v]);
    }
    metricByModel.set(m.key, byModel);
    metricFieldAll.set(m.key, allVals);
  }

  // Standardized style vector per model for cosine similarity / playstyle twins
  const styleMetrics = METRICS.filter((m) => m.style || ['income', 'armyPeak', 'trained', 'techs', 'latency', 'reasoning'].includes(m.key));
  const rawCols = styleMetrics.map((m) => {
    const byModel = metricByModel.get(m.key)!;
    const vals = names.map((n) => {
      const v = byModel.get(n);
      return v && v.length ? median(v) : null;
    });
    const finite = vals.filter((x): x is number => x !== null);
    const med = finite.length ? median(finite) : 0;
    const filled = vals.map((x) => x ?? med);
    const mu = mean(filled);
    const sigma = sd(filled);
    return filled.map((x) => (sigma > 1e-9 ? (x - mu) / sigma : 0));
  });
  const styleVectors = new Map<string, number[]>();
  names.forEach((n, i) => styleVectors.set(n, rawCols.map((col) => col[i])));

  return { models, h2h, pl, allEntries, metricByModel, metricFieldAll, styleVectors };
}

function percentileAmong(value: number, allValues: number[], higherIsBetter: 1 | -1 = 1): number {
  if (allValues.length <= 1) return 50;
  const below = allValues.filter((v) => (higherIsBetter === 1 ? v < value : v > value)).length;
  const equal = allValues.filter((v) => Math.abs(v - value) < 1e-12).length;
  return Math.round(((below + (equal - 1) * 0.5) / (allValues.length - 1)) * 100);
}

function buildPillars(
  name: string,
  ctx: AnalysisContext,
  scorecardMap: Map<string, MetricScorecardRow>
): RadarPillar[] {
  const models = ctx.models;
  const me = models.find((m) => m.name === name)!;

  const metricPct = (key: string, dir: 1 | -1): { label: string; percentile: number; valueText: string } | null => {
    const row = scorecardMap.get(key);
    if (!row) return null;
    const byModel = ctx.metricByModel.get(key)!;
    const allMeds = [...byModel.values()].filter((v) => v.length > 0).map((v) => median(v));
    if (allMeds.length === 0) return null;
    return {
      label: row.metric.label,
      percentile: percentileAmong(row.median, allMeds, dir),
      valueText: row.metric.format(row.median),
    };
  };

  const makePillar = (
    key: RadarPillar['key'],
    label: string,
    items: ({ label: string; percentile: number; valueText: string } | null)[]
  ): RadarPillar => {
    const valid = items.filter((x): x is NonNullable<typeof x> => x !== null);
    const score = valid.length ? Math.round(mean(valid.map((v) => v.percentile))) : 50;
    return { key, label, score, fieldMedian: 50, details: valid };
  };

  const ratingPct = percentileAmong(me.rating.value, models.map((m) => m.rating.value), 1);
  const winPct = percentileAmong(me.winRate.value, models.map((m) => m.winRate.value), 1);
  const placePct = percentileAmong(me.meanPlace, models.map((m) => m.meanPlace), -1);

  return [
    makePillar('strength', 'Strength', [
      { label: 'Plackett-Luce rating', percentile: ratingPct, valueText: String(Math.round(me.rating.value)) },
      { label: 'Win rate', percentile: winPct, valueText: `${Math.round(me.winRate.value * 100)}%` },
      { label: 'Average place', percentile: placePct, valueText: me.meanPlace.toFixed(2) },
    ]),
    makePillar('economy', 'Economy & Macro', [
      metricPct('income', 1),
      metricPct('villagersPeak', 1),
      metricPct('idleRate', -1),
      metricPct('meanFloat', -1),
      metricPct('techs', 1),
      metricPct('castle', -1),
    ]),
    makePillar('military', 'Combat & Military', [
      metricPct('armyPeak', 1),
      metricPct('trained', 1),
      metricPct('exchange', 1),
      metricPct('kdRatio', 1),
      metricPct('damagePerMin', 1),
      metricPct('razed', 1),
    ]),
    makePillar('tempo', 'Map & Tempo', [
      metricPct('villagersEarly', 1),
      metricPct('armyEarly', 1),
      metricPct('gatheredEarly', 1),
      metricPct('feudal', -1),
      metricPct('explored', 1),
      metricPct('relics', 1),
    ]),
    makePillar('control', 'Control & Discipline', [
      metricPct('decisions', 1),
      metricPct('rejectionRate', -1),
      metricPct('unusable', -1),
      metricPct('blockedRate', -1),
      metricPct('variety', 1),
    ]),
    makePillar('efficiency', 'Speed & Value', [
      metricPct('latency', -1),
      metricPct('latencyTax', -1),
      metricPct('throughput', 1),
      metricPct('cost', -1),
    ]),
  ];
}

function classifyArchetype(
  summary: ModelSummary,
  rank: number,
  totalModels: number,
  pillars: RadarPillar[],
  scorecardMap: Map<string, MetricScorecardRow>
): { label: string; tagline: string; tags: string[] } {
  const byKey = new Map(pillars.map((p) => [p.key, p.score]));
  const atk = scorecardMap.get('attacking');
  const def = scorecardMap.get('defending');
  const eco = byKey.get('economy') ?? 50;
  const mil = byKey.get('military') ?? 50;
  const tempo = byKey.get('tempo') ?? 50;
  const eff = byKey.get('efficiency') ?? 50;
  const ctrl = byKey.get('control') ?? 50;
  const latencyTax = scorecardMap.get('latencyTax');

  let label = 'Balanced All-Rounder';
  let tagline = 'Well-rounded across economy, combat, and decision tempo without extreme skews.';

  if (summary.unusableRate !== null && summary.unusableRate > 0.5) {
    label = 'Unresponsive / Token-Starved';
    tagline = 'Most replies failed or were cut off before producing usable orders.';
  } else if (mil >= 72 && eco >= 72) {
    label = 'Macro-Military Powerhouse';
    tagline = 'Combines high resource throughput with sustained army pressure and efficient trades.';
  } else if (mil >= 70 && (atk?.zScore ?? 0) > 0.35) {
    label = 'Relentless Aggressor';
    tagline = 'Applies early and persistent attack pressure, converting military edge into board control.';
  } else if (eco >= 70 && (def?.zScore ?? 0) > 0.25) {
    label = 'Disciplined Eco-Boomer';
    tagline = 'Prioritizes villager scaling, tech upgrades, and clean spending over early skirmishes.';
  } else if (tempo >= 72) {
    label = 'Fast-Tempo Opener';
    tagline = 'Accelerates out of the opening two minutes with quick age-ups and map presence.';
  } else if (eff >= 75 && summary.rating.value >= 1500) {
    label = 'High-Efficiency Striker';
    tagline = 'Delivers strong results with fast reply times and low per-match API cost.';
  } else if ((latencyTax?.zScore ?? 0) > 0.7 && summary.rating.value < 1500) {
    label = 'Latency-Handicapped Thinker';
    tagline = 'Spends heavy wall-clock time thinking, costing game tempo and decision frequency.';
  } else if (mil < 35 && eco >= 55) {
    label = 'Passive Builder';
    tagline = 'Grows economy and infrastructure reliably but under-invests in decisive military force.';
  } else if (eco < 35 && mil >= 55) {
    label = 'Scrappy Skirmisher';
    tagline = 'Fights actively despite a lighter economic base.';
  } else if (ctrl >= 72) {
    label = 'Tactical Adapter';
    tagline = 'Maintains high command discipline, diverse compositions, and frequent order updates.';
  }

  const tags: string[] = [];
  if (rank === 1 && totalModels >= 3) tags.push('#1 Rated');
  else if (rank <= Math.max(2, Math.ceil(totalModels * 0.2))) tags.push('Top Tier');
  if (summary.paretoCost) tags.push('Pareto Cost');
  if (summary.paretoSpeed) tags.push('Pareto Speed');
  if (eco >= 75) tags.push('Macro Leader');
  if (mil >= 75) tags.push('Combat Force');
  if (tempo >= 75) tags.push('Fast Opener');
  if (eff >= 75) tags.push('Fast & Lean');
  if (summary.survivalRate === 1 && summary.matches >= 3) tags.push('Never Eliminated');
  if (summary.winsAboveExpected > 0.8) tags.push('Overperforming');
  if (summary.winsAboveExpected < -0.8) tags.push('Underperforming');

  return { label, tagline, tags: tags.slice(0, 5) };
}

function buildPhases(
  mine: { game: GameRecord; player: PlayerRecord }[],
  allEntries: { game: GameRecord; player: PlayerRecord }[]
): PhaseSnapshot[] {
  const durations = allEntries.map((e) => e.game.durationSec);
  const typicalDur = durations.length ? Math.max(90, median(durations)) : 300;
  const round30 = (s: number) => Math.max(30, Math.round(s / 30) * 30);
  const t1 = round30(typicalDur / 3);
  const t2 = Math.max(t1 + 30, round30((typicalDur * 2) / 3));
  const fmtClock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  const defs: { phase: PhaseSnapshot['phase']; label: string; rangeLabel: string; startSec: number; endSec: number }[] = [
    { phase: 'opening', label: 'Opening', rangeLabel: `0:00 – ${fmtClock(t1)}`, startSec: 0, endSec: t1 },
    { phase: 'midgame', label: 'Midgame', rangeLabel: `${fmtClock(t1)} – ${fmtClock(t2)}`, startSec: t1, endSec: t2 },
    { phase: 'endgame', label: 'Endgame', rangeLabel: `${fmtClock(t2)}+`, startSec: t2, endSec: 7200 },
  ];

  const summarizeWindow = (entries: { game: GameRecord; player: PlayerRecord }[], startSec: number, endSec: number) => {
    const scores: number[] = [];
    const armies: number[] = [];
    const vills: number[] = [];
    const gathered: number[] = [];
    const floats: number[] = [];
    const kills: number[] = [];
    const ages: number[] = [];
    const stanceCounts: Record<Stance, number> = { defend: 0, rally: 0, attack: 0 };
    let stanceTotal = 0;

    for (const { game, player } of entries) {
      const aliveEnd = Math.min(endSec, player.eliminatedSec ?? game.durationSec);
      if (aliveEnd <= startSec) continue;
      const i0 = Math.floor(startSec / SAMPLE_SEC);
      const i1 = Math.min(player.series.score.length - 1, Math.floor(aliveEnd / SAMPLE_SEC));
      if (i1 < i0) continue;
      const slice = (arr: number[]) => arr.slice(i0, i1 + 1);
      if (slice(player.series.score).length === 0) continue;
      scores.push(player.series.score[i1]);
      armies.push(mean(slice(player.series.army)));
      vills.push(mean(slice(player.series.villagers)));
      gathered.push(player.series.gathered[i1] - (player.series.gathered[i0] ?? 0));
      floats.push(mean(slice(player.series.resourcesFloat)));
      kills.push(player.series.kills[i1] - (player.series.kills[i0] ?? 0));
      ages.push(player.series.age[i1]);
      if (player.series.stance.length > 0) {
        for (let idx = i0; idx <= Math.min(i1, player.series.stance.length - 1); idx++) {
          stanceCounts[player.series.stance[idx]]++;
          stanceTotal++;
        }
      }
    }

    const dominantStance: Stance | null = stanceTotal > 0
      ? (Object.entries(stanceCounts).sort((a, b) => b[1] - a[1])[0][0] as Stance)
      : null;

    return {
      n: scores.length,
      score: scores.length ? median(scores) : 0,
      army: armies.length ? median(armies) : 0,
      villagers: vills.length ? median(vills) : 0,
      gathered: gathered.length ? median(gathered) : 0,
      resourcesFloat: floats.length ? median(floats) : 0,
      kills: kills.length ? median(kills) : 0,
      age: ages.length ? mean(ages) : 1,
      dominantStance,
      attackShare: stanceTotal > 0 ? stanceCounts.attack / stanceTotal : null,
    };
  };

  return defs.map((d) => {
    const m = summarizeWindow(mine, d.startSec, d.endSec);
    const f = summarizeWindow(allEntries, d.startSec, d.endSec);
    return {
      phase: d.phase,
      label: d.label,
      rangeLabel: d.rangeLabel,
      n: m.n,
      score: m.score,
      fieldScore: f.score,
      army: m.army,
      fieldArmy: f.army,
      villagers: m.villagers,
      fieldVillagers: f.villagers,
      gathered: m.gathered,
      fieldGathered: f.gathered,
      resourcesFloat: m.resourcesFloat,
      fieldFloat: f.resourcesFloat,
      kills: m.kills,
      fieldKills: f.kills,
      age: m.age,
      fieldAge: f.age,
      dominantStance: m.dominantStance,
      attackShare: m.attackShare,
    };
  });
}

export function buildModelDossier(games: GameRecord[], modelName: string, precomputed?: AnalysisContext): ModelDossier {
  const ctx = precomputed ?? createAnalysisContext(games);
  const rank = ctx.models.findIndex((m) => m.name === modelName) + 1;
  const summary = ctx.models[rank - 1];
  if (!summary) {
    throw new Error(`Model "${modelName}" not found in the selected matches.`);
  }
  const mine = ctx.allEntries.filter((e) => e.player.name === modelName);

  // 1. Full metric scorecard with Mann-Whitney U + Cliff's Delta vs rest of field
  const rawScorecard: Omit<MetricScorecardRow, 'qVsField'>[] = [];
  for (const metric of METRICS) {
    const byModel = ctx.metricByModel.get(metric.key)!;
    const vals = byModel.get(modelName) ?? [];
    if (vals.length === 0) continue;
    const fieldAll = ctx.metricFieldAll.get(metric.key) ?? [];
    const otherVals: number[] = [];
    for (const [k, arr] of byModel) {
      if (k !== modelName) otherVals.push(...arr);
    }
    const rankDir = metric.higherIsBetter === -1 ? -1 : 1;
    const modelMeds = [...byModel.entries()]
      .filter(([, arr]) => arr.length > 0)
      .map(([k, arr]) => ({ name: k, med: median(arr) }))
      .sort((a, b) => (rankDir === -1 ? a.med - b.med : b.med - a.med));
    const myMed = median(vals);
    const fieldMed = fieldAll.length ? median(fieldAll) : myMed;
    const fieldMu = fieldAll.length ? mean(fieldAll) : myMed;
    const fieldSd = fieldAll.length ? sd(fieldAll) : 0;
    const myRank = modelMeds.findIndex((x) => x.name === modelName) + 1;
    const pct = percentileAmong(myMed, modelMeds.map((x) => x.med), rankDir);
    const mw = otherVals.length > 0 ? mannWhitneyU(vals, otherVals) : { u: 0, z: 0, p: 1, cliffsDelta: 0 };

    rawScorecard.push({
      metric,
      n: vals.length,
      median: myMed,
      mean: mean(vals),
      sd: sd(vals),
      iqr: iqr(vals),
      p25: quantile(vals, 0.25),
      p75: quantile(vals, 0.75),
      min: Math.min(...vals),
      max: Math.max(...vals),
      cv: cv(vals),
      fieldMedian: fieldMed,
      fieldMean: fieldMu,
      zScore: fieldSd > 1e-9 ? (myMed - fieldMu) / fieldSd : 0,
      percentile: pct,
      rank: myRank,
      totalRanked: modelMeds.length,
      cliffsDelta: mw.cliffsDelta,
      pVsField: mw.p,
    });
  }
  const qs = falseDiscovery(rawScorecard.map((r) => r.pVsField));
  const scorecard: MetricScorecardRow[] = rawScorecard.map((r, i) => ({ ...r, qVsField: qs[i] }));
  const scorecardMap = new Map(scorecard.map((r) => [r.metric.key, r]));

  // 2. Pillars & Archetype
  const pillars = buildPillars(modelName, ctx, scorecardMap);
  const archetype = classifyArchetype(summary, rank, ctx.models.length, pillars, scorecardMap);

  // 3. Standout strengths, weaknesses, and stylistic signatures
  const toCallout = (r: MetricScorecardRow): TraitCallout => ({
    metric: r.metric,
    label: r.metric.label,
    valueText: r.metric.format(r.median),
    fieldText: r.metric.format(r.fieldMedian),
    rank: r.rank,
    totalRanked: r.totalRanked,
    percentile: r.percentile,
    cliffsDelta: r.cliffsDelta,
    q: r.qVsField,
    direction: r.cliffsDelta >= 0 ? 'higher' : 'lower',
  });

  const strengths = scorecard
    .filter((r) => r.metric.higherIsBetter && r.metric.higherIsBetter * r.cliffsDelta >= 0.22 && r.totalRanked >= 2)
    .sort((a, b) => Math.abs(b.cliffsDelta) * (1 - b.qVsField * 0.5) - Math.abs(a.cliffsDelta) * (1 - a.qVsField * 0.5))
    .slice(0, 6)
    .map(toCallout);

  const weaknesses = scorecard
    .filter((r) => r.metric.higherIsBetter && r.metric.higherIsBetter * r.cliffsDelta <= -0.22 && r.totalRanked >= 2)
    .sort((a, b) => Math.abs(b.cliffsDelta) * (1 - b.qVsField * 0.5) - Math.abs(a.cliffsDelta) * (1 - a.qVsField * 0.5))
    .slice(0, 6)
    .map(toCallout);

  const styleTraits = scorecard
    .filter((r) => r.metric.higherIsBetter === 0 && Math.abs(r.cliffsDelta) >= 0.22 && r.totalRanked >= 2)
    .sort((a, b) => Math.abs(b.cliffsDelta) - Math.abs(a.cliffsDelta))
    .slice(0, 6)
    .map(toCallout);

  // 4. Win vs Loss internal split (what changes in THIS model's wins vs losses?)
  const myWins = mine.filter((e) => e.player.won);
  const myLosses = mine.filter((e) => !e.player.won);
  const winVsLoss: WinLossSplit[] =
    myWins.length > 0 && myLosses.length > 0
      ? METRICS.flatMap((metric) => {
          const wVals = myWins.map((e) => metric.get(e.player, e.game)).filter((v): v is number => v !== null && Number.isFinite(v));
          const lVals = myLosses.map((e) => metric.get(e.player, e.game)).filter((v): v is number => v !== null && Number.isFinite(v));
          if (wVals.length === 0 || lVals.length === 0) return [];
          const wMed = median(wVals);
          const lMed = median(lVals);
          const mw = mannWhitneyU(wVals, lVals);
          return [{
            metric,
            winN: wVals.length,
            lossN: lVals.length,
            winMedian: wMed,
            lossMedian: lMed,
            diff: wMed - lMed,
            cliffsDelta: mw.cliffsDelta,
            p: mw.p,
          }];
        }).sort((a, b) => Math.abs(b.cliffsDelta) - Math.abs(a.cliffsDelta) || a.p - b.p)
      : [];

  // 5. Opponents (direct + projected unplayed)
  const directOpponents: OpponentRecord[] = [];
  const projectedRivals: OpponentRecord[] = [];
  for (const opp of ctx.models) {
    if (opp.name === modelName) continue;
    const h = ctx.h2h.find((x) => (x.a === modelName && x.b === opp.name) || (x.b === modelName && x.a === opp.name));
    const projected1v1 = ctx.pl.winProbPair(modelName, opp.name);
    if (h) {
      const ahead = h.a === modelName ? h.ahead : h.matches - h.ahead;
      const scoreDiffs = games.flatMap((g) => {
        const pA = g.players.find((p) => p.name === modelName);
        const pB = g.players.find((p) => p.name === opp.name);
        return pA && pB ? [pA.score - pB.score] : [];
      });
      directOpponents.push({
        opponent: opp.name,
        metDirectly: true,
        matches: h.matches,
        ahead,
        behind: h.matches - ahead,
        aheadRate: ahead / h.matches,
        p: h.p,
        meanScoreDiff: scoreDiffs.length ? mean(scoreDiffs) : null,
        projected1v1,
        opponentRating: opp.rating.value,
      });
    } else {
      projectedRivals.push({
        opponent: opp.name,
        metDirectly: false,
        matches: 0,
        ahead: 0,
        behind: 0,
        aheadRate: null,
        p: null,
        meanScoreDiff: null,
        projected1v1,
        opponentRating: opp.rating.value,
      });
    }
  }
  directOpponents.sort((a, b) => b.matches - a.matches || b.opponentRating - a.opponentRating);
  projectedRivals.sort((a, b) => b.opponentRating - a.opponentRating);

  // 6. Phase-by-phase breakdown
  const phases = buildPhases(mine, ctx.allEntries);

  // 7. Slot performance
  const slotPerformance = [0, 1, 2].map((slot) => {
    const sMine = mine.filter((e) => e.player.slot === slot);
    const wins = sMine.filter((e) => e.player.won).length;
    return {
      slot,
      matches: sMine.length,
      wins,
      winRate: wilson(wins, sMine.length),
      meanPlace: sMine.length ? mean(sMine.map((e) => e.player.place)) : NaN,
    };
  });

  // 8. Score composition
  const scoreShares = (list: { player: PlayerRecord }[]) => {
    const valid = list.filter((e) => e.player.score > 0);
    if (valid.length === 0) return { military: 0, economy: 0, technology: 0, society: 0 };
    return {
      military: mean(valid.map((e) => e.player.scoreBreakdown.military / e.player.score)),
      economy: mean(valid.map((e) => e.player.scoreBreakdown.economy / e.player.score)),
      technology: mean(valid.map((e) => e.player.scoreBreakdown.technology / e.player.score)),
      society: mean(valid.map((e) => e.player.scoreBreakdown.society / e.player.score)),
    };
  };
  const myComp = scoreShares(mine);
  const fComp = scoreShares(ctx.allEntries);
  const scoreComposition = {
    military: myComp.military,
    economy: myComp.economy,
    technology: myComp.technology,
    society: myComp.society,
    fieldMilitary: fComp.military,
    fieldEconomy: fComp.economy,
    fieldTechnology: fComp.technology,
    fieldSociety: fComp.society,
  };

  // 9. Army composition & top trained units
  const armyComposition = ARMY_CLASSES.map((c) => {
    const mv = mine.flatMap((e) => classShare(e.player, c) ?? []);
    const fv = ctx.allEntries.flatMap((e) => classShare(e.player, c) ?? []);
    return {
      unitClass: c,
      share: mv.length ? mean(mv) : 0,
      fieldShare: fv.length ? mean(fv) : 0,
    };
  });
  const unitCounts = new Map<UnitType, number>();
  let totalMilTrained = 0;
  for (const e of mine) {
    for (const [u, count] of Object.entries(e.player.trained) as [UnitType, number][]) {
      if (UNIT_DEFS[u]?.unitClass === 'civilian') continue;
      unitCounts.set(u, (unitCounts.get(u) ?? 0) + count);
      totalMilTrained += count;
    }
  }
  const topUnits = [...unitCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([unit, count]) => ({
      unit,
      label: UNIT_DEFS[unit]?.name ?? unit,
      avgPerMatch: mine.length ? count / mine.length : 0,
      share: totalMilTrained > 0 ? count / totalMilTrained : 0,
    }));

  // 10. Resource allocation (ordered vs actually gathered)
  const resources: ResourceType[] = ['food', 'wood', 'gold', 'stone'];
  const orderedRes = (list: { game: GameRecord; player: PlayerRecord }[], r: ResourceType) => {
    const vals = list.flatMap(({ game, player }) => {
      if (player.series.gather.length === 0) return [];
      const n = Math.min(player.series.gather.length, Math.ceil((player.eliminatedSec ?? game.durationSec) / SAMPLE_SEC));
      return n > 0 ? [mean(player.series.gather.slice(0, n).map((g) => g[r]))] : [];
    });
    return vals.length ? mean(vals) : 0;
  };
  const gatheredRes = (list: { player: PlayerRecord }[], r: ResourceType) => {
    const vals = list.flatMap(({ player }) => (player.gathered > 0 ? [player.gatheredByResource[r] / player.gathered] : []));
    return vals.length ? mean(vals) : 0;
  };
  const resourceProfile = resources.map((r) => ({
    resource: r,
    orderedShare: orderedRes(mine, r),
    gatheredShare: gatheredRes(mine, r),
    fieldOrderedShare: orderedRes(ctx.allEntries, r),
    fieldGatheredShare: gatheredRes(ctx.allEntries, r),
  }));

  // 11. Stance breakdown
  const stances: Stance[] = ['defend', 'rally', 'attack'];
  const stanceShareFor = (list: { game: GameRecord; player: PlayerRecord }[], st: Stance) => {
    const vals = list.flatMap(({ game, player }) => {
      if (player.series.stance.length === 0) return [];
      const n = Math.min(player.series.stance.length, Math.ceil((player.eliminatedSec ?? game.durationSec) / SAMPLE_SEC));
      return n > 0 ? [mean(player.series.stance.slice(0, n).map((s) => Number(s === st)))] : [];
    });
    return vals.length ? mean(vals) : 0;
  };
  const stanceProfile = stances.map((s) => ({
    stance: s,
    share: stanceShareFor(mine, s),
    fieldShare: stanceShareFor(ctx.allEntries, s),
  }));

  // 12. Top spending priority distribution
  const priorityNames = ['age', 'research', 'build', 'villagers', 'army'];
  const priorityShare = (list: { player: PlayerRecord }[], prio: string) => {
    const total = sum(list.map((e) => sum(Object.values(e.player.priorityCounts))));
    const hits = sum(list.map((e) => e.player.priorityCounts[prio] ?? 0));
    return total > 0 ? hits / total : 0;
  };
  const priorityProfile = priorityNames.map((p) => ({
    priority: p,
    share: priorityShare(mine, p),
    fieldShare: priorityShare(ctx.allEntries, p),
  }));

  // 13. Tech preferences
  const techCounts = new Map<string, number>();
  const fieldTechCounts = new Map<string, number>();
  for (const e of mine) for (const t of e.player.techList) techCounts.set(t, (techCounts.get(t) ?? 0) + 1);
  for (const e of ctx.allEntries) for (const t of e.player.techList) fieldTechCounts.set(t, (fieldTechCounts.get(t) ?? 0) + 1);
  const allTechs = [...new Set([...techCounts.keys(), ...fieldTechCounts.keys()])];
  const techProfile = allTechs
    .map((tech) => ({
      tech,
      label: TECH_DEFS[tech as keyof typeof TECH_DEFS]?.name ?? tech,
      rate: mine.length ? (techCounts.get(tech) ?? 0) / mine.length : 0,
      fieldRate: ctx.allEntries.length ? (fieldTechCounts.get(tech) ?? 0) / ctx.allEntries.length : 0,
    }))
    .sort((a, b) => b.rate - a.rate || b.fieldRate - a.fieldRate);

  // 14. Victory & loss anatomy
  const winReasonMap = new Map<string, number>();
  const lossReasonMap = new Map<string, number>();
  const winMargins: number[] = [];
  const lossMargins: number[] = [];
  const elims: number[] = [];
  for (const { game, player } of mine) {
    const r = game.reason ?? 'unknown';
    const rivalScores = game.players.filter((p) => p !== player).map((p) => p.score);
    const topRival = rivalScores.length ? Math.max(...rivalScores) : 0;
    if (player.won) {
      winReasonMap.set(r, (winReasonMap.get(r) ?? 0) + 1);
      winMargins.push(player.score - topRival);
    } else {
      lossReasonMap.set(r, (lossReasonMap.get(r) ?? 0) + 1);
      lossMargins.push(player.score - topRival);
    }
    if (player.eliminatedSec !== null) elims.push(player.eliminatedSec);
  }
  const victoryAnatomy = {
    winReasons: [...winReasonMap.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    lossReasons: [...lossReasonMap.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    medianWinMargin: winMargins.length ? median(winMargins) : null,
    medianLossMargin: lossMargins.length ? median(lossMargins) : null,
    medianEliminationSec: elims.length ? median(elims) : null,
  };

  // 15. LLM, CoT & Provider profile
  const allReplies = mine.flatMap((e) => e.player.replies);
  const answered = allReplies.filter((r) => r.outcome !== 'service');
  const usable = answered.filter((r) => r.outcome === 'ok');
  const unusable = answered.filter((r) => r.outcome === 'unusable');
  const cutoff = unusable.filter((r) => /tokens/.test(r.problem ?? ''));
  const serviceFailures = allReplies.filter((r) => r.outcome === 'service');
  const retried = allReplies.filter((r) => r.retried);
  const latencies = answered.map((r) => r.latencyMs);
  const cotReplies = answered.filter((r) => r.hasReasoning);
  const totalOutTokens = sum(answered.map((r) => r.outputTokens));
  const totalReasoningTokens = sum(answered.map((r) => r.reasoningTokens));
  const totalLifeSec = sum(mine.map((e) => Math.max(1, e.player.eliminatedSec ?? e.game.durationSec)));
  const totalLatencySec = sum(allReplies.map((r) => r.latencyMs)) / 1000;
  const tpsEligible = answered.filter((r) => r.latencyMs > 0 && r.outputTokens > 0);
  const tpsSec = sum(tpsEligible.map((r) => r.latencyMs)) / 1000;

  const hostNames = [...new Set(answered.map((r) => r.host))];
  const hosts: HostBreakdown[] = hostNames
    .map((host) => {
      const hr = answered.filter((r) => r.host === host);
      return {
        host,
        calls: hr.length,
        medianLatencyMs: bootstrap(hr.map((r) => r.latencyMs), median, 300),
        unusableRate: hr.length ? hr.filter((r) => r.outcome === 'unusable').length / hr.length : 0,
        avgCostUsd: hr.length ? mean(hr.map((r) => r.costUsd)) : 0,
      };
    })
    .sort((a, b) => b.calls - a.calls);

  const llmProfile: LlmProfile = {
    totalCalls: allReplies.length,
    answeredCalls: answered.length,
    usableCalls: usable.length,
    cutoffCalls: cutoff.length,
    otherUnusableCalls: unusable.length - cutoff.length,
    serviceFailures: serviceFailures.length,
    retriedCalls: retried.length,
    usableRate: answered.length ? usable.length / answered.length : null,
    retryRate: allReplies.length ? (serviceFailures.length + retried.length) / allReplies.length : null,
    latencyP10Ms: latencies.length ? quantile(latencies, 0.1) : null,
    latencyMedianMs: latencies.length ? median(latencies) : null,
    latencyP75Ms: latencies.length ? quantile(latencies, 0.75) : null,
    latencyP90Ms: latencies.length ? quantile(latencies, 0.9) : null,
    latencyMaxMs: latencies.length ? Math.max(...latencies) : null,
    latencyTax: allReplies.length && totalLifeSec > 0 ? Math.min(1, totalLatencySec / totalLifeSec) : null,
    throughputTps: tpsSec > 0 ? sum(tpsEligible.map((r) => r.outputTokens)) / tpsSec : null,
    medianInputTokens: answered.length ? median(answered.map((r) => r.inputTokens)) : null,
    medianOutputTokens: answered.length ? median(answered.map((r) => r.outputTokens)) : null,
    medianReasoningTokens: answered.length ? median(answered.map((r) => r.reasoningTokens)) : null,
    reasoningShare: totalOutTokens > 0 ? totalReasoningTokens / totalOutTokens : null,
    cotCoverage: answered.length ? cotReplies.length / answered.length : null,
    medianCotWords: cotReplies.length ? median(cotReplies.map((r) => r.reasoningWords)) : null,
    totalCostUsd: summary.cost,
    costPerMatch: summary.costPerMatch,
    costPerWin: summary.costPerWin,
    hosts,
  };

  // 16. Playstyle neighbors (cosine similarity on standardized style vectors)
  const myVec = ctx.styleVectors.get(modelName) ?? [];
  const otherSims = ctx.models
    .filter((m) => m.name !== modelName)
    .map((m) => ({
      name: m.name,
      similarity: cosineSimilarity(myVec, ctx.styleVectors.get(m.name) ?? []),
      rating: m.rating.value,
      sharedStyle: '',
    }))
    .sort((a, b) => b.similarity - a.similarity);

  const labelSharedStyle = (otherName: string) => {
    const candidates = METRICS.filter((m) => m.style).flatMap((m) => {
      const a = ctx.metricByModel.get(m.key)?.get(modelName);
      const b = ctx.metricByModel.get(m.key)?.get(otherName);
      const all = ctx.metricFieldAll.get(m.key) ?? [];
      if (!a?.length || !b?.length || all.length < 2) return [];
      const mu = mean(all);
      const s = sd(all) || 1;
      const za = (median(a) - mu) / s;
      const zb = (median(b) - mu) / s;
      return [{ label: m.label, prod: za * zb }];
    });
    candidates.sort((x, y) => y.prod - x.prod);
    return candidates[0]?.prod > 0.2 ? `Both distinct on ${candidates[0].label.toLowerCase()}` : 'Similar overall metric balance';
  };

  const similar = otherSims.slice(0, 3).map((x) => ({ ...x, sharedStyle: labelSharedStyle(x.name) }));
  const contrasting = [...otherSims].reverse().slice(0, 3).map((x) => ({ ...x, sharedStyle: 'Opposite tactical & macro skew' }));

  // 17. Match history
  const matchHistory: ModelMatchRow[] = mine
    .map(({ game, player }) => {
      const rivals = game.players.filter((p) => p !== player);
      const topRival = rivals.length ? Math.max(...rivals.map((p) => p.score)) : 0;
      const ans = player.replies.filter((r) => r.outcome !== 'service');
      return {
        file: game.file,
        savedAt: game.savedAt,
        seed: game.seed,
        slot: player.slot,
        place: player.place,
        won: player.won,
        eliminatedSec: player.eliminatedSec,
        score: player.score,
        scoreMargin: player.score - topRival,
        durationSec: game.durationSec,
        reason: game.reason,
        opponents: rivals.map((p) => p.name),
        medianLatencyMs: ans.length ? median(ans.map((r) => r.latencyMs)) : null,
        costUsd: sum(player.replies.map((r) => r.costUsd)),
        kills: player.kills,
        losses: player.losses,
      };
    })
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));

  return {
    name: modelName,
    rank,
    totalModels: ctx.models.length,
    summary,
    archetype,
    pillars,
    standoutTraits: { strengths, weaknesses, styleTraits },
    winVsLoss,
    scorecard,
    opponents: directOpponents,
    projectedRivals,
    phases,
    slotPerformance,
    scoreComposition,
    armyComposition,
    topUnits,
    resourceProfile,
    stanceProfile,
    priorityProfile,
    techProfile,
    victoryAnatomy,
    llmProfile,
    neighbors: { similar, contrasting },
    matchHistory,
  };
}

/** Build dossiers for every model in the dataset using shared precomputation. */
export function buildAllDossiers(games: GameRecord[], precomputedModels?: ModelSummary[]): ModelDossier[] {
  const ctx = createAnalysisContext(games, precomputedModels);
  return ctx.models.map((m) => buildModelDossier(games, m.name, ctx));
}

/** Comprehensive statistical comparison between any two models (paired on shared matches + unpaired across all matches). */
export function compareModels(games: GameRecord[], modelA: string, modelB: string, precomputed?: AnalysisContext): ModelComparison {
  const ctx = precomputed ?? createAnalysisContext(games);
  const a = buildModelDossier(games, modelA, ctx);
  const b = buildModelDossier(games, modelB, ctx);

  const sharedGames = games.filter(
    (g) => g.players.some((p) => p.name === modelA) && g.players.some((p) => p.name === modelB)
  );
  let aAhead = 0;
  let bAhead = 0;
  const sharedScoreDiffs: number[] = [];
  for (const g of sharedGames) {
    const pA = g.players.find((p) => p.name === modelA)!;
    const pB = g.players.find((p) => p.name === modelB)!;
    if (pA.place < pB.place) aAhead++;
    else if (pB.place < pA.place) bAhead++;
    sharedScoreDiffs.push(pA.score - pB.score);
  }
  const h2hP = sharedGames.length > 0 ? binomialTest(aAhead, sharedGames.length, 0.5) : null;
  const projectedAOverB = ctx.pl.winProbPair(modelA, modelB);
  const sA = ctx.pl.strengths.get(modelA) ?? 1;
  const sB = ctx.pl.strengths.get(modelB) ?? 1;
  const sTot = sA + sB + 1;

  const rawMetrics: Omit<ModelComparisonMetric, 'qUnpaired'>[] = [];
  for (const metric of METRICS) {
    const aVals = ctx.metricByModel.get(metric.key)?.get(modelA) ?? [];
    const bVals = ctx.metricByModel.get(metric.key)?.get(modelB) ?? [];
    if (aVals.length === 0 || bVals.length === 0) continue;
    const aMed = median(aVals);
    const bMed = median(bVals);
    const mw = mannWhitneyU(aVals, bVals);

    const pairedDiffs = sharedGames.flatMap((g) => {
      const pA = g.players.find((p) => p.name === modelA)!;
      const pB = g.players.find((p) => p.name === modelB)!;
      const vA = metric.get(pA, g);
      const vB = metric.get(pB, g);
      return vA !== null && vB !== null && Number.isFinite(vA) && Number.isFinite(vB) ? [vA - vB] : [];
    });

    rawMetrics.push({
      metric,
      aMedian: aMed,
      bMedian: bMed,
      diff: aMed - bMed,
      cliffsDelta: mw.cliffsDelta,
      pUnpaired: mw.p,
      pairedN: pairedDiffs.length,
      pairedDiff: pairedDiffs.length >= 2 ? bootstrap(pairedDiffs, mean, 500) : null,
      pairedEffect: pairedDiffs.length >= 2 ? rankBiserial(pairedDiffs) : null,
      pPaired: pairedDiffs.length >= 2 ? signFlipTest(pairedDiffs) : null,
    });
  }

  const qs = falseDiscovery(rawMetrics.map((m) => m.pUnpaired));
  const metrics = rawMetrics
    .map((m, i) => ({ ...m, qUnpaired: qs[i] }))
    .sort((x, y) => Math.abs(y.cliffsDelta) - Math.abs(x.cliffsDelta) || x.pUnpaired - y.pUnpaired);

  return {
    a,
    b,
    sharedMatches: sharedGames.length,
    aAhead,
    bAhead,
    h2hP,
    meanScoreDiffShared: sharedScoreDiffs.length ? mean(sharedScoreDiffs) : null,
    projectedAOverB,
    projected3Way: { a: sA / sTot, b: sB / sTot, avgThird: 1 / sTot },
    metrics,
    sharedFiles: sharedGames.map((g) => g.file),
  };
}

/** Suppress unused import lint when needed */
export const _internal = { modelNames, metricValues, armyTotal, holm, cliffsDelta };
