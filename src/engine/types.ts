export type ModelProvider = 'gemini' | 'anthropic' | 'openai';
/** 'other' = a benchmark player from any other lab, or a scripted one */
export type PlayerBrand = ModelProvider | 'other';

export type AgeId = 1 | 2 | 3 | 4; // 1: Dark, 2: Feudal, 3: Castle, 4: Imperial

export type CivId =
  | 'auto'
  | 'britons'
  | 'franks'
  | 'mongols'
  | 'byzantines'
  | 'chinese'
  | 'teutons';

export type ResolvedCivId = Exclude<CivId, 'auto'>;

export type MapType =
  | 'arabia'
  | 'black_forest'
  | 'gold_rush'
  | 'river_crossings'
  | 'arena';

export type MapSize = 'compact' | 'standard' | 'large';
export type ResourceAbundance = 'scarce' | 'standard' | 'abundant' | 'deathmatch';
export type FogMode = 'standard' | 'explored' | 'all_visible';

export type ResourceType = 'food' | 'wood' | 'gold' | 'stone';

export type ResourceBag = {
  food: number;
  wood: number;
  gold: number;
  stone: number;
};

export interface ModelBenchmarks {
  /** GPQA Diamond scientific & strategic reasoning (0-100) */
  gpqaDiamond: number;
  /** SWE-bench Verified multi-step agentic execution (0-100) */
  sweBench: number;
  /** ARC-AGI-2 novel abstract adaptation & counter-play (0-100) */
  arcAgi: number;
  /** FrontierMath / quantitative resource optimization (0-100) */
  frontierMath: number;
  /** Context Window size in thousands of tokens (e.g. 200, 400, 1000, 2000) */
  contextWindowK: number;
  /** Multimodal / spatial map perception score (0-100) */
  multimodalSpatial: number;
  /** Output throughput in tokens/sec */
  outputTps: number;
  /** Median Time-to-First-Answer-Token / reasoning latency in ms */
  decisionLatencyMs: number;
  /** Blended API cost per 1M tokens in USD */
  costPer1MTokens: number;
}

export interface DerivedRtsProfile {
  /** Strategic build-order & tech-tree IQ (0-100) */
  macroIQ: number;
  /** Build execution, idle prevention, production uptime (0-100) */
  ecoDiscipline: number;
  /** Unit kiting, raiding, dodging, effective APM speed (0-100) */
  microSpeed: number;
  /** Counter-unit adaptation & 3-way target switching (0-100) */
  tacticalAdapt: number;
  /** Map vision memory, scouting coverage & threat anticipation (0-100) */
  mapVision: number;
  /** Effective AI decision interval in simulated seconds */
  decisionIntervalSec: number;
  /** Target eAPM baseline */
  baseEapm: number;
  /** Preferred natural playstyle label */
  signatureStyle: string;
}

export interface ModelSpec {
  id: string;
  apiId: string;
  provider: ModelProvider;
  generation: string;
  name: string;
  shortName: string;
  tier: 'Flagship' | 'Reasoning' | 'Balanced' | 'Fast';
  tagline: string;
  summary: string;
  benchmarks: ModelBenchmarks;
  rtsProfile: DerivedRtsProfile;
  preferredCiv: ResolvedCivId;
  accentHex: string;
}

export interface CompetitorSlotConfig {
  slotIndex: 0 | 1 | 2;
  provider: ModelProvider;
  modelId: string;
  civ: CivId;
  teamColor: string;
  teamColorLight: string;
  teamName: string;
  /** Aggression bias override: -2 (defensive) to +2 (hyper-aggressive), 0 = model benchmark natural default */
  aggressionBias: number;
  /** 'orders' = steered by submitted orders (a real model); default is the built-in scripted bot */
  control?: 'scripted' | 'orders';
  /** Shown instead of the catalog name, for players that are not in the catalog */
  displayName?: string;
}

export interface VictoryGoalsConfig {
  conquest: boolean;
  timeLimitEnabled: boolean;
  /** In-game minutes (e.g., 5 to 60) */
  timeLimitMinutes: number;
  scoreTargetEnabled: boolean;
  scoreTarget: number;
  wonderEnabled: boolean;
  /** Seconds to defend Wonder after completion */
  wonderHoldSeconds: number;
  relicsEnabled: boolean;
  /** Seconds to hold all 5 relics */
  relicHoldSeconds: number;
  imperialRaceEnabled: boolean;
  resourceTargetEnabled: boolean;
  resourceTarget: number;
  killsTargetEnabled: boolean;
  killsTarget: number;
}

