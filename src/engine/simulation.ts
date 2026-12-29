import { atan2, cos, hypot, sin } from './exactMath';
import { CIVILIZATIONS } from '../data/civilizations';
import { pushEvent, runAiDecisionCycle } from './aiController';
import {
  AGE_NAMES,
  BUILDING_DEFS,
  getResourceBagTotal,
  UNIT_DEFS,
} from './constants';
import {
  allActiveEffects,
  getBuildingModifiers,
  getGlobalDynamicModifiers,
  getUnitStatModifiers,
  tickCouncilDeliberations,
  unitMatchesTarget,
} from './council';
import { isWaterAt } from './mapGen';
import { EXECUTE_EVERY_TICKS, executeOrders } from './orderExecutor';
import {
  BuildingEntity,
  PlayerState,
  ResourceType,
  UnitEntity,
  UnitType,
  VictoryResult,
  WorldState,
} from './types';

function spawnTrainedUnit(world: WorldState, player: PlayerState, building: BuildingEntity, unitType: UnitType): UnitEntity {
  const def = UNIT_DEFS[unitType];
  const civMod = CIVILIZATIONS[player.resolvedCiv].modifiers;
  const techs = player.researchedTechs;

  let maxHp = def.hp;
  let attack = def.attack;
  let armor = def.armor;
  let range = def.range;
  let speed = def.speed;

  // Civ bonuses
  if (def.unitClass === 'cavalry') {
    if (civMod.cavalryHpMult) maxHp = Math.round(maxHp * civMod.cavalryHpMult);
    if (civMod.cavalrySpeedMult) speed = Math.round(speed * civMod.cavalrySpeedMult);
  }
  if (def.unitClass === 'archer' && civMod.archerRangeBonus) {
    range += Math.round(civMod.archerRangeBonus * 10);
  }
  if ((def.unitClass === 'infantry' || unitType === 'knight') && civMod.infantryArmorBonus) {
    armor += civMod.infantryArmorBonus;
  }

  // Dynamic Voted Feature Unit Stat Modifiers
  const dynU = getUnitStatModifiers(world.config.activeFeatures, unitType);
  maxHp = Math.max(15, Math.round(maxHp * dynU.hpMult));
  attack = Math.max(1, Math.round(attack * dynU.attackMult));
  speed = Math.max(18, Math.round(speed * dynU.speedMult));
  range = Math.max(14, Math.round(range * dynU.rangeMult));
  armor = Math.max(0, armor + dynU.armorFlat);
  const attackRate = Number(Math.max(0.35, def.attackRate * dynU.attackRateMult).toFixed(2));

  // Age scaling (Castle/Imperial veteran status)
  if (def.unitClass !== 'civilian' && def.unitClass !== 'monk') {
    if (player.age >= 3) {
      maxHp = Math.round(maxHp * 1.14);
      attack = Math.round(attack * 1.12);
    }
    if (player.age >= 4) {
      maxHp = Math.round(maxHp * 1.18);
      attack = Math.round(attack * 1.16);
      armor += 1;
    }
  }

  // Tech upgrades
  if (unitType === 'villager') {
    if (techs.includes('loom')) {
      maxHp += 15;
      armor += 1;
    }
    if (techs.includes('wheelbarrow')) {
      speed = Math.round(speed * 1.15);
    }
  } else {
    if (techs.includes('scale_armor')) armor += 1;
    if (def.unitClass === 'infantry' || def.unitClass === 'cavalry') {
      if (techs.includes('forging')) attack += 2;
      if (techs.includes('iron_casting')) attack += 3;
    }
    if (def.unitClass === 'archer') {
      if (techs.includes('fletching')) {
        attack += 2;
        range += 12;
      }
      if (techs.includes('bodkin_arrow')) {
        attack += 3;
        range += 14;
      }
    }
    if (techs.includes('chemistry') && (def.unitClass === 'archer' || def.unitClass === 'siege')) {
      attack = Math.round(attack * 1.22);
    }
  }

  const angle = atan2(building.rallyPoint.y - building.y, building.rallyPoint.x - building.x);
  const spawnDist = building.radius + 14;
  const x = Math.max(30, Math.min(world.width - 30, building.x + cos(angle) * spawnDist));
  const y = Math.max(30, Math.min(world.height - 30, building.y + sin(angle) * spawnDist));

  const unit: UnitEntity = {
    id: world.nextEntityId++,
    ownerId: player.id,
    type: unitType,
    x,
    y,
    vx: 0,
    vy: 0,
    hp: maxHp,
    maxHp,
    attack,
    armor,
    range,
    speed,
    attackCooldown: 0,
    attackRate,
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
  };

  world.units.push(unit);
  if (unitType === 'villager') {
    player.telemetry.villagersTrained += 1;
  } else {
    player.telemetry.militaryTrained += 1;
  }
  return unit;
}

function moveUnitToward(world: WorldState, u: UnitEntity, tx: number, ty: number, dt: number): boolean {
  const dx = tx - u.x;
  const dy = ty - u.y;
  const dist = hypot(dx, dy);
  if (dist < 4) {
    u.vx = 0;
    u.vy = 0;
    return true;
  }
  const step = Math.min(dist, u.speed * dt);
  const nx = u.x + (dx / dist) * step;
  const ny = u.y + (dy / dist) * step;

  if (!isWaterAt(world, nx, ny)) {
    u.vx = (nx - u.x) / Math.max(0.001, dt);
    u.vy = (ny - u.y) / Math.max(0.001, dt);
    u.x = Math.max(20, Math.min(world.width - 20, nx));
    u.y = Math.max(20, Math.min(world.height - 20, ny));
  } else {
    // Steer gently around water toward bridges / center
    const altAngle = atan2(dy, dx) + 0.65;
    const ax = u.x + cos(altAngle) * step;
    const ay = u.y + sin(altAngle) * step;
    if (!isWaterAt(world, ax, ay)) {
      u.x = Math.max(20, Math.min(world.width - 20, ax));
      u.y = Math.max(20, Math.min(world.height - 20, ay));
    } else {
      const altAngle2 = atan2(dy, dx) - 0.65;
      const bx = u.x + cos(altAngle2) * step;
      const by = u.y + sin(altAngle2) * step;
      if (!isWaterAt(world, bx, by)) {
        u.x = Math.max(20, Math.min(world.width - 20, bx));
        u.y = Math.max(20, Math.min(world.height - 20, by));
      }
    }
  }
  return dist <= step + 2;
}

function findNearestDropOff(world: WorldState, playerId: number, x: number, y: number, rType: ResourceType): BuildingEntity | null {
  let best: BuildingEntity | null = null;
  let bestDist = Infinity;
  for (const b of world.buildings) {
    if (b.ownerId !== playerId || !b.complete) continue;
    const dropFor = BUILDING_DEFS[b.type].dropOffFor;
    if (!dropFor || !dropFor.includes(rType)) continue;
    const d = hypot(b.x - x, b.y - y);
    if (d < bestDist) {
      bestDist = d;
      best = b;
    }
  }
  return best;
}

