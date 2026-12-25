import { atan2, cos, hypot, sin } from './exactMath';
import { CIVILIZATIONS } from '../data/civilizations';
import { getModelById } from '../data/models';
import { BUILDING_DEFS, MAP_DIMENSIONS, UNIT_DEFS } from './constants';
import { getBuildingModifiers, getUnitStatModifiers } from './council';
import { createCommandState } from './orders';
import { createRng, hashSeed } from './rng';
import {
  BuildingEntity,
  CompetitionConfig,
  PlayerBrand,
  PlayerState,
  RelicEntity,
  ResourceNode,
  ResourceType,
  UnitEntity,
  Vec2,
  WorldState,
} from './types';

function abundanceMultiplier(abundance: CompetitionConfig['resourceAbundance']): number {
  switch (abundance) {
    case 'scarce':
      return 0.65;
    case 'standard':
      return 1.0;
    case 'abundant':
      return 1.5;
    case 'deathmatch':
      return 2.2;
  }
}

export function isWaterAt(world: Pick<WorldState, 'terrain' | 'fogCols' | 'fogRows' | 'width' | 'height'>, x: number, y: number): boolean {
  const col = Math.max(0, Math.min(world.fogCols - 1, Math.floor((x / world.width) * world.fogCols)));
  const row = Math.max(0, Math.min(world.fogRows - 1, Math.floor((y / world.height) * world.fogRows)));
  return world.terrain[row * world.fogCols + col] === 2;
}

/** Logo for a player named by its OpenRouter id, such as anthropic/claude-haiku-5.5 */
function brandOf(displayName: string): PlayerBrand {
  const lab = displayName.split('/')[0];
  return lab === 'google' ? 'gemini' : lab === 'anthropic' || lab === 'openai' ? lab : 'other';
}

