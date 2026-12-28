import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDefaultConfig } from '../data/presets';
import { SIM_DT } from '../engine/simulation';
import { baselinePolicy } from './baselinePolicy';
import { Budget } from './budget';
import {
  assertSafeMatchFilename,
  deleteSavedMatchFile,
  deleteSavedMatchFiles,
  inspectSavedMatchFiles,
  rebuildBenchIndex,
  resolveDeleteTargets,
  resolveInspectFiles,
  shouldWriteHtmlDirectory,
  writeHtmlPagesOutput,
} from './chainCli';
import { planBenchCli } from './cliPlan';
import {
  buildDecisionChains,
  createChainReconstructor,
  filterDecisionChains,
  formatDecisionChains,
} from './decisionChain';
import { Observation } from './observation';
import { CallRecord, extractReasoning, ModelInfo, openRouterPolicy } from './openrouter';
import { ORDERS_SCHEMA } from './prompt';
import { SavedMatch } from './replay';
import { runMatch } from './runMatch';

const MODEL_A: ModelInfo = {
  id: 'lab-a/thinker',
  promptPrice: 1e-6,
  completionPrice: 4e-6,
  reasons: true,
  efforts: ['low', 'high'],
};

function strictReply(obs: Observation, overrides: Record<string, unknown> = {}): string {
  const zeroArmy = Object.fromEntries(
    Object.keys((ORDERS_SCHEMA.properties.army as { properties: object }).properties).map((u) => [u, 0])
  );
  const base = baselinePolicy(obs);
  return JSON.stringify({
    ...base,
    army: { ...zeroArmy, ...base.army },
    ...overrides,
  });
}

describe('extractReasoning normalization', () => {
  it('handles reasoning_content, <think> fallback, encrypted-only blocks, and deduplication', () => {
    // 1. reasoning_content fallback (DeepSeek / vLLM style)
    expect(extractReasoning({ reasoning_content: 'Evaluating lumber camp placement.' })).toEqual({
      reasoning: 'Evaluating lumber camp placement.',
      reasoningBlocks: [],
    });

    // 2. Identical message.reasoning and reasoning.text block are not duplicated
    const dedup = extractReasoning({
      reasoning: 'Need 500 food and a barracks for Feudal Age.',
      reasoning_details: [{ type: 'reasoning.text', text: 'Need 500 food and a barracks for Feudal Age.' }],
    });
    expect(dedup.reasoning).toBe('Need 500 food and a barracks for Feudal Age.');
    expect(dedup.reasoningBlocks).toEqual([
      { type: 'text', text: 'Need 500 food and a barracks for Feudal Age.' },
    ]);

    // 3. Encrypted-only block keeps metadata without inventing plaintext
    const enc = extractReasoning({
      reasoning_details: [{ type: 'reasoning.encrypted', data: 'ABCDEF123456', format: 'anthropic-claude-v1' }],
    });
    expect(enc.reasoning).toBe('');
    expect(enc.reasoningBlocks).toEqual([{ type: 'encrypted', chars: 12, format: 'anthropic-claude-v1' }]);

    // 4. <think>...</think> tag rescue
    const think = extractReasoning({}, '<think>Check rival scout near berries.</think>{"villagers":14}');
    expect(think.reasoning).toBe('Check rival scout near berries.');
  });
});