function dealDamageToUnit(world: WorldState, attackerOwnerId: 0 | 1 | 2, target: UnitEntity, rawDamage: number, attackerUnit?: UnitEntity): void {
  const dmg = Math.max(2, Math.round(rawDamage - target.armor));
  target.hp -= dmg;
  target.lastDamagedAt = world.timeSec;
  world.players[attackerOwnerId].telemetry.damageDealt += dmg;
  world.lastBattlePos = { x: target.x, y: target.y };
  world.lastBattleAt = world.timeSec;

  if (target.hp <= 0) {
    world.players[attackerOwnerId].telemetry.unitsKilled += 1;
    world.players[target.ownerId].telemetry.unitsLost += 1;
    if (attackerUnit) {
      attackerUnit.kills += 1;
    }

    // Dynamic Voted Features: On-Kill Rewards & Death Novas!
    const effects = allActiveEffects(world.config.activeFeatures);
    for (const eff of effects) {
      if (eff.kind === 'on_kill_reward') {
        if (eff.stat === 'bounty') {
          const res = eff.target as ResourceType;
          const att = world.players[attackerOwnerId];
          if (res in att.resources) {
            att.resources[res] += eff.value;
            att.telemetry.totalGathered[res] += eff.value;
            world.effects.push({
              id: world.nextEntityId++,
              kind: 'bounty_pop',
              x: target.x,
              y: target.y,
              age: 0,
              maxAge: 1.15,
              radius: 14,
              color: '#fde047',
              label: `+${eff.value}${res[0]}`,
            });
          }
        } else if (eff.stat === 'heal' && attackerUnit && attackerUnit.hp > 0) {
          attackerUnit.hp = Math.min(attackerUnit.maxHp, attackerUnit.hp + eff.value);
          world.effects.push({
            id: world.nextEntityId++,
            kind: 'heal_ring',
            x: attackerUnit.x,
            y: attackerUnit.y,
            age: 0,
            maxAge: 0.6,
            radius: 16,
            color: '#4ade80',
          });
        } else if (eff.stat === 'veteran_stack' && attackerUnit && attackerUnit.hp > 0) {
          attackerUnit.veteran = true;
          attackerUnit.attack += eff.value;
          attackerUnit.maxHp += 12;
          attackerUnit.hp = Math.min(attackerUnit.maxHp, attackerUnit.hp + 15);
          world.effects.push({
            id: world.nextEntityId++,
            kind: 'bounty_pop',
            x: attackerUnit.x,
            y: attackerUnit.y,
            age: 0,
            maxAge: 1.2,
            radius: 16,
            color: '#facc15',
            label: `★+${eff.value}ATK`,
          });
        }
      } else if (eff.kind === 'death_nova' && unitMatchesTarget(target.type, eff.target)) {
        // Martyr explosion hurts surrounding enemy units of the dying unit!
        world.effects.push({
          id: world.nextEntityId++,
          kind: 'explosion',
          x: target.x,
          y: target.y,
          age: 0,
          maxAge: 0.7,
          radius: 48,
          color: '#f97316',
        });
        for (const nearby of world.units) {
          if (nearby.ownerId === target.ownerId || nearby.hp <= 0) continue;
          if (hypot(nearby.x - target.x, nearby.y - target.y) <= 52) {
            nearby.hp -= Math.max(2, eff.value - nearby.armor);
            nearby.lastDamagedAt = world.timeSec;
          }
        }
      }
    }

    // Drop carried relic if a monk dies!
    if (target.carryingRelicId !== null) {
      const relic = world.relics.find((r) => r.id === target.carryingRelicId);
      if (relic) {
        relic.carrierUnitId = null;
        relic.ownerId = null;
        relic.x = target.x;
        relic.y = target.y;
      }
    }

    world.effects.push({
      id: world.nextEntityId++,
      kind: 'hit_spark',
      x: target.x,
      y: target.y,
      age: 0,
      maxAge: 0.45,
      radius: 14,
      color: world.players[target.ownerId].config.teamColor,
    });
  }
}

function dealDamageToBuilding(world: WorldState, attackerOwnerId: 0 | 1 | 2, target: BuildingEntity, rawDamage: number): void {
  const dmg = Math.max(3, Math.round(rawDamage));
  target.hp -= dmg;
  target.lastDamagedAt = world.timeSec;
  world.players[attackerOwnerId].telemetry.damageDealt += dmg;
  world.lastBattlePos = { x: target.x, y: target.y };
  world.lastBattleAt = world.timeSec;

  if (target.hp <= 0) {
    world.players[attackerOwnerId].telemetry.buildingsRazed += 1;
    world.players[target.ownerId].telemetry.buildingsLost += 1;

    // Dynamic Voted Feature: On-Raze Pillaging Loot
    for (const eff of allActiveEffects(world.config.activeFeatures)) {
      if (eff.kind !== 'on_raze_loot') continue;
      const att = world.players[attackerOwnerId];
      if (eff.target === 'all') {
        const each = Math.round(eff.value / 2);
        att.resources.food += each;
        att.resources.wood += each;
        att.resources.gold += each;
        att.resources.stone += each;
        att.telemetry.totalGathered.food += each;
        att.telemetry.totalGathered.wood += each;
        att.telemetry.totalGathered.gold += each;
        att.telemetry.totalGathered.stone += each;
        world.effects.push({
          id: world.nextEntityId++,
          kind: 'bounty_pop',
          x: target.x,
          y: target.y,
          age: 0,
          maxAge: 1.5,
          radius: 26,
          color: '#fb923c',
          label: `+${each * 4} LOOT!`,
        });
      } else {
        const res = eff.target as ResourceType;
        if (res in att.resources) {
          att.resources[res] += eff.value;
          att.telemetry.totalGathered[res] += eff.value;
          world.effects.push({
            id: world.nextEntityId++,
            kind: 'bounty_pop',
            x: target.x,
            y: target.y,
            age: 0,
            maxAge: 1.5,
            radius: 24,
            color: '#fb923c',
            label: `+${eff.value} ${res.toUpperCase()}!`,
          });
        }
      }
    }

    // Release any garrisoned relics!
    for (const relicId of target.garrisonedRelics) {
      const relic = world.relics.find((r) => r.id === relicId);
      if (relic) {
        relic.garrisonBuildingId = null;
        relic.ownerId = null;
        relic.x = target.x + 15;
        relic.y = target.y + 15;
      }
    }
    target.garrisonedRelics = [];

    if (target.type === 'wonder') {
      world.players[target.ownerId].wonderBuiltAt = null;
      world.players[target.ownerId].wonderHoldTimer = 0;
      pushEvent(world, {
        playerId: attackerOwnerId,
        kind: 'wonder',
        title: `${world.players[attackerOwnerId].model.shortName} DESTROYED ${world.players[target.ownerId].model.shortName}'s Wonder!`,
        detail: `The Wonder countdown has been shattered in a devastating siege.`,
        x: target.x,
        y: target.y,
      });
    } else if (target.type === 'town_center' || target.type === 'castle') {
      pushEvent(world, {
        playerId: attackerOwnerId,
        kind: 'combat',
        title: `${world.players[attackerOwnerId].model.shortName} razed ${world.players[target.ownerId].model.shortName}'s ${BUILDING_DEFS[target.type].name}!`,
        detail: `Major infrastructure loss on the battlefield.`,
        x: target.x,
        y: target.y,
      });
    }

    world.effects.push({
      id: world.nextEntityId++,
      kind: 'building_collapse',
      x: target.x,
      y: target.y,
      age: 0,
      maxAge: 1.1,
      radius: target.radius * 1.7,
      color: '#f97316',
    });
  }
}