export function createWorld(config: CompetitionConfig): WorldState {
  const seedNumber = hashSeed(config.seed || 'AOECMP');
  const rng = createRng(seedNumber);
  const { width, height, fogCols, fogRows } = MAP_DIMENSIONS[config.mapSize];
  const terrain = new Uint8Array(fogCols * fogRows);

  // Subtle decorative hills (value 1)
  for (let r = 0; r < fogRows; r++) {
    for (let c = 0; c < fogCols; c++) {
      const nx = c / fogCols - 0.5;
      const ny = r / fogRows - 0.5;
      const wave = sin(nx * 9 + seedNumber * 0.01) * cos(ny * 9 - seedNumber * 0.015);
      if (wave > 0.55) {
        terrain[r * fogCols + c] = 1;
      }
    }
  }

  // Equilateral triangle spawn centers so 3-way FFA is strictly symmetric
  const cx = width * 0.5;
  const cy = height * 0.5;
  const spawnRadius = Math.min(width, height) * 0.34;
  const baseAngleOffset = rng.range(0, Math.PI * 2);
  const spawnCenters: [Vec2, Vec2, Vec2] = [0, 1, 2].map((idx) => {
    const a = baseAngleOffset + (idx * Math.PI * 2) / 3;
    return {
      x: cx + cos(a) * spawnRadius,
      y: cy + sin(a) * spawnRadius,
    };
  }) as [Vec2, Vec2, Vec2];

  // River Crossings map: draw a 3-spoke river star dividing the 3 empires with fordable bridges!
  if (config.mapType === 'river_crossings') {
    for (let r = 0; r < fogRows; r++) {
      for (let c = 0; c < fogCols; c++) {
        const wx = ((c + 0.5) / fogCols) * width;
        const wy = ((r + 0.5) / fogRows) * height;
        const dx = wx - cx;
        const dy = wy - cy;
        const distCenter = hypot(dx, dy);
        if (distCenter < 55) continue; // central island plaza
        const angle = atan2(dy, dx);
        for (let k = 0; k < 3; k++) {
          const spokeAngle = baseAngleOffset + ((k + 0.5) * Math.PI * 2) / 3;
          let diff = Math.abs(atan2(sin(angle - spokeAngle), cos(angle - spokeAngle)));
          const perpDist = sin(diff) * distCenter;
          if (diff < Math.PI * 0.45 && perpDist < 34) {
            // Leave two wide fordable shallows/bridges along each spoke
            const isBridge =
              Math.abs(distCenter - spawnRadius * 0.58) < 34 ||
              Math.abs(distCenter - spawnRadius * 1.05) < 34;
            terrain[r * fogCols + c] = isBridge ? 3 : 2;
          }
        }
      }
    }
  }

  let nextEntityId = 1;
  const resourceNodes: ResourceNode[] = [];
  const abund = abundanceMultiplier(config.resourceAbundance);

  const addNode = (type: ResourceType, x: number, y: number, baseAmount: number, radius: number) => {
    const clampedX = Math.max(45, Math.min(width - 45, x));
    const clampedY = Math.max(45, Math.min(height - 45, y));
    if (isWaterAt({ terrain, fogCols, fogRows, width, height }, clampedX, clampedY)) return;
    // Keep clear of spawn Town Centers
    for (const sc of spawnCenters) {
      if (hypot(clampedX - sc.x, clampedY - sc.y) < 76) return;
    }
    const amount = Math.round(baseAmount * abund);
    resourceNodes.push({
      id: nextEntityId++,
      type,
      x: clampedX,
      y: clampedY,
      amount,
      maxAmount: amount,
      radius,
    });
  };

  // Guaranteed starting resources around every player's base (symmetric fairness)
  for (let i = 0; i < 3; i++) {
    const sc = spawnCenters[i];
    const outwardAngle = atan2(sc.y - cy, sc.x - cx);

    // Berry grove (food)
    const berryAngle = outwardAngle + 0.85;
    const bx = sc.x + cos(berryAngle) * 125;
    const by = sc.y + sin(berryAngle) * 125;
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      addNode('food', bx + cos(a) * 20, by + sin(a) * 20, 420, 12);
    }

    // Secondary forage/farmable food patch
    const berry2Angle = outwardAngle - 1.1;
    const b2x = sc.x + cos(berry2Angle) * 155;
    const b2y = sc.y + sin(berry2Angle) * 155;
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2;
      addNode('food', b2x + cos(a) * 20, b2y + sin(a) * 20, 400, 12);
    }

    // Primary woodline behind base
    for (let k = 0; k < 14; k++) {
      const a = outwardAngle - 0.65 + (k / 13) * 1.3;
      const dist = 135 + (k % 2) * 24 + rng.range(-6, 6);
      addNode('wood', sc.x + cos(a) * dist, sc.y + sin(a) * dist, 380, 13);
    }

    // Starting Gold vein
    const goldAngle = outwardAngle - 2.1;
    const gx = sc.x + cos(goldAngle) * 145;
    const gy = sc.y + sin(goldAngle) * 145;
    for (let k = 0; k < 4; k++) {
      addNode('gold', gx + (k % 2) * 24 - 12, gy + Math.floor(k / 2) * 22 - 11, 750, 13);
    }

    // Starting Stone quarry
    const stoneAngle = outwardAngle + 2.05;
    const sx = sc.x + cos(stoneAngle) * 155;
    const sy = sc.y + sin(stoneAngle) * 155;
    for (let k = 0; k < 3; k++) {
      addNode('stone', sx + (k - 1) * 22, sy + (k % 2) * 16 - 8, 650, 13);
    }
  }

  // Contested central map resources depending on Map Type
  const centerGoldCount = config.mapType === 'gold_rush' ? 16 : 7;
  for (let k = 0; k < centerGoldCount; k++) {
    const a = (k / centerGoldCount) * Math.PI * 2 + rng.range(-0.12, 0.12);
    const dist = config.mapType === 'gold_rush' ? rng.range(30, 155) : rng.range(55, 135);
    addNode('gold', cx + cos(a) * dist, cy + sin(a) * dist, 950, 14);
  }

  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.3;
    const dist = rng.range(110, 195);
    addNode('stone', cx + cos(a) * dist, cy + sin(a) * dist, 720, 13);
  }

  // Forest groves across map (extra dense for Black Forest!)
  const groveCount = config.mapType === 'black_forest' ? 28 : config.mapType === 'arabia' ? 12 : 16;
  const treesPerGrove = config.mapType === 'black_forest' ? 10 : 6;
  for (let g = 0; g < groveCount; g++) {
    const gx = rng.range(90, width - 90);
    const gy = rng.range(90, height - 90);
    // Don't block dead center on Gold Rush
    if (config.mapType === 'gold_rush' && hypot(gx - cx, gy - cy) < 185) continue;
    let tooCloseToBase = false;
    for (const sc of spawnCenters) {
      if (hypot(gx - sc.x, gy - sc.y) < 175) tooCloseToBase = true;
    }
    if (tooCloseToBase) continue;
    for (let t = 0; t < treesPerGrove; t++) {
      addNode('wood', gx + rng.range(-48, 48), gy + rng.range(-48, 48), 380, 13);
    }
  }

  // Extra scattered mid-map food patches (deer/berries)
  for (let f = 0; f < 6; f++) {
    const a = (f / 6) * Math.PI * 2 + baseAngleOffset + 0.5;
    const dist = spawnRadius * 0.72;
    const fx = cx + cos(a) * dist;
    const fy = cy + sin(a) * dist;
    for (let k = 0; k < 3; k++) {
      addNode('food', fx + rng.range(-18, 18), fy + rng.range(-18, 18), 420, 12);
    }
  }

  // 5 Sacred Relics placed fairly around mid-map
  const relics: RelicEntity[] = [];
  for (let r = 0; r < 5; r++) {
    const a = baseAngleOffset + (r / 5) * Math.PI * 2 + 0.25;
    const dist = r === 0 ? 18 : spawnRadius * 0.52;
    relics.push({
      id: nextEntityId++,
      x: cx + cos(a) * dist,
      y: cy + sin(a) * dist,
      carrierUnitId: null,
      garrisonBuildingId: null,
      ownerId: null,
    });
  }

  const buildings: BuildingEntity[] = [];
  const units: UnitEntity[] = [];

  const players = ([0, 1, 2] as const).map((slotIdx) => {
    const slot = config.slots[slotIdx];
    const catalogModel = getModelById(slot.modelId);
    const model = slot.displayName
      ? {
          ...catalogModel,
          name: slot.displayName,
          shortName: slot.displayName.split('/').pop()!,
          provider: brandOf(slot.displayName),
        }
      : catalogModel;
    const resolvedCiv = slot.civ === 'auto' ? model.preferredCiv : slot.civ;
    const civMod = CIVILIZATIONS[resolvedCiv].modifiers;
    const base = spawnCenters[slotIdx];

    const fogGrid = new Uint8Array(fogCols * fogRows);
    if (config.fogMode === 'explored') {
      fogGrid.fill(1);
    } else if (config.fogMode === 'all_visible') {
      fogGrid.fill(2);
    }

    // Spawn Starting Town Center
    const tcDef = BUILDING_DEFS.town_center;
    const tcMod = getBuildingModifiers(config.activeFeatures, 'town_center');
    const tcHp = Math.round(tcDef.hp * (civMod.buildingHpMult ?? 1) * tcMod.hpMult);
    buildings.push({
      id: nextEntityId++,
      ownerId: slotIdx,
      type: 'town_center',
      x: base.x,
      y: base.y,
      radius: tcDef.radius,
      hp: tcHp,
      maxHp: tcHp,
      buildProgress: 1,
      complete: true,
      queue: [],
      attackCooldown: 0,
      garrisonedRelics: [],
      rallyPoint: {
        x: base.x + (cx - base.x) * 0.18,
        y: base.y + (cy - base.y) * 0.18,
      },
      lastDamagedAt: -99,
    });

    // Arena map: start with 2 defensive Watch Towers framing the base
    if (config.mapType === 'arena') {
      const toCenter = atan2(cy - base.y, cx - base.x);
      const twMod = getBuildingModifiers(config.activeFeatures, 'watch_tower');
      for (const offset of [-0.55, 0.55]) {
        const twDef = BUILDING_DEFS.watch_tower;
        const twHp = Math.round(twDef.hp * (civMod.buildingHpMult ?? 1) * twMod.hpMult);
        buildings.push({
          id: nextEntityId++,
          ownerId: slotIdx,
          type: 'watch_tower',
          x: base.x + cos(toCenter + offset) * 105,
          y: base.y + sin(toCenter + offset) * 105,
          radius: twDef.radius,
          hp: twHp,
          maxHp: twHp,
          buildProgress: 1,
          complete: true,
          queue: [],
          attackCooldown: 0,
          garrisonedRelics: [],
          rallyPoint: { x: cx, y: cy },
          lastDamagedAt: -99,
        });
      }
    }

    // Starting Villagers
    const vDef = UNIT_DEFS.villager;
    const vMod = getUnitStatModifiers(config.activeFeatures, 'villager');
    const vHp = Math.round(vDef.hp * vMod.hpMult);
    for (let v = 0; v < config.startingVillagers; v++) {
      const a = (v / config.startingVillagers) * Math.PI * 2;
      units.push({
        id: nextEntityId++,
        ownerId: slotIdx,
        type: 'villager',
        x: base.x + cos(a) * 52,
        y: base.y + sin(a) * 52,
        vx: 0,
        vy: 0,
        hp: vHp,
        maxHp: vHp,
        attack: Math.max(1, Math.round(vDef.attack * vMod.attackMult)),
        armor: Math.max(0, vDef.armor + vMod.armorFlat),
        range: Math.round(vDef.range * vMod.rangeMult),
        speed: Math.round(vDef.speed * vMod.speedMult),
        attackCooldown: 0,
        attackRate: Number((vDef.attackRate * vMod.attackRateMult).toFixed(2)),
        state: 'idle',
        targetPos: null,
        targetEntityId: null,
        targetNodeId: null,
        targetBuildingId: null,
        targetRelicId: null,
        carryType: null,
        carryAmount: 0,
        carryingRelicId: null,
        lastDamagedAt: -99,
        kills: 0,
      });
    }

    // Starting Scout Cavalry (classic AoE!)
    const sDef = UNIT_DEFS.scout;
    const sMod = getUnitStatModifiers(config.activeFeatures, 'scout');
    const sHp = Math.round(sDef.hp * (civMod.cavalryHpMult ?? 1) * sMod.hpMult);
    const sSpeed = Math.round(sDef.speed * (civMod.cavalrySpeedMult ?? 1) * sMod.speedMult);
    const toCenter = atan2(cy - base.y, cx - base.x);
    units.push({
      id: nextEntityId++,
      ownerId: slotIdx,
      type: 'scout',
      x: base.x + cos(toCenter) * 68,
      y: base.y + sin(toCenter) * 68,
      vx: 0,
      vy: 0,
      hp: sHp,
      maxHp: sHp,
      attack: Math.max(1, Math.round(sDef.attack * sMod.attackMult)),
      armor: Math.max(0, sDef.armor + sMod.armorFlat),
      range: Math.round(sDef.range * sMod.rangeMult),
      speed: sSpeed,
      attackCooldown: 0,
      attackRate: Number((sDef.attackRate * sMod.attackRateMult).toFixed(2)),
      state: 'idle',
      targetPos: null,
      targetEntityId: null,
      targetNodeId: null,
      targetBuildingId: null,
      targetRelicId: null,
      carryType: null,
      carryAmount: 0,
      carryingRelicId: null,
      lastDamagedAt: -99,
      kills: 0,
    });

    const p: PlayerState = {
      id: slotIdx,
      command: slot.control === 'orders' ? createCommandState() : null,
      config: slot,
      model,
      resolvedCiv,
      age: config.startingAge,
      advancingToAge: null,
      ageAdvanceProgress: 0,
      ageAdvanceTotal: 0,
      resources: { ...config.startingResources },
      popUsed: config.startingVillagers + 1,
      popCap: Math.min(config.popCap, 10),
      researchedTechs: [],
      alive: true,
      eliminatedAt: null,
      stance: config.startingAge >= 3 ? 'SIEGE_PUSH' : 'ECO_BOOM',
      targetEnemyId: null,
      score: 0,
      scoreBreakdown: { military: 0, economy: 0, technology: 0, society: 0 },
      relicsHeld: 0,
      wonderBuiltAt: null,
      wonderHoldTimer: 0,
      relicHoldTimer: 0,
      nextDecisionAt: 0.4 + slotIdx * 0.25,
      lastDecisionAt: 0,
      lastDecisionDurationMs: model.benchmarks.decisionLatencyMs,
      lastThought: `Initializing ${model.shortName} (${CIVILIZATIONS[resolvedCiv].name}) — evaluating map geometry & opening build order.`,
      baseCenter: base,
      fogGrid,
      knownEnemyComposition: {},
      telemetry: {
        totalGathered: { food: 0, wood: 0, gold: 0, stone: 0 },
        resourcesPerMin: 0,
        villagersTrained: 0,
        militaryTrained: 0,
        unitsKilled: 0,
        unitsLost: 0,
        buildingsBuilt: 0,
        buildingsRazed: 0,
        buildingsLost: 0,
        damageDealt: 0,
        idleVillagerSamples: 0,
        totalVillagerSamples: 0,
        ageTimings: { [config.startingAge]: 0 },
        decisionsMade: 0,
        totalThinkingMs: 0,
        avgLatencyMs: slot.control === 'orders' ? 0 : model.benchmarks.decisionLatencyMs,
        tokensUsed: 0,
        estimatedCostUsd: 0,
        currentEapm: slot.control === 'orders' ? 0 : model.rtsProfile.baseEapm,
        peakArmyValue: 0,
        relicGoldGenerated: 0,
      },
    };
    return p;
  }) as [PlayerState, PlayerState, PlayerState];

  return {
    config,
    seedNumber,
    width,
    height,
    fogCols,
    fogRows,
    terrain,
    timeSec: 0,
    tickCount: 0,
    players,
    units,
    buildings,
    resourceNodes,
    relics,
    projectiles: [],
    effects: [],
    events: [
      {
        id: 1,
        timeSec: 0,
        playerId: null,
        kind: 'system',
        title: `Match Started: ${config.name}`,
        detail: `Seed ${config.seed} • ${config.mapType.replace('_', ' ').toUpperCase()} • ${players
          .map((p) => `${p.model.shortName} (${CIVILIZATIONS[p.resolvedCiv].name})`)
          .join(' vs ')}`,
      },
    ],
    timeline: [],
    nextEntityId,
    nextEventId: 2,
    lastBattlePos: null,
    lastBattleAt: -99,
    councilProposals: [],
    nextAutoProposalAtSec: 75,
    victory: null,
    orderLog: [],
  };
}
