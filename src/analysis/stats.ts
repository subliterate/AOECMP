/** Small-sample statistics. Randomised methods use a fixed seed, so the page shows the same numbers each time. */
import { createRng } from '../engine/rng';

export interface Interval {
  value: number;
  low: number;
  high: number;
}

export const sum = (x: number[]) => x.reduce((a, b) => a + b, 0);
export const mean = (x: number[]) => (x.length ? sum(x) / x.length : NaN);

export function sd(x: number[]): number {
  if (x.length < 2) return 0;
  const m = mean(x);
  return Math.sqrt(sum(x.map((v) => (v - m) ** 2)) / (x.length - 1));
}

export function quantile(x: number[], q: number): number {
  if (x.length === 0) return NaN;
  const s = [...x].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (pos - lo);
}
export const median = (x: number[]) => quantile(x, 0.5);

/** Ranks from 1, ties sharing their average rank */
export function ranks(x: number[]): number[] {
  const order = x.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(x.length);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j < order.length && order[j][0] === order[i][0]) j++;
    for (let k = i; k < j; k++) out[order[k][1]] = (i + j + 1) / 2;
    i = j;
  }
  return out;
}

export function correlation(x: number[], y: number[]): number {
  const mx = mean(x);
  const my = mean(y);
  let xy = 0;
  let xx = 0;
  let yy = 0;
  for (let i = 0; i < x.length; i++) {
    xy += (x[i] - mx) * (y[i] - my);
    xx += (x[i] - mx) ** 2;
    yy += (y[i] - my) ** 2;
  }
  return xx > 1e-12 && yy > 1e-12 ? xy / Math.sqrt(xx * yy) : 0;
}