const RESOURCE_KEYS: readonly ResourceType[] = ['food', 'wood', 'gold', 'stone'];

function revealFogCircle(
  world: WorldState,
  grid: Uint8Array,
  cellW: number,
  cellH: number,
  visionMult: number,
  wx: number,
  wy: number,
  sight: number
): void {
  const r = sight * visionMult;
  const minC = Math.max(0, Math.floor((wx - r) / cellW));
  const maxC = Math.min(world.fogCols - 1, Math.floor((wx + r) / cellW));
  const minR = Math.max(0, Math.floor((wy - r) / cellH));
  const maxR = Math.min(world.fogRows - 1, Math.floor((wy + r) / cellH));
  const rSq = r * r;
  const fogCols = world.fogCols;
  for (let row = minR; row <= maxR; row++) {
    const cy = (row + 0.5) * cellH;
    const dy = cy - wy;
    const dySq = dy * dy;
    const rowOff = row * fogCols;
    for (let col = minC; col <= maxC; col++) {
      const cx = (col + 0.5) * cellW;
      const dx = cx - wx;
      if (dx * dx + dySq <= rSq) {
        grid[rowOff + col] = 2;
      }
    }
  }
}

function updateFogGrids(world: WorldState): void {
  if (world.config.fogMode === 'all_visible') return;
  const cellW = world.width / world.fogCols;
  const cellH = world.height / world.fogRows;
  const dynGlobal = getGlobalDynamicModifiers(world.config.activeFeatures);

  for (const player of world.players) {
    if (!player.alive) continue;
    const grid = player.fogGrid;
    // Downgrade live visible (2) to explored (1)
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] === 2) grid[i] = 1;
    }

    // Order-driven players get no benchmark-derived bonus: only their orders may set them apart
    const traitSight = player.command ? 1 : 0.92 + (player.model.rtsProfile.mapVision / 100) * 0.28;
    const visionMult = traitSight * dynGlobal.sightMult;

    for (const u of world.units) {
      if (u.ownerId === player.id) revealFogCircle(world, grid, cellW, cellH, visionMult, u.x, u.y, UNIT_DEFS[u.type].sight);
    }
    for (const b of world.buildings) {
      if (b.ownerId === player.id) revealFogCircle(world, grid, cellW, cellH, visionMult, b.x, b.y, BUILDING_DEFS[b.type].sight);
    }
  }
}

function updateScoresAndPop(world: WorldState): void {
  for (const p of world.players) {
    let popUsed = 0;
    let popCap = 0;
    let armyValue = 0;
    let militaryScore = 0;
    let buildingValue = 0;
    let relicsHeld = 0;

    for (const u of world.units) {
      if (u.ownerId !== p.id) continue;
      popUsed += 1;
      const def = UNIT_DEFS[u.type];
      const val = getResourceBagTotal(def.cost);
      if (def.unitClass !== 'civilian') {
        armyValue += val;
        militaryScore += Math.round(val * 0.35);
      }
    }

    for (const b of world.buildings) {
      if (b.ownerId !== p.id) continue;
      const def = BUILDING_DEFS[b.type];
      if (b.complete) {
        popCap += def.popProvided;
        buildingValue += getResourceBagTotal(def.cost);
        relicsHeld += b.garrisonedRelics.length;
      }
    }

    const dynGlobal = getGlobalDynamicModifiers(world.config.activeFeatures);
    p.popUsed = popUsed;
    p.popCap = Math.min(world.config.popCap + dynGlobal.popCapBonus, popCap + dynGlobal.popCapBonus);
    p.relicsHeld = relicsHeld;
    p.telemetry.peakArmyValue = Math.max(p.telemetry.peakArmyValue, armyValue);

    const totalGathered = getResourceBagTotal(p.telemetry.totalGathered);
    p.telemetry.resourcesPerMin =
      world.timeSec > 5 ? Math.round((totalGathered / world.timeSec) * 60) : 0;

    const military =
      militaryScore + p.telemetry.unitsKilled * 38 + p.telemetry.buildingsRazed * 110;
    const economy = Math.round(
      totalGathered * 0.14 + getResourceBagTotal(p.resources) * 0.12 + popUsed * 18
    );
    const technology =
      (p.age - 1) * 420 + p.researchedTechs.length * 145;
    const society =
      Math.round(buildingValue * 0.18) +
      relicsHeld * 350 +
      (p.wonderBuiltAt !== null ? 1100 : 0);

    p.scoreBreakdown = { military, economy, technology, society };
    p.score = military + economy + technology + society;
  }
}

function buildAttributionInsights(world: WorldState, winner: PlayerState): string[] {
  if (winner.command) {
    // Report only what happened; the catalog traits played no part in this result
    const t = winner.telemetry;
    return [
      `Gathered ${Math.round(getResourceBagTotal(t.totalGathered)).toLocaleString()} resources and reached ${AGE_NAMES[winner.age]}.`,
      `${t.unitsKilled} kills, ${t.unitsLost} losses, ${t.buildingsRazed} buildings razed.`,
      `${t.decisionsMade} replies, ${t.avgLatencyMs}ms average latency, ${t.tokensUsed.toLocaleString()} tokens, $${t.estimatedCostUsd.toFixed(3)}.`,
    ];
  }
  const insights: string[] = [];
  const others = world.players.filter((p) => p.id !== winner.id);
  const avgOtherGathered =
    others.reduce((s, p) => s + getResourceBagTotal(p.telemetry.totalGathered), 0) / Math.max(1, others.length);
  const winnerGathered = getResourceBagTotal(winner.telemetry.totalGathered);

  if (winnerGathered > avgOtherGathered * 1.08) {
    const pct = Math.round(((winnerGathered / Math.max(1, avgOtherGathered)) - 1) * 100);
    insights.push(
      `Economic Edge (+${pct}% resources gathered): ${winner.model.shortName}'s Macro IQ (${winner.model.rtsProfile.macroIQ}) and Eco Discipline (${winner.model.rtsProfile.ecoDiscipline}) sustained ${winner.telemetry.resourcesPerMin.toLocaleString()} res/min.`
    );
  }

  const kd = winner.telemetry.unitsKilled / Math.max(1, winner.telemetry.unitsLost);
  if (kd >= 1.15) {
    insights.push(
      `Tactical Counter-Play (${kd.toFixed(2)} K/D ratio): ${winner.model.benchmarks.arcAgi}% ARC-AGI adaptation drove ${winner.telemetry.unitsKilled} kills vs ${winner.telemetry.unitsLost} losses.`
    );
  }

  if (winner.relicsHeld >= 2) {
    insights.push(
      `Long-Context Map Control (${winner.model.benchmarks.contextWindowK}K context): Captured ${winner.relicsHeld} Sacred Relics generating +${Math.round(winner.telemetry.relicGoldGenerated)} passive Gold.`
    );
  }

  if (winner.model.rtsProfile.microSpeed >= 80) {
    insights.push(
      `Low-Latency Tempo (${winner.model.benchmarks.decisionLatencyMs}ms TTFT): Executed ${winner.telemetry.decisionsMade} decisions at ~${winner.telemetry.currentEapm} eAPM.`
    );
  } else {
    insights.push(
      `Deep Reasoning Efficiency (${winner.model.benchmarks.gpqaDiamond}% GPQA Diamond): Reached ${AGE_NAMES[winner.age]} with ${winner.researchedTechs.length} technologies researched.`
    );
  }

  const costPer1kScore = (winner.telemetry.estimatedCostUsd / Math.max(1, winner.score)) * 1000;
  insights.push(
    `Compute Telemetry: ${(winner.telemetry.tokensUsed / 1000).toFixed(1)}K simulated tokens ($${winner.telemetry.estimatedCostUsd.toFixed(3)} est. API cost, $${costPer1kScore.toFixed(4)} per 1k score).`
  );

  return insights.slice(0, 4);
}

