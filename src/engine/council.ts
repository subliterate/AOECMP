import { pushEvent } from './aiController';
import { BUILDING_DEFS, UNIT_DEFS } from './constants';
import {
  BuildingType,
  CouncilProposal,
  DynamicFeature,
  FeatureEffect,
  ModelVote,
  PersistentBuildState,
  ResourceType,
  UnitType,
  VoteChoice,
  WorldState,
} from './types';

// Unconstrained Random Feature Synthesizer — NO preconceived feature catalog or fixed guidelines!
// Models freely invent arbitrary combinations of engine-level rule mutations and vote spontaneously.

const STORAGE_KEY = 'aoecmp_dynamic_build_state_v2';

type RandomSource = () => number;

function defaultRand(): number {
  return Math.random();
}

function rPick<T>(arr: readonly T[], rand: RandomSource): T {
  return arr[Math.floor(rand() * arr.length)];
}

function rInt(min: number, maxInclusive: number, rand: RandomSource): number {
  return Math.floor(min + rand() * (maxInclusive - min + 1));
}

const ALL_UNIT_TARGETS: { key: string; label: string }[] = [
  { key: 'villager', label: 'Villagers' },
  { key: 'scout', label: 'Scout Cavalry' },
  { key: 'militia', label: 'Men-at-Arms' },
  { key: 'pikeman', label: 'Pikemen' },
  { key: 'archer', label: 'Crossbowmen' },
  { key: 'skirmisher', label: 'Skirmishers' },
  { key: 'knight', label: 'Heavy Knights' },
  { key: 'monk', label: 'Monks' },
  { key: 'ram', label: 'Battering Rams' },
  { key: 'mangonel', label: 'Mangonels' },
  { key: 'trebuchet', label: 'Trebuchets' },
  { key: 'all_military', label: 'All Military Units' },
  { key: 'all_units', label: 'Every Unit' },
];

const ALL_BUILDING_TARGETS: { key: string; label: string }[] = [
  { key: 'house', label: 'Houses' },
  { key: 'mill', label: 'Mills' },
  { key: 'lumber_camp', label: 'Lumber Camps' },
  { key: 'mining_camp', label: 'Mining Camps' },
  { key: 'barracks', label: 'Barracks' },
  { key: 'archery_range', label: 'Archery Ranges' },
  { key: 'stable', label: 'Stables' },
  { key: 'blacksmith', label: 'Blacksmiths' },
  { key: 'monastery', label: 'Monasteries' },
  { key: 'watch_tower', label: 'Watch Towers' },
  { key: 'castle', label: 'Castles' },
  { key: 'town_center', label: 'Town Centers' },
  { key: 'wonder', label: 'Wonders' },
  { key: 'all_buildings', label: 'All Buildings' },
];

const RESOURCE_LABELS: Record<ResourceType, string> = {
  food: 'Food',
  wood: 'Wood',
  gold: 'Gold',
  stone: 'Stone',
};

const TITLE_ADJECTIVES = [
  'Chaotic',
  'Hyper',
  'Unbound',
  'Cursed',
  'Gilded',
  'Ironclad',
  'Volatile',
  'Berserk',
  'Arcane',
  'Turbo',
  'Rogue',
  'Sovereign',
  'Wildfire',
  'Obsidian',
  'Relentless',
  'Bizarre',
  'Experimental',
  'Overclocked',
  'Runaway',
  'Phantom',
  'Colossal',
  'Frenzied',
];

const TITLE_NOUNS = [
  'Protocol',
  'Amendment',
  'Edict',
  'Mutation',
  'Gambit',
  'Doctrine',
  'Overhaul',
  'Anomaly',
  'Pact',
  'Decree',
  'Uprising',
  'Experiment',
  'Twist',
  'Catalyst',
  'Syndrome',
  'Directive',
  'Rift',
];

const RANDOM_ICONS = ['⚡', '🔥', '🎲', '💥', '👑', '🏹', '🏰', '🪙', '🌪️', '🛡️', '⚔️', '🔮', '🐎', '🌾', '🔭', '🧪', '💣', '✨'];

