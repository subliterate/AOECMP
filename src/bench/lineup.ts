/**
 * Picks three OpenRouter models that are alike on the characteristics a user chooses, so that a
 * benchmark match compares like with like. Everything here is pure: the model list comes in, groups
 * come out, and the same input always gives the same groups.
 */
import { modelPrices, OpenRouterModel, playabilityProblem, worstCaseUsd } from './openrouter';

export type Value = number | string | null;
export type Unit = 'usd' | 'usd-per-m' | 'billions' | 'tokens' | 'date' | 'score' | 'rank' | 'percent' | 'category';
export type Scale = 'auto' | 'linear' | 'log' | 'rank';
export type Combine = 'mean' | 'max';
export type Missing = 'exclude' | 'penalize' | 'skip';
export type TieMethod = 'cascade' | 'borda' | 'centroid' | 'hash';

export const SCALES: readonly Scale[] = ['auto', 'linear', 'log', 'rank'];
export const COMBINES: readonly Combine[] = ['mean', 'max'];
export const MISSINGS: readonly Missing[] = ['exclude', 'penalize', 'skip'];
export const TIE_METHODS: readonly TieMethod[] = ['cascade', 'borda', 'centroid', 'hash'];

export interface Context {
  /** Characters sent with each decision, for the cost characteristic */
  promptChars: number;
  /** Output limit per reply, for the cost characteristic */
  maxTokens: number;
}

export interface Characteristic {
  key: string;
  kind: 'number' | 'category';
  unit: Unit;
  /** Compared on a log scale under --scale auto, because it spans several orders of magnitude */
  log: boolean;
  about: string;
  get: (m: OpenRouterModel, ctx: Context) => Value;
}

// ---------------------------------------------------------------------------------------------
// Characteristics
// ---------------------------------------------------------------------------------------------

const DAY = 86_400;
const SIZE_UNIT: Record<string, number> = {
  m: 1e-3,
  million: 1e-3,
  b: 1,
  billion: 1,
  t: 1e3,
  trillion: 1e3,
};
// A number then b or t, standing alone: "35b" in qwen4-35b-a3b, but not the "3b" in "a3b"
const TOTAL = /(?<![a-z0-9.])(\d+(?:\.\d+)?)([bt])(?![a-z0-9])/;
// Mixture of experts written as count x size, such as 8x7b
const EXPERTS = /(?<![a-z0-9.])(\d+)x(\d+(?:\.\d+)?)([bt])(?![a-z0-9])/;
// Active ("a3b") or effective ("e4b") parameters
const ACTIVE = /(?<![a-z0-9.])[ae](\d+(?:\.\d+)?)([bt])(?![a-z0-9])/;

const DESC_EXPLICIT_TOTAL =
  /(?:(\d+(?:\.\d+)?)\s*-?\s*(m|b|t|million|billion|trillion)\s+total\b|\b(?:total\s+of|out\s+of(?:\s+a\s+total\s+of)?)\s+(\d+(?:\.\d+)?)\s*-?\s*(m|b|t|million|billion|trillion)\b)/i;
const DESC_PARAMS = /(activat(?:es|ing)\s+(?:roughly\s+|just\s+|about\s+)?)?(\d+(?:\.\d+)?)\s*-?\s*(m|b|t|million|billion|trillion)\s*-?\s*parameters?\b/gi;
const DESC_ACTIVE =
  /(?:(\d+(?:\.\d+)?)\s*-?\s*(m|b|t|million|billion|trillion)\s+active\b|activat(?:es|ing)\s+(?:roughly\s+|just\s+|about\s+)?(\d+(?:\.\d+)?)\s*-?\s*(m|b|t|million|billion|trillion)\b)/i;
const DESC_MOE = /\b(?:mixture[- ]of[- ]experts|moe)\b/i;

function descriptionCounts(desc: string | null | undefined): { total: number | null; active: number | null; explicitTotal: boolean } {
  if (!desc) return { total: null, active: null, explicitTotal: false };
  let total: number | null = null;
  let explicitTotal = false;
  const et = DESC_EXPLICIT_TOTAL.exec(desc);
  if (et) {
    const v = Number(et[1] ?? et[3]) * SIZE_UNIT[(et[2] ?? et[4]).toLowerCase()];
    if (v > 0) {
      total = v;
      explicitTotal = true;
    }
  } else {
    for (const hit of desc.matchAll(DESC_PARAMS)) {
      if (hit[1]) continue; // Preceded by "activates ..." — that is the active count, not total
      const v = Number(hit[2]) * SIZE_UNIT[hit[3].toLowerCase()];
      if (v > 0) {
        total = v;
        break;
      }
    }
  }
  const act = DESC_ACTIVE.exec(desc);
  let active = act ? Number(act[1] ?? act[3]) * SIZE_UNIT[(act[2] ?? act[4]).toLowerCase()] : null;
  if (active !== null && active <= 0) active = null;
  return { total, active, explicitTotal };
}

/** Parameter counts in billions, read from the model id, name, Hugging Face id, or description. */
export function parameterCounts(m: OpenRouterModel): { total: number | null; active: number | null } {
  const fromDesc = descriptionCounts(m.description);
  const sources = [m.id.split('/').pop()!.split(':')[0], m.name, m.hugging_face_id?.split('/').pop()];
  for (const text of sources) {
    if (!text) continue;
    const s = text.toLowerCase();
    const e = EXPERTS.exec(s);
    const t = TOTAL.exec(s);
    let total = e ? Number(e[1]) * Number(e[2]) * SIZE_UNIT[e[3]] : t ? Number(t[1]) * SIZE_UNIT[t[2]] : null;
    if (total === null || total <= 0) continue;
    const a = ACTIVE.exec(s);
    if (a) {
      const active = Number(a[1]) * SIZE_UNIT[a[2]];
      return { total, active: Math.min(active, total) };
    }
    // Some MoE names list only the active count (e.g. "Llama 4 Maverick 17B") while description gives "400B total"
    if (fromDesc.explicitTotal && fromDesc.total && fromDesc.total > total && fromDesc.active === total) {
      total = fromDesc.total;
    }
    const active =
      fromDesc.active !== null && fromDesc.active <= total
        ? fromDesc.active
        : m.description && DESC_MOE.test(m.description) && !e
          ? null
          : total;
    return { total, active };
  }
  if (fromDesc.total !== null) {
    const denseAssumed = fromDesc.active === null && !DESC_MOE.test(m.description ?? '') && fromDesc.total < 250;
    const active = fromDesc.active !== null ? Math.min(fromDesc.active, fromDesc.total) : denseAssumed ? fromDesc.total : null;
    return { total: fromDesc.total, active };
  }
  if (fromDesc.active !== null) return { total: null, active: fromDesc.active };
  return { total: null, active: null };
}

const positiveNumber = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

function dateDays(text: string | null | undefined): number | null {
  if (!text) return null;
  const t = Date.parse(text.length === 4 ? `${text}-01-01` : text.length === 7 ? `${text}-01` : text);
  return Number.isFinite(t) ? Math.floor(t / 1000 / DAY) : null;
}

const MODALITY_ORDER = ['text', 'image', 'file', 'audio', 'video'];

function sortedModalities(items: string[] | null | undefined): Value {
  if (!items?.length) return null;
  const rank = (x: string) => (MODALITY_ORDER.includes(x) ? MODALITY_ORDER.indexOf(x) : MODALITY_ORDER.length);
  return [...new Set(items)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).join('+');
}

/** Artificial Analysis indices with a short name; any other index becomes aa-<name>. */
export const AA_NAMES: Record<string, string> = {
  intelligence_index: 'intelligence',
  coding_index: 'coding',
  coding_agent_index: 'coding-agent',
  agentic_index: 'agentic',
  strategy_and_ops_index: 'strategy',
  decision_index: 'decision',
  engineering_index: 'engineering',
  economics_index: 'economics',
  finance_and_accounting_index: 'finance',
  legal_index: 'legal',
  healthcare_and_medical_index: 'healthcare',
  multilingual_index: 'multilingual',
  cyber_index: 'cyber',
  openness_index: 'openness',
};

