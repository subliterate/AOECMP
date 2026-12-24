import { AgeId, BuildingType, MapSize, ResourceBag, TechId, UnitType } from './types';

export const AGE_NAMES: Record<AgeId, string> = {
  1: 'Dark Age',
  2: 'Feudal Age',
  3: 'Castle Age',
  4: 'Imperial Age',
};

export const AGE_ROMAN: Record<AgeId, string> = {
  1: 'I',
  2: 'II',
  3: 'III',
  4: 'IV',
};

export const AGE_ADVANCE_COSTS: Record<Exclude<AgeId, 1>, { cost: ResourceBag; time: number; requiredBuildings: BuildingType[] }> = {
  2: {
    cost: { food: 420, wood: 0, gold: 0, stone: 0 },
    time: 26,
    requiredBuildings: ['barracks'],
  },
  3: {
    cost: { food: 680, wood: 0, gold: 200, stone: 0 },
    time: 34,
    requiredBuildings: ['blacksmith'],
  },
  4: {
    cost: { food: 900, wood: 0, gold: 650, stone: 0 },
    time: 42,
    requiredBuildings: ['castle'],
  },
};

export const MAP_DIMENSIONS: Record<MapSize, { width: number; height: number; fogCols: number; fogRows: number }> = {
  compact: { width: 1200, height: 1200, fogCols: 40, fogRows: 40 },
  standard: { width: 1560, height: 1560, fogCols: 52, fogRows: 52 },
  large: { width: 1920, height: 1920, fogCols: 64, fogRows: 64 },
};

export type UnitClass = 'civilian' | 'infantry' | 'cavalry' | 'archer' | 'siege' | 'monk';

export interface UnitDef {
  type: UnitType;
  name: string;
  unitClass: UnitClass;
  minAge: AgeId;
  trainedAt: BuildingType;
  cost: ResourceBag;
  trainTime: number;
  hp: number;
  attack: number;
  armor: number;
  range: number;
  speed: number;
  attackRate: number; // seconds between attacks
  sight: number;
  ranged: boolean;
  splashRadius?: number;
  bonusVs?: Partial<Record<UnitClass | 'building', number>>;
}

