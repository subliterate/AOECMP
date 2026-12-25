/// <reference types="vite/client" />
import { atan2, cos, hypot, sin } from './exactMath';
import { describe, expect, it, vi } from 'vitest';
import { getModelsByProvider, MODEL_CATALOG } from '../data/models';
import { COMPETITION_PRESETS, createDefaultConfig } from '../data/presets';
import { isoToWorld, worldToIso } from '../render/isoMath';
import {
  createCouncilProposal,
  createInitialBuildState,
  recordResolvedProposal,
  resolveProposalImmediately,
  shipNextBuild,
  synthesizeRandomFeature,
} from './council';
import { createWorld } from './mapGen';
import { SimClock } from './simClock';
import { SIM_DT, stepSimulation } from './simulation';
import { WorldState } from './types';

// These tests play out minutes of game time, which can exceed the 5s default on a busy machine
vi.setConfig({ testTimeout: 30_000 });

function runFor(world: WorldState, seconds: number): void {
  const ticks = Math.round(seconds / SIM_DT);
  for (let i = 0; i < ticks && !world.victory; i++) stepSimulation(world);
}

describe('AOECMP Frontier Model Catalog & Isometric Math', () => {
  it('provides full frontier lab model rosters across Gemini, Anthropic, and OpenAI', () => {
    expect(MODEL_CATALOG.length).toBe(36);
    expect(getModelsByProvider('gemini').length).toBe(12);
    expect(getModelsByProvider('anthropic').length).toBe(12);
    expect(getModelsByProvider('openai').length).toBe(12);

    const ids = new Set(MODEL_CATALOG.map((m) => m.id));
    expect(ids.size).toBe(36);

    for (const m of MODEL_CATALOG) {
      expect(m.rtsProfile.macroIQ).toBeGreaterThanOrEqual(50);
      expect(m.rtsProfile.microSpeed).toBeGreaterThanOrEqual(40);
      expect(m.rtsProfile.decisionIntervalSec).toBeGreaterThan(0.5);
    }
  });

  it('round-trips isometric world projections accurately', () => {
    const samples = [
      { wx: 0, wy: 0 },
      { wx: 780, wy: 780 },
      { wx: 1420, wy: 310 },
      { wx: 215, wy: 1290 },
    ];
    for (const s of samples) {
      const iso = worldToIso(s.wx, s.wy);
      const back = isoToWorld(iso.ix, iso.iy);
      expect(Math.abs(back.wx - s.wx)).toBeLessThan(0.001);
      expect(Math.abs(back.wy - s.wy)).toBeLessThan(0.001);
    }
  });
});

