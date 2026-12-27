import { AGE_NAMES } from '../engine/constants';
import { createWorld } from '../engine/mapGen';
import { EXECUTE_EVERY_TICKS } from '../engine/orderExecutor';
import { createCommandState } from '../engine/orders';
import { SIM_DT } from '../engine/simulation';
import {
  OrderLogEntry,
  Orders,
  ResolvedCivId,
  ResourceBag,
  UnitType,
  WorldState,
} from '../engine/types';
import { buildObservation, Observation } from './observation';
import type { CallRecord, ReasoningBlock } from './openrouter';
import { formatHtmlReport } from './htmlChains';
import { Replay, ReplayMatch } from './replay';

export interface ChainAttempt {
  attempt: number;
  provider: string | null;
  servedModel: string | null;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
  finishReason: string | null;
  problem: string | null;
}

export type ReasoningSource =
  | 'captured'
  | 'encrypted_only'
  | 'provider_omitted'
  | 'none'
  | 'legacy_unrecorded';

export type DecisionOutcome =
  | 'applied'
  | 'partial'
  | 'all_rejected'
  | 'unapplied'
  | 'scripted_order';

export interface OrderChange {
  field: keyof Orders;
  before: unknown;
  after: unknown;
}

export interface DecisionChain {
  /** 1-based chronological turn index across the match */
  index: number;
  /** 1-based turn index for this specific player */
  playerTurn: number;
  playerId: 0 | 1 | 2;
  playerName: string;
  model: string;
  civ: ResolvedCivId;

  /** Simulation tick when the observation (question) was snapshot */
  askedTick: number;
  askedSec: number;
  /** Simulation tick when the reply (decision) took effect, or null if never applied */
  appliedTick: number | null;
  appliedSec: number | null;
  latencyMs: number;

  /** 1. QUESTION: exact game-state observation sent to the model */
  question: Observation | null;
  questionSource: 'captured' | 'reconstructed' | 'pending';

  /** 2. REASONING: full Chain-of-Thought + self-note + blocks */
  reasoning: string;
  reasoningBlocks: ReasoningBlock[];
  reasoningSource: ReasoningSource;
  note: string;
  previousNote: string;

  /** 3. DECISION: raw reply, accepted/rejected fields, standing order diff & blocks */
  outcome: DecisionOutcome;
  rawContent: string;
  accepted: Partial<Orders>;
  rejected: string[];
  ordersBefore: Orders;
  ordersAfter: Orders;
  changes: OrderChange[];
  blockedAfter: string[];

  /** API call telemetry */
  provider: string | null;
  servedModel: string | null;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
  finishReason: string | null;
  problem: string | null;
  attempts: ChainAttempt[];
}

export interface ChainFilter {
  /** Slot number ("0", "1", "2") or case-insensitive player/model substring */
  player?: string;
  /** Single player turn ("3") or inclusive range ("2..5") */
  turn?: string;
  /** Only turns with API problems, cutoffs, validation rejections, or unapplied replies */
  problemsOnly?: boolean;
  /** Case-insensitive text query across reasoning, notes, problems, and order changes */
  search?: string;
}

export type ChainFormat = 'text' | 'markdown' | 'json' | 'jsonl' | 'html' | 'html-pages';

export interface FormatChainOptions {
  format?: ChainFormat;
  file?: string;
  /** Include verbatim Observation JSON for every chain in text/markdown/html output */
  fullQuestion?: boolean;
  /** Always include raw JSON reply content in text/markdown/html output */
  rawReply?: boolean;
  /** Total chains in the match before filtering, for header context */
  totalChains?: number;
  /** Back link for standalone HTML pages */
  backHref?: string;
  backLabel?: string;
}

const FIRST_ASK_TICK = 20;
const DIFF_FIELDS: (keyof Orders)[] = [
  'stance',
  'target',
  'priority',
  'advanceAge',
  'villagers',
  'gather',
  'build',
  'research',
  'army',
  'collectRelics',
  'note',
];

function toTicks(sec: number, simDt: number): number {
  return Math.ceil(sec / simDt - 1e-9);
}

function isLegacyRetry(c: CallRecord): boolean {
  const p = c.problem ?? '';
  if (p.startsWith('connection failed (')) return true;
  return /^HTTP (408|429|500|502|503|504):/.test(p);
}

