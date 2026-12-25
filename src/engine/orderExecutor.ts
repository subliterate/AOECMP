import { cos, hypot, sin } from './exactMath';
import { CIVILIZATIONS } from '../data/civilizations';
import {
  applyTechEffectToExisting,
  canAfford,
  commandMonks,
  findBuildSite,
  getUnitCostForPlayer,
  placeBuilding,
  scaleCost,
  spendResources,
} from './aiController';
import { AGE_ADVANCE_COSTS, BUILDING_DEFS, TECH_DEFS, UNIT_DEFS } from './constants';
import { getBuildingModifiers, getGlobalDynamicModifiers } from './council';
import { createRng } from './rng';
import {
  AgeId,
  BuildingEntity,
  BuildingType,
  CommandState,
  PlayerState,
  ResourceBag,
  ResourceNode,
  ResourceType,
  SpendCategory,
  StrategicStance,
  UnitEntity,
  UnitType,
  Vec2,
  WorldState,
} from './types';

/** Orders are carried out once per game second, equally for every order-driven player. */
export const EXECUTE_EVERY_TICKS = 20;

const BASE_RADIUS = 340;
const MAX_QUEUE = 2;
const RESOURCES: ResourceType[] = ['food', 'wood', 'gold', 'stone'];
const FORWARD_BUILDINGS: BuildingType[] = ['barracks', 'archery_range', 'stable', 'watch_tower', 'castle', 'siege_workshop'];
const STANCE_LABEL: Record<CommandState['orders']['stance'], StrategicStance> = {
  defend: 'COUNTER_DEFEND',
  rally: 'MAP_CONTROL',
  attack: 'SIEGE_PUSH',
};

/** 0 = never seen, 1 = explored, 2 = in sight now */
export function fogAt(world: WorldState, player: PlayerState, x: number, y: number): number {
  if (world.config.fogMode === 'all_visible') return 2;
  const col = Math.max(0, Math.min(world.fogCols - 1, Math.floor((x / world.width) * world.fogCols)));
  const row = Math.max(0, Math.min(world.fogRows - 1, Math.floor((y / world.height) * world.fogRows)));
  return player.fogGrid[row * world.fogCols + col];
}

export function visibleThreats(world: WorldState, player: PlayerState): UnitEntity[] {
  return world.units.filter(
    (u) =>
      u.ownerId !== player.id &&
      u.hp > 0 &&
      UNIT_DEFS[u.type].unitClass !== 'civilian' &&
      hypot(u.x - player.baseCenter.x, u.y - player.baseCenter.y) < BASE_RADIUS &&
      fogAt(world, player, u.x, u.y) === 2
  );
}

/** Relics lying free in territory the player has explored. */
export function knownFreeRelics(world: WorldState, player: PlayerState) {
  return world.relics.filter(
    (r) => r.ownerId === null && r.carrierUnitId === null && fogAt(world, player, r.x, r.y) > 0
  );
}

function updateKnownBuildings(world: WorldState, player: PlayerState, command: CommandState): void {
  const known = command.knownBuildings;
  const standing = new Set(world.buildings.map((b) => b.id));
  for (const k of Object.values(known)) {
    // A razed building is forgotten only once the player can see that it is gone
    if (!standing.has(k.id) && fogAt(world, player, k.x, k.y) === 2) delete known[k.id];
  }
  for (const b of world.buildings) {
    if (b.ownerId === player.id) continue;
    // Wonders are announced to everyone, as in the original game
    if (b.type !== 'wonder' && fogAt(world, player, b.x, b.y) !== 2) continue;
    known[b.id] = { id: b.id, ownerId: b.ownerId, type: b.type, x: b.x, y: b.y, lastSeenSec: Math.round(world.timeSec) };
  }
}

function nearest<T extends Vec2>(items: T[], x: number, y: number): T | null {
  let best: T | null = null;
  let bestDist = Infinity;
  for (const item of items) {
    const d = hypot(item.x - x, item.y - y);
    if (d < bestDist) {
      bestDist = d;
      best = item;
    }
  }
  return best;
}

