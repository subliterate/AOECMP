import { atan2, cos, hypot, sin } from './exactMath';
import { CIVILIZATIONS } from '../data/civilizations';
import {
  AGE_ADVANCE_COSTS,
  AGE_NAMES,
  BUILDING_DEFS,
  TECH_DEFS,
  TECH_LIST,
  UNIT_DEFS,
} from './constants';
import { getBuildingModifiers, getGlobalDynamicModifiers } from './council';
import { isWaterAt } from './mapGen';
import { createRng } from './rng';
import {
  AgeId,
  BuildingEntity,
  BuildingType,
  PlayerState,
  RelicEntity,
  ResourceBag,
  ResourceNode,
  ResourceType,
  StrategicStance,
  TechId,
  UnitEntity,
  UnitType,
  Vec2,
  WorldState,
} from './types';

export function canAfford(bag: ResourceBag, cost: ResourceBag): boolean {
  return (
    bag.food >= cost.food &&
    bag.wood >= cost.wood &&
    bag.gold >= cost.gold &&
    bag.stone >= cost.stone
  );
}

export function spendResources(bag: ResourceBag, cost: ResourceBag): void {
  bag.food -= cost.food;
  bag.wood -= cost.wood;
  bag.gold -= cost.gold;
  bag.stone -= cost.stone;
}

export function scaleCost(cost: ResourceBag, mult: number): ResourceBag {
  return {
    food: Math.round(cost.food * mult),
    wood: Math.round(cost.wood * mult),
    gold: Math.round(cost.gold * mult),
    stone: Math.round(cost.stone * mult),
  };
}

export function getUnitCostForPlayer(player: PlayerState, unitType: UnitType): ResourceBag {
  const def = UNIT_DEFS[unitType];
  const civMod = CIVILIZATIONS[player.resolvedCiv].modifiers;
  if ((unitType === 'pikeman' || unitType === 'skirmisher') && civMod.counterUnitCostMult) {
    return scaleCost(def.cost, civMod.counterUnitCostMult);
  }
  return def.cost;
}

export function pushEvent(
  world: WorldState,
  event: Omit<WorldState['events'][number], 'id' | 'timeSec'>
): void {
  world.events.push({
    id: world.nextEventId++,
    timeSec: world.timeSec,
    ...event,
  });
  if (world.events.length > 260) {
    world.events.splice(0, world.events.length - 260);
  }
}

function findNearestNode(
  world: WorldState,
  x: number,
  y: number,
  type: ResourceType,
  maxDist = 900
): ResourceNode | null {
  let best: ResourceNode | null = null;
  let bestDist = maxDist;
  for (const node of world.resourceNodes) {
    if (node.type !== type || node.amount <= 0) continue;
    const d = hypot(node.x - x, node.y - y);
    if (d < bestDist) {
      bestDist = d;
      best = node;
    }
  }
  return best;
}

export function findBuildSite(
  world: WorldState,
  player: PlayerState,
  bType: BuildingType,
  towardsCenterBias: number,
  rng: ReturnType<typeof createRng>
): Vec2 | null {
  const def = BUILDING_DEFS[bType];
  const cx = world.width * 0.5;
  const cy = world.height * 0.5;
  const toCenterAngle = atan2(cy - player.baseCenter.y, cx - player.baseCenter.x);

  // Drop-off camps go right next to the closest resource of that type
  if (bType === 'lumber_camp' || bType === 'mining_camp' || bType === 'mill') {
    const resType: ResourceType =
      bType === 'lumber_camp' ? 'wood' : bType === 'mill' ? 'food' : 'gold';
    const node = findNearestNode(world, player.baseCenter.x, player.baseCenter.y, resType, 450);
    if (node) {
      const a = atan2(player.baseCenter.y - node.y, player.baseCenter.x - node.x);
      const tx = Math.max(50, Math.min(world.width - 50, node.x + cos(a) * 34));
      const ty = Math.max(50, Math.min(world.height - 50, node.y + sin(a) * 34));
      if (!isSiteBlocked(world, tx, ty, def.radius + 8)) {
        return { x: tx, y: ty };
      }
    }
  }

  // Ring search around base center
  const minR = bType === 'wonder' ? 75 : bType === 'watch_tower' || bType === 'castle' ? 110 : 72;
  const maxR = bType === 'watch_tower' || bType === 'castle' ? 210 : 195;

  for (let attempt = 0; attempt < 26; attempt++) {
    const spread = towardsCenterBias > 0 ? 1.35 : Math.PI * 2;
    const angle =
      towardsCenterBias > 0
        ? toCenterAngle + rng.range(-spread * 0.5, spread * 0.5)
        : rng.range(0, Math.PI * 2);
    const dist = rng.range(minR, maxR);
    const x = Math.max(60, Math.min(world.width - 60, player.baseCenter.x + cos(angle) * dist));
    const y = Math.max(60, Math.min(world.height - 60, player.baseCenter.y + sin(angle) * dist));
    if (!isSiteBlocked(world, x, y, def.radius + 10)) {
      return { x, y };
    }
  }
  return null;
}

function isSiteBlocked(world: WorldState, x: number, y: number, clearance: number): boolean {
  if (isWaterAt(world, x, y)) return true;
  for (const b of world.buildings) {
    if (hypot(b.x - x, b.y - y) < b.radius + clearance) return true;
  }
  for (const n of world.resourceNodes) {
    if (n.amount > 0 && hypot(n.x - x, n.y - y) < n.radius + clearance * 0.65) return true;
  }
  return false;
}

