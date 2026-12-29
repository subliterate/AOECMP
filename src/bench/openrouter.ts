import { Spending } from './budget';
import { Observation } from './observation';
import { ORDERS_SCHEMA, SYSTEM_PROMPT, userPrompt } from './prompt';
import { Policy, PolicyReply } from './runMatch';

const API = 'https://openrouter.ai/api/v1';
const MAX_ATTEMPTS = 4;
/** Room for OpenRouter to route to a dearer host of the same model; anything above is refused */
const PRICE_MARGIN = 1.5;

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface ModelInfo {
  id: string;
  /** USD per token */
  promptPrice: number;
  completionPrice: number;
  reasons: boolean;
  efforts: string[] | null;
}

export type ReasoningBlock =
  | { type: 'text'; text: string; format?: string }
  | { type: 'summary'; text: string; format?: string }
  | { type: 'encrypted'; chars: number; format?: string };

export interface CallRecord {
  playerId: number;
  /** Exact simulation tick when the observation (question) was taken */
  askedTick?: number;
  gameSec: number;
  /** 1-based HTTP attempt number for this decision turn */
  attempt?: number;
  /** True when this attempt failed temporarily and was immediately retried */
  retried?: boolean;
  model: string;
  servedModel: string | null;
  /** Host that ran the model */
  provider: string | null;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
  finishReason: string | null;
  /** Verbatim game-state observation sent to the model as the user prompt */
  observation?: Observation;
  /** Full readable Chain-of-Thought / reasoning trace returned by the model */
  reasoning?: string;
  /** Structured reasoning blocks from OpenRouter's reasoning_details when provided */
  reasoningBlocks?: ReasoningBlock[];
  content: string;
  /** Why there was no usable reply, if so */
  problem: string | null;
}

/**
 * Normalizes Chain-of-Thought across OpenRouter providers (`message.reasoning`, `reasoning_content`,
 * structured `reasoning_details` text/summary/encrypted blocks, and fallback `<think>` tags).
 */
export function extractReasoning(
  message: unknown,
  rawContent = ''
): { reasoning: string; reasoningBlocks: ReasoningBlock[] } {
  const msg = (typeof message === 'object' && message !== null ? message : {}) as Record<string, unknown>;
  const blocks: ReasoningBlock[] = [];

  if (Array.isArray(msg.reasoning_details)) {
    for (const raw of msg.reasoning_details) {
      if (typeof raw !== 'object' || raw === null) continue;
      const item = raw as Record<string, unknown>;
      const format = typeof item.format === 'string' && item.format ? item.format : undefined;
      if (item.type === 'reasoning.encrypted') {
        const chars = typeof item.data === 'string' ? item.data.length : 0;
        blocks.push({ type: 'encrypted', chars, ...(format ? { format } : {}) });
      } else if (item.type === 'reasoning.summary' || (typeof item.summary === 'string' && typeof item.text !== 'string')) {
        if (typeof item.summary === 'string' && item.summary.length > 0) {
          blocks.push({ type: 'summary', text: item.summary, ...(format ? { format } : {}) });
        }
      } else if (typeof item.text === 'string' && item.text.length > 0) {
        blocks.push({ type: 'text', text: item.text, ...(format ? { format } : {}) });
      }
    }
  }

  const direct =
    typeof msg.reasoning === 'string' && msg.reasoning.length > 0
      ? msg.reasoning
      : typeof msg.reasoning_content === 'string' && msg.reasoning_content.length > 0
        ? msg.reasoning_content
        : '';

  const readable = blocks.filter((b): b is Extract<ReasoningBlock, { text: string }> => b.type !== 'encrypted');
  const joinedBlocks = readable.map((b) => b.text).join('\n\n');

  let reasoning = '';
  if (direct && joinedBlocks) {
    if (joinedBlocks.includes(direct.trim())) {
      reasoning = joinedBlocks;
    } else if (direct.includes(joinedBlocks.trim())) {
      reasoning = direct;
    } else {
      const extra = readable.map((b) => b.text).filter((t) => !direct.includes(t.trim()));
      reasoning = extra.length > 0 ? [direct, ...extra].join('\n\n') : direct;
    }
  } else if (direct) {
    reasoning = direct;
  } else if (joinedBlocks) {
    reasoning = joinedBlocks;
  } else if (rawContent.includes('<think>')) {
    const matches = [...rawContent.matchAll(/<think>([\s\S]*?)<\/think>/gi)]
      .map((m) => m[1].trim())
      .filter(Boolean);
    if (matches.length > 0) reasoning = matches.join('\n\n');
  }

  return { reasoning, reasoningBlocks: blocks };
}

function num(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
}