export function executeOrders(world: WorldState, player: PlayerState, command: CommandState): void {
  const { orders } = command;
  const rng = createRng((world.seedNumber ^ Math.imul(world.tickCount, 2654435761) ^ ((player.id + 1) * 97531)) >>> 0);
  const blocked: string[] = [];
  updateKnownBuildings(world, player, command);

  const myUnits = world.units.filter((u) => u.ownerId === player.id && u.hp > 0);
  const villagers = myUnits.filter((u) => u.type === 'villager');
  const monks = myUnits.filter((u) => u.type === 'monk');
  const scouts = myUnits.filter((u) => u.type === 'scout');
  const army = myUnits.filter((u) => !['villager', 'monk', 'scout'].includes(u.type));

  spend(world, player, command, villagers, myUnits, blocked, rng);

  const myBuildings = world.buildings.filter((b) => b.ownerId === player.id && b.hp > 0);
  assignBuilders(villagers, myBuildings);
  assignGatherers(world, player, orders.gather, villagers, blocked);
  commandMonks(monks, army, myBuildings, orders.collectRelics ? knownFreeRelics(world, player) : []);
  commandScouts(world, player, scouts, rng);
  commandArmy(world, player, command, army, blocked);

  player.stance = STANCE_LABEL[orders.stance];
  player.targetEnemyId = orders.target;
  command.blocked = blocked;
}

/**
 * Work through spending categories in priority order. The first thing a category wants but cannot
 * pay for reserves its cost, so lower priorities cannot spend resources being saved up.
 */
function spend(
  world: WorldState,
  player: PlayerState,
  command: CommandState,
  villagers: UnitEntity[],
  myUnits: UnitEntity[],
  blocked: string[],
  rng: ReturnType<typeof createRng>
): void {
  const { orders } = command;
  const mine = world.buildings.filter((b) => b.ownerId === player.id && b.hp > 0);
  const has = (type: BuildingType) => mine.some((b) => b.type === type && b.complete);
  const techMult = CIVILIZATIONS[player.resolvedCiv].modifiers.techCostMult ?? 1;
  const trainMult = getGlobalDynamicModifiers(world.config.activeFeatures).trainSpeedMult;
  const reserved: ResourceBag = { food: 0, wood: 0, gold: 0, stone: 0 };

  const queued: Partial<Record<UnitType, number>> = {};
  let popPlanned = myUnits.length;
  for (const b of mine) {
    for (const item of b.queue) {
      queued[item.unitType] = (queued[item.unitType] ?? 0) + 1;
      popPlanned++;
    }
  }

  const affordable = (cost: ResourceBag): boolean => {
    const free = { ...player.resources };
    for (const r of RESOURCES) free[r] -= reserved[r];
    // Only resources this item needs matter; another category may have reserved more than we own
    for (const r of RESOURCES) if (cost[r] === 0) free[r] = 0;
    if (canAfford(free, cost)) return true;
    for (const r of RESOURCES) reserved[r] += cost[r];
    return false;
  };

  const train = (unit: UnitType): 'queued' | 'saving' | 'unavailable' => {
    const def = UNIT_DEFS[unit];
    if (popPlanned >= player.popCap) {
      blocked.push(`${unit}: population cap reached (${player.popUsed}/${player.popCap}), build houses`);
      return 'unavailable';
    }
    if (def.minAge > player.age) {
      blocked.push(`${unit}: needs age ${def.minAge}`);
      return 'unavailable';
    }
    const producers = mine.filter((b) => b.type === def.trainedAt && b.complete);
    if (producers.length === 0) {
      blocked.push(`${unit}: needs a finished ${def.trainedAt}`);
      return 'unavailable';
    }
    const site = producers.reduce((a, b) => (b.queue.length < a.queue.length ? b : a));
    if (site.queue.length >= MAX_QUEUE) return 'unavailable';
    const cost = getUnitCostForPlayer(player, unit);
    if (!affordable(cost)) return 'saving';
    spendResources(player.resources, cost);
    const civMult = unit === 'villager' && player.resolvedCiv === 'britons' ? 0.88 : 1;
    site.queue.push({ unitType: unit, progress: 0, totalTime: def.trainTime * trainMult * civMult });
    queued[unit] = (queued[unit] ?? 0) + 1;
    popPlanned++;
    return 'queued';
  };

  const handlers: Record<SpendCategory, () => void> = {
    age: () => {
      if (!orders.advanceAge || player.advancingToAge !== null) return;
      if (player.age >= 4) {
        blocked.push('advanceAge: already in the final age');
        return;
      }
      const next = (player.age + 1) as Exclude<AgeId, 1>;
      const req = AGE_ADVANCE_COSTS[next];
      const missing = req.requiredBuildings.filter((b) => !has(b));
      if (missing.length > 0) {
        blocked.push(`advanceAge: needs a finished ${missing.join(', ')}`);
        return;
      }
      const cost = scaleCost(req.cost, techMult);
      if (!affordable(cost)) return;
      spendResources(player.resources, cost);
      player.advancingToAge = next;
      player.ageAdvanceProgress = 0;
      player.ageAdvanceTotal = req.time;
      orders.advanceAge = false; // One order buys one age
    },
    research: () => {
      orders.research = orders.research.filter((id) => !player.researchedTechs.includes(id));
      for (const id of [...orders.research]) {
        const tech = TECH_DEFS[id];
        if (tech.minAge > player.age) {
          blocked.push(`${id}: needs age ${tech.minAge}`);
          continue;
        }
        if (tech.category === 'military' && !has('blacksmith')) {
          blocked.push(`${id}: needs a finished blacksmith`);
          continue;
        }
        const cost = scaleCost(tech.cost, techMult);
        if (!affordable(cost)) return;
        spendResources(player.resources, cost);
        player.researchedTechs.push(id);
        applyTechEffectToExisting(world, player, id);
        orders.research = orders.research.filter((t) => t !== id);
      }
    },
    build: () => {
      for (let i = 0; i < orders.build.length; i++) {
        const type = orders.build[i];
        const def = BUILDING_DEFS[type];
        if (def.minAge > player.age) {
          blocked.push(`${type}: needs age ${def.minAge}`);
          continue;
        }
        const builder =
          villagers.find((v) => v.state === 'idle') ?? villagers.find((v) => v.state !== 'building');
        if (!builder) {
          blocked.push(`${type}: no free villager to build it`);
          return;
        }
        const costMult = getBuildingModifiers(world.config.activeFeatures, type).costMult;
        if (!affordable(scaleCost(def.cost, costMult))) return;
        // Prefer the side facing the enemy for military buildings, then anywhere around the base
        const site =
          (FORWARD_BUILDINGS.includes(type) ? findBuildSite(world, player, type, 1, rng) : null) ??
          findBuildSite(world, player, type, 0, rng);
        if (!site) {
          blocked.push(`${type}: no free space near base`);
          continue;
        }
        placeBuilding(world, player, type, site, builder);
        orders.build.splice(i, 1);
        return; // One new site per second
      }
    },
    villagers: () => {
      while (villagers.length + (queued.villager ?? 0) < orders.villagers && train('villager') === 'queued');
    },
    army: () => {
      const alive: Partial<Record<UnitType, number>> = {};
      for (const u of myUnits) alive[u.type] = (alive[u.type] ?? 0) + 1;
      const filled = (unit: UnitType) => ((alive[unit] ?? 0) + (queued[unit] ?? 0)) / (orders.army[unit] ?? 1);
      let wanted = Object.keys(orders.army).filter((u) => filled(u as UnitType) < 1) as UnitType[];
      // Train whichever type is furthest from its goal, so the army keeps the requested mix
      while (wanted.length > 0) {
        const unit = wanted.reduce((a, b) => (filled(b) < filled(a) ? b : a));
        const result = train(unit);
        if (result === 'saving') return;
        wanted = wanted.filter((u) => (u !== unit || result === 'queued') && filled(u) < 1);
      }
    },
  };
  for (const category of orders.priority) handlers[category]();
}