export type FeatureEffectKind =
  | 'unit_stat'
  | 'building_stat'
  | 'building_weaponize'
  | 'projectile_mutate'
  | 'on_kill_reward'
  | 'death_nova'
  | 'on_raze_loot'
  | 'economy_mod'
  | 'passive_trickle'
  | 'world_mod';

export interface FeatureEffect {
  kind: FeatureEffectKind;
  /** Target unit type, building type, resource type, or 'all' */
  target: string;
  /** Specific stat or sub-behavior (e.g. 'attack', 'speed', 'hp', 'range', 'splash', 'boulder', 'fire_rate', 'gather_rate', 'train_speed', 'pop_cap', 'sight', 'auto_repair', 'counter_bonus') */
  stat: string;
  /** Numeric magnitude (percentage like 45 for +45%, -20 for -20%, or flat value like 25 damage / 18 gold) */
  value: number;
  /** Human-readable one-line rule description */
  description: string;
}

export interface DynamicFeature {
  id: string;
  title: string;
  icon: string;
  effects: FeatureEffect[];
  summary: string;
}

export type VoteChoice = 'approve' | 'reject';

export interface ModelVote {
  playerId: 0 | 1 | 2;
  modelId: string;
  modelName: string;
  provider: PlayerBrand;
  choice: VoteChoice;
  confidence: number; // 0-100
  rationale: string;
  castAtSec: number;
}

export type ProposalStatus = 'deliberating' | 'approved' | 'rejected' | 'implemented';

export interface CouncilProposal {
  id: string;
  feature: DynamicFeature;
  proposedByPlayerId: 0 | 1 | 2;
  proposedByModelId: string;
  proposedByModelName: string;
  proposedByProvider: PlayerBrand;
  proposedAtSec: number;
  pitch: string;
  votes: ModelVote[];
  status: ProposalStatus;
  resolvedAtSec: number | null;
  targetBuildVersion: number;
  /** Scheduled sim times for peer votes during live deliberation */
  nextVoteAtSec: number;
}

export interface BuildRelease {
  version: number;
  releasedAt: string;
  addedFeatures: {
    feature: DynamicFeature;
    proposedByModelName: string;
    yesVotes: number;
    totalVotes: number;
  }[];
}

export interface PersistentBuildState {
  buildVersion: number;
  activeFeatures: DynamicFeature[];
  queuedNextBuild: CouncilProposal[];
  pastProposals: CouncilProposal[];
  buildHistory: BuildRelease[];
}

export interface CompetitionConfig {
  name: string;
  seed: string;
  buildVersion: number;
  activeFeatures: DynamicFeature[];
  slots: [CompetitorSlotConfig, CompetitorSlotConfig, CompetitorSlotConfig];
  mapType: MapType;
  mapSize: MapSize;
  resourceAbundance: ResourceAbundance;
  startingAge: AgeId;
  startingResources: ResourceBag;
  startingVillagers: number;
  popCap: number;
  fogMode: FogMode;
  initialSpeed: number;
  victory: VictoryGoalsConfig;
}

export type UnitType =
  | 'villager'
  | 'scout'
  | 'militia'
  | 'pikeman'
  | 'archer'
  | 'skirmisher'
  | 'knight'
  | 'monk'
  | 'ram'
  | 'mangonel'
  | 'trebuchet';

export type BuildingType =
  | 'town_center'
  | 'house'
  | 'mill'
  | 'lumber_camp'
  | 'mining_camp'
  | 'barracks'
  | 'archery_range'
  | 'stable'
  | 'blacksmith'
  | 'watch_tower'
  | 'castle'
  | 'monastery'
  | 'siege_workshop'
  | 'wonder';

export type StrategicStance =
  | 'ECO_BOOM'
  | 'EARLY_RUSH'
  | 'TECH_RACE'
  | 'COUNTER_DEFEND'
  | 'MAP_CONTROL'
  | 'SIEGE_PUSH'
  | 'RELIC_HUNT'
  | 'WONDER_DEFENSE';

export type TechId =
  | 'loom'
  | 'double_bit_axe'
  | 'horse_collar'
  | 'gold_mining'
  | 'forging'
  | 'scale_armor'
  | 'fletching'
  | 'wheelbarrow'
  | 'iron_casting'
  | 'bodkin_arrow'
  | 'masonry'
  | 'chemistry';

