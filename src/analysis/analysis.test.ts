import { beforeAll, describe, expect, it, vi } from 'vitest';
import { baselinePolicy } from '../bench/baselinePolicy';
import { runMatch } from '../bench/runMatch';
import { createDefaultConfig } from '../data/presets';
import { createRng } from '../engine/rng';
import { headToHead, leadCurve, metricStats, metricValues, pairTests, predictWinner, silentModels, styleMap, summarize } from './analyze';
import { extractGame, GameRecord } from './extract';
import { findInsights } from './insights';
import { metricByKey, METRICS } from './metrics';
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
  });

  it('finds no effect in noise about as often as it should', () => {
    const rng = createRng(9).next;
    const p = Array.from({ length: 200 }, () => s.signFlipTest(Array.from({ length: 10 }, () => rng() - 0.5)));
    const alarms = p.filter((v) => v < 0.05).length / p.length;
    expect(alarms).toBeGreaterThan(0.005);
    expect(alarms).toBeLessThan(0.1);
  });

  it('rates by finishing order and keeps unbeaten models finite', () => {
    const r = s.plackettLuce(Array(10).fill(['a', 'b', 'c']), ['a', 'b', 'c']);
    expect(r.get('a')!).toBeGreaterThan(r.get('b')!);
    expect(r.get('b')!).toBeCloseTo(1500, -2);
    expect(r.get('a')!).toBeLessThan(2600);
    expect(s.mean([...r.values()])).toBeCloseTo(1500);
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

describe('Match analysis', () => {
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
    const call = (playerId: number, content: string, problem: string | null) => ({ playerId, gameSec: 1, model: 'm', servedModel: null, provider: 'H', latencyMs: 1000, inputTokens: 10, outputTokens: 10, reasoningTokens: 5, costUsd: 0.01, finishReason: 'stop', content, problem });
    game = extractGame('f.json', JSON.parse(JSON.stringify({
      savedAt: '2026-01-01', players: ['lab/a', 'lab/b', 'bot'], winner: 'lab/a', aborted: null, spentUsd: 0, simDt: 0.05,
      standings: world.players.map((p) => ({ slot: p.id, score: p.score })), ticks: world.tickCount, config: world.config, orderLog: world.orderLog,
      victory: { winnerId: 0, reason: 'conquest' }, settings: { effort: 'low', maxTokens: 9 },
      calls: [call(0, '{}', null), call(1, '', 'used all 9 tokens before answering'), call(1, '', 'connection failed (TypeError)')],
    })));
    // Twelve matches with the slots rotated and one early metric nudged, so there is variation to analyse
    const rng = createRng(1).next;
    games = Array.from({ length: 12 }, (_, i) => ({
      ...game, file: `f${i}`, seed: `s${Math.floor(i / 3)}`, winnerSlot: i % 3,
      players: game.players.map((p) => ({ ...p, slot: (p.slot + i) % 3, series: { ...p.series, villagers: p.series.villagers.map((v) => v + rng()) } })).sort((a, b) => a.slot - b.slot),
    }));
  });

  it('records what happened in a replayed match', () => {
    expect(game.replayOk).toBe(true);
    const [a, b, bot] = game.players;
    expect(a.won).toBe(true);
    expect([a.place, b.place, bot.place].sort()).toEqual([1, 2, 3]);
    expect(a.series.score).toHaveLength(40);
    expect(a.series.stance).toHaveLength(40);
    expect(bot.series.stance).toHaveLength(0);
    expect(a.trained.villager).toBeGreaterThan(3);
    expect(a.orders.length).toBeGreaterThan(5);
    expect(b.orders.every((o) => o.rejected === 1 && o.changed === 0)).toBe(true);
    expect(b.replies.map((r) => r.outcome)).toEqual(['unusable', 'service']);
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
  });

  it('reaches the right conclusions, whatever slot a model starts in', () => {
    const models = summarize(games);
    expect(models[0]).toMatchObject({ name: 'lab/a', wins: 12, matches: 12 });
    expect(headToHead(games).find((h) => h.a === 'lab/a')!.ahead).toBe(12);
    const stats = metricStats(games);
    const early = stats.find((m) => m.metric.key === 'villagersEarly')!;
    expect(Math.abs(early.link)).toBeGreaterThan(0.4);
    expect(metricStats(games, new Set(['lab/b']))[0].medians.has('lab/b')).toBe(false);
    expect([...silentModels(games)]).toEqual(['lab/b']);
    expect(early.q).toBeLessThan(0.05);
    expect(early.byModel).toBeGreaterThan(0.8);
    expect(pairTests(games, metricByKey('villagersEarly'), ['lab/a', 'lab/b'])[0]).toMatchObject({ n: 12, effect: -1 }); // a is overrun early, while idle b keeps its workers
    expect(predictWinner(games, [metricByKey('villagersEarly')])!.matches).toBe(12);
    expect(leadCurve(games, 'score').at(-1)!.n).toBe(12);
    expect(metricValues(games, metricByKey('latency'))).toHaveLength(24);
    expect(styleMap(games)!.points).toHaveLength(24);
    const insights = findInsights(games, models, stats);
    expect(insights[0].title).toContain('a is ahead, winning 12 of 12');
    expect(insights.some((i) => i.title.includes('b gave no usable answer in 100%'))).toBe(true);
    expect(JSON.stringify(insights)).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('copes with no matches and with a single one', () => {
    for (const set of [[], [game]]) {
      expect(() => {
        const m = summarize(set);
        findInsights(set, m, metricStats(set));
        styleMap(set);
        predictWinner(set, METRICS.filter((x) => x.early));
      }).not.toThrow();
    }
  });
});