describe('Question -> Reasoning (CoT) -> Decision chains end-to-end', () => {
  it('captures verbatim Question, full CoT, retries, rejections, blocks, and unapplied end-of-match calls', async () => {
    const calls: CallRecord[] = [];
    const budget = new Budget(5);
    let turnCall = 0;

    const policyA = openRouterPolicy({
      apiKey: 'sk-test',
      model: MODEL_A,
      effort: 'high',
      maxTokens: 4000,
      budget,
      calls,
      sleep: async () => {},
      fetchImpl: async (_url, init) => {
        const reqBody = JSON.parse(init!.body as string);
        const obs: Observation = JSON.parse(reqBody.messages[1].content);
        turnCall++;

        // Turn 1 attempt 1 fails with 429, attempt 2 succeeds with full CoT
        if (turnCall === 1) {
          return new Response(JSON.stringify({ error: { code: 429, message: 'rate limited' } }), { status: 429 });
        }
        if (turnCall === 2) {
          return new Response(
            JSON.stringify({
              model: 'lab-a/thinker-2026',
              provider: 'ProviderX',
              choices: [
                {
                  message: {
                    reasoning: 'Turn 1 CoT: We start in Dark Age with 5 villagers. Queue house + barracks and 16 villagers; request knights too to verify blocked tracking.',
                    content: strictReply(obs, {
                      villagers: 16,
                      build: ['house', 'barracks'],
                      army: {
                        ...Object.fromEntries(
                          Object.keys((ORDERS_SCHEMA.properties.army as { properties: object }).properties).map((u) => [u, 0])
                        ),
                        knight: 4,
                      },
                      note: 'Turn 1 plan: house + barracks -> Feudal',
                    }),
                  },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 2600, completion_tokens: 500, completion_tokens_details: { reasoning_tokens: 340 }, cost: 0.004 },
            })
          );
        }

        // Turn 2: includes an invalid order field (stance: 'attack' with target: null) + CoT referencing Turn 1's note
        if (turnCall === 3) {
          return new Response(
            JSON.stringify({
              model: 'lab-a/thinker-2026',
              provider: 'ProviderX',
              choices: [
                {
                  message: {
                    reasoning: `Turn 2 CoT: Previous note was "${obs.currentOrders.note}". Trying premature attack without target.`,
                    content: strictReply(obs, {
                      stance: 'attack',
                      target: null,
                      advanceAge: true,
                      note: 'Turn 2 plan: advance age',
                    }),
                  },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 2700, completion_tokens: 420, completion_tokens_details: { reasoning_tokens: 290 }, cost: 0.0038 },
            })
          );
        }

        // Turn 3: long latency so match ends at maxSec=35s before this reply applies!
        return new Response(
          JSON.stringify({
            model: 'lab-a/thinker-2026',
            provider: 'ProviderX',
            choices: [
              {
                message: {
                  reasoning: 'Turn 3 CoT: Match will end while I am still thinking for 12 seconds!',
                  content: strictReply(obs, { note: 'Turn 3 late note' }),
                },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 2750, completion_tokens: 380, completion_tokens_details: { reasoning_tokens: 250 }, cost: 0.0035 },
          })
        );
      },
    });

    // Inject deterministic simulated latencies (2s, 2s, 12s) so Turn 3 lands after maxSec=30s
    const latencies = [2000, 2000, 12_000];
    let turnIdx = 0;
    const timedPolicy = async (obs: Observation, meta?: { tick: number }) => {
      const reply = await policyA(obs, meta);
      const latencyMs = latencies[Math.min(turnIdx++, latencies.length - 1)];
      calls[calls.length - 1].latencyMs = latencyMs;
      return { ...reply, latencyMs };
    };

    const config = createDefaultConfig();
    config.slots[0].displayName = MODEL_A.id;
    config.slots[1].displayName = 'baseline';
    config.slots[2].displayName = 'bot';

    const world = await runMatch(
      config,
      [
        timedPolicy,
        (obs) => ({ orders: baselinePolicy(obs), latencyMs: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 }),
        null,
      ],
      { decisionEverySec: 12, maxSec: 30 }
    );

    const saved: SavedMatch = {
      savedAt: '2026-12-27T00:00:00.000Z',
      players: [MODEL_A.id, 'baseline', 'bot'],
      winner: null,
      aborted: null,
      spentUsd: calls.reduce((s, c) => s + c.costUsd, 0),
      standings: world.players.map((p) => ({ slot: p.id, score: p.score })),
      simDt: SIM_DT,
      ticks: world.tickCount,
      config: world.config,
      orderLog: world.orderLog,
      calls,
      settings: { effort: 'high', maxTokens: 4000, every: 12, minutes: 0.5 },
    };

    const chains = buildDecisionChains(saved, { reconstruct: true });
    const modelChains = chains.filter((c) => c.playerId === 0);
    const baselineChains = chains.filter((c) => c.playerId === 1);

    expect(modelChains).toHaveLength(3);
    expect(baselineChains.length).toBeGreaterThanOrEqual(2);

    // Turn 1: retried 429 + full CoT + blocked knight order
    const t1 = modelChains[0];
    expect(t1.playerTurn).toBe(1);
    expect(t1.askedTick).toBe(20);
    expect(t1.appliedTick).toBe(60); // 20 + 2.0s / 0.05
    expect(t1.questionSource).toBe('captured');
    expect(t1.reasoningSource).toBe('captured');
    expect(t1.reasoning).toContain('Turn 1 CoT: We start in Dark Age');
    expect(t1.attempts).toHaveLength(2);
    expect(t1.attempts[0].problem).toContain('HTTP 429');
    expect(t1.outcome).toBe('applied');
    expect(t1.changes.find((ch) => ch.field === 'army')).toEqual({
      field: 'army',
      before: {},
      after: { knight: 4 },
    });
    expect(t1.blockedAfter.some((b) => b.includes('knight'))).toBe(true);

    // Turn 2: sees Turn 1's note in Question, partial rejection ('stance attack needs a target')
    const t2 = modelChains[1];
    expect(t2.playerTurn).toBe(2);
    expect(t2.previousNote).toBe('Turn 1 plan: house + barracks -> Feudal');
    expect(t2.question!.currentOrders.note).toBe('Turn 1 plan: house + barracks -> Feudal');
    expect(t2.reasoning).toContain('Turn 1 plan: house + barracks -> Feudal');
    expect(t2.outcome).toBe('partial');
    expect(t2.rejected).toContain('stance attack needs a target');

    // Turn 3: sees Turn 2's rejection in Question, unapplied because match ended at 30s while thinking (+12s)
    const t3 = modelChains[2];
    expect(t3.playerTurn).toBe(3);
    expect(t3.question!.rejected).toContain('stance attack needs a target');
    expect(t3.outcome).toBe('unapplied');
    expect(t3.appliedTick).toBeNull();
    expect(t3.reasoning).toContain('Match will end while I am still thinking');
    expect(t3.note).toBe('Turn 3 late note');

    // Verify legacy match reconstruction reproduces the EXACT same Question observations!
    const legacySaved: SavedMatch = {
      ...saved,
      calls: calls.map(({ observation: _o, askedTick: _a, attempt: _att, retried: _r, reasoning: _cot, reasoningBlocks: _rb, ...legacyCall }) => legacyCall),
    };
    const legacyFast = buildDecisionChains(legacySaved, { reconstruct: false });
    expect(legacyFast.filter((c) => c.playerId === 0)[0].question).toBeNull();
    const sliceReconstructor = createChainReconstructor(legacySaved, legacyFast);
    while (!sliceReconstructor.done) {
      sliceReconstructor.step(0.5);
    }
    const legacyModelChains = legacyFast.filter((c) => c.playerId === 0);
    expect(legacyModelChains[0].questionSource).toBe('reconstructed');
    expect(legacyModelChains[0].question).toEqual(t1.question);
    expect(legacyModelChains[1].question).toEqual(t2.question);
    expect(legacyModelChains[0].reasoningSource).toBe('legacy_unrecorded');

    // Verify filtering & all 4 output formats (text, markdown, json, jsonl)
    expect(filterDecisionChains(chains, { player: 'thinker', problemsOnly: true }).map((c) => c.playerTurn)).toEqual([1, 2, 3]);
    expect(filterDecisionChains(chains, { player: '0', turn: '2' }).map((c) => c.playerTurn)).toEqual([2]);
    expect(filterDecisionChains(chains, { search: 'still thinking' }).map((c) => c.playerTurn)).toEqual([3]);

    const asText = formatDecisionChains(saved, modelChains, { format: 'text', fullQuestion: true, rawReply: true });
    expect(asText).toContain('1. QUESTION');
    expect(asText).toContain('Verbatim Prompt JSON:');
    expect(asText).toContain('Turn 1 CoT: We start in Dark Age');
    expect(asText).toContain('3. DECISION');

    const asMd = formatDecisionChains(saved, modelChains, { format: 'markdown' });
    expect(asMd).toContain('### 1. Question');
    expect(asMd).toContain('### 2. Reasoning');
    expect(asMd).toContain('### 3. Decision');

    const asJson = JSON.parse(formatDecisionChains(saved, modelChains, { format: 'json', file: 'test.json' }));
    expect(asJson.file).toBe('test.json');
    expect(asJson.chains).toHaveLength(3);
    expect(asJson.chains[0].reasoning).toContain('Turn 1 CoT');

    const jsonlLines = formatDecisionChains(saved, modelChains, { format: 'jsonl', file: 'test.json' })
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(jsonlLines).toHaveLength(3);
    expect(jsonlLines[1].rejected).toContain('stance attack needs a target');

    // Verify CLI file resolution & multi-file inspection in a temp directory
    const dir = mkdtempSync(join(tmpdir(), 'aoecmp-chains-'));
    try {
      const f1 = join(dir, '2026-12-27T01-00-00-000Z-BENCH-1-game1.json');
      const f2 = join(dir, '2026-12-27T02-00-00-000Z-BENCH-1-game2.json');
      writeFileSync(f1, JSON.stringify(saved));
      writeFileSync(f2, JSON.stringify({ ...saved, savedAt: '2026-12-27T02:00:00.000Z' }));
      writeFileSync(join(dir, 'index.json'), '[]');

      expect(resolveInspectFiles('latest', dir)).toEqual([f2]);
      expect(resolveInspectFiles('all', dir)).toEqual([f1, f2]);
      expect(resolveInspectFiles('game1', dir)).toEqual([f1]);
      expect(resolveInspectFiles(f1, dir)).toEqual([f1]);

      const multiJsonl = inspectSavedMatchFiles([f1, f2], {
        enabled: true,
        format: 'jsonl',
        player: '0',
        problemsOnly: false,
        fullQuestion: false,
        rawReply: false,
      });
      expect(multiJsonl.trim().split('\n')).toHaveLength(6);

      // Verify single-file HTML output escapes HTML entities and renders all 3 stages
      const singleHtml = formatDecisionChains(saved, modelChains, {
        format: 'html',
        file: 'game1.json',
      });
      expect(singleHtml).toContain('<!doctype html>');
      expect(singleHtml).toContain('← Main Page');
      expect(singleHtml).toContain('1. Question — Game State Observed');
      expect(singleHtml).toContain('2. Reasoning — Full Chain of Thought');
      expect(singleHtml).toContain('3. Decision —');
      expect(singleHtml).toContain('Turn 1 CoT: We start in Dark Age');

      // Verify separate multi-page HTML export (index.html + one full-page HTML per match)
      const htmlDir = join(dir, 'cot-pages');
      expect(
        shouldWriteHtmlDirectory({
          enabled: true,
          format: 'html-pages',
          problemsOnly: false,
          fullQuestion: false,
          rawReply: false,
        })
      ).toBe(true);
      expect(
        shouldWriteHtmlDirectory({
          enabled: true,
          format: 'html',
          problemsOnly: false,
          fullQuestion: false,
          rawReply: false,
          outPath: `${htmlDir}/`,
        })
      ).toBe(true);
      const htmlPages = writeHtmlPagesOutput(
        [f1, f2],
        {
          enabled: true,
          format: 'html-pages',
          problemsOnly: false,
          fullQuestion: false,
          rawReply: false,
          outPath: htmlDir,
        },
        htmlDir
      );
      expect(htmlPages.pagePaths).toHaveLength(2);
      const indexHtml = readFileSync(htmlPages.indexPath, 'utf8');
      expect(indexHtml).toContain('AOECMP Main Page');
      expect(indexHtml).toContain('2026-12-27T01-00-00-000Z-BENCH-1-game1.html');
      expect(indexHtml).toContain('2026-12-27T02-00-00-000Z-BENCH-1-game2.html');
      const page1Html = readFileSync(htmlPages.pagePaths[0], 'utf8');
      expect(page1Html).toContain('href="index.html"');
      expect(page1Html).toContain('Next Match');

      // Verify saved-match deletion, path-traversal protection, aborted filter, and index.json rebuild
      const f3Aborted = join(dir, '2026-12-27T03-00-00-000Z-BENCH-1-aborted.json');
      writeFileSync(f3Aborted, JSON.stringify({ ...saved, savedAt: '2026-12-27T03:00:00.000Z', aborted: 'Spending cap reached' }));
      expect(rebuildBenchIndex(dir)).toHaveLength(3);

      expect(() => assertSafeMatchFilename('index.json', dir)).toThrow('Refusing to delete');
      expect(() => assertSafeMatchFilename('../secret.json', dir)).toThrow('Refusing to delete');
      expect(() => assertSafeMatchFilename('nested/match.json', dir)).toThrow('Refusing to delete');
      expect(() => assertSafeMatchFilename('notes.txt', dir)).toThrow('Refusing to delete');

      expect(resolveDeleteTargets('aborted', dir)).toEqual(['2026-12-27T03-00-00-000Z-BENCH-1-aborted.json']);
      expect(resolveDeleteTargets('latest', dir)).toEqual(['2026-12-27T03-00-00-000Z-BENCH-1-aborted.json']);

      const delAborted = deleteSavedMatchFiles(resolveDeleteTargets('aborted', dir), dir);
      expect(delAborted.deleted).toEqual(['2026-12-27T03-00-00-000Z-BENCH-1-aborted.json']);
      expect(delAborted.remaining).toHaveLength(2);
      expect(JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'))).toHaveLength(2);

      const delOne = deleteSavedMatchFile('2026-12-27T01-00-00-000Z-BENCH-1-game1.json', dir);
      expect(delOne.deleted).toBe('2026-12-27T01-00-00-000Z-BENCH-1-game1.json');
      expect(delOne.remaining.map((m) => m.file)).toEqual(['2026-12-27T02-00-00-000Z-BENCH-1-game2.json']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('CLI chain inspection flags in planBenchCli', () => {
  const run = (argv: string[]) =>
    planBenchCli(
      argv,
      async () => [],
      async () => new Map(),
      4
    );

  it('plans --inspect with implicit latest, positional targets, filters, formats, and --chains on play', async () => {
    const latest = await run(['--inspect']);
    expect(latest).toMatchObject({
      kind: 'chains',
      target: 'latest',
      chainOptions: { enabled: true, format: 'text', problemsOnly: false },
    });

    const inspectWithFlags = await run(['--inspect', '--format', 'md', '--problems', '--player', '1', '--turn', '1..4']);
    expect(inspectWithFlags).toMatchObject({
      kind: 'chains',
      target: 'latest',
      chainOptions: {
        enabled: true,
        format: 'markdown',
        problemsOnly: true,
        player: '1',
        turn: '1..4',
      },
    });

    const positionalViaNpmScript = await run(['--inspect', 'game3', '--format', 'jsonl', '--out', 'out.jsonl']);
    expect(positionalViaNpmScript).toMatchObject({
      kind: 'chains',
      target: 'game3',
      chainOptions: { format: 'jsonl', outPath: 'out.jsonl' },
    });

    const standaloneChains = await run(['--chains']);
    expect(standaloneChains).toMatchObject({ kind: 'chains', target: 'latest' });

    const playWithChains = await run(['--players', 'baseline,baseline,bot', '--chains', '--format', 'markdown']);
    expect(playWithChains).toMatchObject({
      kind: 'play',
      players: ['baseline', 'baseline', 'bot'],
      chainOptions: { enabled: true, format: 'markdown' },
    });

    const htmlPlan = await run(['--inspect', 'latest', '--format', 'html', '--out', 'report.html']);
    expect(htmlPlan).toMatchObject({
      kind: 'chains',
      target: 'latest',
      chainOptions: { format: 'html', outPath: 'report.html' },
    });

    const htmlPagesPlan = await run(['--inspect', 'all', '--format', 'html-site', '--out', 'reports/']);
    expect(htmlPagesPlan).toMatchObject({
      kind: 'chains',
      target: 'all',
      chainOptions: { format: 'html-pages', outPath: 'reports/' },
    });

    const deletePlan = await run(['--delete', 'aborted', '--dry-run']);
    expect(deletePlan).toMatchObject({ kind: 'delete', target: 'aborted', dryRun: true });

    await expect(run(['--delete', 'latest', '--players', 'baseline,baseline,bot'])).rejects.toThrow('cannot be combined');
    await expect(run(['--inspect', 'latest', '--players', 'baseline,baseline,bot'])).rejects.toThrow('cannot be combined');
  });
});