export interface Vec2 {
  x: number;
  y: number;
}

export interface ResourceNode {
  id: number;
  type: ResourceType;
  x: number;
  y: number;
  amount: number;
  maxAmount: number;
  radius: number;
}

export interface RelicEntity {
  id: number;
  x: number;
  y: number;
  carrierUnitId: number | null;
  garrisonBuildingId: number | null;
  ownerId: number | null;
}

export type UnitState =
  | 'idle'
  | 'moving'
  | 'gathering'
  | 'returning'
  | 'building'
  | 'attacking'
  | 'healing'
  | 'carrying_relic';

export interface UnitEntity {
  id: number;
  ownerId: 0 | 1 | 2;
  type: UnitType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  attack: number;
  armor: number;
  range: number;
  speed: number;
  attackCooldown: number;
  attackRate: number;
  state: UnitState;
  targetPos: Vec2 | null;
  targetEntityId: number | null;
  targetNodeId: number | null;
  targetBuildingId: number | null;
  targetRelicId: number | null;
  carryType: ResourceType | null;
  carryAmount: number;
  carryingRelicId: number | null;
  lastDamagedAt: number;
  kills: number;
  /** Unlocked via voted feature 'heroic_veterans' when kills >= 3 */
  veteran?: boolean;
}

export interface TrainingItem {
  unitType: UnitType;
  progress: number;
  totalTime: number;
}

export interface BuildingEntity {
  id: number;
  ownerId: 0 | 1 | 2;
  type: BuildingType;
  x: number;
  y: number;
  radius: number;
  hp: number;
  maxHp: number;
  buildProgress: number; // 0 to 1
  complete: boolean;
  queue: TrainingItem[];
  attackCooldown: number;
  garrisonedRelics: number[];
  rallyPoint: Vec2;
  lastDamagedAt: number;
}

export interface Projectile {
  id: number;
  ownerId: 0 | 1 | 2;
  kind: 'arrow' | 'bolt' | 'flaming_bolt' | 'boulder' | 'trebuchet_shot' | 'heal_beam';
  startX: number;
  startY: number;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  progress: number; // 0 to 1
  duration: number;
  damage: number;
  splashRadius: number;
  targetUnitId: number | null;
  targetBuildingId: number | null;
  color: string;
}

export interface VisualEffect {
  id: number;
  kind:
    | 'explosion'
    | 'hit_spark'
    | 'age_up'
    | 'relic_capture'
    | 'building_collapse'
    | 'heal_ring'
    | 'bounty_pop'
    | 'ping';
  x: number;
  y: number;
  age: number;
  maxAge: number;
  radius: number;
  color: string;
  label?: string;
}

export interface PlayerTelemetry {
  totalGathered: ResourceBag;
  resourcesPerMin: number;
  villagersTrained: number;
  militaryTrained: number;
  unitsKilled: number;
  unitsLost: number;
  buildingsBuilt: number;
  buildingsRazed: number;
  buildingsLost: number;
  damageDealt: number;
  idleVillagerSamples: number;
  totalVillagerSamples: number;
  ageTimings: Partial<Record<AgeId, number>>;
  decisionsMade: number;
  totalThinkingMs: number;
  avgLatencyMs: number;
  tokensUsed: number;
  estimatedCostUsd: number;
  currentEapm: number;
  peakArmyValue: number;
  relicGoldGenerated: number;
}

export type SpendCategory = 'age' | 'research' | 'build' | 'villagers' | 'army';

/** Standing strategic orders. They stay in force until a later reply replaces a field. */
export interface Orders {
  /** Relative share of villagers per resource */
  gather: ResourceBag;
  /** Villager count to train up to */
  villagers: number;
  advanceAge: boolean;
  /** Techs to research, in order */
  research: TechId[];
  /** Buildings to place, in order; each entry is one building and is removed once placed */
  build: BuildingType[];
  /** Number of each unit type to keep alive */
  army: Partial<Record<UnitType, number>>;
  /** Earlier categories reserve resources ahead of later ones */
  priority: SpendCategory[];
  stance: 'defend' | 'rally' | 'attack';
  /** Player to attack; required while stance is 'attack' */
  target: 0 | 1 | 2 | null;
  collectRelics: boolean;
  note: string;
}

export interface KnownBuilding {
  id: number;
  ownerId: 0 | 1 | 2;
  type: BuildingType;
  x: number;
  y: number;
  lastSeenSec: number;
}

