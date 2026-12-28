import { DerivedRtsProfile, PlayerBrand } from '../engine/types';
import {
  availableCharacteristics,
  buildPool,
  Context,
  findGroups,
  parameterCounts,
} from './lineup';
import {
  fetchModelList,
  modelPrices,
  OpenRouterModel,
  playabilityProblem,
  worstCaseUsd,
} from './openrouter';
import { SYSTEM_PROMPT } from './prompt';

export interface OpenRouterCatalogEntry {
  id: string;
  name: string;
  lab: string;
  brand: PlayerBrand;
  playable: boolean;
  isVariant: boolean;
  problem: string | null;
  promptPer1M: number | null;
  completionPer1M: number | null;
  worstDecisionUsd: number | null;
  contextLength: number | null;
  maxOutput: number | null;
  sizeB: number | null;
  activeB: number | null;
  openWeight: boolean;
  reasoningMode: 'always' | 'optional' | 'none';
  supportedEfforts: string[] | null;
  intelligence: number | null;
  coding: number | null;
  arenaElo: number | null;
  arenaRank: number | null;
  created: number | null;
  description: string;
  raw: OpenRouterModel;
}

export interface OpenRouterCatalogSnapshot {
  fetchedAt: string;
  totalCount: number;
  playableCount: number;
  basePlayableCount: number;
  labs: { lab: string; total: number; playable: number }[];
  entries: OpenRouterCatalogEntry[];
  rawModels: OpenRouterModel[];
}

const DEFAULT_CTX: Context = { promptChars: SYSTEM_PROMPT.length + 4000, maxTokens: 4000 };

export function labOfModel(id: string): string {
  const clean = id.replace(/^~/, '');
  const idx = clean.indexOf('/');
  return idx >= 0 ? clean.slice(0, idx) : clean;
}

export function brandOfModel(id: string): PlayerBrand {
  const lab = labOfModel(id);
  if (lab === 'google') return 'gemini';
  if (lab === 'anthropic' || lab === 'openai') return lab;
  return 'other';
}