export function placeBuilding(
  world: WorldState,
  player: PlayerState,
  bType: BuildingType,
  pos: Vec2,
  builder?: UnitEntity
): BuildingEntity {
  const def = BUILDING_DEFS[bType];
  const civMod = CIVILIZATIONS[player.resolvedCiv].modifiers;
  const masonryMult = player.researchedTechs.includes('masonry') ? 1.2 : 1.0;
  const bMod = getBuildingModifiers(world.config.activeFeatures, bType);
  const maxHp = Math.round(def.hp * (civMod.buildingHpMult ?? 1) * masonryMult * bMod.hpMult);
  const cx = world.width * 0.5;
  const cy = world.height * 0.5;

  spendResources(player.resources, scaleCost(def.cost, bMod.costMult));

  const building: BuildingEntity = {
    id: world.nextEntityId++,
    ownerId: player.id,
    type: bType,
    x: pos.x,
    y: pos.y,
    radius: def.radius,
    hp: Math.max(25, Math.round(maxHp * 0.15)),
    maxHp,
    buildProgress: 0.05,
    complete: false,
    queue: [],
    attackCooldown: 0,
    garrisonedRelics: [],
    rallyPoint: {
      x: pos.x + (cx - pos.x) * 0.16,
      y: pos.y + (cy - pos.y) * 0.16,
    },
    lastDamagedAt: -99,
  };
  world.buildings.push(building);
  player.telemetry.buildingsBuilt += 1;

  if (builder) {
    builder.state = 'building';
    builder.targetBuildingId = building.id;
    builder.targetPos = { x: pos.x, y: pos.y };
    builder.targetNodeId = null;
  }

  return building;
}

function updateEnemyIntelligence(world: WorldState, player: PlayerState): void {
  const visionFactor = player.model.rtsProfile.mapVision / 100;
  // High context-window models remember scouted enemy compositions much longer!
  const memoryDecaySec = 20 + (player.model.benchmarks.contextWindowK / 2000) * 85;

  for (const enemy of world.players) {
    if (enemy.id === player.id || !enemy.alive) continue;
    let infantry = 0;
    let cavalry = 0;
    let archer = 0;
    let siege = 0;
    let sawAny = false;

    for (const u of world.units) {
      if (u.ownerId !== enemy.id) continue;
      const def = UNIT_DEFS[u.type];
      if (def.unitClass === 'civilian') continue;

      // Check whether unit is visible in player's fog grid (or all_visible)
      const col = Math.max(0, Math.min(world.fogCols - 1, Math.floor((u.x / world.width) * world.fogCols)));
      const row = Math.max(0, Math.min(world.fogRows - 1, Math.floor((u.y / world.height) * world.fogRows)));
      const cell = player.fogGrid[row * world.fogCols + col];
      const visible =
        world.config.fogMode === 'all_visible' ||
        cell === 2 ||
        (cell === 1 && visionFactor > 0.85);

      if (visible) {
        sawAny = true;
        if (def.unitClass === 'infantry') infantry++;
        else if (def.unitClass === 'cavalry') cavalry++;
        else if (def.unitClass === 'archer') archer++;
        else if (def.unitClass === 'siege') siege++;
      }
    }

    const prev = player.knownEnemyComposition[enemy.id];
    if (sawAny) {
      player.knownEnemyComposition[enemy.id] = {
        infantry,
        cavalry,
        archer,
        siege,
        total: infantry + cavalry + archer + siege,
        lastSeen: world.timeSec,
      };
    } else if (prev && world.timeSec - prev.lastSeen > memoryDecaySec) {
      // Stale intel decays
      player.knownEnemyComposition[enemy.id] = {
        infantry: 0,
        cavalry: 0,
        archer: 0,
        siege: 0,
        total: 0,
        lastSeen: prev.lastSeen,
      };
    }
  }
}

function chooseTargetEnemy(world: WorldState, player: PlayerState): PlayerState | null {
  const aliveEnemies = world.players.filter((p) => p.id !== player.id && p.alive);
  if (aliveEnemies.length === 0) return null;
  if (aliveEnemies.length === 1) return aliveEnemies[0];

  const adaptFactor = player.model.rtsProfile.tacticalAdapt / 100;
  let bestEnemy = aliveEnemies[0];
  let bestPriority = -Infinity;

  for (const enemy of aliveEnemies) {
    let priority = 0;

    // Threat 1: Enemy has a Wonder! Must stop them!
    const hasWonder = world.buildings.some((b) => b.ownerId === enemy.id && b.type === 'wonder');
    if (hasWonder && world.config.victory.wonderEnabled) {
      priority += 160 * (0.6 + adaptFactor * 0.6);
    }

    // Threat 2: Enemy holds >= 3 Relics
    if (enemy.relicsHeld >= 3 && world.config.victory.relicsEnabled) {
      priority += 90 * adaptFactor;
    }

    // Threat 3: Score leader pressure (high ARC-AGI models recognize leader in 3-way FFA!)
    priority += (enemy.score / 120) * (0.35 + adaptFactor * 0.85);

    // Threat 4: Proximity
    const dist = hypot(
      enemy.baseCenter.x - player.baseCenter.x,
      enemy.baseCenter.y - player.baseCenter.y
    );
    priority -= dist * 0.025;

    // Threat 5: Enemy attacking our base right now!
    const enemyRaidersNearUs = world.units.filter(
      (u) =>
        u.ownerId === enemy.id &&
        UNIT_DEFS[u.type].unitClass !== 'civilian' &&
        hypot(u.x - player.baseCenter.x, u.y - player.baseCenter.y) < 310
    ).length;
    priority += enemyRaidersNearUs * 18;

    if (priority > bestPriority) {
      bestPriority = priority;
      bestEnemy = enemy;
    }
  }

  return bestEnemy;
}