const aaName = (key: string) => AA_NAMES[key] ?? `aa-${key.replace(/_index$/, '').replace(/_/g, '-')}`;

function aaIndex(key: string, about: string): Characteristic {
  return {
    key: aaName(key),
    kind: 'number',
    unit: 'score',
    log: false,
    about,
    get: (m) => {
      const v = m.benchmarks?.artificial_analysis?.[key];
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    },
  };
}

function arenaMetric(category: string | null, field: 'elo' | 'rank' | 'win_rate'): Characteristic {
  const suffix = field === 'elo' ? '' : field === 'rank' ? '-rank' : '-win-rate';
  const key = category ? `arena-${category}${suffix}` : `arena${suffix}`;
  const unit: Unit = field === 'rank' ? 'rank' : field === 'win_rate' ? 'percent' : 'score';
  const label =
    field === 'elo'
      ? 'Design Arena Elo rating'
      : field === 'rank'
        ? 'Design Arena leaderboard rank (1 is top)'
        : 'Design Arena win rate (%)';
  return {
    key,
    kind: 'number',
    unit,
    log: false,
    about: category ? `${label} in the ${category} category` : `${label}, averaged over every category the model was rated in`,
    get: (m) => {
      const vs = (m.benchmarks?.design_arena ?? [])
        .filter((x) => category === null || x.category === category)
        .map((x) => x[field])
        .filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
      return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null;
    },
  };
}

const yesNo = (v: boolean | null | undefined): Value => (typeof v === 'boolean' ? (v ? 'yes' : 'no') : null);

/** Characteristics that exist whatever OpenRouter currently reports, in the order --help lists them. */
export const BASE_CHARACTERISTICS: Characteristic[] = [
  {
    key: 'cost',
    kind: 'number',
    unit: 'usd',
    log: true,
    about: 'Most one benchmark decision could cost, in USD, as --dry-run shows. Depends on --max-tokens',
    get: (m, ctx) => {
      const { promptPrice, completionPrice } = modelPrices(m);
      if (promptPrice === null || completionPrice === null) return null;
      return worstCaseUsd({ id: m.id, promptPrice, completionPrice, reasons: false, efforts: null }, ctx.promptChars, ctx.maxTokens);
    },
  },
  {
    key: 'price-in',
    kind: 'number',
    unit: 'usd-per-m',
    log: true,
    about: 'Price of input, in USD per million tokens',
    get: (m) => {
      const p = modelPrices(m).promptPrice;
      return p === null ? null : p * 1e6;
    },
  },
  {
    key: 'price-out',
    kind: 'number',
    unit: 'usd-per-m',
    log: true,
    about: 'Price of output (including reasoning), in USD per million tokens',
    get: (m) => {
      const p = modelPrices(m).completionPrice;
      return p === null ? null : p * 1e6;
    },
  },
  {
    key: 'size',
    kind: 'number',
    unit: 'billions',
    log: true,
    about: 'Total parameters, in billions, read from the model name or description (such as 35b in qwen4-35b-a3b)',
    get: (m) => parameterCounts(m).total,
  },
  {
    key: 'active',
    kind: 'number',
    unit: 'billions',
    log: true,
    about: 'Parameters used per token, in billions (the a3b in qwen4-35b-a3b; equals size for dense models)',
    get: (m) => parameterCounts(m).active,
  },
  {
    key: 'context',
    kind: 'number',
    unit: 'tokens',
    log: true,
    about: 'Context window, in tokens',
    get: (m) => positiveNumber(m.context_length ?? m.top_provider?.context_length),
  },
  {
    key: 'max-output',
    kind: 'number',
    unit: 'tokens',
    log: true,
    about: 'Longest possible reply, in tokens',
    get: (m) => positiveNumber(m.top_provider?.max_completion_tokens),
  },
  {
    key: 'released',
    kind: 'number',
    unit: 'date',
    log: false,
    about: 'Date the model was added to OpenRouter',
    get: (m) => (positiveNumber(m.created) === null ? null : Math.floor(m.created! / DAY)),
  },
  {
    key: 'knowledge',
    kind: 'number',
    unit: 'date',
    log: false,
    about: 'Knowledge cutoff date',
    get: (m) => dateDays(m.knowledge_cutoff),
  },
  aaIndex('intelligence_index', 'Artificial Analysis Intelligence Index, a combined benchmark score'),
  aaIndex('coding_index', 'Artificial Analysis Coding Index'),
  aaIndex('coding_agent_index', 'Artificial Analysis Coding Agent Index'),
  aaIndex('agentic_index', 'Artificial Analysis Agentic Index'),
  aaIndex('strategy_and_ops_index', 'Artificial Analysis Strategy and Operations Index'),
  aaIndex('decision_index', 'Artificial Analysis Decision Index'),
  aaIndex('engineering_index', 'Artificial Analysis Engineering Index'),
  aaIndex('economics_index', 'Artificial Analysis Economics Index'),
  aaIndex('finance_and_accounting_index', 'Artificial Analysis Finance and Accounting Index'),
  aaIndex('legal_index', 'Artificial Analysis Legal Index'),
  aaIndex('healthcare_and_medical_index', 'Artificial Analysis Healthcare and Medical Index'),
  aaIndex('multilingual_index', 'Artificial Analysis Multilingual Index'),
  aaIndex('cyber_index', 'Artificial Analysis Cyber Index'),
  aaIndex('openness_index', 'Artificial Analysis Openness Index'),
  arenaMetric(null, 'elo'),
  arenaMetric(null, 'rank'),
  arenaMetric(null, 'win_rate'),
  {
    key: 'provider',
    kind: 'category',
    unit: 'category',
    log: false,
    about: 'The lab, from the model id: anthropic in anthropic/claude-haiku-5.5',
    get: (m) => m.id.replace(/^~/, '').split('/')[0] || null,
  },
  {
    key: 'open-weight',
    kind: 'category',
    unit: 'category',
    log: false,
    about: 'Whether the weights are published: yes or no',
    get: (m) => yesNo(m.is_open_weight),
  },
  {
    key: 'reasoning',
    kind: 'category',
    unit: 'category',
    log: false,
    about: 'Whether the model reasons before answering: always, optional or none',
    get: (m) => (m.reasoning?.mandatory ? 'always' : (m.supported_parameters ?? []).includes('reasoning') ? 'optional' : 'none'),
  },
  {
    key: 'modality',
    kind: 'category',
    unit: 'category',
    log: false,
    about: 'What the model accepts as input, such as text or text+image+file',
    get: (m) => sortedModalities(m.architecture?.input_modalities),
  },
  {
    key: 'output-modality',
    kind: 'category',
    unit: 'category',
    log: false,
    about: 'What the model produces as output, such as text or text+image',
    get: (m) => sortedModalities(m.architecture?.output_modalities),
  },
  {
    key: 'tokenizer',
    kind: 'category',
    unit: 'category',
    log: false,
    about: 'Tokenizer family, such as GPT, Claude or Qwen',
    get: (m) => m.architecture?.tokenizer || null,
  },
  {
    key: 'moderated',
    kind: 'category',
    unit: 'category',
    log: false,
    about: 'Whether OpenRouter checks requests to the model against a content policy: yes or no',
    get: (m) => yesNo(m.top_provider?.is_moderated),
  },
];