/** One entry of OpenRouter's public model list, as far as the benchmark reads it. */
export interface OpenRouterModel {
  id: string;
  name?: string;
  description?: string | null;
  canonical_slug?: string;
  hugging_face_id?: string | null;
  is_open_weight?: boolean | null;
  /** Unix seconds when the model was added */
  created?: number | null;
  context_length?: number | null;
  architecture?: { input_modalities?: string[] | null; output_modalities?: string[] | null; tokenizer?: string | null } | null;
  /** USD per token, as text; -1 for routers that bill at the routed model's rate */
  pricing?: { prompt?: string | number | null; completion?: string | number | null } | null;
  top_provider?: { context_length?: number | null; max_completion_tokens?: number | null; is_moderated?: boolean | null } | null;
  supported_parameters?: string[] | null;
  knowledge_cutoff?: string | null;
  alias_target?: { slug?: string } | null;
  benchmarks?: {
    artificial_analysis?: Record<string, number | null> | null;
    design_arena?: { arena?: string; category?: string; elo?: number | null; rank?: number | null; win_rate?: number | null }[] | null;
  } | null;
  reasoning?: { mandatory?: boolean; supported_efforts?: string[] | null } | null;
}

/** The whole public model list. Needs no API key. */
export async function fetchModelList(fetchImpl: FetchLike = fetch): Promise<OpenRouterModel[]> {
  const res = await fetchImpl(`${API}/models`);
  if (!res.ok) throw new Error(`Could not load the OpenRouter model list (HTTP ${res.status})`);
  const { data } = await res.json();
  if (!Array.isArray(data)) throw new Error('The OpenRouter model list was not in the expected format');
  return data;
}

export function modelPrices(m: OpenRouterModel): { promptPrice: number | null; completionPrice: number | null } {
  return { promptPrice: num(m.pricing?.prompt), completionPrice: num(m.pricing?.completion) };
}

/** Why the benchmark could not play this model at this reasoning effort, or null if it can. */
export function playabilityProblem(m: OpenRouterModel, effort: string): string | null {
  const params: string[] = m.supported_parameters ?? [];
  if (!params.includes('structured_outputs')) return 'does not support structured outputs, which the benchmark needs';
  const { promptPrice, completionPrice } = modelPrices(m);
  if (promptPrice === null || completionPrice === null) return 'has no fixed price, so spending cannot be capped';
  const efforts = m.reasoning?.supported_efforts ?? null;
  if (params.includes('reasoning') && efforts && !efforts.includes(effort)) {
    return `does not support reasoning effort "${effort}". It supports: ${efforts.join(', ')}`;
  }
  return null;
}

export async function fetchModels(ids: string[], effort: string, fetchImpl: FetchLike = fetch): Promise<Map<string, ModelInfo>> {
  return checkModels(await fetchModelList(fetchImpl), ids, effort);
}

/** Looks up the given ids in a model list, failing with a helpful message if one cannot be played. */
export function checkModels(data: OpenRouterModel[], ids: string[], effort: string): Map<string, ModelInfo> {
  const out = new Map<string, ModelInfo>();
  for (const id of new Set(ids)) {
    const m = data.find((x) => x.id === id);
    if (!m) {
      // Rank by how many leading characters match, needing at least the first word of the model name
      const family = id.split('/').pop()!.split(/[-.:]/)[0];
      const shared = (x: string) => {
        let n = 0;
        while (n < x.length && x[n] === id[n]) n++;
        return n;
      };
      const similar = data
        .map((x) => x.id)
        .filter((x: string) => family && x.includes(family))
        .sort((x: string, y: string) => shared(y) - shared(x))
        .slice(0, 8);
      throw new Error(`OpenRouter has no model "${id}".${similar.length ? ` Similar: ${similar.join(', ')}` : ''}`);
    }
    const problem = playabilityProblem(m, effort);
    if (problem) throw new Error(`${id} ${problem}`);
    const { promptPrice, completionPrice } = modelPrices(m);
    const reasons = (m.supported_parameters ?? []).includes('reasoning');
    const efforts: string[] | null = m.reasoning?.supported_efforts ?? null;
    out.set(id, { id, promptPrice: promptPrice!, completionPrice: completionPrice!, reasons, efforts });
  }
  return out;
}

/** What the key itself may still spend, or null when it has no limit of its own. */
export async function fetchKeyLimit(apiKey: string, fetchImpl: FetchLike = fetch): Promise<number | null> {
  const res = await fetchImpl(`${API}/key`, { headers: { Authorization: `Bearer ${apiKey}` } });
  if (res.status === 401) throw new Error('OpenRouter rejected the API key');
  if (!res.ok) throw new Error(`Could not check the API key (HTTP ${res.status})`);
  return (await res.json()).data?.limit_remaining ?? null;
}

export interface OpenRouterOptions {
  apiKey: string;
  model: ModelInfo;
  effort: string;
  /** Output limit per reply, including reasoning */
  maxTokens: number;
  budget: Spending;
  calls: CallRecord[];
  timeoutMs?: number;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
}

/** Highest possible cost of one call. Two characters per token is well above real token counts. */
export function worstCaseUsd(model: ModelInfo, promptChars: number, maxTokens: number): number {
  return ((promptChars / 2) * model.promptPrice + maxTokens * model.completionPrice) * PRICE_MARGIN;
}

/**
 * A player backed by a real model. A bad answer (cut off, refused, too slow) counts against the model
 * and leaves its standing orders in place. A service failure ends the match, since continuing without
 * one player's turns would not be a fair result.
 */