function chooseCounterMilitaryUnit(
  player: PlayerState,
  targetEnemy: PlayerState | null,
  availableBuildings: Set<BuildingType>,
  wantSiege: boolean,
  rng: ReturnType<typeof createRng>
): UnitType | null {
  const adapt = player.model.rtsProfile.tacticalAdapt / 100;
  const intel = targetEnemy ? player.knownEnemyComposition[targetEnemy.id] : undefined;

  if (wantSiege) {
    if (player.age >= 4 && availableBuildings.has('castle') && canAfford(player.resources, UNIT_DEFS.trebuchet.cost)) {
      return 'trebuchet';
    }
    if (player.age >= 3 && availableBuildings.has('siege_workshop')) {
      if (intel && intel.archer >= 4 && canAfford(player.resources, UNIT_DEFS.mangonel.cost)) {
        return 'mangonel';
      }
      if (canAfford(player.resources, UNIT_DEFS.ram.cost)) return 'ram';
    }
  }

  // ARC-AGI Tactical Counter-Play!
  if (intel && intel.total >= 3 && rng.next() < 0.35 + adapt * 0.62) {
    if (intel.cavalry >= intel.archer && intel.cavalry >= intel.infantry && player.age >= 2 && availableBuildings.has('barracks')) {
      return 'pikeman';
    }
    if (intel.archer > intel.cavalry && intel.archer >= 3) {
      if (player.age >= 3 && availableBuildings.has('siege_workshop') && rng.next() < 0.28) {
        return 'mangonel';
      }
      if (player.age >= 3 && availableBuildings.has('stable')) return 'knight';
      if (player.age >= 2 && availableBuildings.has('archery_range')) return 'skirmisher';
    }
    if (intel.infantry > intel.cavalry && player.age >= 2 && availableBuildings.has('archery_range')) {
      return 'archer';
    }
  }

  // Civilization synergy defaults
  const civ = player.resolvedCiv;
  const candidates: UnitType[] = [];

  if (player.age >= 3 && availableBuildings.has('stable')) {
    candidates.push('knight');
    if (civ === 'franks' || civ === 'mongols') candidates.push('knight');
  }
  if (player.age >= 2 && availableBuildings.has('archery_range')) {
    candidates.push('archer');
    if (civ === 'britons' || civ === 'chinese') candidates.push('archer');
    if (rng.next() < 0.25) candidates.push('skirmisher');
  }
  if (availableBuildings.has('barracks')) {
    candidates.push(player.age >= 2 && rng.next() < 0.45 ? 'pikeman' : 'militia');
    if (civ === 'teutons' || civ === 'byzantines') candidates.push('pikeman');
  }
  if (player.age === 2 && availableBuildings.has('stable') && player.model.rtsProfile.microSpeed >= 78) {
    candidates.push('scout');
  }

  const affordable = candidates.filter((u) => canAfford(player.resources, getUnitCostForPlayer(player, u)));
  if (affordable.length === 0) return null;
  return rng.pick(affordable);
}

export function commandMonks(
  monks: UnitEntity[],
  military: UnitEntity[],
  myBuildings: BuildingEntity[],
  uncapturedRelics: RelicEntity[]
): void {
  const myMonastery = myBuildings.find((b) => b.type === 'monastery' && b.complete);
  for (const monk of monks) {
    if (monk.carryingRelicId !== null) {
      if (myMonastery) {
        monk.state = 'carrying_relic';
        monk.targetBuildingId = myMonastery.id;
        monk.targetPos = { x: myMonastery.x, y: myMonastery.y };
      }
      continue;
    }

    // Grab nearest uncaptured relic!
    if (myMonastery && uncapturedRelics.length > 0) {
      let nearestRelic = uncapturedRelics[0];
      let nearestDist = Infinity;
      for (const r of uncapturedRelics) {
        const d = hypot(r.x - monk.x, r.y - monk.y);
        if (d < nearestDist) {
          nearestDist = d;
          nearestRelic = r;
        }
      }
      monk.state = 'carrying_relic';
      monk.targetRelicId = nearestRelic.id;
      monk.targetPos = { x: nearestRelic.x, y: nearestRelic.y };
      continue;
    }

    // Otherwise trail behind wounded allies to heal
    const woundedAlly = military.find((u) => u.hp < u.maxHp * 0.88);
    if (woundedAlly) {
      monk.state = 'healing';
      monk.targetEntityId = woundedAlly.id;
      monk.targetPos = { x: woundedAlly.x, y: woundedAlly.y };
    }
  }
}