describe('AOECMP RTS Simulation Engine', () => {
  it('initializes symmetric 3-player world with arbitrary same-provider models', () => {
    const cfg = createDefaultConfig();
    cfg.slots[0].provider = 'anthropic';
    cfg.slots[0].modelId = 'claude-fable-5-2';
    cfg.slots[1].provider = 'anthropic';
    cfg.slots[1].modelId = 'claude-opus-5-6';
    cfg.slots[2].provider = 'anthropic';
    cfg.slots[2].modelId = 'claude-haiku-5-5';

    const world = createWorld(cfg);
    expect(world.players).toHaveLength(3);
    expect(world.players.every((p) => p.model.provider === 'anthropic')).toBe(true);
    expect(world.relics).toHaveLength(5);
    expect(world.buildings.filter((b) => b.type === 'town_center')).toHaveLength(3);

    const d01 = Math.hypot(
      world.players[0].baseCenter.x - world.players[1].baseCenter.x,
      world.players[0].baseCenter.y - world.players[1].baseCenter.y
    );
    const d12 = Math.hypot(
      world.players[1].baseCenter.x - world.players[2].baseCenter.x,
      world.players[1].baseCenter.y - world.players[2].baseCenter.y
    );
    expect(Math.abs(d01 - d12)).toBeLessThan(1.5);
  });

  it('produces benchmark-differentiated decision cadences and gathers resources over time', () => {
    const cfg = createDefaultConfig();
    cfg.slots[0].provider = 'gemini';
    cfg.slots[0].modelId = 'gemini-4-hydrogen'; // Ultra-fast latency
    cfg.slots[1].provider = 'openai';
    cfg.slots[1].modelId = 'openai-o3-pro'; // Deep reasoning latency
    cfg.slots[2].provider = 'anthropic';
    cfg.slots[2].modelId = 'claude-fable-5-2';

    const world = createWorld(cfg);
    runFor(world, 180);

    expect(world.players[0].telemetry.decisionsMade).toBeGreaterThan(
      world.players[1].telemetry.decisionsMade
    );
    for (const p of world.players) {
      const gathered =
        p.telemetry.totalGathered.food +
        p.telemetry.totalGathered.wood +
        p.telemetry.totalGathered.gold +
        p.telemetry.totalGathered.stone;
      expect(gathered).toBeGreaterThan(300);
      expect(p.telemetry.buildingsBuilt).toBeGreaterThan(0);
      expect(p.score).toBeGreaterThan(100);
    }
    expect(world.timeline.length).toBeGreaterThan(25);
  });

  it('triggers time-limit victory accurately when time expires', () => {
    const cfg = createDefaultConfig();
    cfg.victory = {
      conquest: false,
      timeLimitEnabled: true,
      timeLimitMinutes: 2,
      scoreTargetEnabled: false,
      scoreTarget: 99999,
      wonderEnabled: false,
      wonderHoldSeconds: 120,
      relicsEnabled: false,
      relicHoldSeconds: 90,
      imperialRaceEnabled: false,
      resourceTargetEnabled: false,
      resourceTarget: 999999,
      killsTargetEnabled: false,
      killsTarget: 999,
    };

    const world = createWorld(cfg);
    runFor(world, 125);

    expect(world.victory).not.toBeNull();
    expect(world.victory?.reason).toBe('time_limit');
    expect(world.victory?.attributionInsights.length).toBeGreaterThan(0);
  });

  it('triggers goal-based resource target victory', () => {
    const cfg = createDefaultConfig();
    cfg.victory = {
      conquest: false,
      timeLimitEnabled: false,
      timeLimitMinutes: 30,
      scoreTargetEnabled: false,
      scoreTarget: 99999,
      wonderEnabled: false,
      wonderHoldSeconds: 120,
      relicsEnabled: false,
      relicHoldSeconds: 90,
      imperialRaceEnabled: false,
      resourceTargetEnabled: true,
      resourceTarget: 1200,
      killsTargetEnabled: false,
      killsTarget: 999,
    };

    const world = createWorld(cfg);
    runFor(world, 300);

    expect(world.victory).not.toBeNull();
    expect(world.victory?.reason).toBe('resource_target');
  });

  it('supports all competition presets and map types without crashing', () => {
    for (const preset of COMPETITION_PRESETS) {
      const world = createWorld(preset.config);
      runFor(world, 60);
      expect(world.timeSec).toBeGreaterThan(10);
      expect(world.players.some((p) => p.score > 0)).toBe(true);
    }
  });
});

describe('Unconstrained Random Feature Council & Next-Build Evolution', () => {
  it('synthesizes genuinely varied unconstrained random features, votes 3-way, and ships into next build', () => {
    const f1 = synthesizeRandomFeature();
    const f2 = synthesizeRandomFeature();
    expect(f1.effects.length).toBeGreaterThanOrEqual(1);
    expect(f2.effects.length).toBeGreaterThanOrEqual(1);
    expect(f1.id).not.toBe(f2.id);

    const cfg = createDefaultConfig();
    const world = createWorld(cfg);

    let build = createInitialBuildState();
    let approvedCount = 0;
    for (let i = 0; i < 8; i++) {
      const proposerId = (i % 3) as 0 | 1 | 2;
      const prop = createCouncilProposal(world, proposerId);
      expect(prop).not.toBeNull();
      if (!prop) continue;
      expect(prop.votes.length).toBe(1);
      const resolved = resolveProposalImmediately(world, prop.id);
      expect(resolved?.votes.length).toBe(3);
      expect(['approved', 'rejected']).toContain(resolved?.status);
      if (resolved) {
        build = recordResolvedProposal(build, resolved);
        if (resolved.status === 'approved') approvedCount++;
      }
    }

    expect(approvedCount).toBeGreaterThan(0);
    expect(build.queuedNextBuild.length).toBe(approvedCount);

    const nextBuild = shipNextBuild(build);
    expect(nextBuild.buildVersion).toBe(2);
    expect(nextBuild.activeFeatures.length).toBe(approvedCount);
    expect(nextBuild.queuedNextBuild.length).toBe(0);
    expect(nextBuild.buildHistory[0].version).toBe(2);
  });

  it('executes arbitrary dynamic feature mutations live in the RTS simulation', () => {
    const baseCfg = createDefaultConfig();
    const baseWorld = createWorld(baseCfg);
    const baseTcHp = baseWorld.buildings.find((b) => b.type === 'town_center')!.maxHp;
    const baseScoutSpeed = baseWorld.units.find((u) => u.type === 'scout')!.speed;

    const customWildFeature = {
      id: 'test-wild-mutation',
      title: 'Chaotic Fortress Gambit',
      icon: '⚡',
      summary: 'Town Centers +50% Max HP • Scout Cavalry +40% Move Speed • Houses fire arrows (12 DMG)',
      effects: [
        { kind: 'building_stat' as const, target: 'town_center', stat: 'hp', value: 50, description: 'Town Centers +50% Max HP' },
        { kind: 'unit_stat' as const, target: 'scout', stat: 'speed', value: 40, description: 'Scout Cavalry +40% Move Speed' },
        { kind: 'building_weaponize' as const, target: 'house', stat: 'arrow', value: 12, description: 'Houses fire arrows (12 DMG)' },
      ],
    };

    const upgradedWorld = createWorld({
      ...createDefaultConfig(),
      buildVersion: 2,
      activeFeatures: [customWildFeature],
    });

    const upgradedTcHp = upgradedWorld.buildings.find((b) => b.type === 'town_center')!.maxHp;
    const upgradedScoutSpeed = upgradedWorld.units.find((u) => u.type === 'scout')!.speed;

    expect(upgradedTcHp).toBeGreaterThan(baseTcHp * 1.45);
    expect(upgradedScoutSpeed).toBeGreaterThan(baseScoutSpeed * 1.35);

    // Simulate past 90s so an autonomous random proposal triggers and resolves
    runFor(upgradedWorld, 95);
    expect(upgradedWorld.councilProposals.length).toBeGreaterThanOrEqual(1);
    expect(upgradedWorld.councilProposals[0].votes.length).toBe(3);
  });
});