export const UNIT_DEFS: Record<UnitType, UnitDef> = {
  villager: {
    type: 'villager',
    name: 'Villager',
    unitClass: 'civilian',
    minAge: 1,
    trainedAt: 'town_center',
    cost: { food: 50, wood: 0, gold: 0, stone: 0 },
    trainTime: 7.5,
    hp: 40,
    attack: 4,
    armor: 0,
    range: 16,
    speed: 48,
    attackRate: 1.6,
    sight: 155,
    ranged: false,
  },
  scout: {
    type: 'scout',
    name: 'Scout Cavalry',
    unitClass: 'cavalry',
    minAge: 1,
    trainedAt: 'stable',
    cost: { food: 75, wood: 0, gold: 0, stone: 0 },
    trainTime: 9,
    hp: 65,
    attack: 7,
    armor: 1,
    range: 18,
    speed: 82,
    attackRate: 1.4,
    sight: 265,
    ranged: false,
    bonusVs: { monk: 8, archer: 3 },
  },
  militia: {
    type: 'militia',
    name: 'Man-at-Arms',
    unitClass: 'infantry',
    minAge: 1,
    trainedAt: 'barracks',
    cost: { food: 60, wood: 0, gold: 20, stone: 0 },
    trainTime: 8.5,
    hp: 75,
    attack: 10,
    armor: 1,
    range: 18,
    speed: 54,
    attackRate: 1.4,
    sight: 165,
    ranged: false,
    bonusVs: { building: 5, archer: 2 },
  },
  pikeman: {
    type: 'pikeman',
    name: 'Pikeman',
    unitClass: 'infantry',
    minAge: 2,
    trainedAt: 'barracks',
    cost: { food: 40, wood: 30, gold: 0, stone: 0 },
    trainTime: 7.5,
    hp: 70,
    attack: 7,
    armor: 1,
    range: 20,
    speed: 56,
    attackRate: 1.6,
    sight: 165,
    ranged: false,
    bonusVs: { cavalry: 19 },
  },
  archer: {
    type: 'archer',
    name: 'Crossbowman',
    unitClass: 'archer',
    minAge: 2,
    trainedAt: 'archery_range',
    cost: { food: 0, wood: 35, gold: 40, stone: 0 },
    trainTime: 8.5,
    hp: 48,
    attack: 9,
    armor: 0,
    range: 122,
    speed: 55,
    attackRate: 1.55,
    sight: 200,
    ranged: true,
    bonusVs: { infantry: 4 },
  },
  skirmisher: {
    type: 'skirmisher',
    name: 'Elite Skirmisher',
    unitClass: 'archer',
    minAge: 2,
    trainedAt: 'archery_range',
    cost: { food: 30, wood: 35, gold: 0, stone: 0 },
    trainTime: 7.5,
    hp: 52,
    attack: 5,
    armor: 3,
    range: 112,
    speed: 56,
    attackRate: 1.85,
    sight: 190,
    ranged: true,
    bonusVs: { archer: 10 },
  },
  knight: {
    type: 'knight',
    name: 'Heavy Knight',
    unitClass: 'cavalry',
    minAge: 3,
    trainedAt: 'stable',
    cost: { food: 65, wood: 0, gold: 75, stone: 0 },
    trainTime: 11,
    hp: 145,
    attack: 15,
    armor: 3,
    range: 20,
    speed: 78,
    attackRate: 1.45,
    sight: 195,
    ranged: false,
    bonusVs: { archer: 5, siege: 10, civilian: 4 },
  },
  monk: {
    type: 'monk',
    name: 'Monk',
    unitClass: 'monk',
    minAge: 3,
    trainedAt: 'monastery',
    cost: { food: 0, wood: 0, gold: 95, stone: 0 },
    trainTime: 13,
    hp: 45,
    attack: 0,
    armor: 0,
    range: 108,
    speed: 46,
    attackRate: 1.2,
    sight: 225,
    ranged: true,
  },
  ram: {
    type: 'ram',
    name: 'Battering Ram',
    unitClass: 'siege',
    minAge: 3,
    trainedAt: 'siege_workshop',
    cost: { food: 0, wood: 140, gold: 65, stone: 0 },
    trainTime: 14,
    hp: 250,
    attack: 16,
    armor: 5,
    range: 22,
    speed: 40,
    attackRate: 2.3,
    sight: 155,
    ranged: false,
    bonusVs: { building: 58 },
  },
  mangonel: {
    type: 'mangonel',
    name: 'Mangonel',
    unitClass: 'siege',
    minAge: 3,
    trainedAt: 'siege_workshop',
    cost: { food: 0, wood: 145, gold: 115, stone: 0 },
    trainTime: 15,
    hp: 110,
    attack: 28,
    armor: 2,
    range: 155,
    speed: 38,
    attackRate: 3.1,
    sight: 210,
    ranged: true,
    splashRadius: 42,
    bonusVs: { archer: 14, building: 20 },
  },
  trebuchet: {
    type: 'trebuchet',
    name: 'Trebuchet',
    unitClass: 'siege',
    minAge: 4,
    trainedAt: 'castle',
    cost: { food: 0, wood: 180, gold: 180, stone: 0 },
    trainTime: 18,
    hp: 180,
    attack: 45,
    armor: 3,
    range: 245,
    speed: 33,
    attackRate: 4.2,
    sight: 260,
    ranged: true,
    splashRadius: 34,
    bonusVs: { building: 120 },
  },
};

export interface BuildingDef {
  type: BuildingType;
  name: string;
  minAge: AgeId;
  cost: ResourceBag;
  hp: number;
  radius: number;
  buildTime: number;
  popProvided: number;
  sight: number;
  attack?: number;
  attackRange?: number;
  attackRate?: number;
  dropOffFor?: ('food' | 'wood' | 'gold' | 'stone')[];
}

