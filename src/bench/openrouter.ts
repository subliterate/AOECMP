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

export interface CallRecord {
  playerId: number;
  gameSec: number;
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
  content: string;
  /** Why there was no usable reply, if so */
  problem: string | null;
}

/** Holds back the worst-case cost of each call before it is sent, so the cap is never overrun. */
export class Budget {
  spentUsd = 0;
  private heldUsd = 0;

  constructor(readonly capUsd: number) {}

  hold(worstUsd: number): void {
    if (this.spentUsd + this.heldUsd + worstUsd > this.capUsd) {
      throw new Error(
        `Spending cap reached: $${this.spentUsd.toFixed(4)} of $${this.capUsd.toFixed(2)} spent, and the next call could cost up to $${worstUsd.toFixed(4)}`
      );
    }
    this.heldUsd += worstUsd;
  }

  settle(worstUsd: number, actualUsd: number): void {
    this.heldUsd -= worstUsd;
    this.spentUsd += actualUsd;
  }
}

function num(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
}

export async function fetchModels(ids: string[], effort: string, fetchImpl: FetchLike = fetch): Promise<Map<string, ModelInfo>> {
  const res = await fetchImpl(`${API}/models`);
  if (!res.ok) throw new Error(`Could not load the OpenRouter model list (HTTP ${res.status})`);
  const { data } = await res.json();
  const out = new Map<string, ModelInfo>();
  for (const id of new Set(ids)) {
    const m = data.find((x: { id: string }) => x.id === id);
    if (!m) {
      // Rank by how many leading characters match, needing at least the first word of the model name
      const family = id.split('/').pop()!.split(/[-.:]/)[0];
      const shared = (x: string) => {
        let n = 0;
        while (n < x.length && x[n] === id[n]) n++;
        return n;
      };
      const similar = data
        .map((x: { id: string }) => x.id)
        .filter((x: string) => family && x.includes(family))
        .sort((x: string, y: string) => shared(y) - shared(x))
        .slice(0, 8);
      throw new Error(`OpenRouter has no model "${id}".${similar.length ? ` Similar: ${similar.join(', ')}` : ''}`);
    }
    const params: string[] = m.supported_parameters ?? [];
    if (!params.includes('structured_outputs')) throw new Error(`${id} does not support structured outputs, which the benchmark needs`);
    const promptPrice = num(m.pricing?.prompt);
    const completionPrice = num(m.pricing?.completion);
    if (promptPrice === null || completionPrice === null) throw new Error(`${id} has no fixed price, so spending cannot be capped`);
    const reasons = params.includes('reasoning');
    const efforts: string[] | null = m.reasoning?.supported_efforts ?? null;
    if (reasons && efforts && !efforts.includes(effort)) {
      throw new Error(`${id} does not support reasoning effort "${effort}". It supports: ${efforts.join(', ')}`);
    }
    out.set(id, { id, promptPrice, completionPrice, reasons, efforts });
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
  budget: Budget;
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

  return async (obs: Observation): Promise<PolicyReply> => {
    const prompt = userPrompt(obs);
    const body = JSON.stringify({
      model: model.id,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: prompt },
      ],
      max_tokens: maxTokens,
      ...(model.reasons ? { reasoning: { effort } } : {}),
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
      budget.hold(worst);
      const record: CallRecord = {
        playerId: obs.you.playerId,
        gameSec: obs.timeSec,
        model: model.id,
        servedModel: null,
        provider: null,
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        costUsd: 0,
        finishReason: null,
        content: '',
        problem: null,
      };
      const finish = (costUsd: number): PolicyReply => {
        record.costUsd = costUsd;
        budget.settle(worst, costUsd);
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
      finish(billed);
      const retryable = [408, 429, 500, 502, 503, 504].includes(code) && res!.headers.get('X-Should-Retry') !== 'false';
      if (!retryable || attempt >= MAX_ATTEMPTS) throw new Error(`${model.id}: ${record.problem}`);
      const retryAfter = num(res!.headers.get('Retry-After') ?? undefined);
      await sleep(retryAfter !== null ? Math.min(retryAfter, 60) * 1000 : 1000 * 2 ** attempt);
    }
  };
}