function groupPlayerCalls(calls: CallRecord[]): CallRecord[][] {
  const groups: CallRecord[][] = [];
  let current: CallRecord[] = [];
  for (let i = 0; i < calls.length; i++) {
    const c = calls[i];
    current.push(c);
    const continues =
      c.retried !== undefined
        ? c.retried && i + 1 < calls.length
        : isLegacyRetry(c) && i + 1 < calls.length && Math.abs(calls[i + 1].gameSec - c.gameSec) <= 1;
    if (!continues) {
      groups.push(current);
      current = [];
    }
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

function nonzeroArmy(army: Orders['army']): Partial<Record<UnitType, number>> {
  const out: Partial<Record<UnitType, number>> = {};
  for (const [unit, count] of Object.entries(army)) {
    if (typeof count === 'number' && count > 0) out[unit as UnitType] = count;
  }
  return out;
}

function normalizeFieldForDiff<K extends keyof Orders>(field: K, value: Orders[K]): unknown {
  if (field === 'army') return nonzeroArmy(value as Orders['army']);
  return value;
}

function computeOrderChanges(before: Orders, after: Orders): OrderChange[] {
  const changes: OrderChange[] = [];
  for (const field of DIFF_FIELDS) {
    const normBefore = normalizeFieldForDiff(field, before[field]);
    const normAfter = normalizeFieldForDiff(field, after[field]);
    if (JSON.stringify(normBefore) !== JSON.stringify(normAfter)) {
      changes.push({ field, before: normBefore, after: normAfter });
    }
  }
  return changes;
}

function classifyReasoning(term: CallRecord | undefined): {
  reasoning: string;
  reasoningBlocks: ReasoningBlock[];
  reasoningSource: ReasoningSource;
} {
  if (!term) {
    return { reasoning: '', reasoningBlocks: [], reasoningSource: 'none' };
  }
  const blocks = term.reasoningBlocks ?? [];
  const text = term.reasoning ?? '';
  if (text.trim().length > 0) {
    return { reasoning: text, reasoningBlocks: blocks, reasoningSource: 'captured' };
  }
  if (blocks.some((b) => b.type === 'encrypted')) {
    return { reasoning: '', reasoningBlocks: blocks, reasoningSource: 'encrypted_only' };
  }
  if (term.reasoning === undefined) {
    return {
      reasoning: '',
      reasoningBlocks: blocks,
      reasoningSource: term.reasoningTokens > 0 ? 'legacy_unrecorded' : 'none',
    };
  }
  return {
    reasoning: '',
    reasoningBlocks: blocks,
    reasoningSource: term.reasoningTokens > 0 ? 'provider_omitted' : 'none',
  };
}

function extractNoteFromRaw(rawContent: string): string {
  if (!rawContent) return '';
  try {
    const parsed = JSON.parse(rawContent);
    if (parsed && typeof parsed === 'object' && typeof parsed.note === 'string') {
      return parsed.note.slice(0, 280);
    }
  } catch {
    // Partial or malformed JSON
  }
  return '';
}

/**
 * Progressive deterministic replay reconstructor that fills in `question` (for legacy/baseline matches
 * where `CallRecord.observation` was not stored) and `blockedAfter` (in-game execution blocks right
 * after orders take effect). Can run synchronously in one shot or in small UI time slices.
 */
export function createChainReconstructor(
  match: ReplayMatch,
  chains: DecisionChain[]
): { done: boolean; step: (budgetMs?: number) => boolean } {
  const askMap = new Map<number, DecisionChain[]>();
  const blockMap = new Map<number, DecisionChain[]>();

  for (const chain of chains) {
    if (!chain.question) {
      const list = askMap.get(chain.askedTick) ?? [];
      list.push(chain);
      askMap.set(chain.askedTick, list);
    }
    if (chain.appliedTick !== null) {
      const nextExec = Math.min(
        match.ticks,
        (Math.floor(chain.appliedTick / EXECUTE_EVERY_TICKS) + 1) * EXECUTE_EVERY_TICKS
      );
      const list = blockMap.get(nextExec) ?? [];
      list.push(chain);
      blockMap.set(nextExec, list);
    }
  }

  if (askMap.size === 0 && blockMap.size === 0) {
    return { done: true, step: () => true };
  }

  const maxNeededTick = Math.max(
    0,
    ...askMap.keys(),
    ...blockMap.keys()
  );

  // Ensure every player that has chains has a CommandState initialized on the replay world
  const replayConfig = structuredClone(match.config);
  for (const c of chains) {
    replayConfig.slots[c.playerId].control = 'orders';
  }
  const replay = new Replay({ ...match, config: replayConfig });
  const world: WorldState = replay.start();

  const captureAskAt = (tick: number) => {
    const waiting = askMap.get(tick);
    if (!waiting) return;
    for (const c of waiting) {
      if (world.players[c.playerId].command) {
        c.question = buildObservation(world, c.playerId);
        c.questionSource = 'reconstructed';
        c.previousNote = c.question.currentOrders.note;
      }
    }
    askMap.delete(tick);
  };

  const captureBlockedAt = (tick: number) => {
    const waiting = blockMap.get(tick);
    if (!waiting) return;
    for (const c of waiting) {
      const cmd = world.players[c.playerId].command;
      if (cmd) c.blockedAfter = [...cmd.blocked];
    }
    blockMap.delete(tick);
  };

  let finished = false;
  const state = {
    get done() {
      return finished;
    },
    step(budgetMs = Infinity): boolean {
      if (finished) return true;
      const deadline = Number.isFinite(budgetMs) ? performance.now() + budgetMs : Infinity;
      while (!finished && performance.now() <= deadline) {
        captureAskAt(world.tickCount);
        if ((askMap.size === 0 && blockMap.size === 0) || replay.finished(world) || world.tickCount >= maxNeededTick) {
          if (replay.finished(world) || world.tickCount >= maxNeededTick) {
            // Drain any remaining items clamped at final tick
            for (const [t] of [...askMap.entries()]) {
              if (t >= world.tickCount) captureAskAt(t);
            }
            for (const [t] of [...blockMap.entries()]) {
              if (t >= world.tickCount) captureBlockedAt(t);
            }
          }
          finished = true;
          break;
        }
        replay.step(world);
        captureBlockedAt(world.tickCount);
      }
      return finished;
    },
  };
  return state;
}

/**
 * Pairs API calls (`match.calls`) and applied orders (`match.orderLog`) into unified
 * Question -> Reasoning -> Decision chains across all three players.
 */
export function buildDecisionChains(
  match: ReplayMatch,
  { reconstruct = true }: { reconstruct?: boolean } = {}
): DecisionChain[] {
  const probeConfig = structuredClone(match.config);
  const probeWorld = createWorld(probeConfig);
  const simDt = match.simDt ?? SIM_DT;
  const everyTicks = toTicks(match.settings?.every ?? 15, simDt);

  const rawChains: DecisionChain[] = [];

  for (const pid of [0, 1, 2] as const) {
    const playerName = match.players?.[pid] ?? probeWorld.players[pid].model.name;
    const civ = probeWorld.players[pid].resolvedCiv;
    const pCalls = (match.calls ?? []).filter((c) => c.playerId === pid);
    const pGroups = groupPlayerCalls(pCalls);
    const pOrders: OrderLogEntry[] = match.orderLog.filter((e) => e.playerId === pid);

    let standing: Orders = createCommandState().orders;
    let prevAskedTick = FIRST_ASK_TICK;
    let prevAppliedTick = 0;

    if (pGroups.length > 0) {
      const turnCount = Math.max(pGroups.length, pOrders.length);
      for (let t = 0; t < turnCount; t++) {
        const group = pGroups[t] ?? [];
        const term = group[group.length - 1];
        const order = pOrders[t] ?? null;

        let askedTick: number;
        if (term?.askedTick !== undefined) {
          askedTick = term.askedTick;
        } else if (order && term) {
          askedTick = Math.max(0, order.tick - toTicks(term.latencyMs / 1000, simDt));
        } else if (order) {
          askedTick = Math.max(0, order.tick - toTicks(order.usage.latencyMs / 1000, simDt));
        } else if (t === 0) {
          askedTick = FIRST_ASK_TICK;
        } else {
          const fromSec = term ? Math.round(term.gameSec / simDt) : prevAskedTick + everyTicks;
          askedTick = Math.min(match.ticks, Math.max(prevAppliedTick, prevAskedTick + everyTicks, fromSec));
        }

        const appliedTick = order ? order.tick : null;
        prevAskedTick = askedTick;
        if (appliedTick !== null) prevAppliedTick = appliedTick;

        const ordersBefore = structuredClone(standing);
        const accepted = order ? structuredClone(order.accepted) : {};
        const rejected = order ? [...order.rejected] : [];
        const ordersAfter = order ? structuredClone({ ...standing, ...order.accepted }) : structuredClone(standing);
        const changes = order ? computeOrderChanges(ordersBefore, ordersAfter) : [];
        standing = ordersAfter;

        const hasAccepted = Object.keys(accepted).length > 0;
        const outcome: DecisionOutcome = !order
          ? 'unapplied'
          : !hasAccepted
            ? 'all_rejected'
            : rejected.length > 0
              ? 'partial'
              : 'applied';

        const { reasoning, reasoningBlocks, reasoningSource } = classifyReasoning(term);
        const capturedObs = term?.observation ? structuredClone(term.observation) : null;
        const previousNote = capturedObs ? capturedObs.currentOrders.note : ordersBefore.note;
        const note =
          typeof accepted.note === 'string'
            ? accepted.note
            : !order && term?.content
              ? extractNoteFromRaw(term.content)
              : '';

        const attempts: ChainAttempt[] = group.map((c, idx) => ({
          attempt: c.attempt ?? idx + 1,
          provider: c.provider,
          servedModel: c.servedModel,
          latencyMs: c.latencyMs,
          inputTokens: c.inputTokens,
          outputTokens: c.outputTokens,
          reasoningTokens: c.reasoningTokens,
          costUsd: c.costUsd,
          finishReason: c.finishReason,
          problem: c.problem,
        }));

        rawChains.push({
          index: 0,
          playerTurn: t + 1,
          playerId: pid,
          playerName,
          model: term?.model ?? playerName,
          civ,
          askedTick,
          askedSec: Number((askedTick * simDt).toFixed(2)),
          appliedTick,
          appliedSec: appliedTick !== null ? Number((appliedTick * simDt).toFixed(2)) : null,
          latencyMs: term?.latencyMs ?? order?.usage.latencyMs ?? 0,
          question: capturedObs,
          questionSource: capturedObs ? 'captured' : 'pending',
          reasoning,
          reasoningBlocks,
          reasoningSource,
          note,
          previousNote,
          outcome,
          rawContent: term?.content ?? '',
          accepted,
          rejected,
          ordersBefore,
          ordersAfter,
          changes,
          blockedAfter: [],
          provider: term?.provider ?? null,
          servedModel: term?.servedModel ?? null,
          inputTokens: term?.inputTokens ?? order?.usage.inputTokens ?? 0,
          outputTokens: term?.outputTokens ?? order?.usage.outputTokens ?? 0,
          reasoningTokens: term?.reasoningTokens ?? 0,
          costUsd: group.reduce((s, c) => s + c.costUsd, 0) || (order?.usage.costUsd ?? 0),
          finishReason: term?.finishReason ?? null,
          problem: term?.problem ?? null,
          attempts,
        });
      }
    } else if (pOrders.length > 0) {
      // Scripted order-driven player (such as `baseline`) with no OpenRouter CallRecord
      for (let t = 0; t < pOrders.length; t++) {
        const order = pOrders[t];
        const askedTick = Math.max(0, order.tick - toTicks(order.usage.latencyMs / 1000, simDt));
        const ordersBefore = structuredClone(standing);
        const ordersAfter = structuredClone({ ...standing, ...order.accepted });
        const changes = computeOrderChanges(ordersBefore, ordersAfter);
        standing = ordersAfter;

        rawChains.push({
          index: 0,
          playerTurn: t + 1,
          playerId: pid,
          playerName,
          model: playerName,
          civ,
          askedTick,
          askedSec: Number((askedTick * simDt).toFixed(2)),
          appliedTick: order.tick,
          appliedSec: Number((order.tick * simDt).toFixed(2)),
          latencyMs: order.usage.latencyMs,
          question: null,
          questionSource: 'pending',
          reasoning: '',
          reasoningBlocks: [],
          reasoningSource: 'none',
          note: order.accepted.note ?? '',
          previousNote: ordersBefore.note,
          outcome: 'scripted_order',
          rawContent: JSON.stringify(order.accepted),
          accepted: structuredClone(order.accepted),
          rejected: [...order.rejected],
          ordersBefore,
          ordersAfter,
          changes,
          blockedAfter: [],
          provider: 'local',
          servedModel: playerName,
          inputTokens: order.usage.inputTokens,
          outputTokens: order.usage.outputTokens,
          reasoningTokens: 0,
          costUsd: order.usage.costUsd,
          finishReason: 'stop',
          problem: null,
          attempts: [],
        });
      }
    }
  }

  rawChains.sort(
    (a, b) =>
      a.askedTick - b.askedTick ||
      (a.appliedTick ?? Infinity) - (b.appliedTick ?? Infinity) ||
      a.playerId - b.playerId
  );
  rawChains.forEach((c, idx) => {
    c.index = idx + 1;
  });

  if (reconstruct) {
    createChainReconstructor(match, rawChains).step(Infinity);
  }

  return rawChains;
}

function parseTurnRange(spec: string): { min: number; max: number } {
  const trimmed = spec.trim();
  const range = trimmed.match(/^(\d+)\.\.(\d+)$/);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    if (a < 1 || b < a) throw new Error(`--turn range "${spec}" must be <start>..<end> with 1 <= start <= end`);
    return { min: a, max: b };
  }
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    if (n < 1) throw new Error('--turn must be at least 1');
    return { min: n, max: n };
  }
  throw new Error(`--turn "${spec}" must be a positive turn number (e.g. 3) or range (e.g. 1..5)`);
}

