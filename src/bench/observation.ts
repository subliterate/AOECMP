import { fogAt, knownFreeRelics, visibleThreats } from '../engine/orderExecutor';
import {
  AgeId,
  BuildingType,
  KnownBuilding,
  MapType,
  Orders,
  ResolvedCivId,
  ResourceBag,
  ResourceType,
  TechId,
  UnitType,
  VictoryGoalsConfig,
  WorldState,
} from '../engine/types';

type Counts<K extends string> = Partial<Record<K, number>>;

/** Everything a model is told. Plain JSON, limited to what its empire could know through the fog. */
export interface Observation {
  timeSec: number;
  map: { type: MapType; width: number; height: number; exploredPct: number };
  victoryRules: VictoryGoalsConfig;
  you: {
    playerId: 0 | 1 | 2;
    civ: ResolvedCivId;
    age: AgeId;
    advancingToAge: AgeId | null;
    resources: ResourceBag;
    popUsed: number;
    popCap: number;
    popCapLimit: number;
    villagers: { total: number; idle: number; building: number } & ResourceBag;
    units: Counts<UnitType>;
    training: Counts<UnitType>;
    buildings: Counts<BuildingType>;
    unfinishedBuildings: Counts<BuildingType>;
    techs: TechId[];
    score: number;
    relicsHeld: number;
    base: { x: number; y: number };
    enemiesNearBase: number;
  };
  rivals: {
    playerId: 0 | 1 | 2;
    alive: boolean;
    score: number;
    visibleUnits: Counts<UnitType>;
    knownBuildings: Omit<KnownBuilding, 'id' | 'ownerId'>[];
  }[];
  knownFreeRelics: number;
  currentOrders: Orders;
  /** Parts of your last reply that were refused */
  rejected: string[];
  /** Orders that cannot be carried out right now */
  blocked: string[];
}

function count<K extends string>(items: K[]): Counts<K> {
  const out: Counts<K> = {};
  for (const k of items) out[k] = (out[k] ?? 0) + 1;
  return out;
}

export function buildObservation(world: WorldState, playerId: 0 | 1 | 2): Observation {
  const p = world.players[playerId];
  const command = p.command;
  if (!command) throw new Error(`Player ${playerId} is not controlled by orders`);

  const units = world.units.filter((u) => u.ownerId === playerId);
  const buildings = world.buildings.filter((b) => b.ownerId === playerId);
  const nodeType = new Map(world.resourceNodes.map((n) => [n.id, n.type]));
  const villagers = { total: 0, idle: 0, building: 0, food: 0, wood: 0, gold: 0, stone: 0 };
  for (const v of units) {
    if (v.type !== 'villager') continue;
    villagers.total++;
    if (v.state === 'idle') villagers.idle++;
    else if (v.state === 'building') villagers.building++;
    else {
      const job: ResourceType | null | undefined = nodeType.get(v.targetNodeId ?? -1) ?? v.carryType;
      if (job) villagers[job]++;
    }
  }
  const explored =
    world.config.fogMode === 'all_visible' ? 1 : p.fogGrid.filter((c) => c > 0).length / p.fogGrid.length;

  // structuredClone: a policy must never be able to reach into the live match
  return structuredClone({
    timeSec: Math.round(world.timeSec),
    map: {
      type: world.config.mapType,
      width: world.width,
      height: world.height,
      exploredPct: Math.round(explored * 100),
    },
    victoryRules: world.config.victory,
    you: {
      playerId,
      civ: p.resolvedCiv,
      age: p.age,
      advancingToAge: p.advancingToAge,
      resources: {
        food: Math.floor(p.resources.food),
        wood: Math.floor(p.resources.wood),
        gold: Math.floor(p.resources.gold),
        stone: Math.floor(p.resources.stone),
      },
      popUsed: units.length,
      popCap: p.popCap,
      popCapLimit: world.config.popCap,
      villagers,
      units: count(units.map((u) => u.type)),
      training: count(buildings.flatMap((b) => b.queue.map((q) => q.unitType))),
      buildings: count(buildings.filter((b) => b.complete).map((b) => b.type)),
      unfinishedBuildings: count(buildings.filter((b) => !b.complete).map((b) => b.type)),
      techs: p.researchedTechs,
      score: p.score,
      relicsHeld: p.relicsHeld,
      base: { x: Math.round(p.baseCenter.x), y: Math.round(p.baseCenter.y) },
      enemiesNearBase: visibleThreats(world, p).length,
    },
    rivals: world.players
      .filter((r) => r.id !== playerId)
      .map((r) => ({
        playerId: r.id,
        alive: r.alive,
        score: r.score,
        visibleUnits: count(
          world.units.filter((u) => u.ownerId === r.id && fogAt(world, p, u.x, u.y) === 2).map((u) => u.type)
        ),
        knownBuildings: Object.values(command.knownBuildings)
          .filter((b) => b.ownerId === r.id)
          .map((b) => ({ type: b.type, x: Math.round(b.x), y: Math.round(b.y), lastSeenSec: b.lastSeenSec })),
      })),
    knownFreeRelics: knownFreeRelics(world, p).length,
    currentOrders: command.orders,
    rejected: command.rejected,
    blocked: command.blocked,
  });
}