/** 95% Wilson interval for a proportion; stays sensible at 0% and 100% */
export function wilson(successes: number, n: number, z = 1.96): Interval {
  if (n === 0) return { value: NaN, low: 0, high: 1 };
  const p = successes / n;
  const centre = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z / (1 + (z * z) / n)) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { value: p, low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/** Two-sided exact binomial test: chance of a result at least as unlikely as this one */
export function binomialTest(successes: number, n: number, p0: number): number {
  const pmf: number[] = [];
  let logC = 0;
  for (let k = 0; k <= n; k++) {
    if (k > 0) logC += Math.log((n - k + 1) / k);
    pmf.push(Math.exp(logC + k * Math.log(p0) + (n - k) * Math.log(1 - p0)));
  }
  return Math.min(1, sum(pmf.filter((v) => v <= pmf[successes] * (1 + 1e-9))));
}

/** 95% bootstrap interval of a statistic over resampled items */
export function bootstrap<T>(items: T[], stat: (sample: T[]) => number, rounds = 1000, seed = 1): Interval {
  const value = stat(items);
  if (items.length < 2) return { value, low: NaN, high: NaN };
  const rng = createRng(seed).next;
  const draws: number[] = [];
  for (let r = 0; r < rounds; r++) {
    const v = stat(items.map(() => items[Math.floor(rng() * items.length)]));
    if (Number.isFinite(v)) draws.push(v);
  }
  return { value, low: quantile(draws, 0.025), high: quantile(draws, 0.975) };
}

/**
 * Paired permutation test: if two models were interchangeable, each match's difference would be as
 * likely to have the opposite sign. Exact up to 13 pairs.
 */
export function signFlipTest(diffs: number[], rounds = 5000, seed = 2): number {
  const d = diffs.filter((v) => v !== 0);
  if (d.length === 0) return 1;
  const observed = Math.abs(sum(d)) - 1e-9;
  if (d.length <= 13) {
    const total = 2 ** d.length;
    let hits = 0;
    for (let mask = 0; mask < total; mask++) {
      let s = 0;
      for (let i = 0; i < d.length; i++) s += mask & (1 << i) ? -d[i] : d[i];
      if (Math.abs(s) >= observed) hits++;
    }
    return hits / total;
  }
  const rng = createRng(seed).next;
  let hits = 1;
  for (let r = 0; r < rounds; r++) {
    let s = 0;
    for (const v of d) s += rng() < 0.5 ? -v : v;
    if (Math.abs(s) >= observed) hits++;
  }
  return hits / (rounds + 1);
}

/** Matched-pairs rank-biserial effect size, from -1 (always lower) to 1 (always higher) */
export function rankBiserial(diffs: number[]): number {
  const d = diffs.filter((v) => v !== 0);
  if (d.length === 0) return 0;
  const r = ranks(d.map(Math.abs));
  return sum(d.map((v, i) => Math.sign(v) * r[i])) / sum(r);
}

export function shuffle<T>(x: T[], rng: () => number): T[] {
  const out = [...x];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Shuffle `values` inside each group and count how often the statistic reaches the observed one. */
export function permutationTest<T>(values: T[], groups: (string | number)[], stat: (v: T[]) => number, rounds = 2000, seed = 3): number {
  const observed = stat(values);
  if (!Number.isFinite(observed)) return 1;
  const rng = createRng(seed).next;
  const members = new Map<string | number, number[]>();
  groups.forEach((g, i) => members.set(g, [...(members.get(g) ?? []), i]));
  let hits = 1;
  const current = [...values];
  for (let r = 0; r < rounds; r++) {
    for (const idx of members.values()) {
      const mixed = shuffle(idx, rng);
      idx.forEach((to, k) => (current[to] = values[mixed[k]]));
    }
    if (stat(current) >= observed - 1e-9) hits++;
  }
  return hits / (rounds + 1);
}

/** Holm: controls the chance of any false alarm among a few comparisons */
export function holm(p: number[]): number[] {
  const order = p.map((_, i) => i).sort((a, b) => p[a] - p[b]);
  const out = new Array<number>(p.length);
  let running = 0;
  order.forEach((i, k) => {
    running = Math.max(running, Math.min(1, p[i] * (p.length - k)));
    out[i] = running;
  });
  return out;
}

/** Benjamini-Hochberg: controls the share of false alarms among many comparisons */
export function falseDiscovery(p: number[]): number[] {
  const order = p.map((_, i) => i).sort((a, b) => p[b] - p[a]);
  const out = new Array<number>(p.length);
  let running = 1;
  order.forEach((i, k) => {
    running = Math.min(running, (p[i] * p.length) / (p.length - k));
    out[i] = running;
  });
  return out;
}

/**
 * Plackett-Luce strengths from finishing orders (best first), on an Elo-like scale averaging 1500.
 * Every model also gets half a win and half a loss against an average rival, which keeps unbeaten
 * and winless models finite.
 */
export function plackettLuce(orders: string[][], names: string[]): Map<string, number> {
  let s = new Map(names.map((n) => [n, 1]));
  for (let iter = 0; iter < 200; iter++) {
    const wins = new Map(names.map((n) => [n, 0.5]));
    const weight = new Map(names.map((n) => [n, 1 / (s.get(n)! + 1)]));
    for (const order of orders) {
      for (let k = 0; k < order.length - 1; k++) {
        const rest = order.slice(k);
        const total = sum(rest.map((n) => s.get(n)!));
        wins.set(order[k], wins.get(order[k])! + 1);
        for (const n of rest) weight.set(n, weight.get(n)! + 1 / total);
      }
    }
    const next = new Map(names.map((n) => [n, wins.get(n)! / weight.get(n)!]));
    const moved = Math.max(...names.map((n) => Math.abs(Math.log(next.get(n)! / s.get(n)!))));
    s = next;
    if (moved < 1e-5) break;
  }
  const logs = names.map((n) => 400 * Math.log10(s.get(n)!));
  const centre = mean(logs);
  return new Map(names.map((n, i) => [n, 1500 + logs[i] - centre]));
}

export interface SurvivalPoint {
  time: number;
  survival: number;
  atRisk: number;
}

/** Kaplan-Meier curve; `event` false means the match ended first */
export function kaplanMeier(data: { time: number; event: boolean }[]): SurvivalPoint[] {
  const out: SurvivalPoint[] = [{ time: 0, survival: 1, atRisk: data.length }];
  let s = 1;
  for (const t of [...new Set(data.filter((d) => d.event).map((d) => d.time))].sort((a, b) => a - b)) {
    const atRisk = data.filter((d) => d.time >= t).length;
    s *= 1 - data.filter((d) => d.event && d.time === t).length / atRisk;
    out.push({ time: t, survival: s, atRisk });
  }
  return out;
}

/** Log-rank style distance between survival curves: observed minus expected eliminations per group */
export function logRank(data: { time: number; event: boolean }[], groups: string[]): number {
  const names = [...new Set(groups)];
  const observed = new Map(names.map((n) => [n, 0]));
  const expected = new Map(names.map((n) => [n, 0]));
  for (const t of new Set(data.filter((d) => d.event).map((d) => d.time))) {
    const risk = data.map((d) => d.time >= t);
    const events = data.map((d) => d.event && d.time === t);
    const share = events.filter(Boolean).length / risk.filter(Boolean).length;
    data.forEach((_, i) => {
      if (risk[i]) expected.set(groups[i], expected.get(groups[i])! + share);
      if (events[i]) observed.set(groups[i], observed.get(groups[i])! + 1);
    });
  }
  return sum(names.map((n) => (expected.get(n)! > 0 ? (observed.get(n)! - expected.get(n)!) ** 2 / expected.get(n)! : 0)));
}

/** Share of a metric's variation that goes with a grouping, corrected for chance (epsilon squared) */
export function varianceExplained(values: number[], groups: (string | number)[]): number {
  const names = [...new Set(groups)];
  const n = values.length;
  const m = mean(values);
  const total = sum(values.map((v) => (v - m) ** 2));
  if (total < 1e-12 || names.length < 2 || n <= names.length) return 0;
  const between = sum(
    names.map((g) => {
      const mine = values.filter((_, i) => groups[i] === g);
      return mine.length * (mean(mine) - m) ** 2;
    })
  );
  const within = (total - between) / (n - names.length);
  return Math.max(0, (between - (names.length - 1) * within) / total);
}

export interface Pca {
  /** Row coordinates on the first two components */
  points: [number, number][];
  /** Column loadings on the first two components */
  loadings: [number, number][];
  explained: [number, number];
}

/** Principal components of the standardised columns, by Jacobi rotation */
export function pca(rows: number[][]): Pca | null {
  const n = rows.length;
  const k = rows[0]?.length ?? 0;
  if (n < 3 || k < 2) return null;
  const cols = Array.from({ length: k }, (_, j) => rows.map((r) => r[j]));
  const z = cols.map((c) => {
    const m = mean(c);
    const s = sd(c);
    return c.map((v) => (s > 1e-9 ? (v - m) / s : 0));
  });
  const a = z.map((x) => z.map((y) => sum(x.map((v, i) => v * y[i])) / (n - 1)));
  const v: number[][] = a.map((_, i) => a.map((__, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < k; p++) {
      for (let q = p + 1; q < k; q++) {
        off += a[p][q] ** 2;
        if (Math.abs(a[p][q]) < 1e-12) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let i = 0; i < k; i++) {
          const x = a[i][p];
          const y = a[i][q];
          a[i][p] = c * x - s * y;
          a[i][q] = s * x + c * y;
        }
        for (let i = 0; i < k; i++) {
          const x = a[p][i];
          const y = a[q][i];
          a[p][i] = c * x - s * y;
          a[q][i] = s * x + c * y;
        }
        for (let i = 0; i < k; i++) {
          const x = v[i][p];
          const y = v[i][q];
          v[i][p] = c * x - s * y;
          v[i][q] = s * x + c * y;
        }
      }
    }
    if (off < 1e-18) break;
  }
  const order = a.map((_, i) => i).sort((i, j) => a[j][j] - a[i][i]);
  const total = sum(a.map((_, i) => a[i][i]));
  if (total < 1e-9) return null;
  const [p1, p2] = order;
  return {
    points: rows.map((_, i) => [sum(z.map((c, j) => c[i] * v[j][p1])), sum(z.map((c, j) => c[i] * v[j][p2]))]),
    loadings: cols.map((_, j) => [v[j][p1], v[j][p2]]),
    explained: [a[p1][p1] / total, a[p2][p2] / total],
  };
}

export interface WinnerModel {
  weights: number[];
  /** Share of matches whose winner is picked correctly by a model that never saw that match */
  accuracy: number;
}

/**
 * Conditional logit: which player of a match wins, given features standardised within the match.
 * Ridge-penalised, and scored by leaving one match out at a time.
 */
export function winnerModel(matches: { features: number[][]; winner: number }[], ridge = 1): WinnerModel | null {
  const k = matches[0]?.features[0]?.length ?? 0;
  if (matches.length < 4 || k === 0) return null;
  const data = matches.map(({ features, winner }) => {
    const cols = Array.from({ length: k }, (_, j) => {
      const c = features.map((f) => f[j]);
      const m = mean(c);
      const s = sd(c);
      return c.map((v) => (s > 1e-9 ? (v - m) / s : 0));
    });
    return { x: features.map((_, i) => cols.map((c) => c[i])), winner };
  });
  const utility = (w: number[], f: number[]) => sum(f.map((v, j) => v * w[j]));
  const fit = (set: typeof data) => {
    let w = new Array<number>(k).fill(0);
    for (let iter = 0; iter < 300; iter++) {
      const grad = w.map((v) => -ridge * v);
      for (const { x, winner } of set) {
        const e = x.map((f) => Math.exp(utility(w, f)));
        const total = sum(e);
        for (let j = 0; j < k; j++) grad[j] += x[winner][j] - sum(x.map((f, i) => (e[i] / total) * f[j]));
      }
      w = w.map((v, j) => v + grad[j] / (set.length * 0.7 * k + ridge));
    }
    return w;
  };
  const correct = data.filter((held) => {
    const w = fit(data.filter((d) => d !== held));
    const u = held.x.map((f) => utility(w, f));
    return u.every((v, i) => i === held.winner || v < u[held.winner]);
  }).length;
  return { weights: fit(data), accuracy: correct / data.length };
}

/** Matches needed for an 80% chance of telling two win rates apart at the 5% level */
export function matchesNeeded(p1: number, p2: number): number {
  const diff = Math.abs(p1 - p2);
  if (diff < 0.01) return Infinity;
  return Math.ceil(((1.96 + 0.84) ** 2 * (p1 * (1 - p1) + p2 * (1 - p2) + 2 * p1 * p2)) / (diff * diff));
}