/** The base characteristics plus one for every other benchmark the model list reports. */
export function availableCharacteristics(models: OpenRouterModel[]): Map<string, Characteristic> {
  const out = new Map(BASE_CHARACTERISTICS.map((c) => [c.key, c]));
  const aa = new Set<string>();
  const arena = new Set<string>();
  for (const m of models) {
    for (const key of Object.keys(m.benchmarks?.artificial_analysis ?? {})) aa.add(key);
    for (const x of m.benchmarks?.design_arena ?? []) if (x.category) arena.add(x.category);
  }
  for (const key of [...aa].sort()) {
    if (!out.has(aaName(key))) out.set(aaName(key), aaIndex(key, `Artificial Analysis ${key.replace(/_/g, ' ')}`));
  }
  for (const category of [...arena].sort()) {
    out.set(`arena-${category}`, arenaMetric(category, 'elo'));
    out.set(`arena-${category}-rank`, arenaMetric(category, 'rank'));
  }
  return out;
}

/** The characteristic by name, or an error that lists the choices. */
export function characteristic(chars: Map<string, Characteristic>, key: string): Characteristic {
  const c = chars.get(key);
  if (c) return c;
  const near = [...chars.keys()].filter((k) => k.includes(key) || key.includes(k)).slice(0, 6);
  throw new Error(
    `Unknown characteristic "${key}".${near.length ? ` Did you mean ${near.join(', ')}?` : ''} Choose from: ${[...chars.keys()].join(', ')}`
  );
}

// ---------------------------------------------------------------------------------------------
// Reading and writing values and CLI option lists
// ---------------------------------------------------------------------------------------------

export function formatValue(c: Characteristic, v: Value): string {
  if (v === null) return '-';
  if (typeof v === 'string') return v;
  const short = (n: number) => (n === 0 ? '0' : n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toPrecision(2));
  switch (c.unit) {
    case 'usd':
      return `$${v === 0 ? '0' : v >= 0.01 ? v.toFixed(3) : v.toPrecision(2)}`;
    case 'usd-per-m':
      return `$${short(v)}/M`;
    case 'billions':
      return v >= 1000 ? `${short(v / 1000)}T` : v < 1 ? `${short(v * 1000)}M` : `${short(v)}B`;
    case 'tokens':
      return v >= 1e6 ? `${short(v / 1e6)}M` : v >= 1e3 ? `${short(v / 1e3)}K` : String(v);
    case 'date':
      return new Date(v * DAY * 1000).toISOString().slice(0, 10);
    case 'rank':
      return `#${Number.isInteger(v) ? String(v) : v.toFixed(1)}`;
    case 'percent':
      return `${v.toFixed(1)}%`;
    default:
      return Number.isInteger(v) ? String(v) : v.toFixed(1);
  }
}

/** Reads a number as written in a --where condition, in the characteristic's own unit. */
export function parseValue(c: Characteristic, text: string): number {
  const t = text.trim().toLowerCase();
  let n: number;
  if (c.unit === 'date') {
    if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(t)) throw new Error(`${c.key} needs a date written as YYYY, YYYY-MM or YYYY-MM-DD, not "${text}"`);
    n = dateDays(t) ?? NaN;
  } else {
    const m = /^[$#]?(\d+(?:\.\d+)?|\.\d+)(?:e(-?\d+))?([kmbt%]?)(?:\/m)?$/.exec(t);
    const suffixes: Record<Unit, Record<string, number>> = {
      usd: {},
      'usd-per-m': {},
      billions: { m: 1e-3, b: 1, t: 1e3 },
      tokens: { k: 1e3, m: 1e6 },
      date: {},
      score: {},
      rank: {},
      percent: { '%': 1 },
      category: {},
    };
    const scale = m ? (m[3] ? suffixes[c.unit][m[3]] : 1) : undefined;
    if (!m || scale === undefined) throw new Error(`"${text}" is not a number ${c.key} can be compared with (${unitHint(c.unit)})`);
    n = Number(m[1]) * 10 ** Number(m[2] ?? 0) * scale;
  }
  if (!Number.isFinite(n)) throw new Error(`"${text}" is not a valid value for ${c.key}`);
  return n;
}

export function unitHint(unit: Unit): string {
  switch (unit) {
    case 'usd':
      return 'USD, such as 0.02';
    case 'usd-per-m':
      return 'USD per million tokens, such as 1.5';
    case 'billions':
      return 'billions of parameters, such as 70, 70b or 1.2t';
    case 'tokens':
      return 'tokens, such as 128000, 128k or 1m';
    case 'date':
      return 'a date, such as 2026-06 or 2026-06-30';
    case 'rank':
      return 'a rank, such as 10 or #10';
    case 'percent':
      return 'a percentage, such as 65 or 65%';
    case 'score':
      return 'a score';
    default:
      return 'a name';
  }
}

export type Op = '=' | '!=' | '<' | '<=' | '>' | '>=';
export interface Filter {
  text: string;
  key: string;
  test: (v: Value) => boolean;
}

/** Turns "cost<=0.02", "provider=anthropic|google" or "size=7..70" into a test of one model. */
export function parseFilter(chars: Map<string, Characteristic>, text: string): Filter {
  const m = /^\s*([a-z0-9][a-z0-9_()-]*)\s*(<=|>=|!=|=|<|>)\s*(.+?)\s*$/i.exec(text);
  if (!m) throw new Error(`--where "${text}" should look like <characteristic><op><value>, such as cost<=0.02 or provider=anthropic|google`);
  const c = characteristic(chars, m[1].toLowerCase());
  const op = m[2] as Op;
  const parts = m[3].split('|').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) throw new Error(`--where "${text}" has no value`);
  if (c.kind === 'category') {
    if (op !== '=' && op !== '!=') throw new Error(`--where "${text}": ${c.key} is a category, so only = and != work`);
    const wanted = new Set(parts.map((p) => p.toLowerCase()));
    return { text: text.trim(), key: c.key, test: (v) => v !== null && wanted.has(String(v).toLowerCase()) === (op === '=') };
  }
  const ranges = parts.map((p) => {
    const r = p.split('..');
    if (r.length === 2) {
      if (op !== '=' && op !== '!=') throw new Error(`--where "${text}": a range like a..b only works with = or !=`);
      return [parseValue(c, r[0]), parseValue(c, r[1])] as const;
    }
    const n = parseValue(c, p);
    return [n, n] as const;
  });
  if (ranges.length > 1 && op !== '=' && op !== '!=') throw new Error(`--where "${text}": a list of values only works with = or !=`);
  const [lo] = ranges[0];
  const inAny = (v: number) => ranges.some(([a, b]) => v >= Math.min(a, b) - 1e-12 && v <= Math.max(a, b) + 1e-12);
  const compare: Record<Op, (v: number) => boolean> = {
    '=': inAny,
    '!=': (v) => !inAny(v),
    '<': (v) => v < lo,
    '<=': (v) => v <= lo + 1e-12,
    '>': (v) => v > lo,
    '>=': (v) => v >= lo - 1e-12,
  };
  return { text: text.trim(), key: c.key, test: (v) => typeof v === 'number' && compare[op](v) };
}

/** Parses --by entries: <characteristic>[:<weight>][:<scale>], such as "cost:2,size,intelligence:rank". */
export function parseByList(chars: Map<string, Characteristic>, text: string): Weighted[] {
  const parts = text.split(',').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Choose at least one characteristic with --by');
  const seen = new Set<string>();
  return parts.map((item) => {
    const tokens = item.split(':').map((t) => t.trim());
    if (!tokens[0] || tokens.length > 3 || tokens.some((t) => !t)) {
      throw new Error(`--by "${item}" should look like <characteristic>[:<weight>][:<scale>], such as cost, cost:2 or intelligence:rank`);
    }
    const c = characteristic(chars, tokens[0].toLowerCase());
    if (seen.has(c.key)) throw new Error(`Characteristic "${c.key}" is listed more than once in --by (use ${c.key}:2 to give it more weight)`);
    seen.add(c.key);
    let weight: number | undefined;
    let scale: Scale | undefined;
    for (const mod of tokens.slice(1)) {
      const lower = mod.toLowerCase();
      if ((SCALES as readonly string[]).includes(lower)) {
        if (c.kind === 'category') throw new Error(`--by "${item}": ${c.key} is a category, so it does not use a numeric scale`);
        if (scale !== undefined) throw new Error(`--by "${item}" gives more than one scale`);
        scale = lower as Scale;
      } else {
        const w = Number(mod);
        if (!Number.isFinite(w) || w <= 0) {
          throw new Error(`--by "${item}": "${mod}" must be a positive weight or a scale (${SCALES.join(', ')})`);
        }
        if (weight !== undefined) throw new Error(`--by "${item}" gives more than one weight`);
        weight = w;
      }
    }
    return scale ? { key: c.key, weight: weight ?? 1, scale } : { key: c.key, weight: weight ?? 1 };
  });
}