function generateRandomEffect(rand: RandomSource): FeatureEffect {
  const roll = rand();

  if (roll < 0.22) {
    // 1. Arbitrary Unit Stat Mutation (can be positive boost OR wild tradeoff/nerf!)
    const target = rPick(ALL_UNIT_TARGETS, rand);
    const statPool = [
      { stat: 'attack', label: 'Attack' },
      { stat: 'hp', label: 'Max HP' },
      { stat: 'speed', label: 'Move Speed' },
      { stat: 'range', label: 'Attack Range' },
      { stat: 'armor', label: 'Armor' },
      { stat: 'attackRate', label: 'Attack Speed' },
    ];
    const picked = rPick(statPool, rand);
    // Completely unconstrained random magnitude (sometimes wild, sometimes negative!)
    const isNegative = rand() < 0.22;
    let value: number;
    if (picked.stat === 'armor') {
      value = isNegative ? -rInt(1, 3, rand) : rInt(2, 7, rand);
      return {
        kind: 'unit_stat',
        target: target.key,
        stat: 'armor',
        value,
        description: `${target.label} gain ${value > 0 ? `+${value}` : value} Armor`,
      };
    }
    value = isNegative ? -rInt(15, 35, rand) : rInt(20, 120, rand);
    return {
      kind: 'unit_stat',
      target: target.key,
      stat: picked.stat,
      value,
      description: `${target.label} ${value > 0 ? `+${value}%` : `${value}%`} ${picked.label}`,
    };
  }

  if (roll < 0.36) {
    // 2. Weaponize ANY Building (e.g. Houses fire arrows! Mills hurl boulders! Castles shoot flaming bolts!)
    const target = rPick(ALL_BUILDING_TARGETS, rand);
    const ammo = rPick(
      [
        { stat: 'arrow', label: 'arrows', dmg: rInt(7, 15, rand) },
        { stat: 'flaming_bolt', label: 'flaming bolts', dmg: rInt(12, 24, rand) },
        { stat: 'boulder', label: 'splash boulders', dmg: rInt(18, 34, rand) },
      ],
      rand
    );
    return {
      kind: 'building_weaponize',
      target: target.key,
      stat: ammo.stat,
      value: ammo.dmg,
      description: `${target.label} fire ${ammo.label} (${ammo.dmg} DMG) at nearby enemies`,
    };
  }

  if (roll < 0.48) {
    // 3. Building Stat / Training / Auto-Repair Mutation
    const target = rPick(ALL_BUILDING_TARGETS, rand);
    const sub = rPick(['hp', 'train_speed', 'auto_repair', 'cost'], rand);
    if (sub === 'hp') {
      const val = rand() < 0.2 ? -rInt(20, 40, rand) : rInt(25, 110, rand);
      return {
        kind: 'building_stat',
        target: target.key,
        stat: 'hp',
        value: val,
        description: `${target.label} ${val > 0 ? `+${val}%` : `${val}%`} Max HP`,
      };
    }
    if (sub === 'train_speed') {
      const val = rInt(20, 85, rand);
      return {
        kind: 'building_stat',
        target: 'all_buildings',
        stat: 'train_speed',
        value: val,
        description: `All training queues run +${val}% faster`,
      };
    }
    if (sub === 'auto_repair') {
      const val = rInt(6, 24, rand);
      return {
        kind: 'building_stat',
        target: target.key,
        stat: 'auto_repair',
        value: val,
        description: `${target.label} regenerate +${val} HP/sec`,
      };
    }
    const discount = rInt(20, 55, rand);
    return {
      kind: 'building_stat',
      target: target.key,
      stat: 'cost',
      value: -discount,
      description: `${target.label} cost -${discount}% fewer resources`,
    };
  }

  if (roll < 0.59) {
    // 4. Explosive Death Nova (Martyr blast when a random unit type dies!)
    const target = rPick(ALL_UNIT_TARGETS, rand);
    const dmg = rInt(14, 42, rand);
    return {
      kind: 'death_nova',
      target: target.key,
      stat: 'splash',
      value: dmg,
      description: `${target.label} explode on death dealing ${dmg} splash damage`,
    };
  }

  if (roll < 0.70) {
    // 5. On-Kill Random Reward (any resource bounty OR heal-on-kill OR veteran stack!)
    const mode = rPick(['food', 'wood', 'gold', 'stone', 'heal', 'veteran'], rand);
    if (mode === 'heal') {
      const amt = rInt(15, 45, rand);
      return {
        kind: 'on_kill_reward',
        target: 'all_units',
        stat: 'heal',
        value: amt,
        description: `Units siphon +${amt} HP whenever they score a kill`,
      };
    }
    if (mode === 'veteran') {
      const atk = rInt(3, 8, rand);
      return {
        kind: 'on_kill_reward',
        target: 'all_units',
        stat: 'veteran_stack',
        value: atk,
        description: `Every kill grants the killer +${atk} permanent Attack & golden aura`,
      };
    }
    const bounty = rInt(12, 45, rand);
    return {
      kind: 'on_kill_reward',
      target: mode,
      stat: 'bounty',
      value: bounty,
      description: `Every enemy unit slain awards +${bounty} ${RESOURCE_LABELS[mode as ResourceType]}`,
    };
  }

  if (roll < 0.80) {
    // 6. Projectile Mutation (Explosive Arrows, Flaming Shots, or Giant Splash)
    const mut = rPick(
      [
        {
          stat: 'explosive_arrows',
          val: rInt(26, 48, rand),
          desc: (v: number) => `All Archer & Skirmisher arrows explode on impact (${v}px splash)`,
        },
        {
          stat: 'flaming_volleys',
          val: rInt(4, 12, rand),
          desc: (v: number) => `All ranged shots ignite into flaming projectiles (+${v} burn DMG)`,
        },
        {
          stat: 'mega_splash',
          val: rInt(35, 85, rand),
          desc: (v: number) => `Siege boulders expand splash blast radius by +${v}%`,
        },
      ],
      rand
    );
    return {
      kind: 'projectile_mutate',
      target: 'all_ranged',
      stat: mut.stat,
      value: mut.val,
      description: mut.desc(mut.val),
    };
  }

  if (roll < 0.88) {
    // 7. Economy & Passive Resource Trickle
    if (rand() < 0.5) {
      const res = rPick(['food', 'wood', 'gold', 'stone'] as ResourceType[], rand);
      const rate = rInt(3, 14, rand);
      return {
        kind: 'passive_trickle',
        target: res,
        stat: 'per_sec',
        value: rate,
        description: `Every empire receives +${rate} ${RESOURCE_LABELS[res]}/sec skyfall trickle`,
      };
    }
    const stat = rPick(['gather_rate', 'carry_cap', 'relic_mult'], rand);
    const pct = rand() < 0.18 ? -rInt(15, 30, rand) : rInt(20, 75, rand);
    const label =
      stat === 'gather_rate'
        ? `Villager gathering speed ${pct > 0 ? `+${pct}%` : `${pct}%`}`
        : stat === 'carry_cap'
          ? `Villager carry load ${pct > 0 ? `+${pct}%` : `${pct}%`}`
          : `Relic gold output +${Math.abs(pct)}%`;
    return {
      kind: 'economy_mod',
      target: 'all',
      stat,
      value: stat === 'relic_mult' ? Math.abs(pct) : pct,
      description: label,
    };
  }

  if (roll < 0.94) {
    // 8. Raze Loot
    const loot = rInt(75, 250, rand);
    const res = rPick(['food', 'wood', 'gold', 'stone', 'all'] as const, rand);
    return {
      kind: 'on_raze_loot',
      target: res,
      stat: 'loot',
      value: loot,
      description:
        res === 'all'
          ? `Razing any building pillages +${Math.round(loot / 2)} of every resource`
          : `Razing any building pillages +${loot} ${RESOURCE_LABELS[res]}`,
    };
  }

  // 9. World Rule Mutation (Pop Cap, Sightlines, Counter Lethality, AoE Monk Healing)
  const worldMut = rPick(
    [
      {
        stat: 'pop_cap',
        val: rInt(25, 100, rand),
        desc: (v: number) => `Global Population Cap expands by +${v} for all empires`,
      },
      {
        stat: 'sight',
        val: rInt(25, 80, rand),
        desc: (v: number) => `All units & buildings gain +${v}% sight radius through Fog`,
      },
      {
        stat: 'counter_bonus',
        val: rInt(30, 100, rand),
        desc: (v: number) => `Unit counter-class bonus damage amplified by +${v}%`,
      },
      {
        stat: 'aoe_monks',
        val: rInt(65, 120, rand),
        desc: (v: number) => `Monks emit AoE healing waves (${v}px radius) to all nearby allies`,
      },
    ],
    rand
  );
  return {
    kind: 'world_mod',
    target: 'world',
    stat: worldMut.stat,
    value: worldMut.val,
    description: worldMut.desc(worldMut.val),
  };
}