function checkVictoryConditions(world: WorldState, dt: number): VictoryResult | null {
  const v = world.config.victory;

  // Check eliminations first
  for (const p of world.players) {
    if (!p.alive) continue;
    const hasBuilding = world.buildings.some((b) => b.ownerId === p.id);
    const hasUnit = world.units.some((u) => u.ownerId === p.id);
    const hasTC = world.buildings.some((b) => b.ownerId === p.id && b.type === 'town_center');
    const hasVillager = world.units.some((u) => u.ownerId === p.id && u.type === 'villager');
    if ((!hasBuilding && !hasUnit) || (!hasTC && !hasVillager && !world.units.some((u) => u.ownerId === p.id && UNIT_DEFS[u.type].unitClass !== 'civilian'))) {
      p.alive = false;
      p.eliminatedAt = world.timeSec;
      pushEvent(world, {
        playerId: p.id,
        kind: 'elimination',
        title: `${p.model.shortName} (${CIVILIZATIONS[p.resolvedCiv].name}) has been ELIMINATED!`,
        detail: `All command infrastructure and remaining forces have fallen.`,
        x: p.baseCenter.x,
        y: p.baseCenter.y,
      });
    }
  }

  // 1. Conquest Victory
  if (v.conquest) {
    const alive = world.players.filter((p) => p.alive);
    if (alive.length === 1) {
      const w = alive[0];
      return {
        winnerId: w.id,
        reason: 'conquest',
        reasonLabel: 'Conquest Victory',
        summary: `${w.model.name} conquered both rival empires to stand alone as Supreme Sovereign.`,
        decidedAtSec: world.timeSec,
        attributionInsights: buildAttributionInsights(world, w),
      };
    }
  }

  // 2. Wonder Victory
  if (v.wonderEnabled) {
    for (const p of world.players) {
      if (!p.alive) continue;
      const completeWonder = world.buildings.find((b) => b.ownerId === p.id && b.type === 'wonder' && b.complete);
      if (completeWonder) {
        if (p.wonderBuiltAt === null) {
          p.wonderBuiltAt = world.timeSec;
          pushEvent(world, {
            playerId: p.id,
            kind: 'wonder',
            title: `${p.model.shortName} COMPLETED THEIR WONDER!`,
            detail: `Hold for ${v.wonderHoldSeconds}s to claim Wonder Victory!`,
            x: completeWonder.x,
            y: completeWonder.y,
          });
        }
        p.wonderHoldTimer += dt;
        if (p.wonderHoldTimer >= v.wonderHoldSeconds) {
          return {
            winnerId: p.id,
            reason: 'wonder',
            reasonLabel: 'Wonder Victory',
            summary: `${p.model.name} constructed and defended an Imperial Wonder for ${v.wonderHoldSeconds}s.`,
            decidedAtSec: world.timeSec,
            attributionInsights: buildAttributionInsights(world, p),
          };
        }
      } else {
        p.wonderHoldTimer = 0;
      }
    }
  }

  // 3. Relic Victory
  if (v.relicsEnabled) {
    for (const p of world.players) {
      if (!p.alive) continue;
      if (p.relicsHeld >= 5) {
        p.relicHoldTimer += dt;
        if (p.relicHoldTimer >= v.relicHoldSeconds) {
          return {
            winnerId: p.id,
            reason: 'relics',
            reasonLabel: 'Sacred Relic Victory',
            summary: `${p.model.name} captured and safeguarded all 5 Sacred Relics for ${v.relicHoldSeconds}s.`,
            decidedAtSec: world.timeSec,
            attributionInsights: buildAttributionInsights(world, p),
          };
        }
      } else {
        p.relicHoldTimer = 0;
      }
    }
  }

  // 4. Imperial Age Race
  if (v.imperialRaceEnabled) {
    for (const p of world.players) {
      if (!p.alive) continue;
      const hasCastle = world.buildings.some((b) => b.ownerId === p.id && b.type === 'castle' && b.complete);
      if (p.age >= 4 && hasCastle) {
        return {
          winnerId: p.id,
          reason: 'imperial_race',
          reasonLabel: 'Imperial Supremacy Race',
          summary: `${p.model.name} won the tech race by reaching Imperial Age with a completed Castle first.`,
          decidedAtSec: world.timeSec,
          attributionInsights: buildAttributionInsights(world, p),
        };
      }
    }
  }

  // 5. Score Target
  if (v.scoreTargetEnabled) {
    const leader = [...world.players].filter((p) => p.alive).sort((a, b) => b.score - a.score)[0];
    if (leader && leader.score >= v.scoreTarget) {
      return {
        winnerId: leader.id,
        reason: 'score_target',
        reasonLabel: `Score Target (${v.scoreTarget.toLocaleString()} pts)`,
        summary: `${leader.model.name} reached the ${v.scoreTarget.toLocaleString()} Composite Score threshold first.`,
        decidedAtSec: world.timeSec,
        attributionInsights: buildAttributionInsights(world, leader),
      };
    }
  }

  // 6. Economic Resource Target
  if (v.resourceTargetEnabled) {
    for (const p of world.players) {
      if (!p.alive) continue;
      const gathered = getResourceBagTotal(p.telemetry.totalGathered);
      if (gathered >= v.resourceTarget) {
        return {
          winnerId: p.id,
          reason: 'resource_target',
          reasonLabel: `Economic Domination (${v.resourceTarget.toLocaleString()} Res)`,
          summary: `${p.model.name} harvested ${gathered.toLocaleString()} total resources to claim Economic Domination.`,
          decidedAtSec: world.timeSec,
          attributionInsights: buildAttributionInsights(world, p),
        };
      }
    }
  }

  // 7. Military Kills Target
  if (v.killsTargetEnabled) {
    for (const p of world.players) {
      if (!p.alive) continue;
      if (p.telemetry.unitsKilled >= v.killsTarget) {
        return {
          winnerId: p.id,
          reason: 'kills_target',
          reasonLabel: `Warlord Target (${v.killsTarget} Kills)`,
          summary: `${p.model.name} achieved ${p.telemetry.unitsKilled} battlefield eliminations first.`,
          decidedAtSec: world.timeSec,
          attributionInsights: buildAttributionInsights(world, p),
        };
      }
    }
  }

  // 8. Time Limit (Score Victory)
  if (v.timeLimitEnabled && world.timeSec >= v.timeLimitMinutes * 60) {
    const ranked = [...world.players].sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      return b.score - a.score;
    });
    const w = ranked[0];
    return {
      winnerId: w.id,
      reason: 'time_limit',
      reasonLabel: `Time Limit Score Victory (${v.timeLimitMinutes}m)`,
      summary: `Clock expired at ${v.timeLimitMinutes}:00 — ${w.model.name} won with ${w.score.toLocaleString()} Composite Score.`,
      decidedAtSec: world.timeSec,
      attributionInsights: buildAttributionInsights(world, w),
    };
  }

  return null;
}