export function openRouterPolicy(opts: OpenRouterOptions): Policy {
  const { apiKey, model, effort, maxTokens, budget, calls } = opts;
  const { timeoutMs = 120_000, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = opts;

  return async (obs: Observation, meta?: { tick: number }): Promise<PolicyReply> => {
    const prompt = userPrompt(obs);
    const body = JSON.stringify({
      model: model.id,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: prompt },
      ],
      max_tokens: maxTokens,
      ...(model.reasons ? { reasoning: { effort, exclude: false } } : {}),
      response_format: { type: 'json_schema', json_schema: { name: 'orders', strict: true, schema: ORDERS_SCHEMA } },
      provider: {
        require_parameters: true,
        max_price: {
          prompt: model.promptPrice * PRICE_MARGIN * 1e6,
          completion: model.completionPrice * PRICE_MARGIN * 1e6,
        },
      },
    });
    const worst = worstCaseUsd(model, SYSTEM_PROMPT.length + prompt.length + JSON.stringify(ORDERS_SCHEMA).length, maxTokens);

    for (let attempt = 1; ; attempt++) {
      await budget.hold(worst, model.id);
      const record: CallRecord = {
        playerId: obs.you.playerId,
        ...(meta?.tick !== undefined ? { askedTick: meta.tick } : {}),
        gameSec: obs.timeSec,
        attempt,
        retried: false,
        model: model.id,
        servedModel: null,
        provider: null,
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        costUsd: 0,
        finishReason: null,
        observation: obs,
        reasoning: '',
        reasoningBlocks: [],
        content: '',
        problem: null,
      };
      const finish = (costUsd: number): PolicyReply => {
        record.costUsd = costUsd;
        budget.settle(worst, costUsd, model.id);
        calls.push(record);
        const { latencyMs, inputTokens, outputTokens } = record;
        return { orders: record.content, latencyMs, inputTokens, outputTokens, costUsd };
      };

      const started = performance.now();
      let res: Response | null = null;
      let text = '';
      let failure = '';
      try {
        res = await fetchImpl(`${API}/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
        text = await res.text();
      } catch (e) {
        failure = e instanceof Error ? e.name : 'unknown error';
      }
      record.latencyMs = Math.round(performance.now() - started);

      if (failure) {
        // The model may have run and been billed, so count the worst case
        if (failure === 'TimeoutError') {
          record.problem = `no reply within ${timeoutMs / 1000}s`;
          return finish(worst);
        }
        record.problem = `connection failed (${failure})`;
        record.retried = attempt < MAX_ATTEMPTS;
        finish(worst);
        if (attempt >= MAX_ATTEMPTS) throw new Error(`${model.id}: ${record.problem}`);
        await sleep(1000 * 2 ** attempt);
        continue;
      }

      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {
        // Handled below as a service failure
      }
      const choice = json?.choices?.[0];
      const usage = json?.usage;
      record.servedModel = json?.model ?? null;
      record.provider = json?.provider ?? null;
      record.inputTokens = num(usage?.prompt_tokens) ?? 0;
      record.outputTokens = num(usage?.completion_tokens) ?? 0;
      record.reasoningTokens = num(usage?.completion_tokens_details?.reasoning_tokens) ?? 0;
      record.finishReason = choice?.finish_reason ?? null;

      if (choice?.message) {
        const rawContent = typeof choice.message.content === 'string' ? choice.message.content : '';
        const extracted = extractReasoning(choice.message, rawContent);
        record.reasoning = extracted.reasoning;
        record.reasoningBlocks = extracted.reasoningBlocks;
      }

      const error = json?.error ?? choice?.error;
      if (res!.ok && choice && !error) {
        record.content = typeof choice.message?.content === 'string' ? choice.message.content : '';
        if (!record.content) {
          record.problem =
            record.finishReason === 'length' ? `used all ${maxTokens} tokens before answering` : 'empty reply';
        } else if (record.finishReason === 'length') {
          record.problem = `cut off at ${maxTokens} tokens`;
        }
        return finish(num(usage?.cost) ?? worst);
      }

      const code = num(error?.code) ?? res!.status;
      const type = error?.metadata?.error_type;
      record.problem = `HTTP ${code}: ${String(error?.message ?? 'unreadable response').slice(0, 300)}`;
      // An error inside a successful response may follow billed work; a refused request does not
      const billed = num(usage?.cost) ?? (res!.ok ? worst : 0);
      if (type === 'refusal' || type === 'content_policy_violation') return finish(billed);
      const retryable = [408, 429, 500, 502, 503, 504].includes(code) && res!.headers.get('X-Should-Retry') !== 'false';
      record.retried = retryable && attempt < MAX_ATTEMPTS;
      finish(billed);
      if (!retryable || attempt >= MAX_ATTEMPTS) throw new Error(`${model.id}: ${record.problem}`);
      const retryAfter = num(res!.headers.get('Retry-After') ?? undefined);
      await sleep(retryAfter !== null ? Math.min(retryAfter, 60) * 1000 : 1000 * 2 ** attempt);
    }
  };
}