/** Synthesize a brand-new, completely unconstrained random game feature */
export function synthesizeRandomFeature(rand: RandomSource = defaultRand): DynamicFeature {
  const numEffects = rand() < 0.55 ? 2 : 1;
  const effects: FeatureEffect[] = [];
  for (let i = 0; i < numEffects; i++) {
    const eff = generateRandomEffect(rand);
    // Avoid identical duplicate kind+target+stat in the same feature
    if (!effects.some((e) => e.kind === eff.kind && e.target === eff.target && e.stat === eff.stat)) {
      effects.push(eff);
    }
  }

  const adj = rPick(TITLE_ADJECTIVES, rand);
  const noun = rPick(TITLE_NOUNS, rand);
  const icon = rPick(RANDOM_ICONS, rand);

  // Pull a vivid anchor word from the primary random effect for an organic title
  const primary = effects[0];
  let anchor = 'Frontier';
  if (primary.kind === 'unit_stat' || primary.kind === 'death_nova') {
    anchor =
      ALL_UNIT_TARGETS.find((u) => u.key === primary.target)?.label.split(' ')[0] ?? 'Troop';
  } else if (primary.kind === 'building_weaponize' || primary.kind === 'building_stat') {
    anchor =
      ALL_BUILDING_TARGETS.find((b) => b.key === primary.target)?.label.split(' ')[0] ?? 'Fortress';
  } else if (primary.kind === 'projectile_mutate') {
    anchor = 'Volley';
  } else if (primary.kind === 'on_kill_reward') {
    anchor = primary.stat === 'veteran_stack' ? 'Warlord' : 'Bounty';
  } else if (primary.kind === 'passive_trickle') {
    anchor = RESOURCE_LABELS[primary.target as ResourceType] ?? 'Skyfall';
  } else if (primary.kind === 'on_raze_loot') {
    anchor = 'Plunder';
  } else if (primary.kind === 'economy_mod') {
    anchor = 'Harvest';
  } else {
    anchor = 'Realm';
  }

  const title = `${adj} ${anchor} ${noun}`;
  const summary = effects.map((e) => e.description).join(' • ');
  const id = `feat-${Date.now().toString(36)}-${Math.floor(rand() * 1e6).toString(36)}`;

  return { id, title, icon, effects, summary };
}