export const BUILDING_DEFS: Record<BuildingType, BuildingDef> = {
  town_center: {
    type: 'town_center',
    name: 'Town Center',
    minAge: 1,
    cost: { food: 0, wood: 260, gold: 0, stone: 100 },
    hp: 1500,
    radius: 34,
    buildTime: 22,
    popProvided: 10,
    sight: 250,
    attack: 12,
    attackRange: 145,
    attackRate: 1.5,
    dropOffFor: ['food', 'wood', 'gold', 'stone'],
  },
  house: {
    type: 'house',
    name: 'House',
    minAge: 1,
    cost: { food: 0, wood: 30, gold: 0, stone: 0 },
    hp: 320,
    radius: 16,
    buildTime: 6,
    popProvided: 10,
    sight: 110,
  },
  mill: {
    type: 'mill',
    name: 'Mill',
    minAge: 1,
    cost: { food: 0, wood: 85, gold: 0, stone: 0 },
    hp: 460,
    radius: 20,
    buildTime: 10,
    popProvided: 0,
    sight: 130,
    dropOffFor: ['food'],
  },
  lumber_camp: {
    type: 'lumber_camp',
    name: 'Lumber Camp',
    minAge: 1,
    cost: { food: 0, wood: 80, gold: 0, stone: 0 },
    hp: 440,
    radius: 18,
    buildTime: 9,
    popProvided: 0,
    sight: 130,
    dropOffFor: ['wood'],
  },
  mining_camp: {
    type: 'mining_camp',
    name: 'Mining Camp',
    minAge: 1,
    cost: { food: 0, wood: 80, gold: 0, stone: 0 },
    hp: 440,
    radius: 18,
    buildTime: 9,
    popProvided: 0,
    sight: 130,
    dropOffFor: ['gold', 'stone'],
  },
  barracks: {
    type: 'barracks',
    name: 'Barracks',
    minAge: 1,
    cost: { food: 0, wood: 150, gold: 0, stone: 0 },
    hp: 850,
    radius: 24,
    buildTime: 13,
    popProvided: 0,
    sight: 150,
  },
  archery_range: {
    type: 'archery_range',
    name: 'Archery Range',
    minAge: 2,
    cost: { food: 0, wood: 160, gold: 0, stone: 0 },
    hp: 820,
    radius: 24,
    buildTime: 13,
    popProvided: 0,
    sight: 150,
  },
  stable: {
    type: 'stable',
    name: 'Stable',
    minAge: 2,
    cost: { food: 0, wood: 165, gold: 0, stone: 0 },
    hp: 860,
    radius: 24,
    buildTime: 14,
    popProvided: 0,
    sight: 150,
  },
  blacksmith: {
    type: 'blacksmith',
    name: 'Blacksmith',
    minAge: 2,
    cost: { food: 0, wood: 140, gold: 0, stone: 0 },
    hp: 760,
    radius: 22,
    buildTime: 12,
    popProvided: 0,
    sight: 140,
  },
  watch_tower: {
    type: 'watch_tower',
    name: 'Watch Tower',
    minAge: 2,
    cost: { food: 0, wood: 50, gold: 0, stone: 110 },
    hp: 780,
    radius: 16,
    buildTime: 12,
    popProvided: 0,
    sight: 240,
    attack: 11,
    attackRange: 170,
    attackRate: 1.55,
  },
  castle: {
    type: 'castle',
    name: 'Castle',
    minAge: 3,
    cost: { food: 0, wood: 0, gold: 0, stone: 480 },
    hp: 2600,
    radius: 36,
    buildTime: 26,
    popProvided: 20,
    sight: 290,
    attack: 22,
    attackRange: 200,
    attackRate: 1.25,
  },
  monastery: {
    type: 'monastery',
    name: 'Monastery',
    minAge: 3,
    cost: { food: 0, wood: 165, gold: 0, stone: 0 },
    hp: 880,
    radius: 24,
    buildTime: 14,
    popProvided: 0,
    sight: 170,
  },
  siege_workshop: {
    type: 'siege_workshop',
    name: 'Siege Workshop',
    minAge: 3,
    cost: { food: 0, wood: 190, gold: 0, stone: 0 },
    hp: 920,
    radius: 26,
    buildTime: 15,
    popProvided: 0,
    sight: 155,
  },
  wonder: {
    type: 'wonder',
    name: 'Imperial Wonder',
    minAge: 4,
    cost: { food: 0, wood: 750, gold: 750, stone: 750 },
    hp: 3400,
    radius: 42,
    buildTime: 44,
    popProvided: 0,
    sight: 310,
  },
};

