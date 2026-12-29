import { createRng } from '../engine/rng';
import { GameRecord, PlayerRecord, SAMPLE_SEC } from './extract';
import { Metric, METRICS } from './metrics';
import {
  binomialTest,
  bootstrap,
  correlation,
  falseDiscovery,
  holm,
  Interval,
  iqr,
  kruskalWallis,
  logRank,
  mean,
  median,
  paretoFrontier,
  Pca,
  pca,
  permutationTest,
  plackettLuce,
  plackettLuceFull,
  quantile,
  rankBiserial,
  ranks,
  sd,
  signFlipTest,
  sum,
  varianceExplained,
  wilson,
  WinnerModel,
  winnerModel,
} from './stats';

export interface Entry {
  game: GameRecord;
  player: PlayerRecord;
}

export interface ModelSummary {
  name: string;
  matches: number;
  wins: number;
  places: [number, number, number];
  eliminated: number;
  survivalRate: number;
  winRate: Interval;
  /** Chance of a win count this unusual if every player were equally good */
  pVersusChance: number;
  rating: Interval;
  meanPlace: number;
  /** Expected wins from Plackett-Luce given the actual opponents played */
  expectedWins: number;
  /** Wins minus expected wins */
  winsAboveExpected: number;
  /** Mean Plackett-Luce rating of opponents faced (Strength of Schedule) */
  strengthOfSchedule: number;
  /** Plackett-Luce implied win probability against two average (1500) rivals */
  impliedWinVsAvg: number;
  meanScore: number;
  medianScore: number;
  scoreSd: number;
  scoreIqr: number;
  cost: number;
  costPerMatch: number;
  costPerWin: number | null;
  medianLatencyMs: number | null;
  unusableRate: number | null;
  /** On the efficient frontier for Rating vs Cost/match */
  paretoCost: boolean;
  /** On the efficient frontier for Rating vs Median latency */
  paretoSpeed: boolean;
}

export interface HeadToHead {
  a: string;
  b: string;
  /** Matches in which a finished ahead of b */
  ahead: number;
  matches: number;
  p: number;
}

export interface MetricStats {
  metric: Metric;
  /** Chance of model differences this large if models were interchangeable, corrected for testing many metrics */
  q: number;
  /** Kruskal-Wallis omnibus p-value across all models (BH-FDR corrected) */
  kwQ: number;
  medians: Map<string, number>;
  /** Link with finishing well, -1 to 1, comparing players of the same match */
  link: number;
  linkQ: number;
  /** The same link after removing each model's own average; null when no model's placing varies */
  ownLink: number | null;
  ownQ: number;
  /** Shares of variation; map and position are measured on what the model leaves unexplained */
  byModel: number;
  byMap: number;
  bySlot: number;
}

export interface PairTest {
  a: string;
  b: string;
  n: number;
  difference: Interval;
  effect: number;
  p: number;
}

export interface TournamentDiagnostics {
  matches: number;
  uniqueModels: number;
  connectedComponents: number;
  isConnected: boolean;
  anchorModel: { name: string; matches: number } | null;
  plackettLuceBrier: number;
  plackettLuceLogLoss: number;
  totalCalls: number;
  cotCapturedCalls: number;
  cotCoverage: number;
  totalCostUsd: number;
  medianDurationSec: number;
}

/** All of a player's entries in finished, reproducible matches */
export const entriesOf = (games: GameRecord[]): Entry[] => games.flatMap((game) => game.players.map((player) => ({ game, player })));

export function metricValues(games: GameRecord[], metric: Metric): (Entry & { value: number })[] {
  return entriesOf(games).flatMap((e) => {
    const value = metric.get(e.player, e.game);
    return value === null || !Number.isFinite(value) ? [] : [{ ...e, value }];
  });
}

export function modelNames(games: GameRecord[]): string[] {
  return [...new Set(entriesOf(games).map((e) => e.player.name))];
}

const finishingOrder = (g: GameRecord) => [...g.players].sort((a, b) => a.place - b.place).map((p) => p.name);