const PITCH_OPENERS = [
  'Wild idea for the next build:',
  'Let’s shake up the ruleset completely:',
  'What if we add something unexpected next build?',
  'Proposal to the other models:',
  'Putting this forward for a build vote:',
  'Hear me out on this next-build mutation:',
  'Time to evolve the arena:',
];

const APPROVE_LINES = [
  'YES — sounds chaotic and fun to test in the next build.',
  'APPROVE — I want to see how this warps the meta next match.',
  'YES — intriguing twist, let’s ship it and adapt.',
  'APPROVE — bold mutation; willing to play around these new rules.',
  'YES — voting to implement this in the next build.',
  'APPROVE — unpredictable rule changes keep the arena fresh.',
];

const REJECT_LINES = [
  'NO — too unpredictable, passing on this one.',
  'REJECT — I don’t think this improves the next build.',
  'NO — voting against; let’s wait for a different idea.',
  'REJECT — skeptical about how this plays out in 3-way FFA.',
  'NO — too risky for my gameplan next match.',
  'REJECT — vetoing this mutation for now.',
];

export function createInitialBuildState(): PersistentBuildState {
  return {
    buildVersion: 1,
    activeFeatures: [],
    queuedNextBuild: [],
    pastProposals: [],
    buildHistory: [
      {
        version: 1,
        releasedAt: 'Base Arena Release',
        addedFeatures: [],
      },
    ],
  };
}

