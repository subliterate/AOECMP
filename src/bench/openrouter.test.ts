import { describe, expect, it, vi } from 'vitest';
import { createDefaultConfig } from '../data/presets';
import { createWorld } from '../engine/mapGen';
import { parseOrders } from '../engine/orders';
import { baselinePolicy } from './baselinePolicy';
import { Budget } from './budget';
import { buildObservation, Observation } from './observation';
import { CallRecord, fetchModels, ModelInfo, OpenRouterModel, openRouterPolicy } from './openrouter';
import { pickComparableOpenRouterTrio, previewProfileForOpenRouter, toCatalogSnapshot } from './openrouterCatalog';
import { Link, remoteSpending, runPool, serveSpending } from './matchProcess';
import { ORDERS_SCHEMA } from './prompt';
import { MatchAborted, runMatch } from './runMatch';

vi.setConfig({ testTimeout: 30_000 });

const KEY = 'sk-or-test-secret';
const MODEL: ModelInfo = { id: 'lab/model', promptPrice: 1e-6, completionPrice: 5e-6, reasons: true, efforts: null };

function observation(): Observation {
  const config = createDefaultConfig();
  config.slots[0].control = 'orders';
  return buildObservation(createWorld(config), 0);
}
/** A reply as strict mode forces it: every field present. */
function fullOrders(obs: Observation): string {
  const army = Object.fromEntries(Object.keys((ORDERS_SCHEMA.properties.army as { properties: object }).properties).map((u) => [u, 0]));
  const orders = baselinePolicy(obs);
  return JSON.stringify({ ...orders, army: { ...army, ...orders.army } });
}
const ok = (content: string | null, extra: object = {}, finish_reason = 'stop') =>
  new Response(
    JSON.stringify({
      model: 'lab/model-v1',
      provider: 'Lab',
      choices: [{ message: { content }, finish_reason }],
      usage: { prompt_tokens: 3000, completion_tokens: 200, completion_tokens_details: { reasoning_tokens: 50 }, cost: 0.004 },
      ...extra,
    })
  );
const err = (code: number, headers: Record<string, string> = {}, status = code) =>
  new Response(JSON.stringify({ error: { code, message: 'nope' } }), { status, headers });

function setup(replies: (() => Response | Promise<Response>)[], capUsd = 10) {
  const sent: { url: string; init: RequestInit }[] = [];
  const slept: number[] = [];
  const calls: CallRecord[] = [];
  const budget = new Budget(capUsd);
  const policy = openRouterPolicy({
    apiKey: KEY,
    model: MODEL,
    effort: 'low',
    maxTokens: 2000,
    budget,
    calls,
    sleep: async (ms) => void slept.push(ms),
    fetchImpl: async (url, init) => {
      sent.push({ url, init: init! });
      return replies[Math.min(sent.length, replies.length) - 1]();
    },
  });
  return { policy, sent, slept, calls, budget };
}