export function runAiDecisionCycle(world: WorldState, player: PlayerState): void {
  if (!player.alive) return;

  const rng = createRng(
    (world.seedNumber ^ (world.tickCount * 2654435761) ^ ((player.id + 1) * 97531)) >>> 0
  );
  const profile = player.model.rtsProfile;
  const bench = player.model.benchmarks;
  const civMod = CIVILIZATIONS[player.resolvedCiv].modifiers;

  // Simulate realistic model thinking latency & token usage
  const latencyJitter = rng.range(0.82, 1.24);
  const thinkingMs = Math.round(bench.decisionLatencyMs * latencyJitter);
  const promptTokens = Math.round(
    900 + Math.min(2800, world.units.length * 14 + (bench.contextWindowK / 1000) * 450)
  );
  const completionTokens = Math.round(
    180 + (profile.macroIQ / 100) * 260 + (bench.decisionLatencyMs > 1200 ? 420 : 90)
  );
  const totalTokens = promptTokens + completionTokens;

  player.telemetry.decisionsMade += 1;
  player.telemetry.totalThinkingMs += thinkingMs;
  player.telemetry.avgLatencyMs = Math.round(
    player.telemetry.totalThinkingMs / player.telemetry.decisionsMade
  );
  player.telemetry.tokensUsed += totalTokens;
  player.telemetry.estimatedCostUsd += (totalTokens / 1_000_000) * bench.costPer1MTokens;
  player.lastDecisionAt = world.timeSec;
  player.lastDecisionDurationMs = thinkingMs;
  player.nextDecisionAt =
    world.timeSec + profile.decisionIntervalSec * rng.range(0.9, 1.12);

  // Dynamic eAPM estimation reflecting current action intensity + model speed
  const myUnits = world.units.filter((u) => u.ownerId === player.id);
  const myBuildings = world.buildings.filter((b) => b.ownerId === player.id);
  const villagers = myUnits.filter((u) => u.type === 'villager');
  const military = myUnits.filter((u) => UNIT_DEFS[u.type].unitClass !== 'civilian' && u.type !== 'monk');
  const monks = myUnits.filter((u) => u.type === 'monk');
  const scouts = myUnits.filter((u) => u.type === 'scout');

  const inCombatCount = military.filter((u) => u.state === 'attacking').length;
  player.telemetry.currentEapm = Math.round(
    profile.baseEapm * (0.78 + Math.min(0.55, (myUnits.length + inCombatCount * 2) / 70)) * rng.range(0.92, 1.08)
  );

  // Update Enemy Composition Intel via Fog & Context Memory
  updateEnemyIntelligence(world, player);

  // Check immediate threats to our base
  const threatsNearBase = world.units.filter(
    (u) =>
      u.ownerId !== player.id &&
      UNIT_DEFS[u.type].unitClass !== 'civilian' &&
      hypot(u.x - player.baseCenter.x, u.y - player.baseCenter.y) < 340
  );

  const targetEnemy = chooseTargetEnemy(world, player);
  player.targetEnemyId = targetEnemy ? targetEnemy.id : null;

  // Determine Strategic Stance driven by benchmarks + aggression bias + victory goals
  const prevStance = player.stance;
  let nextStance: StrategicStance = 'ECO_BOOM';
  let thoughtReason = '';

  const myWonder = myBuildings.find((b) => b.type === 'wonder');
  const enemyWonder = world.buildings.find((b) => b.ownerId !== player.id && b.type === 'wonder');
  const uncapturedRelics = world.relics.filter((r) => r.ownerId === null && r.carrierUnitId === null);
  const aggressionScore =
    player.config.aggressionBias * 14 +
    (profile.microSpeed - 72) * 0.7 +
    (world.config.victory.killsTargetEnabled ? 18 : 0) +
    (world.config.victory.timeLimitEnabled && world.config.victory.timeLimitMinutes <= 12 ? 15 : 0);

  if (myWonder) {
    nextStance = 'WONDER_DEFENSE';
    thoughtReason = `Defending Imperial Wonder (${Math.max(0, Math.ceil(world.config.victory.wonderHoldSeconds - player.wonderHoldTimer))}s remaining). Fortifying perimeter.`;
  } else if (threatsNearBase.length >= 2) {
    nextStance = 'COUNTER_DEFEND';
    thoughtReason = `Detected ${threatsNearBase.length} hostile units breaching perimeter — rallying defenders & counter-producing.`;
  } else if (enemyWonder && world.config.victory.wonderEnabled) {
    nextStance = 'SIEGE_PUSH';
    thoughtReason = `Priority alert: enemy Wonder detected! Mobilizing Siege & main army to demolish it.`;
  } else if (
    world.config.victory.relicsEnabled &&
    player.age >= 3 &&
    uncapturedRelics.length > 0 &&
    profile.mapVision >= 84 &&
    monks.length < 2
  ) {
    nextStance = 'RELIC_HUNT';
    thoughtReason = `Long-context map scan located ${uncapturedRelics.length} open Sacred Relics — deploying Monks & escorts.`;
  } else if (player.age >= 3 && military.length >= 10) {
    nextStance = 'SIEGE_PUSH';
    thoughtReason = `Army mass (${military.length} units) ready for Castle/Imperial siege push against ${targetEnemy?.model.shortName ?? 'rival'}.`;
  } else if (player.age === 2 && aggressionScore > 8 && military.length >= 4) {
    nextStance = 'EARLY_RUSH';
    thoughtReason = `Low-latency tempo advantage (${bench.decisionLatencyMs}ms TTFT) — executing Feudal pressure raid.`;
  } else if (world.config.victory.imperialRaceEnabled || (profile.macroIQ >= 88 && player.age < 4 && military.length < 8)) {
    nextStance = 'TECH_RACE';
    thoughtReason = `Optimizing villager distribution for fast ${AGE_NAMES[Math.min(4, player.age + 1) as AgeId]} timing.`;
  } else if (military.length >= 6) {
    nextStance = 'MAP_CONTROL';
    thoughtReason = `Securing central gold veins and contesting mid-map territory.`;
  } else {
    nextStance = 'ECO_BOOM';
    thoughtReason = `Scaling villager economy (${villagers.length} vils) with SWE-bench discipline (${bench.sweBench}%).`;
  }

  player.stance = nextStance;
  if (nextStance !== prevStance || player.telemetry.decisionsMade % 12 === 1) {
    player.lastThought = thoughtReason;
    pushEvent(world, {
      playerId: player.id,
      kind: 'ai_thought',
      title: `${player.model.shortName} → ${nextStance.replace('_', ' ')}`,
      detail: thoughtReason,
      latencyMs: thinkingMs,
      tokens: totalTokens,
      x: player.baseCenter.x,
      y: player.baseCenter.y,
    });
  }

  const buildingCounts: Partial<Record<BuildingType, number>> = {};
  const completeBuildings = new Set<BuildingType>();
  for (const b of myBuildings) {
    buildingCounts[b.type] = (buildingCounts[b.type] ?? 0) + 1;
    if (b.complete) completeBuildings.add(b.type);
  }

  // 1. AGE ADVANCEMENT (Macro IQ controls how cleanly & quickly models click up!)
  if (player.age < 4 && player.advancingToAge === null) {
    const nextAge = (player.age + 1) as Exclude<AgeId, 1>;
    const ageReq = AGE_ADVANCE_COSTS[nextAge];
    const hasReqs = ageReq.requiredBuildings.every((req) => completeBuildings.has(req));
    const techDiscount = civMod.techCostMult ?? 1;
    const cost = scaleCost(ageReq.cost, techDiscount);
    const minVilsForAge = nextAge === 2 ? 9 : nextAge === 3 ? 15 : 21;
    if (
      hasReqs &&
      (villagers.length >= minVilsForAge || world.config.resourceAbundance === 'deathmatch') &&
      canAfford(player.resources, cost)
    ) {
      spendResources(player.resources, cost);
      player.advancingToAge = nextAge;
      player.ageAdvanceProgress = 0;
      player.ageAdvanceTotal = Math.round(ageReq.time * (1.15 - (profile.macroIQ / 100) * 0.22));
      const msg = `Clicked up to ${AGE_NAMES[nextAge]}! Macro optimization (${profile.macroIQ} IQ) timed resource ratios cleanly.`;
      player.lastThought = msg;
      pushEvent(world, {
        playerId: player.id,
        kind: 'ai_thought',
        title: `${player.model.shortName} advancing to ${AGE_NAMES[nextAge]}`,
        detail: msg,
        latencyMs: thinkingMs,
        tokens: totalTokens,
        x: player.baseCenter.x,
        y: player.baseCenter.y,
      });
    }
  }

  // 2. TECHNOLOGIES (Macro IQ + Eco Discipline drive upgrade prioritization)
  const techChance = 0.25 + (profile.macroIQ / 100) * 0.55;
  if (rng.next() < techChance) {
    const techDiscount = civMod.techCostMult ?? 1;
    const availableTechs = TECH_LIST.filter(
      (t) =>
        t.minAge <= player.age &&
        !player.researchedTechs.includes(t.id) &&
        (t.category !== 'military' || completeBuildings.has('blacksmith'))
    );
    // Prioritize eco upgrades early, military upgrades when fighting
    availableTechs.sort((a, b) => {
      const scoreTech = (t: typeof a) =>
        (t.category === 'eco' && player.age <= 2 ? 20 : 0) +
        (t.category === 'military' && military.length >= 6 ? 25 : 0) +
        (t.id === 'loom' && threatsNearBase.length > 0 ? 35 : 0);
      return scoreTech(b) - scoreTech(a);
    });
    for (const tech of availableTechs) {
      const cost = scaleCost(tech.cost, techDiscount);
      if (canAfford(player.resources, cost)) {
        spendResources(player.resources, cost);
        player.researchedTechs.push(tech.id);
        applyTechEffectToExisting(world, player, tech.id);
        pushEvent(world, {
          playerId: player.id,
          kind: 'tech',
          title: `${player.model.shortName} researched ${TECH_DEFS[tech.id].name}`,
          detail: TECH_DEFS[tech.id].description,
          x: player.baseCenter.x,
          y: player.baseCenter.y,
        });
        break;
      }
    }
  }

  // 3. VILLAGER TRAINING (Target villager cap scales with popCap & ecoDiscipline)
  const desiredVillagers = Math.min(
    Math.floor(world.config.popCap * 0.42),
    world.config.victory.resourceTargetEnabled ? 34 : 26
  );
  const tcs = myBuildings.filter((b) => b.type === 'town_center' && b.complete);
  for (const tc of tcs) {
    if (
      villagers.length + tc.queue.length < desiredVillagers &&
      tc.queue.length < 2 &&
      player.popUsed + tc.queue.length < player.popCap &&
      canAfford(player.resources, UNIT_DEFS.villager.cost)
    ) {
      // Save food briefly if very close to Age-Up!
      const savingForAge =
        player.age < 4 &&
        player.advancingToAge === null &&
        villagers.length >= (player.age === 1 ? 9 : 15) &&
        player.resources.food >= AGE_ADVANCE_COSTS[(player.age + 1) as Exclude<AgeId, 1>].cost.food * 0.72;

      if (!savingForAge) {
        spendResources(player.resources, UNIT_DEFS.villager.cost);
        const speedMult = player.resolvedCiv === 'britons' ? 0.88 : 1.0;
        tc.queue.push({
          unitType: 'villager',
          progress: 0,
          totalTime: UNIT_DEFS.villager.trainTime * speedMult,
        });
      }
    }
  }

  // 4. CONSTRUCTION QUEUE (Eco Discipline determines housing foresight & base architecture)
  const pendingConstructions = myBuildings.filter((b) => !b.complete);
  const idleOrGatherVils = villagers.filter((v) => v.state !== 'building');
  const pickBuilder = () => {
    const idle = idleOrGatherVils.find((v) => v.state === 'idle');
    return idle ?? idleOrGatherVils[0];
  };

  // Assign idle villagers to unfinished buildings
  if (pendingConstructions.length > 0) {
    for (const unfinished of pendingConstructions) {
      const assigned = villagers.filter((v) => v.state === 'building' && v.targetBuildingId === unfinished.id);
      const wantedBuilders = unfinished.type === 'wonder' || unfinished.type === 'castle' ? 4 : 2;
      if (assigned.length < wantedBuilders) {
        const b = pickBuilder();
        if (b) {
          b.state = 'building';
          b.targetBuildingId = unfinished.id;
          b.targetPos = { x: unfinished.x, y: unfinished.y };
          b.targetNodeId = null;
        }
      }
    }
  }

  const tryConstruct = (bType: BuildingType, towardsCenterBias = 0.5): boolean => {
    const def = BUILDING_DEFS[bType];
    if (def.minAge > player.age) return false;
    const bMod = getBuildingModifiers(world.config.activeFeatures, bType);
    if (!canAfford(player.resources, scaleCost(def.cost, bMod.costMult))) return false;
    const builder = pickBuilder();
    if (!builder) return false;
    const site = findBuildSite(world, player, bType, towardsCenterBias, rng);
    if (!site) return false;
    placeBuilding(world, player, bType, site, builder);
    return true;
  };

  // Housing headroom: High SWE-bench models never get supply-blocked!
  const houseBuffer = profile.ecoDiscipline >= 85 ? 6 : 3;
  const pendingHouses = pendingConstructions.filter((b) => b.type === 'house').length;
  if (
    player.popUsed + houseBuffer >= player.popCap &&
    player.popCap < world.config.popCap &&
    pendingHouses === 0
  ) {
    tryConstruct('house', -0.4);
  }

  // Essential progression & production buildings
  if (pendingConstructions.length < 3) {
    if (!buildingCounts.lumber_camp && villagers.length >= 6) {
      tryConstruct('lumber_camp', -0.5);
    } else if (!buildingCounts.barracks) {
      tryConstruct('barracks', 0.7);
    } else if (player.age >= 2 && !buildingCounts.blacksmith) {
      tryConstruct('blacksmith', 0.2);
    } else if (player.age >= 2 && !buildingCounts.archery_range) {
      tryConstruct('archery_range', 0.75);
    } else if (player.age >= 2 && !buildingCounts.stable) {
      tryConstruct('stable', 0.75);
    } else if (player.age >= 2 && !buildingCounts.mining_camp && villagers.length >= 10) {
      tryConstruct('mining_camp', -0.2);
    } else if (player.age >= 2 && (buildingCounts.watch_tower ?? 0) < (player.resolvedCiv === 'teutons' ? 3 : 2) && player.resources.stone >= 150) {
      tryConstruct('watch_tower', 0.9);
    } else if (player.age >= 3 && (buildingCounts.castle ?? 0) < 1 && player.resources.stone >= BUILDING_DEFS.castle.cost.stone) {
      if (tryConstruct('castle', 0.85)) {
        pushEvent(world, {
          playerId: player.id,
          kind: 'ai_thought',
          title: `${player.model.shortName} erecting a Castle!`,
          detail: `Fortifying forward chokepoint & unlocking Imperial Age / Trebuchet siege production.`,
          latencyMs: thinkingMs,
          tokens: totalTokens,
          x: player.baseCenter.x,
          y: player.baseCenter.y,
        });
      }
    } else if (player.age >= 3 && !buildingCounts.monastery && (world.config.victory.relicsEnabled || profile.mapVision >= 84)) {
      tryConstruct('monastery', 0.3);
    } else if (player.age >= 3 && !buildingCounts.siege_workshop) {
      tryConstruct('siege_workshop', 0.8);
    } else if (player.age >= 3 && (buildingCounts.town_center ?? 0) < 2 && villagers.length >= 14 && player.resources.wood >= 350 && player.resources.stone >= 130) {
      tryConstruct('town_center', -0.4);
    } else if (
      player.age >= 4 &&
      world.config.victory.wonderEnabled &&
      !buildingCounts.wonder &&
      military.length >= 10 &&
      canAfford(player.resources, BUILDING_DEFS.wonder.cost)
    ) {
      if (tryConstruct('wonder', -0.2)) {
        pushEvent(world, {
          playerId: player.id,
          kind: 'wonder',
          title: `${player.model.shortName} began constructing an IMPERIAL WONDER!`,
          detail: `All rival models notified — high-priority strategic alert.`,
          x: player.baseCenter.x,
          y: player.baseCenter.y,
        });
      }
    } else if (player.age >= 3 && (buildingCounts.barracks ?? 0) < 2 && player.resources.wood >= 360) {
      tryConstruct('barracks', 0.7);
    } else if (player.age >= 3 && (buildingCounts.stable ?? 0) < 2 && player.resources.wood >= 380) {
      tryConstruct('stable', 0.7);
    } else if (player.age >= 3 && (buildingCounts.archery_range ?? 0) < 2 && player.resources.wood >= 380) {
      tryConstruct('archery_range', 0.7);
    }
  }

  // 5. VILLAGER RESOURCE ASSIGNMENT (Driven by Macro IQ & SWE-bench Eco Discipline!)
  // Desired ratios shift intelligently based on age & victory goals
  let targetRatios: Record<ResourceType, number> = { food: 0.45, wood: 0.35, gold: 0.14, stone: 0.06 };
  if (player.age === 1) {
    targetRatios = { food: 0.56, wood: 0.36, gold: 0.05, stone: 0.03 };
  } else if (player.age === 2) {
    targetRatios = { food: 0.42, wood: 0.32, gold: 0.18, stone: 0.08 };
  } else if (player.age === 3) {
    const needCastleStone = (buildingCounts.castle ?? 0) === 0 ? 0.18 : 0.1;
    targetRatios = { food: 0.34, wood: 0.28, gold: 0.28, stone: needCastleStone };
  } else {
    targetRatios = world.config.victory.wonderEnabled && !myWonder
      ? { food: 0.22, wood: 0.28, gold: 0.28, stone: 0.22 }
      : { food: 0.32, wood: 0.28, gold: 0.3, stone: 0.1 };
  }

  // Count current gatherers per resource
  const gatherCounts: Record<ResourceType, number> = { food: 0, wood: 0, gold: 0, stone: 0 };
  for (const v of villagers) {
    if (v.state === 'gathering' || v.state === 'returning') {
      const node = world.resourceNodes.find((n) => n.id === v.targetNodeId);
      const rType = node?.type ?? v.carryType;
      if (rType) gatherCounts[rType]++;
    }
  }

  // Higher ecoDiscipline recovers idle villagers faster and rebalances imbalances
  const recoveryProb = 0.55 + (profile.ecoDiscipline / 100) * 0.45;
  for (const v of villagers) {
    if (v.state === 'building') continue;
    const isIdle = v.state === 'idle';
    const shouldRebalance = !isIdle && rng.next() < 0.04 * (profile.macroIQ / 100);
    if ((isIdle && rng.next() < recoveryProb) || shouldRebalance) {
      // Pick the resource furthest below target ratio
      const totalV = Math.max(1, villagers.length);
      let chosenType: ResourceType = 'food';
      let biggestDeficit = -999;
      (['food', 'wood', 'gold', 'stone'] as ResourceType[]).forEach((rt) => {
        const deficit = targetRatios[rt] - gatherCounts[rt] / totalV;
        // Slight boost if low on that resource
        const lowBoost = player.resources[rt] < 120 ? 0.12 : 0;
        if (deficit + lowBoost > biggestDeficit) {
          biggestDeficit = deficit + lowBoost;
          chosenType = rt;
        }
      });

      const node =
        findNearestNode(world, v.x, v.y, chosenType, 1200) ??
        findNearestNode(world, v.x, v.y, 'wood', 1500) ??
        findNearestNode(world, v.x, v.y, 'food', 1500);
      if (node) {
        v.state = 'gathering';
        v.targetNodeId = node.id;
        v.targetPos = { x: node.x, y: node.y };
        gatherCounts[node.type]++;
      }
    }
  }

  // 6. MILITARY & MONK PRODUCTION
  const prodBuildings = myBuildings.filter(
    (b) =>
      b.complete &&
      (b.type === 'barracks' ||
        b.type === 'archery_range' ||
        b.type === 'stable' ||
        b.type === 'siege_workshop' ||
        b.type === 'monastery' ||
        b.type === 'castle')
  );

  // Train Monks if Monastery complete & relics open or healing needed
  const monasteries = prodBuildings.filter((b) => b.type === 'monastery');
  for (const mon of monasteries) {
    const desiredMonks = world.config.victory.relicsEnabled && uncapturedRelics.length > 0 ? 3 : 1;
    if (
      monks.length + mon.queue.length < desiredMonks &&
      mon.queue.length < 1 &&
      player.popUsed + mon.queue.length < player.popCap &&
      canAfford(player.resources, UNIT_DEFS.monk.cost)
    ) {
      spendResources(player.resources, UNIT_DEFS.monk.cost);
      mon.queue.push({ unitType: 'monk', progress: 0, totalTime: UNIT_DEFS.monk.trainTime });
    }
  }

  // Train counter-informed military units
  const wantSiege =
    player.age >= 3 &&
    (nextStance === 'SIEGE_PUSH' || Boolean(enemyWonder)) &&
    military.filter((u) => UNIT_DEFS[u.type].unitClass === 'siege').length < 4;

  const maxQueuePerBuilding = profile.ecoDiscipline >= 84 ? 3 : 2;
  for (const pb of prodBuildings) {
    if (pb.type === 'monastery') continue;
    if (pb.queue.length >= maxQueuePerBuilding) continue;
    if (player.popUsed >= player.popCap) break;

    const unitType = chooseCounterMilitaryUnit(
      player,
      targetEnemy,
      new Set([pb.type]),
      wantSiege && (pb.type === 'siege_workshop' || pb.type === 'castle'),
      rng
    );
    if (!unitType) continue;
    const def = UNIT_DEFS[unitType];
    if (def.trainedAt !== pb.type || def.minAge > player.age) continue;
    const cost = getUnitCostForPlayer(player, unitType);
    if (!canAfford(player.resources, cost)) continue;

    spendResources(player.resources, cost);
    const dynGlobal = getGlobalDynamicModifiers(world.config.activeFeatures);
    pb.queue.push({
      unitType,
      progress: 0,
      totalTime: def.trainTime * dynGlobal.trainSpeedMult,
    });
  }

  // 7. SCOUTING (Map Vision models scout systematically across relics & rival spawns)
  for (const scout of scouts) {
    if (scout.state === 'idle' || (scout.state === 'moving' && scout.targetPos && hypot(scout.x - scout.targetPos.x, scout.y - scout.targetPos.y) < 35)) {
      const patrolTargets: Vec2[] = [
        { x: world.width * 0.5, y: world.height * 0.5 },
        ...world.relics.filter((r) => r.ownerId === null).map((r) => ({ x: r.x, y: r.y })),
        ...world.players
          .filter((p) => p.id !== player.id && p.alive)
          .map((p) => ({
            x: p.baseCenter.x + rng.range(-190, 190),
            y: p.baseCenter.y + rng.range(-190, 190),
          })),
      ];
      const dest = rng.pick(patrolTargets);
      scout.state = 'moving';
      scout.targetPos = {
        x: Math.max(70, Math.min(world.width - 70, dest.x)),
        y: Math.max(70, Math.min(world.height - 70, dest.y)),
      };
    }
  }

  // 8. MONK RELIC HUNTING & ARMY HEALING
  commandMonks(monks, military, myBuildings, uncapturedRelics);

  // 9. TACTICAL ARMY COMMANDS (Coordinated Squads, Defending, Raiding, & Micro Kiting)
  const combatArmy = military.filter((u) => u.type !== 'scout' || player.age >= 2);
  const pushThreshold = Math.max(
    4,
    Math.round(
      (player.age <= 2 ? 6 : 10) - player.config.aggressionBias * 2 - (profile.microSpeed >= 84 ? 2 : 0)
    )
  );

  if (threatsNearBase.length > 0) {
    // Immediate base defense!
    const primaryThreat = threatsNearBase[0];
    for (const unit of combatArmy) {
      unit.state = 'attacking';
      unit.targetEntityId = primaryThreat.id;
      unit.targetPos = { x: primaryThreat.x, y: primaryThreat.y };
    }
  } else if (myWonder && nextStance === 'WONDER_DEFENSE') {
    // Ring around our Wonder
    for (let idx = 0; idx < combatArmy.length; idx++) {
      const unit = combatArmy[idx];
      if (unit.state === 'attacking') continue;
      const a = (idx / Math.max(1, combatArmy.length)) * Math.PI * 2;
      unit.state = 'moving';
      unit.targetPos = {
        x: myWonder.x + cos(a) * 95,
        y: myWonder.y + sin(a) * 95,
      };
    }
  } else if (combatArmy.length >= pushThreshold && targetEnemy) {
    // Coordinated Attack Wave!
    const priorityTargetBuilding =
      (enemyWonder && enemyWonder.ownerId === targetEnemy.id ? enemyWonder : null) ??
      world.buildings.find((b) => b.ownerId === targetEnemy.id && b.type === 'castle') ??
      world.buildings.find((b) => b.ownerId === targetEnemy.id && b.type === 'town_center') ??
      world.buildings.find((b) => b.ownerId === targetEnemy.id);

    const attackDest: Vec2 = priorityTargetBuilding
      ? { x: priorityTargetBuilding.x, y: priorityTargetBuilding.y }
      : targetEnemy.baseCenter;

    // Keep 20% garrison defenders if cautious model
    const defenseReserve = profile.ecoDiscipline >= 86 && player.config.aggressionBias <= 0 ? Math.floor(combatArmy.length * 0.2) : 0;

    for (let i = 0; i < combatArmy.length; i++) {
      const u = combatArmy[i];
      if (i < defenseReserve) {
        if (u.state === 'idle') {
          const cx = world.width * 0.5;
          const cy = world.height * 0.5;
          u.state = 'moving';
          u.targetPos = {
            x: player.baseCenter.x + (cx - player.baseCenter.x) * 0.22,
            y: player.baseCenter.y + (cy - player.baseCenter.y) * 0.22,
          };
        }
        continue;
      }

      // High-microSpeed models kite wounded archers away from nearby melee!
      if (UNIT_DEFS[u.type].ranged && profile.microSpeed >= 80 && u.hp < u.maxHp * 0.55) {
        const nearMelee = world.units.find(
          (e) => e.ownerId !== player.id && !UNIT_DEFS[e.type].ranged && hypot(e.x - u.x, e.y - u.y) < 55
        );
        if (nearMelee) {
          const awayAngle = atan2(u.y - nearMelee.y, u.x - nearMelee.x);
          u.state = 'moving';
          u.targetPos = {
            x: Math.max(40, Math.min(world.width - 40, u.x + cos(awayAngle) * 75)),
            y: Math.max(40, Math.min(world.height - 40, u.y + sin(awayAngle) * 75)),
          };
          continue;
        }
      }

      if (u.state === 'idle' || u.state === 'moving') {
        u.state = 'attacking';
        u.targetPos = {
          x: attackDest.x + rng.range(-38, 38),
          y: attackDest.y + rng.range(-38, 38),
        };
        if (priorityTargetBuilding) {
          u.targetBuildingId = priorityTargetBuilding.id;
        }
      }
    }
  } else {
    // Rally forward toward map center / gold control
    const cx = world.width * 0.5;
    const cy = world.height * 0.5;
    const rallyX = player.baseCenter.x + (cx - player.baseCenter.x) * 0.36;
    const rallyY = player.baseCenter.y + (cy - player.baseCenter.y) * 0.36;
    for (const u of combatArmy) {
      if (u.state === 'idle') {
        u.state = 'moving';
        u.targetPos = { x: rallyX + rng.range(-48, 48), y: rallyY + rng.range(-48, 48) };
      }
    }
  }
}