/** Game seconds per tick. Changing this changes match outcomes, so results only compare at equal values. */
export const SIM_DT = 0.05;

type GlobalDynamicMods = ReturnType<typeof getGlobalDynamicModifiers>;

function stepPlayerEconomyAndAges(world: WorldState, dynGlobal: GlobalDynamicMods): void {
  for (const player of world.players) {
    if (!player.alive) continue;

    // Dynamic Voted Feature: Passive Skyfall Resource Trickles
    for (const rKey of RESOURCE_KEYS) {
      const trick = dynGlobal.passiveTrickles[rKey];
      if (trick > 0) {
        const gain = trick * SIM_DT;
        player.resources[rKey] += gain;
        player.telemetry.totalGathered[rKey] += gain;
      }
    }

    if (player.relicsHeld > 0) {
      const goldGain = player.relicsHeld * 1.15 * dynGlobal.relicGoldMult * SIM_DT;
      player.resources.gold += goldGain;
      player.telemetry.totalGathered.gold += goldGain;
      player.telemetry.relicGoldGenerated += goldGain;
    }

    if (player.advancingToAge !== null) {
      player.ageAdvanceProgress += SIM_DT;
      if (player.ageAdvanceProgress >= player.ageAdvanceTotal) {
        const newAge = player.advancingToAge;
        player.age = newAge;
        player.advancingToAge = null;
        player.ageAdvanceProgress = 0;
        player.telemetry.ageTimings[newAge] = world.timeSec;

        const tc = world.buildings.find((b) => b.ownerId === player.id && b.type === 'town_center');
        const ex = tc?.x ?? player.baseCenter.x;
        const ey = tc?.y ?? player.baseCenter.y;
        world.effects.push({
          id: world.nextEntityId++,
          kind: 'age_up',
          x: ex,
          y: ey,
          age: 0,
          maxAge: 2.2,
          radius: 95,
          color: '#eab308',
          label: `${AGE_NAMES[newAge].toUpperCase()}!`,
        });

        pushEvent(world, {
          playerId: player.id,
          kind: 'age_up',
          title: `${player.model.shortName} reached ${AGE_NAMES[newAge]}!`,
          detail: `${CIVILIZATIONS[player.resolvedCiv].name} unlocked Age ${newAge} units, structures, and upgrades.`,
          x: ex,
          y: ey,
        });
      }
    }
  }
}

function stepBuildings(world: WorldState, dynGlobal: GlobalDynamicMods): void {
  for (const b of world.buildings) {
    if (!b.complete) continue;
    const owner = world.players[b.ownerId];
    if (!owner.alive) continue;

    const bMod = getBuildingModifiers(world.config.activeFeatures, b.type);

    // Dynamic Voted Feature: Building Regeneration / Auto-Repair
    if (bMod.autoRepairPerSec > 0 && b.hp < b.maxHp) {
      b.hp = Math.min(b.maxHp, b.hp + bMod.autoRepairPerSec * SIM_DT);
    }

    if (b.queue.length > 0 && owner.popUsed < owner.popCap) {
      const current = b.queue[0];
      current.progress += SIM_DT;
      if (current.progress >= current.totalTime) {
        b.queue.shift();
        spawnTrainedUnit(world, owner, b, current.unitType);
      }
    }

    const def = BUILDING_DEFS[b.type];
    const effAttack = bMod.weaponOverride ? Math.max(def.attack ?? 0, bMod.weaponOverride.damage) : def.attack;
    const effRangeBase = bMod.weaponOverride ? Math.max(def.attackRange ?? 0, bMod.weaponOverride.range) : def.attackRange;
    const effRate = bMod.weaponOverride ? bMod.weaponOverride.rate : def.attackRate;

    if (effAttack && effRangeBase && effRate) {
      b.attackCooldown -= SIM_DT;
      if (b.attackCooldown <= 0) {
        const civMod = CIVILIZATIONS[owner.resolvedCiv].modifiers;
        const techRange =
          (owner.researchedTechs.includes('fletching') ? 12 : 0) +
          (owner.researchedTechs.includes('bodkin_arrow') ? 14 : 0);
        const effRange = effRangeBase + (civMod.towerRangeBonus ?? 0) * 10 + techRange;

        let target: UnitEntity | null = null;
        let minDist = effRange;
        for (const u of world.units) {
          if (u.ownerId === b.ownerId || u.hp <= 0) continue;
          const d = hypot(u.x - b.x, u.y - b.y);
          if (d < minDist) {
            minDist = d;
            target = u;
          }
        }
        if (target) {
          b.attackCooldown = effRate;
          const techAtk =
            (owner.researchedTechs.includes('fletching') ? 2 : 0) +
            (owner.researchedTechs.includes('bodkin_arrow') ? 3 : 0);
          const projKind =
            bMod.weaponOverride?.kind ??
            (dynGlobal.flamingBonusDmg > 0
              ? 'flaming_bolt'
              : b.type === 'castle'
                ? 'bolt'
                : 'arrow');
          const splash = projKind === 'boulder' ? Math.round(32 * dynGlobal.megaSplashMult) : 0;
          world.projectiles.push({
            id: world.nextEntityId++,
            ownerId: b.ownerId,
            kind: projKind,
            startX: b.x,
            startY: b.y - 14,
            x: b.x,
            y: b.y - 14,
            targetX: target.x,
            targetY: target.y,
            progress: 0,
            duration: Math.max(0.18, minDist / (projKind === 'boulder' ? 250 : 380)),
            damage: effAttack + techAtk + dynGlobal.flamingBonusDmg,
            splashRadius: splash,
            targetUnitId: target.id,
            targetBuildingId: null,
            color: projKind === 'flaming_bolt' ? '#fb923c' : owner.config.teamColorLight,
          });
        }
      }
    }
  }
}