describe('OpenRouter player', () => {
  it('sends a capped, strict-schema request and records the real cost', async () => {
    const obs = observation();
    const t = setup([() => ok(fullOrders(obs))]);
    const reply = await t.policy(obs);
    const body = JSON.parse(t.sent[0].init.body as string);
    expect(body).toMatchObject({
      model: 'lab/model',
      max_tokens: 2000,
      reasoning: { effort: 'low', exclude: false },
      response_format: { type: 'json_schema', json_schema: { strict: true } },
      provider: { require_parameters: true },
    });
    expect(body.provider.max_price.completion).toBeCloseTo(7.5);
    expect(reply).toMatchObject({ inputTokens: 3000, outputTokens: 200, costUsd: 0.004 });
    expect(t.budget.spentUsd).toBeCloseTo(0.004);
    expect(t.calls[0]).toMatchObject({
      provider: 'Lab',
      servedModel: 'lab/model-v1',
      reasoningTokens: 50,
      attempt: 1,
      retried: false,
      observation: obs,
      problem: null,
    });
    expect(JSON.stringify(t.calls)).not.toContain(KEY);
  });

  it('captures full Chain-of-Thought across reasoning, reasoning_details blocks, and token-limit cutoffs', async () => {
    const obs = observation();
    const t = setup([
      // 1. Standard reasoning string + structured summary/text/encrypted blocks
      () =>
        new Response(
          JSON.stringify({
            model: 'lab/model-v1',
            provider: 'Lab',
            choices: [
              {
                message: {
                  content: fullOrders(obs),
                  reasoning: 'Step 1: Check food and wood. Step 2: Queue barracks before advancing to Feudal Age.',
                  reasoning_details: [
                    { type: 'reasoning.summary', summary: 'Prioritizing barracks for Feudal transition.' },
                    {
                      type: 'reasoning.text',
                      text: 'Step 1: Check food and wood. Step 2: Queue barracks before advancing to Feudal Age.',
                    },
                    { type: 'reasoning.encrypted', data: 'ENCRYPTED_PROVIDER_BLOB_123456', format: 'openai-responses-v1' },
                  ],
                },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 2800, completion_tokens: 450, completion_tokens_details: { reasoning_tokens: 310 }, cost: 0.005 },
          })
        ),
      // 2. Cut-off reply (finish_reason = length, empty content) still preserves full CoT trace
      () =>
        new Response(
          JSON.stringify({
            model: 'lab/model-v1',
            provider: 'Lab',
            choices: [
              {
                message: {
                  content: '',
                  reasoning: 'Deliberating between archer rush and fast castle... still calculating villager gather ratios at token limit',
                },
                finish_reason: 'length',
              },
            ],
            usage: { prompt_tokens: 2900, completion_tokens: 2000, completion_tokens_details: { reasoning_tokens: 2000 }, cost: 0.012 },
          })
        ),
    ]);

    await t.policy(obs, { tick: 20 });
    expect(t.calls[0].askedTick).toBe(20);
    expect(t.calls[0].reasoning).toContain('Prioritizing barracks for Feudal transition.');
    expect(t.calls[0].reasoning).toContain('Step 1: Check food and wood.');
    expect(t.calls[0].reasoningBlocks).toEqual([
      { type: 'summary', text: 'Prioritizing barracks for Feudal transition.' },
      { type: 'text', text: 'Step 1: Check food and wood. Step 2: Queue barracks before advancing to Feudal Age.' },
      { type: 'encrypted', chars: 30, format: 'openai-responses-v1' },
    ]);

    await t.policy(obs, { tick: 320 });
    expect(t.calls[1].askedTick).toBe(320);
    expect(t.calls[1].problem).toContain('used all 2000 tokens before answering');
    expect(t.calls[1].reasoning).toContain('still calculating villager gather ratios at token limit');
  });

  it('offers a schema whose complete reply passes validation untouched', () => {
    const config = createDefaultConfig();
    config.slots[0].control = 'orders';
    const text = fullOrders(observation());
    expect(Object.keys(JSON.parse(text)).sort()).toEqual([...ORDERS_SCHEMA.required].sort());
    expect(parseOrders(text, createWorld(config), 0).rejected).toEqual([]);
  });

  it('refuses a call that could overrun the cap, before sending it', async () => {
    const t = setup([() => ok('{}')], 0.01);
    await expect(t.policy(observation())).rejects.toThrow('Spending cap reached');
    expect(t.sent).toHaveLength(0);
  });

  it('retries temporary failures, also when reported inside a 200, and obeys Retry-After', async () => {
    const t = setup([() => err(429, { 'Retry-After': '7' }), () => err(502, {}, 200), () => ok('{}')]);
    expect((await t.policy(observation())).orders).toBe('{}');
    expect(t.slept).toEqual([7000, 4000]);
    expect(t.calls).toHaveLength(3);
    expect(t.calls.map((c) => ({ attempt: c.attempt, retried: c.retried }))).toEqual([
      { attempt: 1, retried: true },
      { attempt: 2, retried: true },
      { attempt: 3, retried: false },
    ]);
  });

  it('stops at once on a key or credit problem', async () => {
    for (const code of [401, 402]) {
      const t = setup([() => err(code)]);
      await expect(t.policy(observation())).rejects.toThrow(`HTTP ${code}`);
      expect(t.sent).toHaveLength(1);
      expect(t.budget.spentUsd).toBe(0);
    }
  });

  it('counts an answer lost to the token limit or a timeout against the model', async () => {
    const cut = setup([() => ok(null, {}, 'length')]);
    expect((await cut.policy(observation())).orders).toBe('');
    expect(cut.calls[0].problem).toContain('used all 2000 tokens');

    const late = setup([() => Promise.reject(new DOMException('late', 'TimeoutError'))]);
    expect((await late.policy(observation())).orders).toBe('');
    expect(late.budget.spentUsd).toBeGreaterThan(0);
  });

  it('charges the worst case when no cost is reported', async () => {
    const t = setup([() => ok('{}', { usage: undefined })]);
    expect((await t.policy(observation())).costUsd).toBeGreaterThan(0.01);
  });

  it('plays inside a match, then ends it without a winner when the cap is hit', async () => {
    const t = setup([() => ok('{"villagers":12}')], 0.06);
    const run = runMatch(createDefaultConfig(), [t.policy, null, null], { maxSec: 600, decisionEverySec: 10 });
    const error = await run.then(() => null, (e) => e);
    expect(error).toBeInstanceOf(MatchAborted);
    expect(error.world.orderLog.length).toBeGreaterThan(0);
    expect(error.world.victory).toBeNull();
    expect(t.budget.spentUsd).toBeLessThanOrEqual(0.06);
  });
});

describe('Model list', () => {
  const list = async () =>
    new Response(
      JSON.stringify({
        data: [
          { id: 'lab/fast-1', pricing: { prompt: '0.000001', completion: '0.000002' }, supported_parameters: ['structured_outputs', 'reasoning'], reasoning: { supported_efforts: ['high'] } },
          { id: 'lab/router', pricing: { prompt: '-1', completion: '-1' }, supported_parameters: ['structured_outputs'] },
        ],
      })
    );
  it('rejects unknown models, unpriced models and unsupported efforts up front', async () => {
    await expect(fetchModels(['lab/fast-2'], 'low', list)).rejects.toThrow('Similar: lab/fast-1');
    await expect(fetchModels(['lab/router'], 'low', list)).rejects.toThrow('no fixed price');
    await expect(fetchModels(['lab/fast-1'], 'low', list)).rejects.toThrow('It supports: high');
    expect((await fetchModels(['lab/fast-1'], 'high', list)).get('lab/fast-1')!.promptPrice).toBe(1e-6);
  });
});

describe('Shared spending cap', () => {
  const state = async (p: Promise<void>) => {
    let s = 'waiting';
    p.then(() => (s = 'held'), () => (s = 'refused'));
    await new Promise((r) => setTimeout(r));
    return s;
  };

  it('makes a call wait while others could still use up the cap, then admits or refuses it', async () => {
    const budget = new Budget(1);
    await budget.hold(0.8);
    const second = budget.hold(0.8);
    expect(await state(second)).toBe('waiting');
    budget.settle(0.8, 0.1);
    expect(await state(second)).toBe('held');
    const third = budget.hold(0.5);
    budget.settle(0.8, 0.7);
    expect(await state(third)).toBe('refused');
    expect(budget.spentUsd).toBeCloseTo(0.8);
  });

  /** Two ends of a process link, delivering asynchronously and as copies, like the real one */
  function linkPair(): [Link, Link] {
    const ends: ((m: never) => void)[][] = [[], []];
    const end = (mine: number): Link => ({
      send: (m) => void setTimeout(() => ends[1 - mine].forEach((f) => f(structuredClone(m) as never))),
      onMessage: (f) => void ends[mine].push(f),
    });
    return [end(0), end(1)];
  }

  it('holds across match processes, and counts a crashed one at its worst case', async () => {
    const budget = new Budget(1);
    const workers = [0, 1].map(() => {
      const [parent, child] = linkPair();
      return { close: serveSpending(parent, budget), spending: remoteSpending(child) };
    });
    let active = 0;
    let refused = 0;
    await Promise.all(
      Array.from({ length: 40 }, async (_, i) => {
        const { spending } = workers[i % 2];
        try {
          await spending.hold(0.3);
        } catch (e) {
          expect((e as Error).message).toContain('Spending cap reached');
          refused++;
          return;
        }
        active++;
        expect(budget.spentUsd + active * 0.05).toBeLessThanOrEqual(1);
        await new Promise((r) => setTimeout(r, 2));
        active--;
        spending.settle(0.3, 0.05);
      })
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(refused).toBeGreaterThan(0);
    expect(budget.spentUsd).toBeLessThanOrEqual(1);
    expect(budget.spentUsd).toBeGreaterThan(0.7);

    const other = new Budget(1);
    const [parent, child] = linkPair();
    const close = serveSpending(parent, other);
    await remoteSpending(child).hold(0.4);
    close();
    expect(other.spentUsd).toBeCloseTo(0.4);
  });

  it('runs a limited number at once, and after a failure finishes those but starts no more', async () => {
    let active = 0;
    let most = 0;
    const finished: number[] = [];
    await runPool([0, 1, 2, 3, 4, 5], 2, async (n) => {
      most = Math.max(most, ++active);
      await new Promise((r) => setTimeout(r, n === 3 ? 20 : 5));
      active--;
      finished.push(n);
      return n !== 2;
    });
    expect(most).toBe(2);
    expect(finished).toEqual([0, 1, 2, 3]);
  });
});

describe('Browser OpenRouter catalog snapshot and trio matcher', () => {
  it('groups playable multi-lab OpenRouter models, flags variants, and auto-matches 3 labs', () => {
    const raw: OpenRouterModel[] = [
      {
        id: 'deepseek/deepseek-v4.1-flash-1214',
        name: 'DeepSeek V4.1 Flash',
        is_open_weight: true,
        context_length: 128_000,
        pricing: { prompt: '0.0000005', completion: '0.000002' },
        supported_parameters: ['structured_outputs', 'reasoning'],
        reasoning: { supported_efforts: ['low', 'high'] },
        benchmarks: { artificial_analysis: { intelligence_index: 40, coding_agent_index: 38 } },
      },
      {
        id: 'deepseek/deepseek-v4.1-flash-1214:batch',
        name: 'DeepSeek V4.1 Flash (batch)',
        is_open_weight: true,
        context_length: 128_000,
        pricing: { prompt: '0.00000025', completion: '0.000001' },
        supported_parameters: ['structured_outputs', 'reasoning'],
        reasoning: { supported_efforts: ['low', 'high'] },
        benchmarks: { artificial_analysis: { intelligence_index: 40 } },
      },
      {
        id: 'qwen/qwen4-35b-a3b',
        name: 'Qwen4 35B A3B',
        is_open_weight: true,
        context_length: 256_000,
        pricing: { prompt: '0.0000006', completion: '0.0000022' },
        supported_parameters: ['structured_outputs', 'reasoning'],
        benchmarks: { artificial_analysis: { intelligence_index: 39 } },
      },
      {
        id: 'mistralai/mistral-5-flash',
        name: 'Mistral 5 Flash',
        is_open_weight: true,
        context_length: 128_000,
        pricing: { prompt: '0.00000055', completion: '0.0000021' },
        supported_parameters: ['structured_outputs'],
        benchmarks: { artificial_analysis: { intelligence_index: 37 } },
      },
      {
        id: 'openrouter/auto',
        name: 'OpenRouter Auto',
        pricing: { prompt: '-1', completion: '-1' },
        supported_parameters: ['structured_outputs'],
        architecture: { tokenizer: 'Router' },
      },
    ];

    const snap = toCatalogSnapshot(raw);
    expect(snap.totalCount).toBe(4); // excludes openrouter/auto router
    expect(snap.basePlayableCount).toBe(3); // excludes :batch variant
    expect(snap.labs.map((l) => l.lab).sort()).toEqual(['deepseek', 'mistralai', 'qwen']);

    const trio = pickComparableOpenRouterTrio(snap, 'balanced');
    expect(trio).not.toBeNull();
    expect(new Set(trio!.map((id) => id.split('/')[0])).size).toBe(3);

    const profile = previewProfileForOpenRouter(snap.entries[0]);
    expect(profile.macroIQ).toBeGreaterThanOrEqual(55);
    expect(profile.baseEapm).toBeGreaterThan(100);
  });
});
