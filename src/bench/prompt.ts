import { CIVILIZATIONS } from '../data/civilizations';
import { AGE_ADVANCE_COSTS, BUILDING_DEFS, TECH_LIST, UNIT_DEFS } from '../engine/constants';
import { BuildingType, ResourceBag, TechId, UnitType } from '../engine/types';
import { Observation } from './observation';

const UNITS = (Object.keys(UNIT_DEFS) as UnitType[]).filter((u) => u !== 'villager');
const BUILDINGS = Object.keys(BUILDING_DEFS) as BuildingType[];
const TECHS: TechId[] = TECH_LIST.map((t) => t.id);

function cost(bag: ResourceBag): string {
  return Object.entries(bag)
    .filter(([, n]) => n > 0)
    .map(([r, n]) => `${n} ${r}`)
    .join(' + ');
}

function strictObject(properties: Record<string, unknown>) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

/**
 * Kept to the plain JSON Schema features every lab's strict mode accepts. Ranges and duplicates are
 * checked by parseOrders instead.
 */
export const ORDERS_SCHEMA = strictObject({
  gather: strictObject({
    food: { type: 'number' },
    wood: { type: 'number' },
    gold: { type: 'number' },
    stone: { type: 'number' },
  }),
  villagers: { type: 'integer' },
  advanceAge: { type: 'boolean' },
  research: { type: 'array', items: { type: 'string', enum: TECHS } },
  build: { type: 'array', items: { type: 'string', enum: BUILDINGS } },
  army: strictObject(Object.fromEntries(UNITS.map((u) => [u, { type: 'integer' }]))),
  priority: { type: 'array', items: { type: 'string', enum: ['age', 'research', 'build', 'villagers', 'army'] } },
  stance: { type: 'string', enum: ['defend', 'rally', 'attack'] },
  target: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
  collectRelics: { type: 'boolean' },
  note: { type: 'string' },
});

/** The same for every player, and generated from the engine's own tables so it cannot go stale. */
export const SYSTEM_PROMPT = `You command one of three empires in a real-time strategy game. Every empire fights the other two. You set strategy; a script moves the individual units.

HOW TURNS WORK
- You regularly receive the current state as JSON and reply with one JSON object of orders.
- The game keeps running while you think: your orders take effect only after the real time you took to answer. A quick good answer can beat a slow perfect one.
- Orders stay in force until your next reply. You have no memory between turns except currentOrders.note, so use note (up to 280 characters) to remind yourself of your plan.
- rejected lists parts of your last reply that were invalid. blocked lists orders that cannot be carried out now, and why.
- You win by meeting any rule enabled in victoryRules. If time runs out, the highest score wins.

ORDERS
- gather: relative share of villagers per resource, 0 to 1000 each.
- villagers: villager count to train up to.
- advanceAge: true to advance once the cost and required building are in place. Give the order again for each age.
- research: techs in the order you want them.
- build: buildings to place now, in order. One entry is one building. List only what you still want: buildings already placed are in buildings or unfinishedBuildings.
- army: how many of each unit to keep alive. Use 0 for units you do not want.
- priority: spending order. Earlier categories save up resources that later ones cannot touch.
- stance: defend stays home and meets attackers, rally holds a forward position, attack marches on target.
- target: playerId to attack, or null. An attack needs a building of that player to have been seen; scouts explore automatically.
- collectRelics: send monks to bring free relics to your monastery. Each held relic gives gold and score.

POPULATION: every unit takes 1. popCap grows with houses and other buildings, up to popCapLimit.

AGES
${Object.entries(AGE_ADVANCE_COSTS)
  .map(([age, a]) => `- To age ${age}: ${cost(a.cost)}, ${a.time}s, needs ${a.requiredBuildings.join(', ')}`)
  .join('\n')}

BUILDINGS
${Object.values(BUILDING_DEFS)
  .map((b) => {
    const extra = [
      b.popProvided ? `+${b.popProvided} population` : '',
      b.dropOffFor ? `drop-off for ${b.dropOffFor.join('/')}` : '',
      b.attack ? `shoots (${b.attack} damage, range ${b.attackRange})` : '',
    ].filter(Boolean);
    return `- ${b.type}: age ${b.minAge}, ${cost(b.cost)}, ${b.buildTime}s, ${b.hp} hp${extra.length ? `, ${extra.join(', ')}` : ''}`;
  })
  .join('\n')}

UNITS
${Object.values(UNIT_DEFS)
  .map((u) => {
    const bonus = Object.entries(u.bonusVs ?? {}).map(([k, v]) => `+${v} vs ${k}`);
    return `- ${u.type} (${u.unitClass}): age ${u.minAge}, from ${u.trainedAt}, ${cost(u.cost)}, ${u.trainTime}s, ${u.hp} hp, ${u.attack} attack every ${u.attackRate}s, ${u.armor} armor, range ${u.range}, speed ${u.speed}${bonus.length ? `, ${bonus.join(', ')}` : ''}`;
  })
  .join('\n')}

TECHS (military ones need a blacksmith)
${TECH_LIST.map((t) => `- ${t.id} (${t.category}): age ${t.minAge}, ${cost(t.cost)}. ${t.description}`).join('\n')}

CIVILIZATION MODIFIERS
${Object.values(CIVILIZATIONS)
  .map((c) => `- ${c.id}: ${JSON.stringify(c.modifiers)}`)
  .join('\n')}

Reply with the JSON object only.`;

export function userPrompt(obs: Observation): string {
  return JSON.stringify(obs);
}