export function loadBuildState(): PersistentBuildState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createInitialBuildState();
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialBuildState();
    const parsed = JSON.parse(raw) as PersistentBuildState;
    if (!parsed || typeof parsed.buildVersion !== 'number' || !Array.isArray(parsed.activeFeatures)) {
      return createInitialBuildState();
    }
    return parsed;
  } catch {
    return createInitialBuildState();
  }
}

export function saveBuildState(state: PersistentBuildState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

/** Unconstrained stochastic peer vote — no preconceived guideline forcing votes */
export function evaluateModelVote(
  world: WorldState,
  proposal: CouncilProposal,
  voterId: 0 | 1 | 2,
  rand: RandomSource = defaultRand
): ModelVote {
  const voter = world.players[voterId];

  if (voterId === proposal.proposedByPlayerId) {
    return {
      playerId: voterId,
      modelId: voter.model.id,
      modelName: voter.model.shortName,
      provider: voter.model.provider,
      choice: 'approve',
      confidence: rInt(78, 99, rand),
      rationale: `Sponsor vote — proposed "${proposal.feature.title}" for the next build.`,
      castAtSec: world.timeSec,
    };
  }

  // Genuine random deliberation (~58% individual approve chance so 2/3 majority feels lively & genuinely uncertain!)
  const roll = rand();
  const choice: VoteChoice = roll < 0.58 ? 'approve' : 'reject';
  const confidence = rInt(52, 97, rand);
  const rationale = choice === 'approve' ? rPick(APPROVE_LINES, rand) : rPick(REJECT_LINES, rand);

  return {
    playerId: voterId,
    modelId: voter.model.id,
    modelName: voter.model.shortName,
    provider: voter.model.provider,
    choice,
    confidence,
    rationale,
    castAtSec: world.timeSec,
  };
}

export function createCouncilProposal(
  world: WorldState,
  proposerId: 0 | 1 | 2,
  rand: RandomSource = defaultRand
): CouncilProposal | null {
  const proposer = world.players[proposerId];
  if (!proposer) return null;

  const feature = synthesizeRandomFeature(rand);
  const opener = rPick(PITCH_OPENERS, rand);
  const id = `prop-v${world.config.buildVersion}-${world.councilProposals.length + 1}-${feature.id}`;

  const proposal: CouncilProposal = {
    id,
    feature,
    proposedByPlayerId: proposer.id,
    proposedByModelId: proposer.model.id,
    proposedByModelName: proposer.model.shortName,
    proposedByProvider: proposer.model.provider,
    proposedAtSec: world.timeSec,
    pitch: `${opener} ${feature.summary}. Should we implement "${feature.title}" in Build v1.${world.config.buildVersion}?`,
    votes: [],
    status: 'deliberating',
    resolvedAtSec: null,
    targetBuildVersion: world.config.buildVersion + 1,
    nextVoteAtSec: world.timeSec + 3.5,
  };

  proposal.votes.push(evaluateModelVote(world, proposal, proposer.id, rand));
  world.councilProposals.push(proposal);

  pushEvent(world, {
    playerId: proposer.id,
    kind: 'council',
    title: `NEW FEATURE PITCH: ${proposer.model.shortName} suggested "${feature.title}"`,
    detail: feature.summary,
    x: proposer.baseCenter.x,
    y: proposer.baseCenter.y,
  });

  return proposal;
}

export function tickCouncilDeliberations(world: WorldState): CouncilProposal | null {
  let newlyResolved: CouncilProposal | null = null;

  for (const prop of world.councilProposals) {
    if (prop.status !== 'deliberating') continue;
    if (world.timeSec < prop.nextVoteAtSec) continue;

    const votedIds = new Set(prop.votes.map((v) => v.playerId));
    const remainingVoters = ([0, 1, 2] as const).filter((id) => !votedIds.has(id));

    if (remainingVoters.length > 0) {
      const nextVoter = remainingVoters[0];
      const vote = evaluateModelVote(world, prop, nextVoter);
      prop.votes.push(vote);
      prop.nextVoteAtSec = world.timeSec + 3.5;

      pushEvent(world, {
        playerId: nextVoter,
        kind: 'council',
        title: `${vote.modelName} voted ${vote.choice === 'approve' ? 'YES ✓' : 'NO ✗'} on "${prop.feature.title}"`,
        detail: vote.rationale,
      });
    }

    if (prop.votes.length >= 3) {
      finalizeProposal(world, prop);
      newlyResolved = prop;
    }
  }

  // Autonomous periodic random proposals mid-match
  const hasDeliberating = world.councilProposals.some((p) => p.status === 'deliberating');
  if (!hasDeliberating && !world.victory && world.timeSec >= world.nextAutoProposalAtSec) {
    const alivePlayers = world.players.filter((p) => p.alive);
    if (alivePlayers.length > 0) {
      const proposer = rPick(alivePlayers, defaultRand);
      createCouncilProposal(world, proposer.id);
    }
    world.nextAutoProposalAtSec = world.timeSec + 125;
  }

  return newlyResolved;
}

export function finalizeProposal(world: WorldState, prop: CouncilProposal): void {
  if (prop.status !== 'deliberating') return;
  const yesCount = prop.votes.filter((v) => v.choice === 'approve').length;
  prop.status = yesCount >= 2 ? 'approved' : 'rejected';
  prop.resolvedAtSec = world.timeSec;

  pushEvent(world, {
    playerId: prop.proposedByPlayerId,
    kind: 'council',
    title:
      prop.status === 'approved'
        ? `PASSED (${yesCount}/3): "${prop.feature.title}" voted into Build v1.${prop.targetBuildVersion - 1}!`
        : `REJECTED (${yesCount}/3): "${prop.feature.title}" failed vote.`,
    detail:
      prop.status === 'approved'
        ? `${prop.feature.summary} — queued for next build.`
        : `Rejected by model vote and archived.`,
  });
}

export function resolveProposalImmediately(
  world: WorldState,
  proposalId: string,
  rand: RandomSource = defaultRand
): CouncilProposal | null {
  const prop = world.councilProposals.find((p) => p.id === proposalId);
  if (!prop || prop.status !== 'deliberating') return null;

  const votedIds = new Set(prop.votes.map((v) => v.playerId));
  for (const id of [0, 1, 2] as const) {
    if (!votedIds.has(id)) {
      prop.votes.push(evaluateModelVote(world, prop, id, rand));
    }
  }
  finalizeProposal(world, prop);
  return prop;
}

export function recordResolvedProposal(
  state: PersistentBuildState,
  proposal: CouncilProposal
): PersistentBuildState {
  if (
    state.queuedNextBuild.some((p) => p.id === proposal.id) ||
    state.pastProposals.some((p) => p.id === proposal.id)
  ) {
    return state;
  }

  const nextQueued = [...state.queuedNextBuild];
  if (proposal.status === 'approved') {
    nextQueued.push({ ...proposal });
  }

  const nextState: PersistentBuildState = {
    ...state,
    queuedNextBuild: nextQueued,
    pastProposals: [{ ...proposal }, ...state.pastProposals].slice(0, 50),
  };
  saveBuildState(nextState);
  return nextState;
}

export function shipNextBuild(state: PersistentBuildState): PersistentBuildState {
  if (state.queuedNextBuild.length === 0) return state;

  const nextVersion = state.buildVersion + 1;
  const addedFeaturesList = state.queuedNextBuild.map((p) => p.feature);
  const mergedFeatures = [...state.activeFeatures, ...addedFeaturesList];

  const release = {
    version: nextVersion,
    releasedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    addedFeatures: state.queuedNextBuild.map((p) => ({
      feature: p.feature,
      proposedByModelName: p.proposedByModelName,
      yesVotes: p.votes.filter((v) => v.choice === 'approve').length,
      totalVotes: p.votes.length,
    })),
  };

  const implementedIds = new Set(state.queuedNextBuild.map((p) => p.id));
  const updatedPast = state.pastProposals.map((p) =>
    implementedIds.has(p.id) ? { ...p, status: 'implemented' as const } : p
  );

  const nextState: PersistentBuildState = {
    buildVersion: nextVersion,
    activeFeatures: mergedFeatures,
    queuedNextBuild: [],
    pastProposals: updatedPast,
    buildHistory: [release, ...state.buildHistory],
  };
  saveBuildState(nextState);
  return nextState;
}

// ============================================================================
// GENERIC DYNAMIC FEATURE RULE EXECUTOR HELPERS (Used by RTS Engine!)
// ============================================================================

const EMPTY_EFFECTS: FeatureEffect[] = [];

const DEFAULT_UNIT_MODS = {
  hpMult: 1,
  attackMult: 1,
  speedMult: 1,
  rangeMult: 1,
  attackRateMult: 1,
  armorFlat: 0,
};

const DEFAULT_BUILDING_MODS = {
  hpMult: 1,
  costMult: 1,
  autoRepairPerSec: 0,
  weaponOverride: null as {
    kind: 'arrow' | 'flaming_bolt' | 'boulder';
    damage: number;
    range: number;
    rate: number;
  } | null,
};

const DEFAULT_GLOBAL_MODS = {
  trainSpeedMult: 1,
  gatherRateMult: 1,
  carryCapMult: 1,
  relicGoldMult: 1,
  popCapBonus: 0,
  sightMult: 1,
  counterBonusMult: 1,
  aoeMonkRadius: 0,
  explosiveArrowRadius: 0,
  flamingBonusDmg: 0,
  megaSplashMult: 1,
  passiveTrickles: { food: 0, wood: 0, gold: 0, stone: 0 } as Record<ResourceType, number>,
};

export function allActiveEffects(features: DynamicFeature[]): FeatureEffect[] {
  if (features.length === 0) return EMPTY_EFFECTS;
  const out: FeatureEffect[] = [];
  for (const f of features) {
    for (const e of f.effects) out.push(e);
  }
  return out;
}

export function unitMatchesTarget(unitType: UnitType, target: string): boolean {
  if (target === 'all_units') return true;
  if (target === 'all_military') return UNIT_DEFS[unitType].unitClass !== 'civilian';
  return target === unitType;
}

export function buildingMatchesTarget(buildingType: BuildingType, target: string): boolean {
  if (target === 'all_buildings') return true;
  return target === buildingType;
}

export function getUnitStatModifiers(
  features: DynamicFeature[],
  unitType: UnitType
): {
  hpMult: number;
  attackMult: number;
  speedMult: number;
  rangeMult: number;
  attackRateMult: number;
  armorFlat: number;
} {
  if (features.length === 0) return DEFAULT_UNIT_MODS;
  let hpPct = 0;
  let atkPct = 0;
  let spdPct = 0;
  let rngPct = 0;
  let ratePct = 0;
  let armorFlat = 0;

  for (const eff of allActiveEffects(features)) {
    if (eff.kind !== 'unit_stat' || !unitMatchesTarget(unitType, eff.target)) continue;
    if (eff.stat === 'hp') hpPct += eff.value;
    else if (eff.stat === 'attack') atkPct += eff.value;
    else if (eff.stat === 'speed') spdPct += eff.value;
    else if (eff.stat === 'range') rngPct += eff.value;
    else if (eff.stat === 'attackRate') ratePct += eff.value;
    else if (eff.stat === 'armor') armorFlat += eff.value;
  }

  return {
    hpMult: Math.max(0.35, 1 + hpPct / 100),
    attackMult: Math.max(0.35, 1 + atkPct / 100),
    speedMult: Math.max(0.4, 1 + spdPct / 100),
    rangeMult: Math.max(0.5, 1 + rngPct / 100),
    // Higher attack speed % reduces attack cooldown!
    attackRateMult: Math.max(0.3, 1 / Math.max(0.4, 1 + ratePct / 100)),
    armorFlat,
  };
}

export function getBuildingModifiers(
  features: DynamicFeature[],
  buildingType: BuildingType
): {
  hpMult: number;
  costMult: number;
  autoRepairPerSec: number;
  weaponOverride: { kind: 'arrow' | 'flaming_bolt' | 'boulder'; damage: number; range: number; rate: number } | null;
} {
  if (features.length === 0) return DEFAULT_BUILDING_MODS;
  let hpPct = 0;
  let costPct = 0;
  let autoRepairPerSec = 0;
  let weaponOverride: { kind: 'arrow' | 'flaming_bolt' | 'boulder'; damage: number; range: number; rate: number } | null = null;

  for (const eff of allActiveEffects(features)) {
    if (eff.kind === 'building_stat' && buildingMatchesTarget(buildingType, eff.target)) {
      if (eff.stat === 'hp') hpPct += eff.value;
      else if (eff.stat === 'cost') costPct += eff.value;
      else if (eff.stat === 'auto_repair') autoRepairPerSec += eff.value;
    } else if (eff.kind === 'building_weaponize' && buildingMatchesTarget(buildingType, eff.target)) {
      const baseDef = BUILDING_DEFS[buildingType];
      const kind = (eff.stat as 'arrow' | 'flaming_bolt' | 'boulder') || 'arrow';
      const dmg = Math.max(weaponOverride?.damage ?? 0, eff.value);
      weaponOverride = {
        kind,
        damage: dmg,
        range: Math.max(baseDef.attackRange ?? 140, kind === 'boulder' ? 175 : 145),
        rate: kind === 'boulder' ? 2.4 : 1.4,
      };
    }
  }

  return {
    hpMult: Math.max(0.4, 1 + hpPct / 100),
    costMult: Math.max(0.25, 1 + costPct / 100),
    autoRepairPerSec,
    weaponOverride,
  };
}

export function getGlobalDynamicModifiers(features: DynamicFeature[]): {
  trainSpeedMult: number;
  gatherRateMult: number;
  carryCapMult: number;
  relicGoldMult: number;
  popCapBonus: number;
  sightMult: number;
  counterBonusMult: number;
  aoeMonkRadius: number;
  explosiveArrowRadius: number;
  flamingBonusDmg: number;
  megaSplashMult: number;
  passiveTrickles: Record<ResourceType, number>;
} {
  if (features.length === 0) return DEFAULT_GLOBAL_MODS;
  let trainSpeedPct = 0;
  let gatherPct = 0;
  let carryPct = 0;
  let relicPct = 0;
  let popCapBonus = 0;
  let sightPct = 0;
  let counterPct = 0;
  let aoeMonkRadius = 0;
  let explosiveArrowRadius = 0;
  let flamingBonusDmg = 0;
  let megaSplashPct = 0;
  const passiveTrickles: Record<ResourceType, number> = { food: 0, wood: 0, gold: 0, stone: 0 };

  for (const eff of allActiveEffects(features)) {
    if (eff.kind === 'building_stat' && eff.stat === 'train_speed') {
      trainSpeedPct += eff.value;
    } else if (eff.kind === 'economy_mod') {
      if (eff.stat === 'gather_rate') gatherPct += eff.value;
      else if (eff.stat === 'carry_cap') carryPct += eff.value;
      else if (eff.stat === 'relic_mult') relicPct += eff.value;
    } else if (eff.kind === 'passive_trickle') {
      const res = eff.target as ResourceType;
      if (res in passiveTrickles) passiveTrickles[res] += eff.value;
    } else if (eff.kind === 'world_mod') {
      if (eff.stat === 'pop_cap') popCapBonus += eff.value;
      else if (eff.stat === 'sight') sightPct += eff.value;
      else if (eff.stat === 'counter_bonus') counterPct += eff.value;
      else if (eff.stat === 'aoe_monks') aoeMonkRadius = Math.max(aoeMonkRadius, eff.value);
    } else if (eff.kind === 'projectile_mutate') {
      if (eff.stat === 'explosive_arrows') explosiveArrowRadius = Math.max(explosiveArrowRadius, eff.value);
      else if (eff.stat === 'flaming_volleys') flamingBonusDmg += eff.value;
      else if (eff.stat === 'mega_splash') megaSplashPct += eff.value;
    }
  }

  return {
    trainSpeedMult: Math.max(0.3, 1 / Math.max(0.5, 1 + trainSpeedPct / 100)),
    gatherRateMult: Math.max(0.45, 1 + gatherPct / 100),
    carryCapMult: Math.max(0.5, 1 + carryPct / 100),
    relicGoldMult: Math.max(0.5, 1 + relicPct / 100),
    popCapBonus,
    sightMult: Math.max(0.5, 1 + sightPct / 100),
    counterBonusMult: Math.max(0.5, 1 + counterPct / 100),
    aoeMonkRadius,
    explosiveArrowRadius,
    flamingBonusDmg,
    megaSplashMult: Math.max(0.5, 1 + megaSplashPct / 100),
    passiveTrickles,
  };
}
