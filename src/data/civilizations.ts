import { ResolvedCivId } from '../engine/types';

export interface CivilizationBonus {
  id: ResolvedCivId;
  name: string;
  specialty: string;
  emblem: string;
  bonuses: string[];
  /** Multipliers applied by the simulation engine */
  modifiers: {
    gatherRateMult?: number;
    archerRangeBonus?: number;
    cavalryHpMult?: number;
    cavalrySpeedMult?: number;
    buildingHpMult?: number;
    counterUnitCostMult?: number;
    techCostMult?: number;
    infantryArmorBonus?: number;
    towerRangeBonus?: number;
  };
}

export const CIVILIZATIONS: Record<ResolvedCivId, CivilizationBonus> = {
  britons: {
    id: 'britons',
    name: 'Britons',
    specialty: 'Foot Archer Supremacy',
    emblem: '🏹',
    bonuses: ['Archers +1.4 attack range', 'Town Centers +12% faster villager training'],
    modifiers: {
      archerRangeBonus: 1.4,
      gatherRateMult: 1.04,
    },
  },
  franks: {
    id: 'franks',
    name: 'Franks',
    specialty: 'Heavy Cavalry Shock',
    emblem: '🐎',
    bonuses: ['Cavalry +18% HP across all ages', 'Foraging & farming +10% gather speed'],
    modifiers: {
      cavalryHpMult: 1.18,
      gatherRateMult: 1.07,
    },
  },
  mongols: {
    id: 'mongols',
    name: 'Mongols',
    specialty: 'Relentless Speed & Raiding',
    emblem: '⚡',
    bonuses: ['Cavalry & Scouts +14% move speed', 'Food gathering +12% faster'],
    modifiers: {
      cavalrySpeedMult: 1.14,
      gatherRateMult: 1.08,
    },
  },
  byzantines: {
    id: 'byzantines',
    name: 'Byzantines',
    specialty: 'Defensive Fortification & Counters',
    emblem: '🛡️',
    bonuses: ['Buildings +22% HP', 'Pikemen & Skirmishers cost 18% less'],
    modifiers: {
      buildingHpMult: 1.22,
      counterUnitCostMult: 0.82,
    },
  },
  chinese: {
    id: 'chinese',
    name: 'Chinese',
    specialty: 'Economic & Tech Efficiency',
    emblem: '🐉',
    bonuses: ['Technologies & Age-Ups cost 14% less', 'Overall resource gather +6%'],
    modifiers: {
      techCostMult: 0.86,
      gatherRateMult: 1.06,
    },
  },
  teutons: {
    id: 'teutons',
    name: 'Teutons',
    specialty: 'Ironclad Siege & Towers',
    emblem: '🏰',
    bonuses: ['Infantry & Knights +2 melee armor', 'Towers & Castles +1.2 range'],
    modifiers: {
      infantryArmorBonus: 2,
      towerRangeBonus: 1.2,
      buildingHpMult: 1.1,
    },
  },
};

export const CIV_LIST = Object.values(CIVILIZATIONS);
