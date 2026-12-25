import { describe, expect, it, vi } from 'vitest';
import { createDefaultConfig } from '../data/presets';
import { createWorld } from '../engine/mapGen';
import { parseOrders, submitOrders } from '../engine/orders';
import { SIM_DT, stepSimulation } from '../engine/simulation';
import { CompetitionConfig, WorldState } from '../engine/types';
import { baselinePolicy } from './baselinePolicy';
import { buildObservation, Observation } from './observation';
import { parseSavedMatch, Replay, replayMatch } from './replay';
import { Policy, runMatch } from './runMatch';

vi.setConfig({ testTimeout: 30_000 });

const NO_USAGE = { latencyMs: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
const baseline =
  (latencyMs = 0): Policy =>
  (obs) => ({ orders: JSON.stringify(baselinePolicy(obs)), latencyMs, inputTokens: 1000, outputTokens: 100, costUsd: 0.01 });

function orderConfig(): CompetitionConfig {
  const config = createDefaultConfig();
  for (const slot of config.slots) slot.control = 'orders';
  return config;
}
// Council pitches use Math.random and never affect the running match, so events are left out
const snapshot = (w: WorldState) =>
  JSON.stringify([w.tickCount, w.players, w.units, w.buildings, w.resourceNodes, w.relics, w.projectiles, w.orderLog, w.victory]);

describe('Order validation', () => {
  const world = createWorld(orderConfig());

  it('keeps valid fields and explains each invalid one', () => {
    const { accepted, rejected } = parseOrders(
      { villagers: 20, build: ['house', 'death_star'], army: { archer: -1 }, gather: { food: 0 }, target: 0, stance: 'attack', cheat: 1 },
      world,
      0
    );
    expect(accepted).toEqual({ villagers: 20 });
    expect(rejected).toHaveLength(6);
  });

  it.each([null, 42, [], 'not json', '[1]', { villagers: NaN }, { villagers: 1e9 }, { army: { constructor: 1 } }, { build: Array(500).fill('house') }, '{"__proto__":{"villagers":5}}'])(
    'refuses malformed reply %#',
    (raw) => {
      const { accepted, rejected } = parseOrders(raw, world, 0);
      expect(accepted).toEqual({});
      expect(rejected.length).toBeGreaterThan(0);
    }
  );
});

describe('Observation', () => {
  it('hides rivals in the fog and shows them once in sight', () => {
    const world = createWorld(orderConfig());
    for (let i = 0; i < 20; i++) stepSimulation(world);
    const before = buildObservation(world, 0);
    expect(before.rivals.every((r) => r.knownBuildings.length === 0 && Object.keys(r.visibleUnits).length === 0)).toBe(true);

    const scout = world.units.find((u) => u.ownerId === 0 && u.type === 'scout')!;
    scout.x = world.players[1].baseCenter.x + 60;
    scout.y = world.players[1].baseCenter.y;
    for (let i = 0; i < 20; i++) stepSimulation(world);
    const after = buildObservation(world, 0).rivals.find((r) => r.playerId === 1)!;
    expect(after.knownBuildings.some((b) => b.type === 'town_center')).toBe(true);
    expect(after.visibleUnits.villager).toBeGreaterThan(0);
  });

  it('does not reveal which models are playing', () => {
    const world = createWorld(orderConfig());
    const text = JSON.stringify(buildObservation(world, 0)).toLowerCase();
    for (const p of world.players) {
      expect(text).not.toContain(p.model.id);
      expect(text).not.toContain(p.model.shortName.toLowerCase());
    }
  });
});

describe('Order-driven matches', () => {
  it('ignores catalog traits: identical orders play identically whatever the model', () => {
    const play = (modelId: string) => {
      const config = orderConfig();
      for (const slot of config.slots) Object.assign(slot, { modelId, civ: 'britons' });
      const world = createWorld(config);
      for (const id of [0, 1, 2] as const) submitOrders(world, id, { villagers: 15, build: ['house', 'barracks'], army: { militia: 5 } }, NO_USAGE);
      for (let i = 0; i < 1800; i++) stepSimulation(world);
      return JSON.stringify([world.units, world.buildings, world.players.map((p) => p.resources)]);
    };
    expect(play('claude-fable-5-2')).toBe(play('openai-gpt-4o'));
  });

  it('plays the baseline through the interface and replays exactly from the log', async () => {
    const world = await runMatch(createDefaultConfig(), [baseline(0), baseline(2500), baseline(9000)], { maxSec: 420 });
    for (const p of world.players) {
      expect(p.age).toBeGreaterThanOrEqual(2);
      expect(p.telemetry.militaryTrained).toBeGreaterThan(5);
      expect(p.telemetry.estimatedCostUsd).toBeCloseTo(p.telemetry.decisionsMade * 0.01, 6);
    }
    expect(world.orderLog.every((e) => e.rejected.length === 0)).toBe(true);

    const log = JSON.parse(JSON.stringify(world.orderLog));
    const replay = replayMatch(world.config, log, world.tickCount);
    expect(snapshot(replay) === snapshot(world)).toBe(true);
  });

  it('can be watched from a result file: rewound, narrated and checked against the saved scores', async () => {
    const config = createDefaultConfig();
    config.slots[0].displayName = 'anthropic/some-model';
    const world = await runMatch(config, [baseline(500), null, null], { maxSec: 60 });
    const saved = {
      savedAt: '2026-01-01T00:00:00.000Z',
      players: ['anthropic/some-model', 'bot', 'bot'], winner: null, aborted: null, spentUsd: 0, simDt: SIM_DT,
      standings: world.players.map((p) => ({ slot: p.id, score: p.score })),
      ticks: world.tickCount, config: world.config, orderLog: world.orderLog,
    };
    const replay = new Replay(parseSavedMatch(JSON.stringify(saved)));
    const abandoned = replay.start();
    for (let i = 0; i < 500; i++) replay.step(abandoned);
    const again = replay.start();
    while (!replay.finished(again)) replay.step(again);

    expect(snapshot(again) === snapshot(world)).toBe(true);
    expect(replay.matchesSaved(again)).toBe(true);
    expect(again.players[0].model).toMatchObject({ name: 'anthropic/some-model', shortName: 'some-model', provider: 'anthropic' });
    expect(again.events.filter((e) => e.title === 'some-model: new orders')).toHaveLength(world.orderLog.length);
    expect(again.councilProposals).toEqual([]);
    again.players[0].score += 1;
    expect(replay.matchesSaved(again)).toBe(false);
  });

  it.each(['', '[]', '{"orderLog":[]}', 'null'])('explains that %j is not a saved match', (text) => {
    expect(() => parseSavedMatch(text)).toThrow('not a saved benchmark match');
  });

  it('delays orders by the reported latency and survives garbage replies', async () => {
    const seen: Observation[] = [];
    const slow: Policy = (obs) => {
      seen.push(obs);
      return { orders: seen.length === 1 ? { villagers: 9 } : 'sorry, as a model I', latencyMs: 4000, inputTokens: 1, outputTokens: 1, costUsd: 0 };
    };
    const world = await runMatch(createDefaultConfig(), [slow, null, null], { maxSec: 40, decisionEverySec: 10 });
    expect(world.orderLog.map((e) => e.tick)).toEqual([100, 300, 500, 700]); // asked at 1s, 11s, 21s, 31s; +4s each
    expect(seen[1].currentOrders.villagers).toBe(9);
    expect(seen[2].rejected).toEqual(['reply is not valid JSON']);
    expect(world.players[0].command!.orders.villagers).toBe(9);
  });
});