export function formatLabTitle(lab: string): string {
  const special: Record<string, string> = {
    openai: 'OpenAI',
    anthropic: 'Anthropic',
    google: 'Google',
    deepseek: 'DeepSeek',
    qwen: 'Qwen',
    'meta-llama': 'Meta Llama',
    meta: 'Meta',
    mistralai: 'Mistral AI',
    'x-ai': 'xAI',
    amazon: 'Amazon',
    xiaomi: 'Xiaomi',
    stepfun: 'StepFun',
    tencent: 'Tencent',
    minimax: 'MiniMax',
    cohere: 'Cohere',
    'z-ai': 'Z.ai',
    nvidia: 'NVIDIA',
    microsoft: 'Microsoft',
    bytedance: 'ByteDance',
    'bytedance-seed': 'ByteDance Seed',
    baidu: 'Baidu',
    'ibm-granite': 'IBM Granite',
    perplexity: 'Perplexity',
    nousresearch: 'Nous Research',
    allenai: 'AllenAI',
  };
  if (special[lab]) return special[lab];
  return lab
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

function avgNums(values: (number | null | undefined)[]): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

function isRouterEntry(m: OpenRouterModel): boolean {
  if (m.id.startsWith('openrouter/') || m.alias_target?.slug) return true;
  if (m.architecture?.tokenizer === 'Router') return true;
  return false;
}

export function toCatalogSnapshot(
  models: OpenRouterModel[],
  effort = 'low',
  maxTokens = 4000
): OpenRouterCatalogSnapshot {
  const entries: OpenRouterCatalogEntry[] = [];
  const labCounts = new Map<string, { total: number; playable: number }>();

  for (const m of models) {
    if (isRouterEntry(m)) continue;
    const lab = labOfModel(m.id);
    const isVariant = /:(free|tee|batch|extended|exacto|beta|nitro|floor)$/i.test(m.id) || m.id.startsWith('~');
    const problem = playabilityProblem(m, effort);
    const playable = problem === null;
    const { promptPrice, completionPrice } = modelPrices(m);
    const params = m.supported_parameters ?? [];
    const reasons = params.includes('reasoning');
    const reasoningMode: 'always' | 'optional' | 'none' = !reasons
      ? 'none'
      : m.reasoning?.mandatory
        ? 'always'
        : 'optional';
    const sizes = parameterCounts(m);
    const aa = m.benchmarks?.artificial_analysis ?? null;
    const arena = m.benchmarks?.design_arena ?? [];

    const worstDecisionUsd =
      promptPrice !== null && completionPrice !== null
        ? worstCaseUsd(
            {
              id: m.id,
              promptPrice,
              completionPrice,
              reasons,
              efforts: m.reasoning?.supported_efforts ?? null,
            },
            DEFAULT_CTX.promptChars,
            maxTokens
          )
        : null;

    entries.push({
      id: m.id,
      name: m.name || m.id,
      lab,
      brand: brandOfModel(m.id),
      playable,
      isVariant,
      problem,
      promptPer1M: promptPrice !== null ? promptPrice * 1e6 : null,
      completionPer1M: completionPrice !== null ? completionPrice * 1e6 : null,
      worstDecisionUsd,
      contextLength: m.context_length ?? m.top_provider?.context_length ?? null,
      maxOutput: m.top_provider?.max_completion_tokens ?? null,
      sizeB: sizes.total,
      activeB: sizes.active,
      openWeight: Boolean(m.is_open_weight),
      reasoningMode,
      supportedEfforts: m.reasoning?.supported_efforts ?? null,
      intelligence: typeof aa?.intelligence_index === 'number' ? aa.intelligence_index : null,
      coding:
        typeof aa?.coding_agent_index === 'number'
          ? aa.coding_agent_index
          : typeof aa?.coding_index === 'number'
            ? aa.coding_index
            : null,
      arenaElo: avgNums(arena.map((a) => a.elo)),
      arenaRank: avgNums(arena.map((a) => a.rank)),
      created: typeof m.created === 'number' ? m.created : null,
      description: m.description ?? '',
      raw: m,
    });

    if (!isVariant) {
      const curr = labCounts.get(lab) ?? { total: 0, playable: 0 };
      curr.total += 1;
      if (playable) curr.playable += 1;
      labCounts.set(lab, curr);
    }
  }

  entries.sort(
    (a, b) =>
      Number(b.playable) - Number(a.playable) ||
      Number(a.isVariant) - Number(b.isVariant) ||
      (b.intelligence ?? -1) - (a.intelligence ?? -1) ||
      (b.arenaElo ?? -1) - (a.arenaElo ?? -1) ||
      a.id.localeCompare(b.id)
  );

  const labs = [...labCounts.entries()]
    .map(([lab, c]) => ({ lab, ...c }))
    .sort((a, b) => b.playable - a.playable || b.total - a.total || a.lab.localeCompare(b.lab));

  return {
    fetchedAt: new Date().toISOString(),
    totalCount: entries.length,
    playableCount: entries.filter((e) => e.playable).length,
    basePlayableCount: entries.filter((e) => e.playable && !e.isVariant).length,
    labs,
    entries,
    rawModels: models,
  };
}

let cachedPromise: Promise<OpenRouterCatalogSnapshot> | null = null;

/** Fetches OpenRouter's public live model catalog (no API key required) and caches it in memory. */
export function loadOpenRouterCatalog(forceRefresh = false): Promise<OpenRouterCatalogSnapshot> {
  if (!cachedPromise || forceRefresh) {
    cachedPromise = fetchModelList()
      .then((models) => toCatalogSnapshot(models))
      .catch((err) => {
        cachedPromise = null;
        throw err;
      });
  }
  return cachedPromise;
}

/**
 * Picks a comparable 3-model trio from different labs on OpenRouter using `lineup.ts`'s exact
 * combinatorial branch-and-bound matcher (`cost` + `intelligence` or `context`, `--differ provider`).
 */
export function pickComparableOpenRouterTrio(
  snapshot: OpenRouterCatalogSnapshot,
  mode: 'balanced' | 'budget' | 'open-weight' = 'balanced'
): string[] | null {
  const chars = availableCharacteristics(snapshot.rawModels);
  const where: string[] = [];
  if (mode === 'budget') where.push('cost<=0.02');
  if (mode === 'open-weight') where.push('open-weight=yes');

  const pool = buildPool(snapshot.rawModels, chars, DEFAULT_CTX, {
    effort: 'low',
    allModels: false,
    variants: false,
    models: [],
    exclude: ['*preview*', '*audio*'],
    where,
    keep: [],
  });

  const by =
    mode === 'open-weight'
      ? [
          { key: 'cost', weight: 1 },
          { key: 'size', weight: 1 },
        ]
      : [
          { key: 'cost', weight: 1 },
          { key: 'intelligence', weight: 1 },
        ];

  const res = findGroups(pool.entries, chars, {
    by,
    differ: ['provider'],
    scale: 'auto',
    combine: 'mean',
    tolerance: 0.05,
    tieAt: 2,
    tieMethod: 'cascade',
    tiebreak: [{ key: 'intelligence', desc: true }],
    tieSeed: `WEB-${mode}-${Date.now()}`,
    maxSpread: null,
    missing: 'exclude',
    with: [],
    top: 12,
  });

  if (res.groups.length === 0) return null;
  // Pick among the top tight trios so repeated clicks can explore different comparable matchups
  const chosen = res.groups[Math.floor(Math.random() * Math.min(5, res.groups.length))];
  return chosen.members.map((m) => m.id);
}

/** Derives a visual RTS radar preview profile from real OpenRouter metadata (intelligence, coding, context, cost). */
export function previewProfileForOpenRouter(entry: OpenRouterCatalogEntry): DerivedRtsProfile {
  const intel = entry.intelligence !== null ? Math.min(99, Math.max(55, Math.round(entry.intelligence * 1.25))) : 78;
  const coding = entry.coding !== null ? Math.min(99, Math.max(55, Math.round(entry.coding * 1.28))) : intel - 2;
  const arena =
    entry.arenaElo !== null ? Math.min(99, Math.max(55, Math.round((entry.arenaElo - 950) / 6.5))) : intel - 3;
  const ctx = entry.contextLength ?? 128_000;
  const mapVision = Math.min(99, Math.max(58, Math.round(52 + Math.log10(Math.max(16_000, ctx)) * 7.5)));
  // Cheaper/non-mandatory-reasoning models act faster in preview
  const outCost = entry.completionPer1M ?? 4;
  const speedBase = Math.min(96, Math.max(58, Math.round(92 - Math.log10(Math.max(0.2, outCost)) * 12)));
  const microSpeed = entry.reasoningMode === 'always' ? Math.max(56, speedBase - 8) : speedBase;

  return {
    macroIQ: intel,
    ecoDiscipline: coding,
    microSpeed,
    tacticalAdapt: arena,
    mapVision,
    decisionIntervalSec: Number((1.6 - (microSpeed / 100) * 0.7).toFixed(2)),
    baseEapm: Math.round(85 + microSpeed * 1.6),
    signatureStyle: `${formatLabTitle(entry.lab)} (${entry.reasoningMode === 'none' ? 'Fast' : 'Reasoning'})`,
  };
}

export function formatTokensShort(n: number | null): string {
  if (n === null) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

export function formatPricePerM(v: number | null): string {
  if (v === null) return '—';
  if (v === 0) return '$0';
  if (v < 0.01) return `$${v.toFixed(4)}`;
  if (v < 1) return `$${v.toFixed(2)}`;
  return `$${v.toFixed(2)}`;
}