function stepUnits(world: WorldState, dynGlobal: GlobalDynamicMods): void {
  for (const u of world.units) {
    if (u.hp <= 0) continue;
    const owner = world.players[u.ownerId];
    const def = UNIT_DEFS[u.type];
    u.attackCooldown = Math.max(0, u.attackCooldown - SIM_DT);

    // Sample idle villagers for Eco Discipline telemetry
    if (u.type === 'villager' && world.tickCount % 20 === 0) {
      owner.telemetry.totalVillagerSamples += 1;
      if (u.state === 'idle') owner.telemetry.idleVillagerSamples += 1;
    }

    // ---- VILLAGER LOGIC ----
    if (u.type === 'villager') {
      if (u.state === 'building' && u.targetBuildingId !== null) {
        const b = world.buildings.find((bld) => bld.id === u.targetBuildingId);
        if (!b || b.complete || b.hp <= 0) {
          u.state = 'idle';
          u.targetBuildingId = null;
        } else {
          const dist = hypot(b.x - u.x, b.y - u.y);
          if (dist > b.radius + 14) {
            moveUnitToward(world, u, b.x, b.y, SIM_DT);
          } else {
            const bDef = BUILDING_DEFS[b.type];
            const progressGain = SIM_DT / bDef.buildTime;
            b.buildProgress = Math.min(1, b.buildProgress + progressGain);
            b.hp = Math.min(b.maxHp, b.hp + b.maxHp * progressGain * 0.9);
            if (b.buildProgress >= 1) {
              b.complete = true;
              b.hp = b.maxHp;
              u.state = 'idle';
              u.targetBuildingId = null;
            }
          }
        }
        continue;
      }

      if (u.state === 'gathering' && u.targetNodeId !== null) {
        const node = world.resourceNodes.find((n) => n.id === u.targetNodeId);
        if (!node || node.amount <= 0) {
          if (u.carryAmount > 0 && u.carryType) {
            u.state = 'returning';
          } else {
            u.state = 'idle';
            u.targetNodeId = null;
          }
        } else {
          const dist = hypot(node.x - u.x, node.y - u.y);
          if (dist > node.radius + 14) {
            moveUnitToward(world, u, node.x, node.y, SIM_DT);
          } else {
            const civMod = CIVILIZATIONS[owner.resolvedCiv].modifiers;
            let rate = 11.5 * (civMod.gatherRateMult ?? 1);
            if (node.type === 'wood' && owner.researchedTechs.includes('double_bit_axe')) rate *= 1.2;
            if (node.type === 'food' && owner.researchedTechs.includes('horse_collar')) rate *= 1.2;
            if ((node.type === 'gold' || node.type === 'stone') && owner.researchedTechs.includes('gold_mining')) rate *= 1.18;
            // Subtle Eco Discipline efficiency scaling + Dynamic Economy Mods
            const traitGather = owner.command ? 1 : 0.92 + (owner.model.rtsProfile.ecoDiscipline / 100) * 0.14;
            rate *= traitGather * dynGlobal.gatherRateMult;

            const cap = Math.round((owner.researchedTechs.includes('wheelbarrow') ? 22 : 17) * dynGlobal.carryCapMult);
            const amount = Math.min(node.amount, rate * SIM_DT, cap - u.carryAmount);
            node.amount -= amount;
            u.carryType = node.type;
            u.carryAmount += amount;
            if (u.carryAmount >= cap - 0.1 || node.amount <= 0.1) {
              u.state = 'returning';
            }
          }
        }
        continue;
      }

      if (u.state === 'returning') {
        const rType = u.carryType ?? 'food';
        const dropOff = findNearestDropOff(world, u.ownerId, u.x, u.y, rType);
        if (!dropOff) {
          u.state = 'idle';
          continue;
        }
        const dist = hypot(dropOff.x - u.x, dropOff.y - u.y);
        if (dist > dropOff.radius + 15) {
          moveUnitToward(world, u, dropOff.x, dropOff.y, SIM_DT);
        } else {
          owner.resources[rType] += u.carryAmount;
          owner.telemetry.totalGathered[rType] += u.carryAmount;
          u.carryAmount = 0;
          const node = world.resourceNodes.find((n) => n.id === u.targetNodeId && n.amount > 0);
          if (node) {
            u.state = 'gathering';
          } else {
            u.state = 'idle';
            u.targetNodeId = null;
          }
        }
        continue;
      }

      if (u.state === 'moving' && u.targetPos) {
        if (moveUnitToward(world, u, u.targetPos.x, u.targetPos.y, SIM_DT)) {
          u.state = 'idle';
          u.targetPos = null;
        }
      }
      continue;
    }

    // ---- MONK LOGIC ----
    if (u.type === 'monk') {
      if (u.carryingRelicId !== null) {
        const relic = world.relics.find((r) => r.id === u.carryingRelicId);
        if (relic) {
          relic.x = u.x;
          relic.y = u.y - 8;
        }
        const mon = world.buildings.find(
          (b) => b.id === u.targetBuildingId && b.ownerId === u.ownerId && b.type === 'monastery' && b.complete
        ) ?? world.buildings.find((b) => b.ownerId === u.ownerId && b.type === 'monastery' && b.complete);

        if (mon) {
          const dist = hypot(mon.x - u.x, mon.y - u.y);
          if (dist > mon.radius + 14) {
            moveUnitToward(world, u, mon.x, mon.y, SIM_DT);
          } else if (relic) {
            relic.carrierUnitId = null;
            relic.garrisonBuildingId = mon.id;
            relic.ownerId = u.ownerId;
            relic.x = mon.x;
            relic.y = mon.y;
            mon.garrisonedRelics.push(relic.id);
            u.carryingRelicId = null;
            u.targetRelicId = null;
            u.state = 'idle';

            world.effects.push({
              id: world.nextEntityId++,
              kind: 'relic_capture',
              x: mon.x,
              y: mon.y,
              age: 0,
              maxAge: 1.8,
              radius: 65,
              color: '#facc15',
              label: 'RELIC SECURED!',
            });

            pushEvent(world, {
              playerId: u.ownerId,
              kind: 'relic',
              title: `${owner.model.shortName} garrisoned a Sacred Relic!`,
              detail: `Now holding ${mon.garrisonedRelics.length} relic(s) in Monastery — generating passive Gold.`,
              x: mon.x,
              y: mon.y,
            });
          }
        }
        continue;
      }

      if (u.targetRelicId !== null) {
        const relic = world.relics.find((r) => r.id === u.targetRelicId);
        if (!relic || relic.ownerId !== null || relic.carrierUnitId !== null) {
          u.targetRelicId = null;
          u.state = 'idle';
        } else {
          const dist = hypot(relic.x - u.x, relic.y - u.y);
          if (dist > 16) {
            moveUnitToward(world, u, relic.x, relic.y, SIM_DT);
          } else {
            relic.carrierUnitId = u.id;
            u.carryingRelicId = relic.id;
            const mon = world.buildings.find((b) => b.ownerId === u.ownerId && b.type === 'monastery' && b.complete);
            u.targetBuildingId = mon?.id ?? null;
          }
        }
        continue;
      }

      // Heal nearby wounded ally
      let healTarget: UnitEntity | null = null;
      let bestDist = u.range + 65;
      for (const ally of world.units) {
        if (ally.ownerId !== u.ownerId || ally.id === u.id || ally.hp <= 0 || ally.hp >= ally.maxHp) continue;
        const d = hypot(ally.x - u.x, ally.y - u.y);
        if (d < bestDist) {
          bestDist = d;
          healTarget = ally;
        }
      }
      if (healTarget) {
        if (bestDist > u.range) {
          moveUnitToward(world, u, healTarget.x, healTarget.y, SIM_DT);
        } else if (u.attackCooldown <= 0) {
          u.attackCooldown = u.attackRate;
          if (dynGlobal.aoeMonkRadius > 0) {
            for (const ally of world.units) {
              if (ally.ownerId !== u.ownerId || ally.hp <= 0 || ally.hp >= ally.maxHp) continue;
              if (hypot(ally.x - healTarget.x, ally.y - healTarget.y) <= dynGlobal.aoeMonkRadius) {
                ally.hp = Math.min(ally.maxHp, ally.hp + 15);
              }
            }
            world.effects.push({
              id: world.nextEntityId++,
              kind: 'heal_ring',
              x: healTarget.x,
              y: healTarget.y,
              age: 0,
              maxAge: 0.75,
              radius: Math.min(72, dynGlobal.aoeMonkRadius * 0.65),
              color: '#4ade80',
            });
          } else {
            healTarget.hp = Math.min(healTarget.maxHp, healTarget.hp + 16);
            world.effects.push({
              id: world.nextEntityId++,
              kind: 'heal_ring',
              x: healTarget.x,
              y: healTarget.y,
              age: 0,
              maxAge: 0.65,
              radius: 16,
              color: '#fde047',
            });
          }
        }
      } else if (u.targetPos) {
        if (moveUnitToward(world, u, u.targetPos.x, u.targetPos.y, SIM_DT)) {
          u.state = 'idle';
          u.targetPos = null;
        }
      }
      continue;
    }

    // ---- MILITARY COMBAT & AUTO-ACQUISITION ----
    const aggroRange = def.unitClass === 'siege' ? u.range + 60 : Math.max(u.range + 75, 165);
    let targetUnit: UnitEntity | null = null;
    let targetBuilding: BuildingEntity | null = null;

    // Siege engines prioritize buildings if in range
    if (def.unitClass === 'siege' && u.targetBuildingId !== null) {
      const tb = world.buildings.find((b) => b.id === u.targetBuildingId && b.hp > 0 && b.ownerId !== u.ownerId);
      if (tb) targetBuilding = tb;
    }

    if (!targetBuilding) {
      let minUnitDist = aggroRange;
      for (const enemy of world.units) {
        if (enemy.ownerId === u.ownerId || enemy.hp <= 0) continue;
        const d = hypot(enemy.x - u.x, enemy.y - u.y);
        if (d < minUnitDist) {
          minUnitDist = d;
          targetUnit = enemy;
        }
      }
    }

    if (!targetUnit && !targetBuilding) {
      let minBldDist = aggroRange + 40;
      for (const b of world.buildings) {
        if (b.ownerId === u.ownerId || b.hp <= 0) continue;
        const d = hypot(b.x - u.x, b.y - u.y) - b.radius;
        if (d < minBldDist) {
          minBldDist = d;
          targetBuilding = b;
        }
      }
    }

    if (targetUnit) {
      u.state = 'attacking';
      const dist = hypot(targetUnit.x - u.x, targetUnit.y - u.y);
      if (dist > u.range) {
        moveUnitToward(world, u, targetUnit.x, targetUnit.y, SIM_DT);
      } else if (u.attackCooldown <= 0) {
        u.attackCooldown = u.attackRate;
        const targetClass = UNIT_DEFS[targetUnit.type].unitClass;
        const bonus = Math.round((def.bonusVs?.[targetClass] ?? 0) * dynGlobal.counterBonusMult);
        const rawDmg = u.attack + bonus + (def.ranged ? dynGlobal.flamingBonusDmg : 0);

        if (def.ranged) {
          const isSiege = u.type === 'trebuchet' || u.type === 'mangonel';
          const projKind =
            u.type === 'trebuchet'
              ? 'trebuchet_shot'
              : u.type === 'mangonel'
                ? 'boulder'
                : dynGlobal.flamingBonusDmg > 0 || dynGlobal.explosiveArrowRadius > 0
                  ? 'flaming_bolt'
                  : 'arrow';
          const splash = isSiege
            ? Math.round((def.splashRadius ?? 0) * dynGlobal.megaSplashMult)
            : dynGlobal.explosiveArrowRadius;
          world.projectiles.push({
            id: world.nextEntityId++,
            ownerId: u.ownerId,
            kind: projKind,
            startX: u.x,
            startY: u.y - 6,
            x: u.x,
            y: u.y - 6,
            targetX: targetUnit.x,
            targetY: targetUnit.y,
            progress: 0,
            duration: Math.max(0.2, dist / (u.type === 'trebuchet' ? 220 : u.type === 'mangonel' ? 240 : 360)),
            damage: rawDmg,
            splashRadius: splash,
            targetUnitId: targetUnit.id,
            targetBuildingId: null,
            color: projKind === 'flaming_bolt' ? '#fb923c' : owner.config.teamColorLight,
          });
        } else {
          dealDamageToUnit(world, u.ownerId, targetUnit, rawDmg, u);
        }
      }
    } else if (targetBuilding) {
      u.state = 'attacking';
      const dist = hypot(targetBuilding.x - u.x, targetBuilding.y - u.y) - targetBuilding.radius;
      if (dist > u.range) {
        moveUnitToward(world, u, targetBuilding.x, targetBuilding.y, SIM_DT);
      } else if (u.attackCooldown <= 0) {
        u.attackCooldown = u.attackRate;
        const bonus = Math.round((def.bonusVs?.building ?? 0) * dynGlobal.counterBonusMult);
        const rawDmg = u.attack + bonus + (def.ranged ? dynGlobal.flamingBonusDmg : 0);

        if (def.ranged) {
          world.projectiles.push({
            id: world.nextEntityId++,
            ownerId: u.ownerId,
            kind:
              u.type === 'trebuchet'
                ? 'trebuchet_shot'
                : u.type === 'mangonel'
                  ? 'boulder'
                  : 'arrow',
            startX: u.x,
            startY: u.y - 6,
            x: u.x,
            y: u.y - 6,
            targetX: targetBuilding.x,
            targetY: targetBuilding.y,
            progress: 0,
            duration: Math.max(0.22, (dist + targetBuilding.radius) / (u.type === 'trebuchet' ? 220 : 340)),
            damage: rawDmg,
            splashRadius: def.splashRadius ?? 0,
            targetUnitId: null,
            targetBuildingId: targetBuilding.id,
            color: owner.config.teamColorLight,
          });
        } else {
          dealDamageToBuilding(world, u.ownerId, targetBuilding, rawDmg);
        }
      }
    } else if (u.targetPos) {
      const reached = moveUnitToward(world, u, u.targetPos.x, u.targetPos.y, SIM_DT);
      if (reached) {
        u.state = 'idle';
        u.targetPos = null;
        u.targetBuildingId = null;
      }
    } else {
      u.state = 'idle';
    }
  }
}