/** Parses --differ entries: comma-separated characteristic names. */
export function parseDifferList(chars: Map<string, Characteristic>, text: string): string[] {
  const parts = text.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const seen = new Set<string>();
  for (const key of parts) {
    characteristic(chars, key);
    if (seen.has(key)) throw new Error(`Characteristic "${key}" is listed more than once in --differ`);
    seen.add(key);
  }
  return parts;
}

/** Parses --tiebreak entries: <characteristic>[:asc|:desc]. */
export function parseTiebreakList(chars: Map<string, Characteristic>, text: string): TieKey[] {
  const parts = text.split(',').map((s) => s.trim()).filter(Boolean);
  const seen = new Set<string>();
  return parts.map((item) => {
    const tokens = item.split(':').map((t) => t.trim().toLowerCase());
    if (!tokens[0] || tokens.length > 2 || (tokens[1] && tokens[1] !== 'asc' && tokens[1] !== 'desc')) {
      throw new Error(`--tiebreak "${item}" should look like <characteristic>[:asc|:desc], such as intelligence:desc or cost:asc`);
    }
    const c = characteristic(chars, tokens[0]);
    if (seen.has(c.key)) throw new Error(`Characteristic "${c.key}" is listed more than once in --tiebreak`);
    seen.add(c.key);
    return { key: c.key, desc: tokens[1] === 'desc' };
  });
}

export function formatWeighted(w: Weighted): string {
  const mods: string[] = [];
  if (w.weight !== 1) mods.push(String(w.weight));
  if (w.scale) mods.push(w.scale);
  return mods.length ? `${w.key}:${mods.join(':')}` : w.key;
}

// ---------------------------------------------------------------------------------------------
// The pool of models to choose from
// ---------------------------------------------------------------------------------------------

export interface Entry {
  id: string;
  model: OpenRouterModel;
  values: Map<string, Value>;
  /** Why the benchmark could not play it, or null */
  unplayable: string | null;
}

export interface PoolOptions {
  effort: string;
  allModels: boolean;
  variants: boolean;
  models: string[];
  exclude: string[];
  where: string[];
  /** Models that must stay in the pool, such as the ones given with --with */
  keep: string[];
}

export interface Pool {
  entries: Entry[];
  /** How the pool shrank, step by step, for the report */
  steps: { label: string; left: number }[];
}