function assignBuilders(villagers: UnitEntity[], myBuildings: BuildingEntity[]): void {
  for (const site of myBuildings) {
    if (site.complete) continue;
    const want = site.type === 'wonder' || site.type === 'castle' ? 4 : 2;
    let have = villagers.filter((v) => v.state === 'building' && v.targetBuildingId === site.id).length;
    while (have < want) {
      const v = nearest(villagers.filter((x) => x.state !== 'building'), site.x, site.y);
      if (!v) return;
      v.state = 'building';
      v.targetBuildingId = site.id;
      v.targetPos = { x: site.x, y: site.y };
      v.targetNodeId = null;
      have++;
    }
  }
}

function assignGatherers(
  world: WorldState,
  player: PlayerState,
  weights: ResourceBag,
  villagers: UnitEntity[],
  blocked: string[]
): void {
  const nodes: Record<ResourceType, ResourceNode[]> = { food: [], wood: [], gold: [], stone: [] };
  const typeById = new Map<number, ResourceType>();
  for (const n of world.resourceNodes) {
    typeById.set(n.id, n.type);
    if (n.amount > 0 && fogAt(world, player, n.x, n.y) > 0) nodes[n.type].push(n);
  }
  const usable = RESOURCES.filter((r) => {
    if (weights[r] <= 0) return false;
    if (nodes[r].length === 0) blocked.push(`gather ${r}: no known ${r} left, explore more`);
    return nodes[r].length > 0;
  });
  if (usable.length === 0) return;

  const jobOf = (v: UnitEntity): ResourceType | null =>
    v.targetNodeId !== null ? typeById.get(v.targetNodeId) ?? null : null;
  const working = villagers.filter((v) => (v.state === 'gathering' || v.state === 'returning') && jobOf(v));
  const counts: ResourceBag = { food: 0, wood: 0, gold: 0, stone: 0 };
  for (const v of working) counts[jobOf(v)!]++;

  const idle = villagers.filter((v) => v.state === 'idle');
  const total = working.length + idle.length;
  const weightSum = usable.reduce((s, r) => s + weights[r], 0);
  const goal = (r: ResourceType) => (usable.includes(r) ? (weights[r] / weightSum) * total : 0);
  const neediest = () => usable.reduce((a, b) => (goal(b) - counts[b] > goal(a) - counts[a] ? b : a));

  const send = (v: UnitEntity, r: ResourceType) => {
    const node = nearest(nodes[r], v.x, v.y)!;
    v.targetNodeId = node.id;
    v.targetPos = { x: node.x, y: node.y };
    // Deliver a different resource first; walking straight there would relabel the load
    v.state = v.carryAmount > 0 && v.carryType !== r ? 'returning' : 'gathering';
    counts[r]++;
  };

  for (const v of idle) send(v, neediest());
  // Shift at most two workers a second, so small imbalances do not cause constant walking
  for (let i = 0; i < 2; i++) {
    const to = neediest();
    const from = RESOURCES.reduce((a, b) => (counts[b] - goal(b) > counts[a] - goal(a) ? b : a));
    if (goal(to) - counts[to] < 0.75 || counts[from] - goal(from) < 0.75) return;
    const v = working.find((w) => jobOf(w) === from);
    if (!v) return;
    counts[from]--;
    send(v, to);
  }
}