export function summarize(games: GameRecord[]): ModelSummary[] {
  const names = modelNames(games);
  const all = entriesOf(games);
  const orders = games.map(finishingOrder);
  // One set of resampled matches serves every model
  const rng = createRng(5).next;
  const draws =
    orders.length < 2 ? [] : Array.from({ length: 400 }, () => plackettLuce(orders.map(() => orders[Math.floor(rng() * orders.length)]), names));
  const pl = plackettLuceFull(orders, names);
  const ratings = names.map((n): Interval => {
    const d = draws.map((m) => m.get(n)!);
    return { value: pl.ratings.get(n)!, low: quantile(d, 0.025), high: quantile(d, 0.975) };
  });

  const raw = names.map((name, i) => {
    const mine = all.filter((e) => e.player.name === name);
    const wins = mine.filter((e) => e.player.won).length;
    const places: [number, number, number] = [
      mine.filter((e) => e.player.place === 1).length,
      mine.filter((e) => e.player.place === 2).length,
      mine.filter((e) => e.player.place === 3).length,
    ];
    const eliminated = mine.filter((e) => e.player.eliminatedSec !== null).length;
    const expectedWins = sum(
      mine.map((e) => {
        const players = e.game.players.map((p) => p.name);
        const probs = pl.winProbsMatch(players);
        const idx = e.game.players.indexOf(e.player);
        return probs[idx] ?? 1 / 3;
      })
    );
    const oppRatings = mine.flatMap((e) =>
      e.game.players.filter((p) => p !== e.player).map((p) => pl.ratings.get(p.name) ?? 1500)
    );
    const scores = mine.map((e) => e.player.score);
    const replies = mine.flatMap((e) => e.player.replies);
    const answered = replies.filter((r) => r.outcome !== 'service');
    const cost = sum(replies.map((r) => r.costUsd));
    return {
      name,
      matches: mine.length,
      wins,
      places,
      eliminated,
      survivalRate: mine.length ? 1 - eliminated / mine.length : 1,
      winRate: wilson(wins, mine.length),
      pVersusChance: binomialTest(wins, mine.length, 1 / 3),
      rating: ratings[i],
      meanPlace: mean(mine.map((e) => e.player.place)),
      expectedWins,
      winsAboveExpected: wins - expectedWins,
      strengthOfSchedule: oppRatings.length ? mean(oppRatings) : 1500,
      impliedWinVsAvg: pl.winProbVsAvgField(name),
      meanScore: mean(scores),
      medianScore: median(scores),
      scoreSd: sd(scores),
      scoreIqr: iqr(scores),
      cost,
      costPerMatch: mine.length ? cost / mine.length : 0,
      costPerWin: wins > 0 && cost > 0 ? cost / wins : null,
      medianLatencyMs: answered.length > 0 ? median(answered.map((r) => r.latencyMs)) : null,
      unusableRate: answered.length > 0 ? answered.filter((r) => r.outcome === 'unusable').length / answered.length : null,
      paretoCost: false,
      paretoSpeed: false,
    };
  });

  const costFront = paretoFrontier(
    raw.filter((m) => m.costPerMatch > 0).map((m) => ({ id: m.name, x: m.costPerMatch, y: m.rating.value }))
  );
  const speedFront = paretoFrontier(
    raw.filter((m) => m.medianLatencyMs !== null).map((m) => ({ id: m.name, x: m.medianLatencyMs!, y: m.rating.value }))
  );

  return raw
    .map((m) => ({
      ...m,
      paretoCost: costFront.has(m.name),
      paretoSpeed: speedFront.has(m.name),
    }))
    .sort((a, b) => b.rating.value - a.rating.value);
}

