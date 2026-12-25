import { BuildingType, Orders, TechId, UnitType } from '../engine/types';
import { Observation } from './observation';

/**
 * A plain rule-based opponent that sees and orders exactly what a model does. It gives real models a
 * fixed reference point and lets the whole pipeline run without API keys.
 */
export function baselinePolicy(obs: Observation): Partial<Orders> {
  const { you } = obs;
  const owned = (b: BuildingType) => (you.buildings[b] ?? 0) + (you.unfinishedBuildings[b] ?? 0);
  const armySize = Object.entries(you.units)
    .filter(([unit]) => !['villager', 'scout', 'monk'].includes(unit))
    .reduce((sum, [, n]) => sum + (n ?? 0), 0);

  const wantedBuildings: BuildingType[] = ['lumber_camp', 'barracks'];
  if (you.age >= 2) wantedBuildings.push('blacksmith', 'archery_range', 'mining_camp', 'stable');
  if (you.age >= 3) wantedBuildings.push('castle', 'siege_workshop');
  const build = wantedBuildings.filter((b) => owned(b) === 0);
  const housesPending = you.unfinishedBuildings.house ?? 0;
  if (you.popCap < you.popCapLimit && you.popUsed + 8 >= you.popCap + housesPending * 10) build.unshift('house');

  const army: Partial<Record<UnitType, number>> =
    you.age === 1
      ? { militia: 4 }
      : you.age === 2
        ? { pikeman: 6, archer: 10 }
        : { pikeman: 8, archer: 14, knight: 12, ram: 3 };

  const research: TechId[] = ['double_bit_axe', 'horse_collar', 'wheelbarrow', 'gold_mining', 'fletching', 'forging', 'scale_armor'];
  if (you.age >= 3) research.push('bodkin_arrow', 'iron_casting');

  // Attack the nearest rival we have actually found
  const found = obs.rivals
    .filter((r) => r.alive && r.knownBuildings.length > 0)
    .map((r) => ({
      id: r.playerId,
      dist: Math.min(...r.knownBuildings.map((b) => Math.hypot(b.x - you.base.x, b.y - you.base.y))),
    }))
    .sort((a, b) => a.dist - b.dist)[0];
  const attack = found !== undefined && you.enemiesNearBase === 0 && armySize >= (you.age >= 3 ? 20 : 14);

  return {
    gather:
      you.age === 1
        ? { food: 6, wood: 4, gold: 1, stone: 0 }
        : you.age === 2
          ? { food: 5, wood: 4, gold: 3, stone: 1 }
          : { food: 4, wood: 3, gold: 4, stone: 2 },
    villagers: Math.min(30, Math.floor(you.popCapLimit * 0.4)),
    advanceAge: you.age < 4 && you.villagers.total >= [0, 12, 18, 24][you.age],
    research: research.filter((t) => !you.techs.includes(t)),
    build,
    army,
    priority: you.enemiesNearBase > 0 ? ['army', 'build', 'villagers', 'age', 'research'] : ['build', 'villagers', 'age', 'army', 'research'],
    stance: attack ? 'attack' : you.enemiesNearBase > 0 ? 'defend' : 'rally',
    target: found?.id ?? null,
    collectRelics: false,
    note: attack ? `Attacking player ${found.id} with ${armySize} units.` : `Building up: age ${you.age}, army ${armySize}.`,
  };
}