export interface TechDef {
  id: TechId;
  name: string;
  minAge: AgeId;
  cost: ResourceBag;
  category: 'eco' | 'military' | 'defense';
  description: string;
}

export const TECH_DEFS: Record<TechId, TechDef> = {
  loom: {
    id: 'loom',
    name: 'Loom',
    minAge: 1,
    cost: { food: 0, wood: 0, gold: 50, stone: 0 },
    category: 'eco',
    description: 'Villagers +15 HP and +1 Armor',
  },
  double_bit_axe: {
    id: 'double_bit_axe',
    name: 'Double-Bit Axe',
    minAge: 2,
    cost: { food: 100, wood: 50, gold: 0, stone: 0 },
    category: 'eco',
    description: 'Wood gathering +20% faster',
  },
  horse_collar: {
    id: 'horse_collar',
    name: 'Horse Collar',
    minAge: 2,
    cost: { food: 75, wood: 75, gold: 0, stone: 0 },
    category: 'eco',
    description: 'Food gathering +20% faster',
  },
  gold_mining: {
    id: 'gold_mining',
    name: 'Gold & Stone Mining',
    minAge: 2,
    cost: { food: 100, wood: 75, gold: 0, stone: 0 },
    category: 'eco',
    description: 'Gold & Stone mining +18% faster',
  },
  forging: {
    id: 'forging',
    name: 'Forging',
    minAge: 2,
    cost: { food: 130, wood: 0, gold: 0, stone: 0 },
    category: 'military',
    description: 'Infantry & Cavalry +2 Attack',
  },
  scale_armor: {
    id: 'scale_armor',
    name: 'Scale Armor',
    minAge: 2,
    cost: { food: 110, wood: 0, gold: 40, stone: 0 },
    category: 'military',
    description: 'All military +1 Armor',
  },
  fletching: {
    id: 'fletching',
    name: 'Fletching',
    minAge: 2,
    cost: { food: 100, wood: 0, gold: 50, stone: 0 },
    category: 'military',
    description: 'Archers & Towers +2 Attack, +12 Range',
  },
  wheelbarrow: {
    id: 'wheelbarrow',
    name: 'Wheelbarrow',
    minAge: 2,
    cost: { food: 165, wood: 50, gold: 0, stone: 0 },
    category: 'eco',
    description: 'Villagers +15% speed and +25% carry capacity',
  },
  iron_casting: {
    id: 'iron_casting',
    name: 'Iron Casting',
    minAge: 3,
    cost: { food: 210, wood: 0, gold: 110, stone: 0 },
    category: 'military',
    description: 'Infantry & Cavalry +3 Attack',
  },
  bodkin_arrow: {
    id: 'bodkin_arrow',
    name: 'Bodkin Arrow',
    minAge: 3,
    cost: { food: 190, wood: 0, gold: 100, stone: 0 },
    category: 'military',
    description: 'Archers & Castles +3 Attack, +14 Range',
  },
  masonry: {
    id: 'masonry',
    name: 'Masonry',
    minAge: 3,
    cost: { food: 140, wood: 160, gold: 0, stone: 0 },
    category: 'defense',
    description: 'All buildings +20% max HP',
  },
  chemistry: {
    id: 'chemistry',
    name: 'Chemistry',
    minAge: 4,
    cost: { food: 280, wood: 0, gold: 190, stone: 0 },
    category: 'military',
    description: 'Ranged & Siege units +22% Attack',
  },
};

export const TECH_LIST = Object.values(TECH_DEFS);

export function getResourceBagTotal(bag: ResourceBag): number {
  return bag.food + bag.wood + bag.gold + bag.stone;
}