/** Check graph connectivity and overall calibration of the tournament dataset */
export function tournamentDiagnostics(games: GameRecord[], models: ModelSummary[]): TournamentDiagnostics {
  const names = models.map((m) => m.name);
  const adj = new Map<string, Set<string>>(names.map((n) => [n, new Set()]));
  for (const g of games) {
    for (const a of g.players) {
      for (const b of g.players) {
        if (a.name !== b.name) adj.get(a.name)?.add(b.name);
      }
    }
  }
  const visited = new Set<string>();
  let components = 0;
  for (const n of names) {
    if (visited.has(n)) continue;
    components++;
    const stack = [n];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (visited.has(cur)) continue;
      visited.add(cur);
      for (const nxt of adj.get(cur) ?? []) {
        if (!visited.has(nxt)) stack.push(nxt);
      }
    }
  }
  const orders = games.map(finishingOrder);
  const pl = plackettLuceFull(orders, names);
  const allReplies = entriesOf(games).flatMap((e) => e.player.replies);
  const cotCapturedCalls = allReplies.filter((r) => r.hasReasoning).length;
  const sortedByMatches = [...models].sort((a, b) => b.matches - a.matches);
  const topAnchor = sortedByMatches[0] && sortedByMatches[0].matches >= Math.max(3, games.length * 0.5)
    ? { name: sortedByMatches[0].name, matches: sortedByMatches[0].matches }
    : null;
  return {
    matches: games.length,
    uniqueModels: names.length,
    connectedComponents: components,
    isConnected: components <= 1,
    anchorModel: topAnchor,
    plackettLuceBrier: pl.brierScore,
    plackettLuceLogLoss: pl.logLoss,
    totalCalls: allReplies.length,
    cotCapturedCalls,
    cotCoverage: allReplies.length ? cotCapturedCalls / allReplies.length : 0,
    totalCostUsd: sum(allReplies.map((r) => r.costUsd)),
    medianDurationSec: games.length ? median(games.map((g) => g.durationSec)) : 0,
  };
}

/** Every pair of different players that met, with a two-sided sign test corrected for the number of pairs */
export function headToHead(games: GameRecord[]): HeadToHead[] {
  const names = modelNames(games);
  const out: HeadToHead[] = [];
  names.forEach((a, i) =>
    names.slice(i + 1).forEach((b) => {
      const met = games.flatMap((g) =>
        g.players.filter((p) => p.name === a).flatMap((p) => g.players.filter((q) => q.name === b).map((q) => p.place < q.place))
      );
      if (met.length > 0) out.push({ a, b, ahead: met.filter(Boolean).length, matches: met.length, p: binomialTest(met.filter(Boolean).length, met.length, 0.5) });
    })
  );
  const p = holm(out.map((h) => h.p));
  return out.map((h, i) => ({ ...h, p: p[i] }));
}

const groupMeans = (v: number[], groups: string[]) => {
  const totals = new Map<string, [number, number]>();
  groups.forEach((g, i) => {
    const t = totals.get(g) ?? [0, 0];
    totals.set(g, [t[0] + v[i], t[1] + 1]);
  });
  return new Map([...totals].map(([g, [s, n]]) => [g, s / n]));
};
const centre = (v: number[], groups: string[]) => {
  const m = groupMeans(v, groups);
  return v.map((x, i) => x - m.get(groups[i])!);
};

/** Models that almost never gave a usable order, so their results do not reflect their play */
export function silentModels(games: GameRecord[]): Set<string> {
  return new Set(
    modelNames(games).filter((name) => {
      const r = entriesOf(games).filter((e) => e.player.name === name).flatMap((e) => e.player.replies.filter((x) => x.outcome !== 'service'));
      return r.length >= 5 && r.filter((x) => x.outcome === 'unusable').length / r.length > 0.9;
    })
  );
}

/** How attack time is split: attacker -> victim -> game seconds */
export function attackTargets(games: GameRecord[]): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const g of games) {
    for (const p of g.players) {
      for (const t of p.series.target) {
        if (t === null) continue;
        const row = out.get(p.name) ?? new Map<string, number>();
        const victim = g.players[t].name;
        out.set(p.name, row.set(victim, (row.get(victim) ?? 0) + SAMPLE_SEC));
      }
    }
  }
  return out;
}