export function hasChainIssue(c: DecisionChain): boolean {
  return (
    c.problem !== null ||
    c.rejected.length > 0 ||
    c.outcome === 'all_rejected' ||
    c.outcome === 'unapplied' ||
    c.attempts.length > 1
  );
}

export function filterDecisionChains(chains: DecisionChain[], filter: ChainFilter = {}): DecisionChain[] {
  const turnRange = filter.turn ? parseTurnRange(filter.turn) : null;
  const playerSpec = filter.player?.trim().toLowerCase();
  const query = filter.search?.trim().toLowerCase();

  return chains.filter((c) => {
    if (playerSpec) {
      const slotMatch =
        (playerSpec === '0' || playerSpec === '1' || playerSpec === '2') && c.playerId === Number(playerSpec);
      const slotWordMatch =
        /^slot\s*[012]$/.test(playerSpec) && c.playerId === Number(playerSpec.replace(/\D/g, ''));
      const nameMatch =
        c.playerName.toLowerCase().includes(playerSpec) || c.model.toLowerCase().includes(playerSpec);
      if (!slotMatch && !slotWordMatch && !nameMatch) return false;
    }
    if (turnRange && (c.playerTurn < turnRange.min || c.playerTurn > turnRange.max)) {
      return false;
    }
    if (filter.problemsOnly && !hasChainIssue(c)) {
      return false;
    }
    if (query) {
      const hay = [
        c.playerName,
        c.reasoning,
        c.note,
        c.previousNote,
        c.problem ?? '',
        c.rejected.join(' '),
        c.blockedAfter.join(' '),
        c.question?.blocked.join(' ') ?? '',
        c.question?.rejected.join(' ') ?? '',
        c.changes.map((ch) => `${ch.field} ${JSON.stringify(ch.after)}`).join(' '),
      ]
        .join('\n')
        .toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

// --- HUMAN-READABLE FORMATTING HELPERS (SHARED BY CLI & UI) ---

export function formatSecPrecise(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.round((rem - whole) * 10);
  if (tenths === 10) {
    const nextSec = whole + 1;
    if (nextSec === 60) return `${String(mins + 1).padStart(2, '0')}:00.0`;
    return `${String(mins).padStart(2, '0')}:${String(nextSec).padStart(2, '0')}.0`;
  }
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
}

export function formatBagCompact(bag: ResourceBag): string {
  return `F:${Math.round(bag.food)} W:${Math.round(bag.wood)} G:${Math.round(bag.gold)} S:${Math.round(bag.stone)}`;
}

export function formatCountsCompact(counts: Partial<Record<string, number>>): string {
  const entries = Object.entries(counts).filter(([, n]) => typeof n === 'number' && n > 0);
  if (entries.length === 0) return 'none';
  return entries.map(([k, n]) => `${k}×${n}`).join(', ');
}

export function formatOrderValue(field: keyof Orders, value: unknown, players?: string[]): string {
  if (value === null || value === undefined) return 'null';
  if (field === 'target' && typeof value === 'number') {
    return players?.[value] ? `Slot ${value} (${players[value]})` : `Slot ${value}`;
  }
  if (field === 'gather' && typeof value === 'object') {
    return formatBagCompact(value as ResourceBag);
  }
  if (field === 'army' && typeof value === 'object') {
    return formatCountsCompact(value as Record<string, number>);
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? '[]' : `[${value.join(', ')}]`;
  }
  if (typeof value === 'string') {
    return value.length === 0 ? '""' : `"${value}"`;
  }
  return String(value);
}

export function summarizeQuestionLines(obs: Observation, players?: string[]): string[] {
  const y = obs.you;
  const ageLabel = AGE_NAMES[y.age] ?? `Age ${y.age}`;
  const advancing = y.advancingToAge ? ` (advancing -> ${AGE_NAMES[y.advancingToAge] ?? `Age ${y.advancingToAge}`})` : '';
  const milCounts = Object.fromEntries(Object.entries(y.units).filter(([u]) => u !== 'villager'));
  const lines: string[] = [
    `Empire:    ${y.civ} | ${ageLabel}${advancing} | Score ${y.score} | Pop ${y.popUsed}/${y.popCap} (max ${y.popCapLimit}) | Explored ${obs.map.exploredPct}% | Threats near base: ${y.enemiesNearBase}`,
    `Resources: ${formatBagCompact(y.resources)} | Relics held: ${y.relicsHeld} (known free: ${obs.knownFreeRelics})`,
    `Villagers: ${y.villagers.total} total (F:${y.villagers.food} W:${y.villagers.wood} G:${y.villagers.gold} S:${y.villagers.stone}, building:${y.villagers.building}, idle:${y.villagers.idle})`,
    `Military:  ${formatCountsCompact(milCounts)} | Training: ${formatCountsCompact(y.training)}`,
    `Buildings: ${formatCountsCompact(y.buildings)}${Object.keys(y.unfinishedBuildings).length > 0 ? ` | Unfinished: ${formatCountsCompact(y.unfinishedBuildings)}` : ''}`,
    `Techs:     ${y.techs.length > 0 ? y.techs.join(', ') : 'none'}`,
  ];

  for (const r of obs.rivals) {
    const label = players?.[r.playerId] ? `Slot ${r.playerId} (${players[r.playerId]})` : `Slot ${r.playerId}`;
    const bld =
      r.knownBuildings.length > 0
        ? formatCountsCompact(
            r.knownBuildings.reduce<Record<string, number>>((acc, b) => {
              acc[b.type] = (acc[b.type] ?? 0) + 1;
              return acc;
            }, {})
          )
        : 'none seen';
    lines.push(
      `Rival:     ${label} — ${r.alive ? 'ALIVE' : 'ELIMINATED'}, Score ${r.score}, Visible units: ${formatCountsCompact(r.visibleUnits)}, Known buildings: ${bld}`
    );
  }

  lines.push(`Prev Note: ${obs.currentOrders.note ? `"${obs.currentOrders.note}"` : '(empty)'}`);
  if (obs.rejected.length > 0) {
    lines.push(`Rejected (from previous reply): ${obs.rejected.join('; ')}`);
  }
  if (obs.blocked.length > 0) {
    lines.push(`Blocked (in-game right now):    ${obs.blocked.join('; ')}`);
  }
  return lines;
}

export function summarizeStandingOrders(orders: Orders, players?: string[]): string {
  const targetText =
    orders.target !== null
      ? players?.[orders.target]
        ? ` -> Slot ${orders.target} (${players[orders.target]})`
        : ` -> Slot ${orders.target}`
      : '';
  const parts = [
    `stance=${orders.stance.toUpperCase()}${targetText}`,
    `villagers=${orders.villagers}`,
    `advanceAge=${orders.advanceAge}`,
    `gather=(${formatBagCompact(orders.gather)})`,
    `priority=[${orders.priority.join(' > ')}]`,
    `build=${orders.build.length ? `[${orders.build.join(', ')}]` : '[]'}`,
    `research=${orders.research.length ? `[${orders.research.join(', ')}]` : '[]'}`,
    `army=(${formatCountsCompact(nonzeroArmy(orders.army))})`,
    `relics=${orders.collectRelics}`,
  ];
  return parts.join(' | ');
}

export function describeUnavailableReasoning(chain: DecisionChain): string {
  switch (chain.reasoningSource) {
    case 'encrypted_only': {
      const encChars = chain.reasoningBlocks
        .filter((b): b is Extract<ReasoningBlock, { type: 'encrypted' }> => b.type === 'encrypted')
        .reduce((s, b) => s + b.chars, 0);
      return `[Encrypted CoT: model spent ${chain.reasoningTokens.toLocaleString('en-US')} reasoning tokens, and provider returned encrypted reasoning block (${encChars.toLocaleString('en-US')} chars) without plaintext CoT.]`;
    }
    case 'legacy_unrecorded':
      return `[Legacy match saved before full CoT capture was enabled — model spent ${chain.reasoningTokens.toLocaleString('en-US')} reasoning tokens on this turn. Run a new match with "npm run bench" to record verbatim CoT.]`;
    case 'provider_omitted':
      return `[Provider billed ${chain.reasoningTokens.toLocaleString('en-US')} reasoning tokens without returning plaintext reasoning text in the response.]`;
    case 'none':
      return chain.outcome === 'scripted_order'
        ? '[Scripted baseline policy — deterministic rule evaluation, no LLM CoT.]'
        : '[No reasoning tokens emitted on this turn (0 reasoning tokens).]';
    case 'captured':
      return chain.reasoning;
  }
}

function indentBlock(text: string, prefix: string): string {
  return text
    .split('\n')
    .map((line) => `${prefix}${line}`)
    .join('\n');
}

function outcomeLabel(outcome: DecisionOutcome): string {
  switch (outcome) {
    case 'applied':
      return 'APPLIED';
    case 'partial':
      return 'PARTIAL (some fields rejected)';
    case 'all_rejected':
      return 'FAILED / NO USABLE ORDERS';
    case 'unapplied':
      return 'UNAPPLIED (match ended or player fell while thinking)';
    case 'scripted_order':
      return 'APPLIED (scripted baseline)';
  }
}

function matchPlayers(match: ReplayMatch): string[] {
  return match.players ?? match.config.slots.map((s) => s.displayName ?? s.modelId);
}

function formatTextReport(match: ReplayMatch, chains: DecisionChain[], opts: FormatChainOptions): string {
  const total = opts.totalChains ?? chains.length;
  const simDt = match.simDt ?? SIM_DT;
  const players = matchPlayers(match);
  const spentUsd = match.spentUsd ?? 0;
  const durationSec = Math.round(match.ticks * simDt);
  const out: string[] = [];

  out.push('========================================================================================');
  out.push(`AOECMP QUESTION -> REASONING -> DECISION CHAINS${opts.file ? `  (${opts.file})` : ''}`);
  out.push('========================================================================================');
  out.push(`Saved:    ${match.savedAt ?? 'n/a'}   |   Seed: ${match.config.seed}   |   Duration: ${formatSecPrecise(durationSec)} (${match.ticks} ticks)`);
  out.push(`Players:  ${players.map((p, i) => `[Slot ${i}] ${p}`).join('   vs   ')}`);
  out.push(
    `Settings: effort=${match.settings?.effort ?? 'n/a'}, maxTokens=${match.settings?.maxTokens ?? 'n/a'}, every=${match.settings?.every ?? 15}s   |   Spent: $${spentUsd.toFixed(4)}`
  );
  out.push(
    `Result:   ${
      match.aborted
        ? `ABORTED (${match.aborted})`
        : match.winner
          ? `Winner: ${match.winner}${match.victory?.reason ? ` (${match.victory.reason})` : ''}`
          : 'No winner'
    }   |   Showing ${chains.length} of ${total} decision chain${total === 1 ? '' : 's'}`
  );

  // Per-player rollup across shown chains
  out.push('----------------------------------------------------------------------------------------');
  for (const pid of [0, 1, 2] as const) {
    const mine = chains.filter((c) => c.playerId === pid);
    if (mine.length === 0) continue;
    const cotCaptured = mine.filter((c) => c.reasoningSource === 'captured').length;
    const thinkTok = mine.reduce((s, c) => s + c.reasoningTokens, 0);
    const avgMs = Math.round(mine.reduce((s, c) => s + c.latencyMs, 0) / mine.length);
    const issues = mine.filter(hasChainIssue).length;
    out.push(
      `  Slot ${pid} (${players[pid]}): ${mine.length} turns | CoT text: ${cotCaptured}/${mine.length} | reasoning tokens: ${thinkTok.toLocaleString('en-US')} | avg latency: ${avgMs}ms | turns with issues: ${issues}`
    );
  }
  out.push('========================================================================================');

  if (chains.length === 0) {
    out.push('\nNo decision chains matched the active filters.');
    return out.join('\n');
  }

  for (const c of chains) {
    const timing =
      c.appliedSec !== null
        ? `Asked ${formatSecPrecise(c.askedSec)} (tick ${c.askedTick}) -> Applied ${formatSecPrecise(c.appliedSec)} (tick ${c.appliedTick}, +${(c.latencyMs / 1000).toFixed(2)}s)`
        : `Asked ${formatSecPrecise(c.askedSec)} (tick ${c.askedTick}) -> Not applied before match end (+${(c.latencyMs / 1000).toFixed(2)}s)`;

    out.push('');
    out.push(
      `━━━ Chain #${c.index} (Slot ${c.playerId} Turn ${c.playerTurn}) │ ${c.playerName} (${c.civ}) │ ${timing} ━━━`
    );
    out.push(
      `    Host: ${c.provider ?? 'n/a'}${c.servedModel ? ` (${c.servedModel})` : ''} | Tokens: ${c.inputTokens.toLocaleString('en-US')} in / ${c.reasoningTokens.toLocaleString('en-US')} reasoning / ${c.outputTokens.toLocaleString('en-US')} out | Cost: $${c.costUsd.toFixed(4)} | Finish: ${c.finishReason ?? 'n/a'}${c.attempts.length > 1 ? ` | Attempts: ${c.attempts.length}` : ''}`
    );

    // 1. QUESTION
    out.push(`  ┌─ 1. QUESTION (Observed Game State at ${formatSecPrecise(c.askedSec)}) [${c.questionSource}]`);
    if (c.question) {
      for (const line of summarizeQuestionLines(c.question, players)) {
        out.push(`  │  ${line}`);
      }
      if (opts.fullQuestion) {
        out.push('  │  Verbatim Prompt JSON:');
        out.push(indentBlock(JSON.stringify(c.question, null, 2), '  │    '));
      }
    } else {
      out.push('  │  (Observation unavailable)');
    }

    // 2. REASONING
    out.push(
      `  ├─ 2. REASONING (Full Chain of Thought — ${c.reasoningTokens.toLocaleString('en-US')} reasoning tokens)`
    );
    if (c.reasoningBlocks.length > 1) {
      for (const b of c.reasoningBlocks) {
        if (b.type === 'encrypted') {
          out.push(`  │  [Encrypted block: ${b.chars.toLocaleString('en-US')} chars${b.format ? `, ${b.format}` : ''}]`);
        } else {
          out.push(`  │  [${b.type.toUpperCase()}]:`);
          out.push(indentBlock(b.text, '  │    '));
        }
      }
    } else {
      out.push(indentBlock(describeUnavailableReasoning(c), '  │  '));
    }
    out.push(`  │  Scratchpad Note -> ${c.note ? `"${c.note}"` : '(none)'}`);

    // 3. DECISION
    out.push(`  └─ 3. DECISION (${outcomeLabel(c.outcome)})`);
    if (c.problem) {
      out.push(`     ! Problem: ${c.problem}`);
    }
    if (c.attempts.length > 1) {
      out.push(
        `     Retries: ${c.attempts.map((a) => `#${a.attempt} ${a.problem ?? 'ok'} (${a.latencyMs}ms)`).join(' -> ')}`
      );
    }
    if (c.changes.length > 0) {
      out.push('     Changes from previous standing orders:');
      for (const ch of c.changes) {
        if (ch.field === 'note') continue; // Already highlighted right above
        out.push(
          `       • ${ch.field}: ${formatOrderValue(ch.field, ch.before, players)} -> ${formatOrderValue(ch.field, ch.after, players)}`
        );
      }
      if (c.changes.length === 1 && c.changes[0].field === 'note') {
        out.push('       • (Only strategic note updated; gameplay orders unchanged)');
      }
    } else {
      out.push('     Changes: (none — previous standing orders remain in force)');
    }
    out.push(`     Active Orders: ${summarizeStandingOrders(c.ordersAfter, players)}`);
    if (c.rejected.length > 0) {
      out.push(`     ! Validation Rejected: ${c.rejected.join('; ')}`);
    }
    if (c.blockedAfter.length > 0) {
      out.push(`     ! Blocked in Game:     ${c.blockedAfter.join('; ')}`);
    }
    if ((opts.rawReply || c.problem || c.rejected.length > 0) && c.rawContent) {
      out.push('     Raw Model Reply:');
      out.push(indentBlock(c.rawContent, '       '));
    }
  }

  return out.join('\n');
}

function formatMarkdownReport(match: ReplayMatch, chains: DecisionChain[], opts: FormatChainOptions): string {
  const total = opts.totalChains ?? chains.length;
  const simDt = match.simDt ?? SIM_DT;
  const players = matchPlayers(match);
  const spentUsd = match.spentUsd ?? 0;
  const durationSec = Math.round(match.ticks * simDt);
  const out: string[] = [
    `# Match Question → Reasoning → Decision Chains${opts.file ? ` (\`${opts.file}\`)` : ''}`,
    '',
    `- **Saved:** ${match.savedAt ?? 'n/a'}`,
    `- **Seed:** \`${match.config.seed}\` (${formatSecPrecise(durationSec)}, ${match.ticks} ticks)`,
    `- **Players:** ${players.map((p, i) => `Slot ${i}: \`${p}\``).join(' vs ')}`,
    `- **Settings:** effort=\`${match.settings?.effort ?? 'n/a'}\`, maxTokens=\`${match.settings?.maxTokens ?? 'n/a'}\`, every=\`${match.settings?.every ?? 15}s\`, spent=\`$${spentUsd.toFixed(4)}\``,
    `- **Result:** ${match.aborted ? `Aborted (${match.aborted})` : match.winner ? `Winner: \`${match.winner}\`${match.victory?.reason ? ` (${match.victory.reason})` : ''}` : 'No winner'}`,
    `- **Chains Shown:** ${chains.length} of ${total}`,
    '',
  ];

  for (const c of chains) {
    const timing =
      c.appliedSec !== null
        ? `Asked \`${formatSecPrecise(c.askedSec)}\` → Applied \`${formatSecPrecise(c.appliedSec)}\` (+${(c.latencyMs / 1000).toFixed(2)}s)`
        : `Asked \`${formatSecPrecise(c.askedSec)}\` → Unapplied before match end (+${(c.latencyMs / 1000).toFixed(2)}s)`;

    out.push(`---`, '');
    out.push(`## Chain #${c.index} — Slot ${c.playerId} (\`${c.playerName}\`, Turn ${c.playerTurn})`);
    out.push(
      `${timing} • Host: \`${c.provider ?? 'n/a'}\` • Tokens: \`${c.inputTokens}\` in / \`${c.reasoningTokens}\` reasoning / \`${c.outputTokens}\` out • Cost: \`$${c.costUsd.toFixed(4)}\` • Outcome: **${outcomeLabel(c.outcome)}**`
    );
    out.push('');

    out.push(`### 1. Question (Observation at \`${formatSecPrecise(c.askedSec)}\`)`);
    if (c.question) {
      for (const line of summarizeQuestionLines(c.question, players)) {
        out.push(`- ${line}`);
      }
      if (opts.fullQuestion) {
        out.push('', '```json', JSON.stringify(c.question, null, 2), '```');
      }
    } else {
      out.push('_Observation unavailable._');
    }
    out.push('');

    out.push(`### 2. Reasoning (Chain of Thought — ${c.reasoningTokens.toLocaleString('en-US')} tokens)`);
    out.push('```text');
    out.push(describeUnavailableReasoning(c));
    out.push('```');
    out.push(`- **Scratchpad Note:** ${c.note ? `\`${c.note}\`` : '_(none)_'}`);
    out.push('');

    out.push(`### 3. Decision`);
    if (c.problem) out.push(`- **Problem:** \`${c.problem}\``);
    const nonNoteChanges = c.changes.filter((ch) => ch.field !== 'note');
    if (nonNoteChanges.length > 0) {
      out.push('- **Order Changes:**');
      for (const ch of nonNoteChanges) {
        out.push(
          `  - \`${ch.field}\`: ${formatOrderValue(ch.field, ch.before, players)} → ${formatOrderValue(ch.field, ch.after, players)}`
        );
      }
    } else {
      out.push('- **Order Changes:** _(none — previous standing orders remain in force)_');
    }
    out.push(`- **Active Orders:** \`${summarizeStandingOrders(c.ordersAfter, players)}\``);
    if (c.rejected.length > 0) out.push(`- **Rejected:** ${c.rejected.map((r) => `\`${r}\``).join(', ')}`);
    if (c.blockedAfter.length > 0) out.push(`- **Blocked in Game:** ${c.blockedAfter.map((b) => `\`${b}\``).join(', ')}`);
    if ((opts.rawReply || c.problem || c.rejected.length > 0) && c.rawContent) {
      out.push('', '**Raw Reply:**', '```json', c.rawContent, '```');
    }
    out.push('');
  }

  return out.join('\n');
}

export function formatDecisionChains(
  match: ReplayMatch,
  chains: DecisionChain[],
  opts: FormatChainOptions = {}
): string {
  const format = opts.format ?? 'text';
  if (format === 'jsonl') {
    return chains
      .map((c) =>
        JSON.stringify({
          file: opts.file ?? null,
          savedAt: match.savedAt ?? null,
          seed: match.config.seed,
          effort: match.settings?.effort ?? null,
          winner: match.winner ?? null,
          ...c,
        })
      )
      .join('\n');
  }
  if (format === 'json') {
    return JSON.stringify(
      {
        file: opts.file ?? null,
        savedAt: match.savedAt ?? null,
        seed: match.config.seed,
        settings: match.settings ?? null,
        players: matchPlayers(match),
        winner: match.winner ?? null,
        aborted: match.aborted ?? null,
        spentUsd: match.spentUsd ?? 0,
        totalChains: opts.totalChains ?? chains.length,
        shownChains: chains.length,
        chains,
      },
      null,
      2
    );
  }
  if (format === 'html' || format === 'html-pages') {
    return formatHtmlReport(match, chains, opts);
  }
  if (format === 'markdown') {
    return formatMarkdownReport(match, chains, opts);
  }
  return formatTextReport(match, chains, opts);
}