export interface CommandState {
  orders: Orders;
  /** Problems with the latest reply */
  rejected: string[];
  /** Orders that cannot currently be carried out, and why */
  blocked: string[];
  /** Enemy buildings this player has seen, including ones now back under fog */
  knownBuildings: Record<number, KnownBuilding>;
}

export interface ReplyUsage {
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface OrderLogEntry {
  /** Tick the orders took effect on */
  tick: number;
  playerId: 0 | 1 | 2;
  /** Only the fields that passed validation */
  accepted: Partial<Orders>;
  rejected: string[];
  usage: ReplyUsage;
}

export interface PlayerState {
  /** Set only for order-driven players; null means the scripted bot plays */
  command: CommandState | null;
  id: 0 | 1 | 2;
  config: CompetitorSlotConfig;
  model: Omit<ModelSpec, 'provider'> & { provider: PlayerBrand };
  resolvedCiv: ResolvedCivId;
  age: AgeId;
  advancingToAge: AgeId | null;
  ageAdvanceProgress: number;
  ageAdvanceTotal: number;
  resources: ResourceBag;
  popUsed: number;
  popCap: number;
  researchedTechs: TechId[];
  alive: boolean;
  eliminatedAt: number | null;
  stance: StrategicStance;
  targetEnemyId: number | null;
  score: number;
  scoreBreakdown: {
    military: number;
    economy: number;
    technology: number;
    society: number;
  };
  relicsHeld: number;
  wonderBuiltAt: number | null;
  wonderHoldTimer: number;
  relicHoldTimer: number;
  nextDecisionAt: number;
  lastDecisionAt: number;
  lastDecisionDurationMs: number;
  lastThought: string;
  baseCenter: Vec2;
  /** Grid of explored cells (0 = unseen, 1 = explored/remembered, 2 = live visible) */
  fogGrid: Uint8Array;
  /** Remembered enemy army strength estimate (accuracy driven by mapVision & context window) */
  knownEnemyComposition: Record<number, { infantry: number; cavalry: number; archer: number; siege: number; total: number; lastSeen: number }>;
  telemetry: PlayerTelemetry;
}

export type FeedEventKind =
  | 'ai_thought'
  | 'age_up'
  | 'combat'
  | 'relic'
  | 'wonder'
  | 'tech'
  | 'council'
  | 'elimination'
  | 'system';

export interface FeedEvent {
  id: number;
  timeSec: number;
  playerId: number | null;
  kind: FeedEventKind;
  title: string;
  detail: string;
  latencyMs?: number;
  tokens?: number;
  x?: number;
  y?: number;
}

export interface TimelinePoint {
  timeSec: number;
  scores: [number, number, number];
  armyValues: [number, number, number];
  villagers: [number, number, number];
  resourcesPerMin: [number, number, number];
  kills: [number, number, number];
  eapm: [number, number, number];
  tokensK: [number, number, number];
}

export interface VictoryResult {
  winnerId: 0 | 1 | 2;
  reason:
    | 'conquest'
    | 'time_limit'
    | 'score_target'
    | 'wonder'
    | 'relics'
    | 'imperial_race'
    | 'resource_target'
    | 'kills_target';
  reasonLabel: string;
  summary: string;
  decidedAtSec: number;
  attributionInsights: string[];
}

export type TerrainCell = 0 | 1 | 2 | 3; // 0: Grass, 1: Deep/Hills, 2: Water, 3: Shallows/Bridge

export interface WorldState {
  config: CompetitionConfig;
  seedNumber: number;
  width: number;
  height: number;
  fogCols: number;
  fogRows: number;
  terrain: Uint8Array;
  timeSec: number;
  tickCount: number;
  players: [PlayerState, PlayerState, PlayerState];
  units: UnitEntity[];
  buildings: BuildingEntity[];
  resourceNodes: ResourceNode[];
  relics: RelicEntity[];
  projectiles: Projectile[];
  effects: VisualEffect[];
  events: FeedEvent[];
  timeline: TimelinePoint[];
  nextEntityId: number;
  nextEventId: number;
  lastBattlePos: Vec2 | null;
  lastBattleAt: number;
  /** Active & resolved model feature proposals during this match */
  councilProposals: CouncilProposal[];
  nextAutoProposalAtSec: number;
  victory: VictoryResult | null;
  /** With the config, enough to replay an order-driven match exactly */
  orderLog: OrderLogEntry[];
}