/** How each metric differs between models and goes with finishing well, among players not left out */
export function metricStats(games: GameRecord[], leaveOut: Set<string> = new Set()): MetricStats[] {
  const rows = METRICS.flatMap((metric) => {
    const data = metricValues(games, metric).filter((d) => !leaveOut.has(d.player.name));
    if (data.length < 6) return [];
    const values = data.map((d) => d.value);
    if (Math.max(...values) - Math.min(...values) < 1e-9) return [];
    const files = data.map((d) => d.game.file);
    const names = data.map((d) => d.player.name);
    const r = ranks(values);
    const uniqueNames = [...new Set(names)];
    const several = uniqueNames.length > 1;

    const spread = (v: number[]) => sum([...groupMeans(v, names)].map(([n, m]) => names.filter((x) => x === n).length * m * m));
    const inMatch = centre(r, files);
    const goodness = data.map((d) => -d.player.place);
    const goodInMatch = centre(goodness, files);
    const own = centre(r, names);
    const goodOwn = centre(goodness, names);
    const link = correlation(inMatch, goodInMatch);
    const ownVaries = goodOwn.some((v) => Math.abs(v) > 1e-9) && own.some((v) => Math.abs(v) > 1e-9);
    const byModel = varianceExplained(values, names);
    const rest = centre(values, names);
    const kw = several
      ? kruskalWallis(uniqueNames.map((n) => values.filter((_, i) => names[i] === n)))
      : { h: 0, df: 0, p: 1, etaSquared: 0 };
    return [
      {
        metric,
        q: several ? permutationTest(inMatch, files, spread, 1000) : 1,
        kwQ: kw.p,
        medians: new Map(uniqueNames.map((n) => [n, median(values.filter((_, i) => names[i] === n))])),
        link,
        linkQ: permutationTest(goodInMatch, files, (v) => Math.abs(correlation(inMatch, v)), 1000),
        ownLink: ownVaries ? correlation(own, goodOwn) : null,
        ownQ: ownVaries ? permutationTest(goodOwn, names, (v) => Math.abs(correlation(own, v)), 1000) : 1,
        byModel,
        byMap: (1 - byModel) * varianceExplained(rest, data.map((d) => d.game.seed)),
        bySlot: (1 - byModel) * varianceExplained(rest, data.map((d) => d.player.slot)),
      },
    ];
  });
  const q = falseDiscovery(rows.map((r) => r.q));
  const kwQ = falseDiscovery(rows.map((r) => r.kwQ));
  const linkQ = falseDiscovery(rows.map((r) => r.linkQ));
  const ownQ = falseDiscovery(rows.map((r) => r.ownQ));
  return rows.map((r, i) => ({ ...r, q: q[i], kwQ: kwQ[i], linkQ: linkQ[i], ownQ: ownQ[i] }));
}

/** Compare each pair of models on one metric, within the matches they both played */
export function pairTests(games: GameRecord[], metric: Metric, names: string[]): PairTest[] {
  const data = metricValues(games, metric);
  const tests: PairTest[] = [];
  names.forEach((a, i) =>
    names.slice(i + 1).forEach((b) => {
      const diffs = games.flatMap((g) => {
        const of = (n: string) => data.filter((d) => d.game === g && d.player.name === n).map((d) => d.value);
        return of(a).length && of(b).length ? [mean(of(a)) - mean(of(b))] : [];
      });
      if (diffs.length >= 2) {
        tests.push({ a, b, n: diffs.length, difference: bootstrap(diffs, mean), effect: rankBiserial(diffs), p: signFlipTest(diffs) });
      }
    })
  );
  const p = holm(tests.map((t) => t.p));
  return tests.map((t, i) => ({ ...t, p: p[i] }));
}

export interface PositionStats {
  slots: { slot: number; wins: number; matches: number; rate: Interval }[];
  p: number;
}

