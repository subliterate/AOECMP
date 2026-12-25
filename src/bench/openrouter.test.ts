import { describe, expect, it, vi } from 'vitest';
import { createDefaultConfig } from '../data/presets';
import { createWorld } from '../engine/mapGen';
import { parseOrders } from '../engine/orders';
import { baselinePolicy } from './baselinePolicy';
import { buildObservation, Observation } from './observation';
import { Budget, CallRecord, fetchModels, ModelInfo, openRouterPolicy } from './openrouter';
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
      reasoning: { effort: 'low' },
      response_format: { type: 'json_schema', json_schema: { strict: true } },
      provider: { require_parameters: true },
    });
    expect(body.provider.max_price.completion).toBeCloseTo(7.5);
    expect(reply).toMatchObject({ inputTokens: 3000, outputTokens: 200, costUsd: 0.004 });
    expect(t.budget.spentUsd).toBeCloseTo(0.004);
    expect(t.calls[0]).toMatchObject({ provider: 'Lab', servedModel: 'lab/model-v1', reasoningTokens: 50, problem: null });
    expect(JSON.stringify(t.calls)).not.toContain(KEY);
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