export function globToRegExp(pattern: string): RegExp {
  const body = pattern
    .trim()
    .split('*')
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${body}$`, 'i');
}

const isVariant = (id: string) => id.startsWith('~') || id.includes(':');
/** Routers other than ~ aliases, which stand for one model and are merged with it */
const isRouter = (m: OpenRouterModel) => m.architecture?.tokenizer === 'Router' && !m.id.startsWith('~');

export function buildPool(models: OpenRouterModel[], chars: Map<string, Characteristic>, ctx: Context, opts: PoolOptions): Pool {
  const steps: Pool['steps'] = [{ label: 'models on OpenRouter', left: models.length }];
  const byId = new Map(models.map((m) => [m.id, m]));
  for (const id of opts.keep) {
    if (!byId.has(id)) {
      const family = id.split('/').pop()!.split(/[-.:]/)[0];
      const similar = models.filter((m) => family && m.id.includes(family)).map((m) => m.id).slice(0, 8);
      throw new Error(`OpenRouter has no model "${id}".${similar.length ? ` Similar: ${similar.join(', ')}` : ''}`);
    }
  }
  const keep = new Set(opts.keep);
  const values = (m: OpenRouterModel) => new Map([...chars.values()].map((c) => [c.key, c.get(m, ctx)] as const));
  let entries: Entry[] = models.map((m) => ({ id: m.id, model: m, values: values(m), unplayable: playabilityProblem(m, opts.effort) }));

  const shrink = (label: string, ok: (e: Entry) => boolean) => {
    const before = entries;
    entries = entries.filter(ok);
    for (const e of before) {
      if (keep.has(e.id) && !entries.includes(e)) throw new Error(`${e.id} was left out of the pool ${label.replace(/^after /, 'by ')}`);
    }
    steps.push({ label, left: entries.length });
  };

  if (!opts.allModels) {
    const before = entries;
    entries = entries.filter((e) => !e.unplayable);
    for (const e of before) if (keep.has(e.id) && e.unplayable) throw new Error(`${e.id} ${e.unplayable}`);
    steps.push({ label: `playable at --effort ${opts.effort}`, left: entries.length });
    // A router passes each request to some other model, so it has no characteristics of its own
    shrink('after leaving out routers', (e) => !isRouter(e.model));
  }
  if (opts.models.length) {
    const res = opts.models.map(globToRegExp);
    shrink('after --models', (e) => res.some((r) => r.test(e.id)));
  }
  if (opts.exclude.length) {
    const res = opts.exclude.map(globToRegExp);
    shrink('after --exclude', (e) => !res.some((r) => r.test(e.id)));
  }
  if (!opts.variants) {
    // Merge before --where so a price cap tests the canonical model instead of falling back to its :free or :batch twin
    const canonical = new Map(models.map((m) => [m.id, m.canonical_slug || m.id.replace(/^~/, '').split(':')[0]]));
    const keyOf = (m: OpenRouterModel) => {
      const target = m.alias_target?.slug;
      return target ? canonical.get(target) ?? target : canonical.get(m.id)!;
    };
    const rank = (e: Entry) => [keep.has(e.id) ? 0 : 1, isVariant(e.id) ? 1 : 0, e.id.startsWith('~') ? 1 : 0, e.id.length] as const;
    const better = (a: Entry, b: Entry) => {
      const ra = rank(a);
      const rb = rank(b);
      for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] < rb[i];
      return a.id < b.id;
    };
    const best = new Map<string, Entry>();
    for (const e of entries) {
      const k = keyOf(e.model);
      const cur = best.get(k);
      if (!cur || better(e, cur)) best.set(k, e);
    }
    const kept = new Set(best.values());
    const merged = entries.filter((e) => !kept.has(e) && keep.has(e.id));
    if (merged.length) throw new Error(`${merged[0].id} and another model given with --with are variants of the same model; add --variants to keep both`);
    entries = entries.filter((e) => kept.has(e));
    steps.push({ label: 'after merging variants (:free, :tee, :batch, ~aliases)', left: entries.length });
  }
  for (const text of opts.where) {
    const f = parseFilter(chars, text);
    shrink(`after --where ${f.text}`, (e) => f.test(e.values.get(f.key) ?? null));
  }
  return { entries, steps };
}

// ---------------------------------------------------------------------------------------------
// Comparing models
// ---------------------------------------------------------------------------------------------

export interface Weighted {
  key: string;
  weight: number;
  scale?: Scale;
}
export interface TieKey {
  key: string;
  desc: boolean;
}

export interface GroupOptions {
  /** Characteristics the three should be alike on */
  by: Weighted[];
  /** Characteristics the three must not share */
  differ: string[];
  scale: Scale;
  combine: Combine;
  /** Largest difference on the 0-1 scale that still counts as similar */
  tolerance: number;
  /** Models similar on at least this many --by characteristics are alike */
  tieAt: number;
  tieMethod?: TieMethod;
  tiebreak: TieKey[];
  tieSeed: string;
  /** Largest spread allowed on any one --by characteristic, or null */
  maxSpread: number | null;
  missing: Missing;
  /** Models every group must contain */
  with: string[];
  top: number;
}

interface Dim {
  c: Characteristic;
  weight: number;
  scale: Scale;
  /** Position on the 0-1 scale (NaN when unknown); categories use code instead */
  norm: Float64Array;
  /** Category codes, -1 when unknown */
  code: Int32Array;
  /** Average rank of the raw value in the pool, 1 = lowest (NaN when unknown) */
  rank: Float64Array;
}

/** The pool turned into numbers, for one choice of characteristics. */
export interface Space {
  entries: Entry[];
  dims: Dim[];
  differ: Dim[];
  opts: GroupOptions;
  /** Weighted mean position over the numeric --by characteristics */
  position: Float64Array;
  /** Weighted average rank over the numeric --by characteristics: the Borda score, lower first */
  borda: Float64Array;
  hash: Uint32Array;
  /** Models left out for lacking a value, per characteristic */
  dropped: { key: string; count: number }[];
  /** Largest --by weight */
  wmax: number;
}

/** Snaps floats to 12 significant digits so rounding noise ties cleanly while remaining strictly transitive across all scales. */
const snap = (x: number): number => (Math.abs(x) < 1e-15 ? 0 : Number(x.toPrecision(12)));
const cmpNum = (a: number, b: number): number => {
  const sa = snap(a);
  const sb = snap(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
};

/** FNV-1a: a fixed, fair-looking order that does not favour any name. */
export function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function averageRanks(raw: (number | null)[]): Float64Array {
  const out = new Float64Array(raw.length).fill(NaN);
  const idx = raw.map((_, i) => i).filter((i) => raw[i] !== null);
  idx.sort((a, b) => raw[a]! - raw[b]!);
  for (let p = 0; p < idx.length; ) {
    let q = p;
    while (q + 1 < idx.length && raw[idx[q + 1]] === raw[idx[p]]) q++;
    for (let r = p; r <= q; r++) out[idx[r]] = (p + q) / 2 + 1;
    p = q + 1;
  }
  return out;
}

export function normalize(raw: (number | null)[], scale: Scale, logByDefault: boolean): Float64Array {
  const n = raw.length;
  const out = new Float64Array(n).fill(NaN);
  if (scale === 'rank') {
    const ranks = averageRanks(raw);
    const known = raw.filter((v) => v !== null).length;
    for (let i = 0; i < n; i++) if (!Number.isNaN(ranks[i])) out[i] = known > 1 ? (ranks[i] - 1) / (known - 1) : 0;
    return out;
  }
  const useLog = scale === 'log' || (scale === 'auto' && logByDefault);
  let minPos = Infinity;
  for (const v of raw) if (v !== null && v > 0 && v < minPos) minPos = v;
  // Zero (a free model) sits a little below the cheapest priced one, instead of at minus infinity
  const floor = Number.isFinite(minPos) ? minPos / 2 : 1;
  const t = raw.map((v) => (v === null ? NaN : useLog ? Math.log10(Math.max(v, floor)) : v));
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of t) {
    if (Number.isNaN(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  for (let i = 0; i < n; i++) if (!Number.isNaN(t[i])) out[i] = hi > lo ? (t[i] - lo) / (hi - lo) : 0;
  return out;
}

export function buildSpace(pool: Entry[], chars: Map<string, Characteristic>, opts: GroupOptions): Space {
  if (!opts.by.length) throw new Error('Choose at least one characteristic with --by');
  const seenBy = new Set<string>();
  const byChars = opts.by.map((w) => {
    const c = characteristic(chars, w.key);
    if (seenBy.has(c.key)) throw new Error(`Characteristic "${c.key}" is listed more than once in --by (use ${c.key}:2 to give it more weight)`);
    seenBy.add(c.key);
    return c;
  });
  const seenDiffer = new Set<string>();
  const differChars = opts.differ.map((k) => {
    const c = characteristic(chars, k);
    if (seenBy.has(c.key)) throw new Error(`Characteristic "${c.key}" cannot be in both --by (alike) and --differ (different)`);
    if (seenDiffer.has(c.key)) throw new Error(`Characteristic "${c.key}" is listed more than once in --differ`);
    seenDiffer.add(c.key);
    return c;
  });
  for (const t of opts.tiebreak) characteristic(chars, t.key);

  let entries = pool;
  const dropped: Space['dropped'] = [];
  if (opts.missing === 'exclude') {
    for (const c of [...byChars, ...differChars]) {
      const before = entries.length;
      const lacking = entries.filter((e) => e.values.get(c.key) === null);
      const anchor = lacking.find((e) => opts.with.includes(e.id));
      if (anchor) throw new Error(`${anchor.id} has no known ${c.key}, so it cannot be compared on it (try --missing penalize or --missing skip)`);
      entries = entries.filter((e) => e.values.get(c.key) !== null);
      if (entries.length < before) dropped.push({ key: c.key, count: before - entries.length });
    }
  }

  const dim = (c: Characteristic, weight: number, dimScale: Scale): Dim => {
    const raw = entries.map((e) => e.values.get(c.key) ?? null);
    const n = entries.length;
    if (c.kind === 'category') {
      const codes = new Map<string, number>();
      const code = Int32Array.from(raw, (v) => {
        if (v === null) return -1;
        const s = String(v);
        if (!codes.has(s)) codes.set(s, codes.size);
        return codes.get(s)!;
      });
      return { c, weight, scale: dimScale, norm: new Float64Array(n).fill(NaN), code, rank: new Float64Array(n).fill(NaN) };
    }
    const nums = raw.map((v) => (typeof v === 'number' ? v : null));
    return {
      c,
      weight,
      scale: dimScale,
      norm: normalize(nums, dimScale, c.log),
      code: new Int32Array(n).fill(-1),
      rank: averageRanks(nums),
    };
  };
  const dims = opts.by.map((w, i) => dim(byChars[i], w.weight, w.scale ?? opts.scale));
  const differ = differChars.map((c) => dim(c, 1, opts.scale));

  const n = entries.length;
  const position = new Float64Array(n);
  const borda = new Float64Array(n);
  const hash = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let bsum = 0;
    let wsum = 0;
    for (const d of dims) {
      if (d.c.kind !== 'number') continue;
      // An unknown value counts as the middle, so it neither leads nor trails
      sum += d.weight * (Number.isNaN(d.norm[i]) ? 0.5 : d.norm[i]);
      bsum += d.weight * (Number.isNaN(d.rank[i]) ? (n + 1) / 2 : d.rank[i]);
      wsum += d.weight;
    }
    position[i] = wsum ? sum / wsum : 0;
    borda[i] = wsum ? bsum / wsum : 0;
    hash[i] = fnv1a(`${opts.tieSeed}\u0000${entries[i].id}`);
  }
  return { entries, dims, differ, opts, position, borda, hash, dropped, wmax: Math.max(...dims.map((d) => d.weight)) };
}

/** The --by characteristics two models are similar on. */
export function similarOn(space: Space, i: number, j: number): string[] {
  const { tolerance } = space.opts;
  return space.dims
    .filter((d) =>
      d.c.kind === 'category'
        ? d.code[i] >= 0 && d.code[i] === d.code[j]
        : !Number.isNaN(d.norm[i]) && !Number.isNaN(d.norm[j]) && Math.abs(d.norm[i] - d.norm[j]) <= tolerance + 1e-12
    )
    .map((d) => d.c.key);
}

/** Alike: similar on at least --tie-at of the --by characteristics (or on all of them, if there are fewer). */
export function alike(space: Space, i: number, j: number): boolean {
  return similarOn(space, i, j).length >= Math.min(space.opts.tieAt, space.dims.length);
}

function compareValues(a: Value | number, b: Value | number, desc: boolean): number {
  const missingA = a === null || (typeof a === 'number' && Number.isNaN(a));
  const missingB = b === null || (typeof b === 'number' && Number.isNaN(b));
  if (missingA || missingB) return missingA === missingB ? 0 : missingA ? 1 : -1; // Unknown goes last either way
  const d = typeof a === 'number' && typeof b === 'number' ? cmpNum(a, b) : String(a).localeCompare(String(b));
  if (!d) return 0;
  return desc ? -d : d;
}

/** Weighted root-mean-square distance of each member of `group` to the group's centroid on numeric --by dimensions. */
function centroidDistances(space: Space, group: readonly number[]): Map<number, number> {
  const numDims = space.dims.filter((d) => d.c.kind === 'number');
  const means = numDims.map((d) => {
    const known = group.map((i) => d.norm[i]).filter((v) => !Number.isNaN(v));
    return known.length ? known.reduce((a, b) => a + b, 0) / known.length : 0.5;
  });
  const out = new Map<number, number>();
  for (const i of group) {
    let sum = 0;
    let wsum = 0;
    for (let k = 0; k < numDims.length; k++) {
      const d = numDims[k];
      const v = d.norm[i];
      // Unknown values sit outside the known range so models with real data win centroid ties
      const diff = Number.isNaN(v) ? 1 : v - means[k];
      sum += d.weight * diff * diff;
      wsum += d.weight;
    }
    out.set(i, wsum ? Math.sqrt(sum / wsum) : 0);
  }
  return out;
}

/**
 * Algorithmic position resolver for two alike models (within a group or across the pool):
 * 1. Explicit --tiebreak characteristics in turn;
 * 2. Weighted Borda count (when --tie-method is cascade or borda);
 * 3. Euclidean distance to the group centroid (when --tie-method is cascade or centroid and a group is given);
 * 4. Seeded FNV-1a hash (deterministic, unbiased across provider prefixes).
 */
export function breakTie(space: Space, i: number, j: number, centroid?: Map<number, number>): { order: number; step: string } {
  for (const t of space.opts.tiebreak) {
    const d = compareValues(space.entries[i].values.get(t.key) ?? null, space.entries[j].values.get(t.key) ?? null, t.desc);
    if (d) return { order: d, step: `--tiebreak ${t.key}${t.desc ? ':desc' : ''}` };
  }
  const method = space.opts.tieMethod ?? 'cascade';
  if (method === 'cascade' || method === 'borda') {
    const b = cmpNum(space.borda[i], space.borda[j]);
    if (b) return { order: b, step: 'Borda count' };
  }
  if ((method === 'cascade' || method === 'centroid') && centroid) {
    const c = cmpNum(centroid.get(i) ?? 0, centroid.get(j) ?? 0);
    if (c) return { order: c, step: 'centroid distance' };
  }
  return { order: space.hash[i] - space.hash[j] || space.entries[i].id.localeCompare(space.entries[j].id), step: 'seeded hash' };
}

/**
 * Orders models across a list from lowest to highest on the --by characteristics (categories first,
 * then the weighted mean position). Runs of alike neighbours are put in tie-breaker order.
 */
export function orderModels(space: Space, idx: number[]): number[] {
  const cats = space.dims.filter((d) => d.c.kind === 'category');
  const sorted = [...idx].sort((a, b) => {
    for (const d of cats) if (d.code[a] !== d.code[b]) return d.code[a] - d.code[b];
    return cmpNum(space.position[a], space.position[b]) || breakTie(space, a, b).order;
  });
  const out: number[] = [];
  for (let p = 0; p < sorted.length; ) {
    let q = p + 1;
    while (q < sorted.length && alike(space, sorted[q - 1], sorted[q])) q++;
    out.push(...sorted.slice(p, q).sort((a, b) => breakTie(space, a, b).order));
    p = q;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Scoring groups of three
// ---------------------------------------------------------------------------------------------

/**
 * Spread of a group on each --by characteristic: highest minus lowest on the 0-1 scale, or for a
 * category 0 when all share it, 0.5 when two do and 1 when all differ. Under --missing penalize,
 * one unknown value sets at least 0.5 spread and two or more set 1. Under --missing skip, NaN marks
 * dimensions where fewer than two values are known.
 */
export function scoreGroup(space: Space, idx: readonly number[], spreads?: number[]): number {
  const { combine, missing } = space.opts;
  const { wmax } = space;
  let sum = 0;
  let wsum = 0;
  let worst = -1;
  for (let k = 0; k < space.dims.length; k++) {
    const d = space.dims[k];
    let s = NaN;
    let known = 0;
    if (d.c.kind === 'number') {
      let lo = Infinity;
      let hi = -Infinity;
      for (const i of idx) {
        const v = d.norm[i];
        if (Number.isNaN(v)) continue;
        known++;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (known >= 2) s = hi - lo;
    } else {
      const codes = idx.map((i) => d.code[i]).filter((c) => c >= 0);
      known = codes.length;
      if (known >= 2) s = (new Set(codes).size - 1) / (known - 1);
    }
    if (missing === 'penalize') {
      if (known < 2) s = 1;
      else if (known < idx.length) s = Math.max(s, 0.5);
    }
    if (spreads) spreads[k] = s;
    if (Number.isNaN(s)) continue;
    sum += d.weight * s;
    wsum += d.weight;
    worst = Math.max(worst, (d.weight / wmax) * s);
  }
  if (!wsum) return NaN;
  return combine === 'mean' ? sum / wsum : worst;
}

/** --differ: every pair must differ (categories: different values; numbers: more than --tolerance apart). */
function differs(space: Space, i: number, j: number): boolean {
  const { missing, tolerance } = space.opts;
  for (const d of space.differ) {
    if (d.c.kind === 'category') {
      if (d.code[i] < 0 || d.code[j] < 0) {
        if (missing === 'penalize') return false;
      } else if (d.code[i] === d.code[j]) {
        return false;
      }
    } else if (Number.isNaN(d.norm[i]) || Number.isNaN(d.norm[j])) {
      if (missing === 'penalize') return false;
    } else if (Math.abs(d.norm[i] - d.norm[j]) <= tolerance + 1e-12) {
      return false;
    }
  }
  return true;
}

function withinSpread(space: Space, spreads: number[]): boolean {
  const max = space.opts.maxSpread;
  return max === null || spreads.every((s) => Number.isNaN(s) || s <= max + 1e-12);
}

export interface Candidate {
  idx: number[];
  score: number;
  spreads: number[];
}

function knownCount(space: Space, idx: readonly number[]): number {
  let count = 0;
  for (const d of space.dims) {
    for (const i of idx) {
      if (d.c.kind === 'category' ? d.code[i] >= 0 : !Number.isNaN(d.norm[i])) count++;
    }
  }
  return count;
}

/** Per --tiebreak characteristic: the group's mean for numbers (sign flipped for :desc), its sorted values for categories. */
function groupTieKey(space: Space, idx: number[]): (number | string | null)[] {
  return space.opts.tiebreak.map((t) => {
    const vs = idx.map((i) => space.entries[i].values.get(t.key) ?? null).filter((v) => v !== null);
    if (!vs.length) return null;
    if (typeof vs[0] === 'number') return ((t.desc ? -1 : 1) * (vs as number[]).reduce((a, b) => a + b, 0)) / vs.length;
    return vs.map(String).sort().join('|');
  });
}

/** Lower score first; under --missing skip, equal scores prefer more known data; then --tiebreak / Borda / hash. */
export function compareCandidates(space: Space, a: Candidate, b: Candidate): number {
  const sd = cmpNum(a.score, b.score);
  if (sd) return sd;
  if (space.opts.missing === 'skip') {
    const kd = knownCount(space, b.idx) - knownCount(space, a.idx);
    if (kd) return kd;
  }
  if (space.opts.tiebreak.length) {
    const ka = groupTieKey(space, a.idx);
    const kb = groupTieKey(space, b.idx);
    for (let i = 0; i < ka.length; i++) {
      const desc = typeof ka[i] === 'string' || typeof kb[i] === 'string' ? space.opts.tiebreak[i].desc : false;
      const d = compareValues(ka[i], kb[i], desc);
      if (d) return d;
    }
  }
  const method = space.opts.tieMethod ?? 'cascade';
  if (method === 'cascade' || method === 'borda') {
    const mean = (idx: number[]) => idx.reduce((s, i) => s + space.borda[i], 0) / idx.length;
    const borda = cmpNum(mean(a.idx), mean(b.idx));
    if (borda) return borda;
  }
  const ta = a.idx.map((i) => space.entries[i].id).sort().join(',');
  const tb = b.idx.map((i) => space.entries[i].id).sort().join(',');
  return fnv1a(`${space.opts.tieSeed}\u0000${ta}`) - fnv1a(`${space.opts.tieSeed}\u0000${tb}`) || ta.localeCompare(tb);
}

export interface AlikeNote {
  first: string;
  second: string;
  on: string[];
  decidedBy: string;
}

export interface Group {
  /** In seat order: these become --players */
  members: Entry[];
  score: number;
  /** Per --by characteristic, in --by order */
  spreads: number[];
  /** Pairs in the group that are alike on --tie-at or more characteristics, and how their seats were decided */
  alike: AlikeNote[];
}

/**
 * Assigns the 3 models of a chosen group to seats 1, 2, 3 (--players).
 * Starts from base order (categories, then overall position). Whenever ANY 2 or 3 models in the
 * group are similar on --tie-at (default 2) or more characteristics — even if the third model sits
 * between them on mean position — their connected component has its seats decided by breakTie.
 */
export function toGroup(space: Space, c: Candidate): Group {
  const centroid = centroidDistances(space, c.idx);
  const cats = space.dims.filter((d) => d.c.kind === 'category');
  const seats = [...c.idx].sort((a, b) => {
    for (const d of cats) if (d.code[a] !== d.code[b]) return d.code[a] - d.code[b];
    return cmpNum(space.position[a], space.position[b]) || breakTie(space, a, b, centroid).order;
  });

  // Connected components of {0, 1, 2} under `alike`
  const parent = [0, 1, 2];
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (let u = 0; u < seats.length; u++) {
    for (let v = u + 1; v < seats.length; v++) {
      if (alike(space, seats[u], seats[v])) parent[find(v)] = find(u);
    }
  }
  const components = new Map<number, number[]>();
  for (let u = 0; u < seats.length; u++) {
    const r = find(u);
    if (!components.has(r)) components.set(r, []);
    components.get(r)!.push(u);
  }
  for (const slots of components.values()) {
    if (slots.length < 2) continue;
    const ordered = slots.map((s) => seats[s]).sort((a, b) => breakTie(space, a, b, centroid).order);
    slots.forEach((slot, k) => {
      seats[slot] = ordered[k];
    });
  }

  const notes: AlikeNote[] = [];
  for (let a = 0; a < seats.length; a++) {
    for (let b = a + 1; b < seats.length; b++) {
      const [i, j] = [seats[a], seats[b]];
      if (!alike(space, i, j)) continue;
      notes.push({
        first: space.entries[i].id,
        second: space.entries[j].id,
        on: similarOn(space, i, j),
        decidedBy: breakTie(space, i, j, centroid).step,
      });
    }
  }
  return { members: seats.map((i) => space.entries[i]), score: c.score, spreads: c.spreads, alike: notes };
}

export interface GroupResult {
  groups: Group[];
  /** Models that could be compared */
  poolSize: number;
  dropped: Space['dropped'];
  /** All groups of three the pool allows, n choose 3 (fewer with --with); every one is considered */
  possible: number;
}

const choose = (n: number, k: number) => (k > n ? 0 : k === 0 ? 1 : k === 1 ? n : k === 2 ? (n * (n - 1)) / 2 : (n * (n - 1) * (n - 2)) / 6);

/**
 * Evaluates a strided slice (`x = offset, offset + stride, ...`) of unanchored 3-model combinations
 * with exact branch-and-bound pruning. Used both directly (stride=1, offset=0) and across worker
 * threads, where merging every slice's top-k with `compareCandidates` is guaranteed exact.
 */
export function findGroupCandidatesSlice(space: Space, stride = 1, offset = 0): Candidate[] {
  const n = space.entries.length;
  if (n < 3) return [];
  const { opts } = space;
  const top = opts.top;
  const best: Candidate[] = [];
  const worst = () => (best.length < top ? Infinity : best[best.length - 1].score);
  const offer = (idx: number[]) => {
    const spreads = new Array<number>(space.dims.length);
    const score = scoreGroup(space, idx, spreads);
    if (Number.isNaN(score) || !withinSpread(space, spreads)) return;
    if (score > worst() + 1e-9) return;
    const c: Candidate = { idx: [...idx].sort((a, b) => a - b), score, spreads };
    let p = best.length;
    while (p > 0 && compareCandidates(space, c, best[p - 1]) < 0) p--;
    if (p >= top) return;
    best.splice(p, 0, c);
    if (best.length > top) best.pop();
  };

  // Sorting on the first numeric characteristic lets whole runs be skipped once even its spread is too big
  const lead = opts.missing === 'exclude' ? space.dims.findIndex((d) => d.c.kind === 'number') : -1;
  const order = [...Array(n).keys()];
  if (lead >= 0) order.sort((a, b) => space.dims[lead].norm[a] - space.dims[lead].norm[b]);
  const wsum = space.dims.reduce((a, d) => a + d.weight, 0);
  const { wmax } = space;
  const leadFactor = lead >= 0 ? space.dims[lead].weight / (opts.combine === 'mean' ? wsum : wmax) : 0;
  const leadNorm = lead >= 0 ? space.dims[lead].norm : null;
  // The spread of a pair never exceeds that of a group containing it
  const pairBound = (i: number, j: number): number => {
    if (opts.missing !== 'exclude') return 0;
    let sum = 0;
    let mx = 0;
    for (const d of space.dims) {
      const s = d.c.kind === 'number' ? Math.abs(d.norm[i] - d.norm[j]) : d.code[i] === d.code[j] ? 0 : 0.5;
      if (opts.maxSpread !== null && s > opts.maxSpread + 1e-12) return Infinity;
      sum += d.weight * s;
      mx = Math.max(mx, (d.weight / wmax) * s);
    }
    return opts.combine === 'mean' ? sum / wsum : mx;
  };
  const skipped = (i: number, j: number) =>
    leadNorm !== null && opts.maxSpread !== null && Math.abs(leadNorm[j] - leadNorm[i]) > opts.maxSpread + 1e-12;
  for (let x = offset; x < n; x += stride) {
    const i = order[x];
    for (let y = x + 1; y < n; y++) {
      const j = order[y];
      if (leadNorm && (leadFactor * (leadNorm[j] - leadNorm[i]) > worst() + 1e-9 || skipped(i, j))) break;
      if (!differs(space, i, j) || pairBound(i, j) > worst() + 1e-9) continue;
      for (let z = y + 1; z < n; z++) {
        const k = order[z];
        if (leadNorm && (leadFactor * (leadNorm[k] - leadNorm[i]) > worst() + 1e-9 || skipped(i, k))) break;
        if (differs(space, i, k) && differs(space, j, k)) offer([i, j, k]);
      }
    }
  }
  return best;
}

/**
 * The --top most alike groups of three, considering every combination of three models in the pool.
 * Combinations are skipped only when a lower bound proves they cannot make the list.
 */
export function findGroups(pool: Entry[], chars: Map<string, Characteristic>, opts: GroupOptions): GroupResult {
  const space = buildSpace(pool, chars, opts);
  const n = space.entries.length;
  const anchors = opts.with.map((id) => {
    const i = space.entries.findIndex((e) => e.id === id);
    if (i < 0) throw new Error(`${id} is not in the pool`);
    return i;
  });
  if (new Set(anchors).size !== anchors.length) throw new Error('--with lists the same model twice');
  if (anchors.length > 2) throw new Error('--with takes at most two models; with three, use --players');
  const result = (groups: Group[]): GroupResult => ({
    groups,
    poolSize: n,
    dropped: space.dropped,
    possible: choose(n - anchors.length, 3 - anchors.length),
  });
  if (n < 3) return result([]);

  if (!anchors.length) {
    return result(findGroupCandidatesSlice(space, 1, 0).map((c) => toGroup(space, c)));
  }

  const top = opts.top;
  const best: Candidate[] = [];
  const worst = () => (best.length < top ? Infinity : best[best.length - 1].score);
  const offer = (idx: number[]) => {
    const spreads = new Array<number>(space.dims.length);
    const score = scoreGroup(space, idx, spreads);
    if (Number.isNaN(score) || !withinSpread(space, spreads)) return;
    if (score > worst() + 1e-9) return;
    const c: Candidate = { idx: [...idx].sort((a, b) => a - b), score, spreads };
    let p = best.length;
    while (p > 0 && compareCandidates(space, c, best[p - 1]) < 0) p--;
    if (p >= top) return;
    best.splice(p, 0, c);
    if (best.length > top) best.pop();
  };

  const rest = [...Array(n).keys()].filter((i) => !anchors.includes(i));
  if (anchors.length === 2 && !differs(space, anchors[0], anchors[1])) return result([]);
  if (anchors.length === 2) {
    for (const k of rest) if (differs(space, anchors[0], k) && differs(space, anchors[1], k)) offer([anchors[0], anchors[1], k]);
  } else {
    const a = anchors[0];
    for (let x = 0; x < rest.length; x++) {
      if (!differs(space, a, rest[x])) continue;
      for (let y = x + 1; y < rest.length; y++) {
        if (differs(space, a, rest[y]) && differs(space, rest[x], rest[y])) offer([a, rest[x], rest[y]]);
      }
    }
  }
  return result(best.map((c) => toGroup(space, c)));
}

// ---------------------------------------------------------------------------------------------
// Every combination of characteristics
// ---------------------------------------------------------------------------------------------

export interface CombinationRow {
  by: Weighted[];
  result: GroupResult;
}

/** Every non-empty subset of the --by characteristics, smallest first, each with its most alike group. */
export function subsets<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let mask = 1; mask < 1 << items.length; mask++) out.push(items.filter((_, i) => mask & (1 << i)));
  return out.sort((a, b) => a.length - b.length);
}

export const MAX_COMBINATION_CHARACTERISTICS = 10;

export interface CombinationTierRow {
  by: Weighted[];
  result: TierResult;
}

export function everyCombination(pool: Entry[], chars: Map<string, Characteristic>, opts: GroupOptions): CombinationRow[] {
  if (opts.by.length > MAX_COMBINATION_CHARACTERISTICS) {
    throw new Error(`--every-combination works with up to ${MAX_COMBINATION_CHARACTERISTICS} characteristics (${2 ** MAX_COMBINATION_CHARACTERISTICS - 1} combinations)`);
  }
  return subsets(opts.by).map((by) => ({ by, result: findGroups(pool, chars, { ...opts, by }) }));
}

export function everyCombinationTiers(pool: Entry[], chars: Map<string, Characteristic>, opts: GroupOptions): CombinationTierRow[] {
  if (opts.by.length > MAX_COMBINATION_CHARACTERISTICS) {
    throw new Error(`--every-combination works with up to ${MAX_COMBINATION_CHARACTERISTICS} characteristics (${2 ** MAX_COMBINATION_CHARACTERISTICS - 1} combinations)`);
  }
  return subsets(opts.by).map((by) => ({ by, result: splitIntoTiers(pool, chars, { ...opts, by }) }));
}

// ---------------------------------------------------------------------------------------------
// Tiers: the whole pool split into separate groups
// ---------------------------------------------------------------------------------------------

export interface TierResult {
  tiers: Group[];
  leftOut: Entry[];
  poolSize: number;
  dropped: Space['dropped'];
}

/**
 * Splits the pool into separate groups of three, from the lowest models to the highest. Each tier is
 * built around the lowest model not yet placed, with the two models most alike to it. Then models are
 * swapped between tiers, and with the models left over, whenever that makes the tiers more alike in
 * total. Swaps that change nothing are not made, so tie-breaks keep the places they decided.
 */
export function splitIntoTiers(pool: Entry[], chars: Map<string, Characteristic>, opts: GroupOptions): TierResult {
  if (opts.with.length) throw new Error('--with does not work with --tiers, which places every model');
  const space = buildSpace(pool, chars, opts);
  const n = space.entries.length;
  const order = orderModels(space, [...Array(n).keys()]);
  const spreads = new Array<number>(space.dims.length);
  const scoreOf = (idx: number[]): number => {
    if (!differs(space, idx[0], idx[1]) || !differs(space, idx[0], idx[2]) || !differs(space, idx[1], idx[2])) return Infinity;
    const s = scoreGroup(space, idx, spreads);
    return Number.isNaN(s) || !withinSpread(space, spreads) ? Infinity : s;
  };

  const placed = new Uint8Array(n);
  const tiers: number[][] = [];
  const leftOut: number[] = [];
  for (const seed of order) {
    if (placed[seed]) continue;
    const rest = order.filter((i) => !placed[i] && i !== seed);
    let bestPair: Candidate | null = null;
    for (let x = 0; x < rest.length; x++) {
      for (let y = x + 1; y < rest.length; y++) {
        const idx = [seed, rest[x], rest[y]];
        const score = scoreOf(idx);
        if (score === Infinity) continue;
        const c = { idx, score, spreads: [] };
        if (!bestPair || compareCandidates(space, c, bestPair) < 0) bestPair = c;
      }
    }
    placed[seed] = 1;
    if (!bestPair) {
      leftOut.push(seed);
      continue;
    }
    for (const i of bestPair.idx) placed[i] = 1;
    tiers.push(bestPair.idx);
  }

  // Improve by swapping, until no swap helps
  const scores = tiers.map(scoreOf);
  for (let pass = 0, improved = true; improved && pass < 100; pass++) {
    improved = false;
    for (let a = 0; a < tiers.length; a++) {
      for (let b = a + 1; b < tiers.length; b++) {
        for (let p = 0; p < 3; p++) {
          for (let q = 0; q < 3; q++) {
            const ta = [...tiers[a]];
            const tb = [...tiers[b]];
            [ta[p], tb[q]] = [tb[q], ta[p]];
            const sa = scoreOf(ta);
            const sb = scoreOf(tb);
            if (sa + sb < scores[a] + scores[b] - 1e-9) {
              tiers[a] = ta;
              tiers[b] = tb;
              scores[a] = sa;
              scores[b] = sb;
              improved = true;
            }
          }
        }
      }
      for (let p = 0; p < 3; p++) {
        for (let o = 0; o < leftOut.length; o++) {
          const ta = [...tiers[a]];
          [ta[p], leftOut[o]] = [leftOut[o], ta[p]];
          const sa = scoreOf(ta);
          if (sa < scores[a] - 1e-9) {
            tiers[a] = ta;
            scores[a] = sa;
            improved = true;
          } else {
            [ta[p], leftOut[o]] = [leftOut[o], ta[p]];
          }
        }
      }
    }
  }

  const mean = (idx: number[]) => idx.reduce((s, i) => s + space.position[i], 0) / idx.length;
  const groups = tiers
    .map((idx, t) => {
      const sp = new Array<number>(space.dims.length);
      scoreGroup(space, idx, sp);
      return { idx, score: scores[t], spreads: sp };
    })
    .sort((a, b) => cmpNum(mean(a.idx), mean(b.idx)) || compareCandidates(space, a, b))
    .map((c) => toGroup(space, c));
  return { tiers: groups, leftOut: orderModels(space, leftOut).map((i) => space.entries[i]), poolSize: n, dropped: space.dropped };
}