function commandScouts(world: WorldState, player: PlayerState, scouts: UnitEntity[], rng: ReturnType<typeof createRng>): void {
  for (const scout of scouts) {
    if (scout.targetPos && hypot(scout.x - scout.targetPos.x, scout.y - scout.targetPos.y) >= 35) {
      // Stuck behind water or held by a fight: pick somewhere else now and then
      if (rng.next() > 0.05) continue;
    }
    let dest: Vec2 | null = null;
    for (let i = 0; i < 12; i++) {
      const p = { x: rng.range(70, world.width - 70), y: rng.range(70, world.height - 70) };
      dest ??= p;
      if (fogAt(world, player, p.x, p.y) === 0) {
        dest = p;
        break;
      }
    }
    scout.state = 'moving';
    scout.targetPos = dest;
  }
}

function commandArmy(world: WorldState, player: PlayerState, command: CommandState, army: UnitEntity[], blocked: string[]): void {
  const { stance, target } = command.orders;
  const toCenter = (frac: number): Vec2 => ({
    x: player.baseCenter.x + (world.width * 0.5 - player.baseCenter.x) * frac,
    y: player.baseCenter.y + (world.height * 0.5 - player.baseCenter.y) * frac,
  });
  let dest = toCenter(stance === 'defend' ? 0.15 : 0.36);
  let siegeTarget: number | null = null;

  if (stance === 'defend') {
    dest = nearest(visibleThreats(world, player), player.baseCenter.x, player.baseCenter.y) ?? dest;
  } else if (stance === 'attack' && target !== null) {
    const known = Object.values(command.knownBuildings).filter((b) => b.ownerId === target);
    const goal =
      (['wonder', 'castle', 'town_center'] as BuildingType[])
        .map((type) => known.find((b) => b.type === type))
        .find(Boolean) ?? nearest(known, player.baseCenter.x, player.baseCenter.y);
    if (!world.players[target].alive) blocked.push(`attack: player ${target} is eliminated, pick a new target`);
    else if (!goal) blocked.push(`attack: no known buildings of player ${target}, scout first`);
    if (goal) {
      dest = goal;
      siegeTarget = goal.id;
    }
  }

  army.forEach((u, i) => {
    u.targetBuildingId = siegeTarget;
    // Spread arrivals on a ring instead of stacking everyone on one point
    const a = i * 2.4;
    const spread = 10 + (i % 5) * 9;
    const pos = {
      x: Math.max(40, Math.min(world.width - 40, dest.x + cos(a) * spread)),
      y: Math.max(40, Math.min(world.height - 40, dest.y + sin(a) * spread)),
    };
    if (hypot(u.x - pos.x, u.y - pos.y) < 8) return;
    u.targetPos = pos;
    if (u.state === 'idle') u.state = 'moving';
  });
}