function separateUnits(world: WorldState): void {
  const units = world.units;
  const maxX = world.width - 20;
  const maxY = world.height - 20;
  for (let i = 0; i < units.length; i++) {
    const a = units[i];
    if (a.hp <= 0) continue;
    for (let j = i + 1; j < units.length; j++) {
      const b = units[j];
      if (b.hp <= 0) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dSq = dx * dx + dy * dy;
      if (dSq > 0.01 && dSq < 196) {
        const d = Math.sqrt(dSq);
        const push = (14 - d) * 0.16;
        const px = (dx / d) * push;
        const py = (dy / d) * push;
        a.x = Math.max(20, Math.min(maxX, a.x - px));
        a.y = Math.max(20, Math.min(maxY, a.y - py));
        b.x = Math.max(20, Math.min(maxX, b.x + px));
        b.y = Math.max(20, Math.min(maxY, b.y + py));
      }
    }
  }
}

function stepProjectiles(world: WorldState): void {
  for (let i = world.projectiles.length - 1; i >= 0; i--) {
    const proj = world.projectiles[i];
    proj.progress += SIM_DT / proj.duration;
    proj.x = proj.startX + (proj.targetX - proj.startX) * Math.min(1, proj.progress);
    proj.y = proj.startY + (proj.targetY - proj.startY) * Math.min(1, proj.progress);

    if (proj.progress >= 1) {
      if (proj.splashRadius > 0) {
        // Area splash damage (Mangonel / Trebuchet)
        for (const u of world.units) {
          if (u.ownerId === proj.ownerId || u.hp <= 0) continue;
          const d = hypot(u.x - proj.targetX, u.y - proj.targetY);
          if (d <= proj.splashRadius) {
            dealDamageToUnit(world, proj.ownerId, u, proj.damage * (1 - (d / proj.splashRadius) * 0.45));
          }
        }
        if (proj.targetBuildingId !== null) {
          const tb = world.buildings.find((b) => b.id === proj.targetBuildingId && b.hp > 0);
          if (tb) dealDamageToBuilding(world, proj.ownerId, tb, proj.damage);
        }
        world.effects.push({
          id: world.nextEntityId++,
          kind: 'explosion',
          x: proj.targetX,
          y: proj.targetY,
          age: 0,
          maxAge: 0.65,
          radius: proj.splashRadius,
          color: proj.kind === 'trebuchet_shot' ? '#f59e0b' : '#fb923c',
        });
      } else if (proj.targetUnitId !== null) {
        const tu = world.units.find((u) => u.id === proj.targetUnitId && u.hp > 0);
        if (tu) dealDamageToUnit(world, proj.ownerId, tu, proj.damage);
      } else if (proj.targetBuildingId !== null) {
        const tb = world.buildings.find((b) => b.id === proj.targetBuildingId && b.hp > 0);
        if (tb) dealDamageToBuilding(world, proj.ownerId, tb, proj.damage);
      }
      world.projectiles.splice(i, 1);
    }
  }
}

