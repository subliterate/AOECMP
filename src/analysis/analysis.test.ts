import { beforeAll, describe, expect, it, vi } from 'vitest';
import { baselinePolicy } from '../bench/baselinePolicy';
import { runMatch } from '../bench/runMatch';
import { createDefaultConfig } from '../data/presets';
import { createRng } from '../engine/rng';
import { headToHead, leadCurve, metricStats, metricValues, pairTests, predictWinner, silentModels, styleMap, summarize, tournamentDiagnostics } from './analyze';
import { extractGame, GameRecord } from './extract';
import { findInsights } from './insights';
import { metricByKey, METRICS } from './metrics';
import { buildAllDossiers, buildModelDossier, compareModels } from './modelProfile';
import {
  formatComparisonMarkdown,
  formatComparisonText,
  formatFullReportJson,
  formatFullReportMarkdown,
  formatHtmlStatsReport,
  formatLeaderboardCsv,
  formatLeaderboardText,
  formatModelDossierMarkdown,
  formatModelDossierText,
} from './report';
import * as s from './stats';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

describe('Statistics', () => {
  it('matches published reference values', () => {
    expect(s.ranks([10, 20, 10, 5])).toEqual([2.5, 4, 2.5, 1]);
    const w = s.wilson(8, 10);
    expect([w.low, w.high].map((v) => +v.toFixed(3))).toEqual([0.49, 0.943]);
    expect(s.binomialTest(9, 10, 0.5)).toBeCloseTo(0.0215, 4);
    expect(s.binomialTest(0, 12, 1 / 3)).toBeCloseTo(0.0115, 3); // (2/3)^12 plus the equally unlikely upper tail
    expect(s.signFlipTest([1, 2, 3, 4, 5])).toBeCloseTo(2 / 32, 10);
    expect(s.rankBiserial([1, 2, -3])).toBeCloseTo(0);
    expect(s.holm([0.01, 0.04, 0.03])).toEqual([0.03, 0.06, 0.06]);
    expect(s.falseDiscovery([0.01, 0.02, 0.5]).map((v) => +v.toFixed(3))).toEqual([0.03, 0.03, 0.5]);
    expect(s.kaplanMeier([{ time: 1, event: true }, { time: 2, event: false }, { time: 3, event: true }, { time: 4, event: false }]).map((k) => k.survival)).toEqual([1, 0.75, 0.375]);
    expect(s.quantile([1, 2, 3, 4], 0.25)).toBe(1.75);
    expect(s.iqr([1, 2, 3, 4])).toBe(1.5);
    expect(s.normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(s.normalCdf(1.96)).toBeCloseTo(0.975, 3);
    // chi-square(df=2, stat=5.991) -> p ~= 0.05
    expect(s.chiSquareP(5.991, 2)).toBeCloseTo(0.05, 3);
  });

  it('computes Mann-Whitney U, Cliff delta, Kruskal-Wallis, Pareto frontier, and cosine similarity accurately', () => {
    const mwSep = s.mannWhitneyU([10, 11, 12, 13, 14, 15], [1, 2, 3, 4, 5, 6]);
    expect(mwSep.cliffsDelta).toBeCloseTo(1, 6);
    expect(mwSep.p).toBeLessThan(0.01);
    expect(s.cliffsDelta([10, 11, 12], [1, 2, 3])).toBe(1);
    expect(s.cliffsDelta([1, 2, 3], [1, 2, 3])).toBe(0);

    const mwTie = s.mannWhitneyU([5, 5, 5, 5], [5, 5, 5, 5]);
    expect(mwTie.p).toBe(1);
    expect(mwTie.cliffsDelta).toBe(0);

    const kwDiff = s.kruskalWallis([[1, 2, 3, 4, 5], [10, 11, 12, 13, 14], [20, 21, 22, 23, 24]]);
    expect(kwDiff.df).toBe(2);
    expect(kwDiff.p).toBeLessThan(0.005);
    expect(kwDiff.etaSquared).toBeGreaterThan(0.7);

    const kwSame = s.kruskalWallis([[1, 5, 9], [2, 5, 8], [3, 5, 7]]);
    expect(kwSame.p).toBeGreaterThan(0.5);

    const front = s.paretoFrontier([
      { id: 'cheap-weak', x: 1, y: 1400 },
      { id: 'cheap-strong', x: 1.5, y: 1800 },
      { id: 'dominated', x: 2, y: 1700 },
      { id: 'expensive-top', x: 5, y: 1900 },
    ]);
    expect([...front].sort()).toEqual(['cheap-strong', 'cheap-weak', 'expensive-top']);

    expect(s.cosineSimilarity([1, 0, 1], [1, 0, 1])).toBeCloseTo(1, 6);
    expect(s.cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 6);
    expect(s.cosineSimilarity([1, 2], [-1, -2])).toBeCloseTo(-1, 6);
  });

  it('finds no effect in noise about as often as it should', () => {
    const rng = createRng(9).next;
    const p = Array.from({ length: 200 }, () => s.signFlipTest(Array.from({ length: 10 }, () => rng() - 0.5)));
    const alarms = p.filter((v) => v < 0.05).length / p.length;
    expect(alarms).toBeGreaterThan(0.005);
    expect(alarms).toBeLessThan(0.1);
  });

  it('rates by finishing order, keeps unbeaten models finite, and yields calibrated probabilities', () => {
    const orders = Array(10).fill(['a', 'b', 'c']);
    const fit = s.plackettLuceFull(orders, ['a', 'b', 'c']);
    expect(fit.ratings.get('a')!).toBeGreaterThan(fit.ratings.get('b')!);
    expect(fit.ratings.get('b')!).toBeCloseTo(1500, -2);
    expect(fit.ratings.get('a')!).toBeLessThan(2600);
    expect(s.mean([...fit.ratings.values()])).toBeCloseTo(1500);
    expect(fit.winProbPair('a', 'c')).toBeGreaterThan(0.85);
    expect(fit.winProbPair('a', 'c') + fit.winProbPair('c', 'a')).toBeCloseTo(1, 6);
    expect(s.sum(fit.winProbsMatch(['a', 'b', 'c']))).toBeCloseTo(1, 6);
    expect(fit.brierScore).toBeLessThan(0.15);
    expect(fit.logLoss).toBeLessThan(0.5);
  });

  it('recovers a known direction with PCA and a known cause with the winner model', () => {
    const rng = createRng(4).next;
    const rows = Array.from({ length: 60 }, () => {
      const t = rng();
      return [t, 2 * t + rng() * 0.01, rng()];
    });
    const p = s.pca(rows)!;
    expect(p.explained[0]).toBeGreaterThan(0.6);
    expect(Math.abs(p.loadings[0][0])).toBeCloseTo(Math.abs(p.loadings[1][0]), 1);
    const matches = Array.from({ length: 30 }, () => {
      const features = [0, 1, 2].map(() => [rng(), rng()]);
      return { features, winner: features.map((f) => f[0]).indexOf(Math.max(...features.map((f) => f[0]))) };
    });
    const m = s.winnerModel(matches)!;
    expect(m.weights[0]).toBeGreaterThan(3 * Math.abs(m.weights[1]));
    expect(m.accuracy).toBeGreaterThan(0.85);
  });
});

describe('Match analysis & comprehensive model profiling', () => {
  let game: GameRecord;
  let games: GameRecord[];

  beforeAll(async () => {
    const config = createDefaultConfig();
    config.victory = { ...config.victory, scoreTargetEnabled: false };
    const world = await runMatch(
      config,
      [(obs) => ({ orders: baselinePolicy(obs), latencyMs: 1000, inputTokens: 10, outputTokens: 5, costUsd: 0.01 }), () => ({ orders: '', latencyMs: 9000, inputTokens: 10, outputTokens: 99, costUsd: 0.01 }), null],
      { maxSec: 200 }
    );
    const call = (playerId: number, content: string, problem: string | null, reasoning = '') => ({
      playerId, gameSec: 1, model: 'm', servedModel: null, provider: 'H', latencyMs: playerId === 0 ? 1000 : 9000,
      inputTokens: 10, outputTokens: 20, reasoningTokens: 5, costUsd: playerId === 0 ? 0.01 : 0.05,
      finishReason: 'stop', content, problem, reasoning, retried: false,
    });
    game = extractGame('f.json', JSON.parse(JSON.stringify({
      savedAt: '2026-01-01T00:00:00Z', players: ['lab/a', 'lab/b', 'bot'], winner: 'lab/a', aborted: null, spentUsd: 0, simDt: 0.05,
      standings: world.players.map((p) => ({ slot: p.id, score: p.score })), ticks: world.tickCount, config: world.config, orderLog: world.orderLog,
      victory: { winnerId: 0, reason: 'conquest' }, settings: { effort: 'low', maxTokens: 9 },
      calls: [
        call(0, '{}', null, 'Scout food and train villagers early.'),
        call(1, '', 'used all 9 tokens before answering'),
        call(1, '', 'connection failed (TypeError)'),
      ],
    })));
    // Twelve matches with the slots rotated and one early metric nudged, so there is variation to analyse
    const rng = createRng(1).next;
    games = Array.from({ length: 12 }, (_, i) => ({
      ...game, file: `f${i}.json`, seed: `s${Math.floor(i / 3)}`, winnerSlot: i % 3,
      players: game.players.map((p) => ({ ...p, slot: (p.slot + i) % 3, series: { ...p.series, villagers: p.series.villagers.map((v) => v + rng()) } })).sort((a, b) => a.slot - b.slot),
    }));
  });

  it('records extended telemetry in a replayed match', () => {
    expect(game.replayOk).toBe(true);
    const [a, b, bot] = game.players;
    expect(a.won).toBe(true);
    expect([a.place, b.place, bot.place].sort()).toEqual([1, 2, 3]);
    expect(a.series.score).toHaveLength(40);
    expect(a.series.stance).toHaveLength(40);
    expect(a.series.resourcesFloat).toHaveLength(40);
    expect(a.series.popUsed).toHaveLength(40);
    expect(bot.series.stance).toHaveLength(0);
    expect(a.trained.villager).toBeGreaterThan(3);
    expect(a.orders.length).toBeGreaterThan(5);
    expect(b.orders.every((o) => o.rejected === 1 && o.changed === 0)).toBe(true);
    expect(b.replies.map((r) => r.outcome)).toEqual(['unusable', 'service']);
    expect(a.replies[0].hasReasoning).toBe(true);
    expect(a.replies[0].reasoningWords).toBe(6);
    expect(a.scoreBreakdown.economy + a.scoreBreakdown.military + a.scoreBreakdown.technology + a.scoreBreakdown.society).toBeGreaterThan(0);
    expect(a.gatheredByResource.food + a.gatheredByResource.wood + a.gatheredByResource.gold + a.gatheredByResource.stone).toBeCloseTo(a.gathered, 0);
  });

  it('gives every metric a finite value or none, and drops invented figures for the bot', () => {
    for (const m of METRICS) {
      for (const p of game.players) {
        const v = m.get(p, game);
        expect(v === null || Number.isFinite(v), `${m.key} ${p.name}`).toBe(true);
        if (v !== null) expect(m.format(v)).not.toContain('NaN');
      }
    }
    expect(metricByKey('latency').get(game.players[2], game)).toBeNull();
    expect(metricByKey('unusable').get(game.players[1], game)).toBe(1);
    expect(metricByKey('cotWords').get(game.players[0], game)).toBe(6);
  });

  it('reaches the right conclusions, whatever slot a model starts in', () => {
    const models = summarize(games);
    expect(models[0]).toMatchObject({ name: 'lab/a', wins: 12, matches: 12 });
    expect(models[0].places).toEqual([12, 0, 0]);
    expect(models[0].expectedWins).toBeGreaterThan(9);
    expect(models[0].strengthOfSchedule).toBeLessThan(1600);
    expect(headToHead(games).find((h) => h.a === 'lab/a')!.ahead).toBe(12);

    const diag = tournamentDiagnostics(games, models);
    expect(diag.isConnected).toBe(true);
    expect(diag.uniqueModels).toBe(3);
    expect(diag.plackettLuceBrier).toBeLessThan(0.15);

    const stats = metricStats(games);
    const early = stats.find((m) => m.metric.key === 'villagersEarly')!;
    expect(Math.abs(early.link)).toBeGreaterThan(0.4);
    expect(early.kwQ).toBeLessThan(0.05);
    expect(metricStats(games, new Set(['lab/b']))[0].medians.has('lab/b')).toBe(false);
    expect([...silentModels(games)]).toEqual(['lab/b']);
    expect(early.q).toBeLessThan(0.05);
    expect(early.byModel).toBeGreaterThan(0.8);
    expect(pairTests(games, metricByKey('villagersEarly'), ['lab/a', 'lab/b'])[0]).toMatchObject({ n: 12, effect: -1 });
    expect(predictWinner(games, [metricByKey('villagersEarly')])!.matches).toBe(12);
    expect(leadCurve(games, 'score').at(-1)!.n).toBe(12);
    expect(metricValues(games, metricByKey('latency'))).toHaveLength(24);
    expect(styleMap(games)!.points).toHaveLength(24);
    const insights = findInsights(games, models, stats);
    expect(insights[0].title).toContain('a is ahead, winning 12 of 12');
    expect(insights.some((i) => i.title.includes('b gave no usable answer in 100%'))).toBe(true);
    expect(JSON.stringify(insights)).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('builds comprehensive model dossiers, head-to-head comparisons, and all report formats without NaN', () => {
    const models = summarize(games);
    const dossiers = buildAllDossiers(games, models);
    expect(dossiers).toHaveLength(3);

    const aDossier = buildModelDossier(games, 'lab/a');
    expect(aDossier.rank).toBe(1);
    expect(aDossier.pillars).toHaveLength(6);
    for (const p of aDossier.pillars) {
      expect(p.score).toBeGreaterThanOrEqual(0);
      expect(p.score).toBeLessThanOrEqual(100);
    }
    // Lower-is-better metric (cost) should rank the cheaper model #1
    const costRow = aDossier.scorecard.find((r) => r.metric.key === 'cost')!;
    expect(costRow.rank).toBe(1);
    expect(aDossier.phases).toHaveLength(3);
    expect(aDossier.phases.every((ph) => ph.n > 0)).toBe(true);
    expect(aDossier.opponents.length).toBe(2);
    expect(aDossier.llmProfile.totalCalls).toBe(12);
    expect(aDossier.llmProfile.cotCoverage).toBe(1);
    expect(aDossier.matchHistory).toHaveLength(12);

    const cmp = compareModels(games, 'lab/a', 'lab/b');
    expect(cmp.sharedMatches).toBe(12);
    expect(cmp.aAhead).toBe(12);
    expect(cmp.projectedAOverB).toBeGreaterThan(0.8);
    expect(cmp.metrics.length).toBeGreaterThan(10);

    const diag = tournamentDiagnostics(games, models);
    const insights = findInsights(games, models, metricStats(games));
    const csv = formatLeaderboardCsv(dossiers);
    expect(csv.split('\n')).toHaveLength(4);
    expect(csv).toContain('lab/a');
    expect(formatLeaderboardText(dossiers, diag, insights)).toContain('LEADERBOARD');
    expect(formatModelDossierText(aDossier)).toContain('MODEL DOSSIER: lab/a');
    expect(formatModelDossierMarkdown(aDossier)).toContain('# Model Dossier: `lab/a`');
    expect(formatComparisonText(cmp)).toContain('HEAD-TO-HEAD COMPARISON');
    expect(formatComparisonMarkdown(cmp)).toContain('# Comparison:');
    expect(formatFullReportMarkdown(games, dossiers, diag, insights)).toContain('# AOECMP Statistical Benchmark Report');
    expect(formatHtmlStatsReport(games, dossiers, diag, insights)).toContain('<!doctype html>');
    const json = formatFullReportJson(games, dossiers, diag, insights);
    expect(JSON.parse(json).models).toHaveLength(3);
  });

  it('copes with no matches and with a single one', () => {
    for (const set of [[], [game]]) {
      expect(() => {
        const m = summarize(set);
        findInsights(set, m, metricStats(set));
        styleMap(set);
        predictWinner(set, METRICS.filter((x) => x.early));
        buildAllDossiers(set, m);
      }).not.toThrow();
    }
  });
});