describe('Fixed timestep', () => {
  // Council pitches use Math.random and never affect the running match, so they are left out
  const snapshot = (w: WorldState) =>
    JSON.stringify([w.tickCount, w.players, w.units, w.buildings, w.resourceNodes, w.relics, w.projectiles, w.timeline, w.victory]);

  it('computes the same match at any frame rate or playback speed', () => {
    const TICKS = 2400; // 2 game minutes, long enough for combat
    const reference = createWorld(createDefaultConfig());
    for (let i = 0; i < TICKS; i++) stepSimulation(reference);
    expect(reference.players.some((p) => p.telemetry.damageDealt > 0)).toBe(true);
    const expected = snapshot(reference);

    const frameTimes: [string, (frame: number) => number][] = [
      ['60 fps at 1x', () => 1 / 60],
      ['144 fps at 2x', () => 2 / 144],
      ['uneven frames, changing speed', (f) => (0.004 + ((f * 7919) % 71) / 1000) * [0.5, 4, 16][f % 3]],
    ];
    for (const [label, frameTime] of frameTimes) {
      const world = createWorld(createDefaultConfig());
      const clock = new SimClock();
      for (let f = 0; world.tickCount < TICKS; f++) {
        // Never overshoot, so every run is compared at the same tick
        clock.advance(world, Math.min(frameTime(f), (TICKS - world.tickCount) * SIM_DT));
      }
      expect(world.tickCount, label).toBe(TICKS);
      expect(snapshot(world) === expected, label).toBe(true);
    }
  });

  it('slows down rather than changing the tick size when a frame falls behind', () => {
    const world = createWorld(createDefaultConfig());
    const clock = new SimClock();
    const ticks = clock.advance(world, 60);
    expect(ticks).toBeLessThan(60 / SIM_DT);
    expect(world.timeSec).toBeCloseTo(ticks * SIM_DT, 9);
    expect(clock.advance(world, 0)).toBe(0);
  });
});

describe('Exact maths', () => {
  it('agrees with the built-in functions to within rounding', () => {
    for (let i = -4000; i <= 4000; i++) {
      const a = i * 0.0137;
      const b = ((i * 7919) % 1001) - 500;
      expect(Math.abs(sin(a) - Math.sin(a))).toBeLessThan(1e-14);
      expect(Math.abs(cos(a) - Math.cos(a))).toBeLessThan(1e-14);
      expect(Math.abs(atan2(a, b) - Math.atan2(a, b))).toBeLessThan(1e-14);
      expect(Math.abs(hypot(a, b) - Math.hypot(a, b))).toBeLessThan(1e-12);
    }
    expect([atan2(0, 0), atan2(0, -1), atan2(1, 0), atan2(-1, 0)]).toEqual([0, Math.PI, Math.PI / 2, -Math.PI / 2]);
  });

  it('is used by every game rule, so replays match in any browser', () => {
    const sources = import.meta.glob('./*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    for (const [file, text] of Object.entries(sources)) {
      if (file.endsWith('.test.ts') || file === './exactMath.ts') continue;
      expect(text.match(/Math\.(sin|cos|tan|atan2?|asin|acos|hypot|pow|exp|log\w*|cbrt)\(/), file).toBeNull();
    }
  });
});