function pruneEntitiesAndEffects(world: WorldState): void {
  for (let i = 0; i < world.units.length; i++) {
    if (world.units[i].hp <= 0) {
      world.units = world.units.filter((u) => u.hp > 0);
      break;
    }
  }
  for (let i = 0; i < world.buildings.length; i++) {
    if (world.buildings[i].hp <= 0) {
      world.buildings = world.buildings.filter((b) => b.hp > 0);
      break;
    }
  }
  for (let i = 0; i < world.resourceNodes.length; i++) {
    if (world.resourceNodes[i].amount <= 0.5) {
      world.resourceNodes = world.resourceNodes.filter((n) => n.amount > 0.5);
      break;
    }
  }

  for (let i = world.effects.length - 1; i >= 0; i--) {
    world.effects[i].age += SIM_DT;
    if (world.effects[i].age >= world.effects[i].maxAge) {
      world.effects.splice(i, 1);
    }
  }
}

function recordTimelineSample(world: WorldState): void {
  updateScoresAndPop(world);
  const vilCounts: [number, number, number] = [0, 0, 0];
  const armyVals: [number, number, number] = [0, 0, 0];
  for (const u of world.units) {
    if (u.type === 'villager') {
      vilCounts[u.ownerId]++;
    } else {
      armyVals[u.ownerId] += getResourceBagTotal(UNIT_DEFS[u.type].cost);
    }
  }
  world.timeline.push({
    timeSec: Math.round(world.timeSec),
    scores: [world.players[0].score, world.players[1].score, world.players[2].score],
    armyValues: armyVals,
    villagers: vilCounts,
    resourcesPerMin: [
      world.players[0].telemetry.resourcesPerMin,
      world.players[1].telemetry.resourcesPerMin,
      world.players[2].telemetry.resourcesPerMin,
    ],
    kills: [
      world.players[0].telemetry.unitsKilled,
      world.players[1].telemetry.unitsKilled,
      world.players[2].telemetry.unitsKilled,
    ],
    eapm: [
      world.players[0].telemetry.currentEapm,
      world.players[1].telemetry.currentEapm,
      world.players[2].telemetry.currentEapm,
    ],
    tokensK: [
      Number((world.players[0].telemetry.tokensUsed / 1000).toFixed(1)),
      Number((world.players[1].telemetry.tokensUsed / 1000).toFixed(1)),
      Number((world.players[2].telemetry.tokensUsed / 1000).toFixed(1)),
    ],
  });
  if (world.timeline.length > 400) {
    // Thin older points if marathon match
    world.timeline = world.timeline.filter((_, idx) => idx % 2 === 0 || idx > world.timeline.length - 40);
  }
}

/** Advance the match by exactly one tick. Takes no time step, so callers cannot affect the outcome. */
export function stepSimulation(world: WorldState): void {
  if (world.victory) return;

  world.tickCount += 1;
  world.timeSec = world.tickCount * SIM_DT;

  // 1. Run AI Decision Cycles when each model's benchmarked decision cadence triggers
  for (const player of world.players) {
    if (!player.alive) continue;
    if (player.command) {
      if (world.tickCount % EXECUTE_EVERY_TICKS === 0) executeOrders(world, player, player.command);
    } else if (world.timeSec >= player.nextDecisionAt) {
      runAiDecisionCycle(world, player);
    }
  }

  // 2. Age Advancement Progress, Passive Skyfall Trickles, Relic Gold & Live Council Deliberations
  tickCouncilDeliberations(world);
  const dynGlobal = getGlobalDynamicModifiers(world.config.activeFeatures);
  stepPlayerEconomyAndAges(world, dynGlobal);

  // 3-7. Buildings, Units, Soft Unit Separation, Projectiles, and Dead/Expired Pruning
  stepBuildings(world, dynGlobal);
  stepUnits(world, dynGlobal);
  separateUnits(world);
  stepProjectiles(world);
  pruneEntitiesAndEffects(world);

  // 8. Periodic Fog Update, Score Calculation & Timeline Sampling
  if (world.tickCount % 6 === 0) {
    updateFogGrids(world);
    updateScoresAndPop(world);
  }

  // Record time-series snapshot every 5 simulated seconds
  const lastSampleTime = world.timeline.length > 0 ? world.timeline[world.timeline.length - 1].timeSec : -10;
  if (world.timeSec - lastSampleTime >= 5) {
    recordTimelineSample(world);
  }

  // 9. Check Victory Conditions
  const victory = checkVictoryConditions(world, SIM_DT);
  if (victory) {
    updateScoresAndPop(world);
    world.victory = victory;
    pushEvent(world, {
      playerId: victory.winnerId,
      kind: 'system',
      title: `CHAMPION CROWNED: ${world.players[victory.winnerId].model.name}!`,
      detail: `${victory.reasonLabel} — ${victory.summary}`,
    });
  }
}