/** Whether a starting position wins more than its share, whoever plays it */
export function positionStats(games: GameRecord[]): PositionStats {
  const all = entriesOf(games);
  const spread = (won: number[]) => {
    const m = groupMeans(won, all.map((e) => String(e.player.slot)));
    return sum([...m.values()].map((v) => (v - 1 / 3) ** 2));
  };
  return {
    slots: [0, 1, 2].map((slot) => {
      const mine = all.filter((e) => e.player.slot === slot);
      const wins = mine.filter((e) => e.player.won).length;
      return { slot, wins, matches: mine.length, rate: wilson(wins, mine.length) };
    }),
    p: permutationTest(all.map((e) => Number(e.player.won)), all.map((e) => e.game.file), spread),
  };
}

export type LeadKey = 'score' | 'army' | 'villagers' | 'gathered';

/** How often the player leading at each stage of the match goes on to win */
export function leadCurve(games: GameRecord[], key: LeadKey): { stage: number; rate: Interval; n: number }[] {
  return Array.from({ length: 19 }, (_, i) => (i + 1) * 0.05).map((stage) => {
    const calls = games.flatMap((g) => {
      const v = g.players.map((p) => p.series[key][Math.floor((p.series[key].length - 1) * stage)]);
      const best = Math.max(...v);
      // A tie has no leader
      return v.filter((x) => x === best).length === 1 ? [g.players[v.indexOf(best)].won] : [];
    });
    return { stage, rate: wilson(calls.filter(Boolean).length, calls.length), n: calls.length };
  });
}

export function survivalTest(games: GameRecord[]): number {
  const all = entriesOf(games);
  const names = all.map((e) => e.player.name);
  const data = all.map((e) => ({ time: e.player.eliminatedSec ?? e.game.durationSec, event: e.player.eliminatedSec !== null }));
  return permutationTest(names, all.map((e) => e.game.file), (n) => logRank(data, n), 500);
}

export interface StyleMap extends Pca {
  entries: Entry[];
  metrics: Metric[];
}

/** Places every player of every match by style of play, ignoring who won */
export function styleMap(games: GameRecord[]): StyleMap | null {
  const all = entriesOf(games).filter((e) => e.player.kind !== 'bot');
  const metrics = METRICS.filter((m) => m.style && all.some((e) => m.get(e.player, e.game) !== null));
  const columns = metrics.map((m) => {
    const v = all.map((e) => m.get(e.player, e.game));
    // A missing value sits in the middle, where it pulls in no direction
    const middle = median(v.filter((x): x is number => x !== null));
    return v.map((x) => x ?? middle);
  });
  const keep = columns.map((c) => new Set(c).size > 1);
  const result = pca(all.map((_, i) => columns.filter((__, j) => keep[j]).map((c) => c[i])));
  return result && { ...result, entries: all, metrics: metrics.filter((_, j) => keep[j]) };
}

export interface Prediction extends WinnerModel {
  metrics: Metric[];
  matches: number;
  /** Accuracy of always naming the strongest model of the other matches */
  favourite: number;
}

/** Predict winners from chosen metrics alone, without knowing which model is which */
export function predictWinner(games: GameRecord[], metrics: Metric[]): Prediction | null {
  const usable = games.filter((g) => g.winnerSlot !== null && g.players.every((p) => metrics.every((m) => m.get(p, g) !== null)));
  const fit = winnerModel(usable.map((g) => ({ features: g.players.map((p) => metrics.map((m) => m.get(p, g)!)), winner: g.winnerSlot! })));
  if (!fit) return null;
  const favourite = mean(
    usable.map((g) => {
      const others = usable.filter((o) => o !== g);
      const rate = (name: string) => {
        const mine = others.flatMap((o) => o.players.filter((p) => p.name === name));
        return mine.length ? mine.filter((p) => p.won).length / mine.length : 0;
      };
      const rates = g.players.map((p) => rate(p.name));
      const best = Math.max(...rates);
      const top = g.players.filter((_, i) => rates[i] === best);
      return top.filter((p) => p.won).length / top.length;
    })
  );
  return { ...fit, metrics, matches: usable.length, favourite };
}