export function applyTechEffectToExisting(world: WorldState, player: PlayerState, techId: TechId): void {
  for (const u of world.units) {
    if (u.ownerId !== player.id) continue;
    const cls = UNIT_DEFS[u.type].unitClass;
    if (techId === 'loom' && u.type === 'villager') {
      u.maxHp += 15;
      u.hp += 15;
      u.armor += 1;
    } else if (techId === 'wheelbarrow' && u.type === 'villager') {
      u.speed = Math.round(u.speed * 1.15);
    } else if (techId === 'forging' && (cls === 'infantry' || cls === 'cavalry')) {
      u.attack += 2;
    } else if (techId === 'iron_casting' && (cls === 'infantry' || cls === 'cavalry')) {
      u.attack += 3;
    } else if (techId === 'scale_armor' && cls !== 'civilian') {
      u.armor += 1;
    } else if (techId === 'fletching' && cls === 'archer') {
      u.attack += 2;
      u.range += 12;
    } else if (techId === 'bodkin_arrow' && cls === 'archer') {
      u.attack += 3;
      u.range += 14;
    } else if (techId === 'chemistry' && (cls === 'archer' || cls === 'siege')) {
      u.attack = Math.round(u.attack * 1.22);
    }
  }
  if (techId === 'masonry') {
    for (const b of world.buildings) {
      if (b.ownerId !== player.id) continue;
      const bonus = Math.round(b.maxHp * 0.2);
      b.maxHp += bonus;
      b.hp += bonus;
    }
  }
}
