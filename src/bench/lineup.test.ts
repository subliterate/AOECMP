import { describe, expect, it } from 'vitest';
import { HELP, planBenchCli } from './cliPlan';
import {
  availableCharacteristics,
  buildPool,
  buildSpace,
  Characteristic,
  compareCandidates,
  Context,
  Entry,
  everyCombination,
  findGroups,
  formatValue,
  GroupOptions,
  normalize,
  parameterCounts,
  parseByList,
  parseFilter,
  parseTiebreakList,
  parseValue,
  scoreGroup,
  splitIntoTiers,
} from './lineup';
import { fetchModels, OpenRouterModel } from './openrouter';

const CTX: Context = { promptChars: 20_000, maxTokens: 4000 };

function makeModel(id: string, extra: Partial<OpenRouterModel> = {}): OpenRouterModel {
  return {
    id,
    name: extra.name ?? id,
    canonical_slug: extra.canonical_slug ?? id.replace(/^~/, '').split(':')[0],
    is_open_weight: extra.is_open_weight ?? false,
    created: extra.created ?? 1_760_000_000,
    context_length: extra.context_length ?? 128_000,
    pricing: extra.pricing ?? { prompt: '0.000001', completion: '0.000004' },
    top_provider: extra.top_provider ?? { context_length: 128_000, max_completion_tokens: 16_384, is_moderated: false },
    supported_parameters: extra.supported_parameters ?? ['max_tokens', 'structured_outputs', 'temperature'],
    architecture: extra.architecture ?? {
      input_modalities: ['text'],
      output_modalities: ['text'],
      tokenizer: 'Other',
    },
    ...extra,
  };
}

function baseOpts(overrides: Partial<GroupOptions> = {}): GroupOptions {
  return {
    by: [{ key: 'cost', weight: 1 }],
    differ: [],
    scale: 'auto',
    combine: 'mean',
    tolerance: 0.05,
    tieAt: 2,
    tieMethod: 'cascade',
    tiebreak: [],
    tieSeed: 'TEST-SEED',
    maxSpread: null,
    missing: 'exclude',
    with: [],
    top: 5,
    ...overrides,
  };
}

/** Unpruned brute-force reference evaluator for C(n, 3) to verify branch-and-bound optimality. */
function bruteForceTop(pool: Entry[], chars: Map<string, Characteristic>, opts: GroupOptions): string[][] {
  const space = buildSpace(pool, chars, opts);
  const n = space.entries.length;
  const anchors = opts.with.map((id) => space.entries.findIndex((e) => e.id === id));
  const candidates: { idx: number[]; score: number; spreads: number[] }[] = [];

  const validDiffers = (i: number, j: number): boolean => {
    for (const d of space.differ) {
      if (d.c.kind === 'category') {
        if (d.code[i] < 0 || d.code[j] < 0) {
          if (opts.missing === 'penalize') return false;
        } else if (d.code[i] === d.code[j]) return false;
      } else if (Number.isNaN(d.norm[i]) || Number.isNaN(d.norm[j])) {
        if (opts.missing === 'penalize') return false;
      } else if (Math.abs(d.norm[i] - d.norm[j]) <= opts.tolerance + 1e-12) return false;
    }
    return true;
  };

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      for (let k = j + 1; k < n; k++) {
        const triple = [i, j, k];
        if (!anchors.every((a) => triple.includes(a))) continue;
        if (!validDiffers(i, j) || !validDiffers(i, k) || !validDiffers(j, k)) continue;
        const spreads = new Array<number>(space.dims.length);
        const score = scoreGroup(space, triple, spreads);
        if (Number.isNaN(score)) continue;
        if (opts.maxSpread !== null && spreads.some((s) => !Number.isNaN(s) && s > opts.maxSpread! + 1e-12)) continue;
        candidates.push({ idx: triple, score, spreads });
      }
    }
  }
  candidates.sort((a, b) => compareCandidates(space, a, b));
  return candidates.slice(0, opts.top).map((c) => c.idx.map((i) => space.entries[i].id).sort());
}

describe('Characteristic extraction and parameter parsing', () => {
  it('reads total and active parameter counts from ids, names, Hugging Face slugs, and descriptions', () => {
    expect(parameterCounts(makeModel('qwen/qwen4-35b-a3b'))).toEqual({ total: 35, active: 3 });
    expect(parameterCounts(makeModel('qwen/qwen3.8-2.4t-a95b'))).toEqual({ total: 2400, active: 95 });
    expect(parameterCounts(makeModel('google/gemma-4-26b-e4b-it'))).toEqual({ total: 26, active: 4 });
    expect(parameterCounts(makeModel('mistralai/mixtral-8x7b-instruct'))).toEqual({ total: 56, active: 56 });
    expect(parameterCounts(makeModel('liquid/lfm-3-1.7b:free'))).toEqual({ total: 1.7, active: 1.7 });
    expect(
      parameterCounts(
        makeModel('mistralai/mistral-5-flash', {
          hugging_face_id: 'mistralai/NemoChonk-Flash-422B-A24B-Preview',
        })
      )
    ).toEqual({ total: 422, active: 24 });

    // Description fallback: dense, MoE with explicit active, MoE without active, and active-only
    expect(
      parameterCounts(
        makeModel('cohere/command-a', {
          description: 'Command A is an open-weights 111B parameter model with a 256k context window.',
        })
      )
    ).toEqual({ total: 111, active: 111 });

    expect(
      parameterCounts(
        makeModel('deepseek/deepseek-chat-v3.1', {
          description: 'DeepSeek-V3.1 is a large hybrid reasoning model (671B parameters, 37B active).',
        })
      )
    ).toEqual({ total: 671, active: 37 });

    expect(
      parameterCounts(
        makeModel('meta-llama/llama-4-scout', {
          description: 'A multimodal model activating 17 billion parameters out of a total of 109B.',
        })
      )
    ).toEqual({ total: 109, active: 17 });

    expect(
      parameterCounts(
        makeModel('qwen/qwen3.8-max', {
          description: 'It is a 2.4-trillion-parameter mixture-of-experts model.',
        })
      )
    ).toEqual({ total: 2400, active: null });

    expect(
      parameterCounts(
        makeModel('deepseek/deepseek-v4.1-flash', {
          description: 'Sparse mixture-of-experts model. It activates 8B parameters on input.',
        })
      )
    ).toEqual({ total: null, active: 8 });

    expect(
      parameterCounts(
        makeModel('minimax/minimax-m4', {
          description: 'MiniMax M4 is an open-weight model with 66B active / 2.74T total parameters.',
        })
      )
    ).toEqual({ total: 2740, active: 66 });

    expect(
      parameterCounts(
        makeModel('openai/gpt-oss-120b', {
          description: 'gpt-oss-120b is a 117B-parameter Mixture-of-Experts model. It activates 5.1B parameters.',
        })
      )
    ).toEqual({ total: 120, active: 5.1 });

    expect(
      parameterCounts(
        makeModel('meta-llama/llama-4-maverick', {
          name: 'Meta: Llama 4 Maverick 17B Instruct (128E)',
          description: 'Mixture-of-experts architecture with 17 billion active parameters out of 400B total.',
        })
      )
    ).toEqual({ total: 400, active: 17 });
  });

  it('extracts benchmark scores, arena ranks, categories, and dynamic benchmark keys', () => {
    const m = makeModel('~anthropic/claude-opus-5.6', {
      is_open_weight: false,
      knowledge_cutoff: '2026-06',
      architecture: {
        input_modalities: ['video', 'text', 'image'],
        output_modalities: ['image', 'text'],
        tokenizer: 'Claude',
      },
      supported_parameters: ['structured_outputs', 'reasoning'],
      reasoning: { mandatory: true, supported_efforts: ['low', 'high'] },
      benchmarks: {
        artificial_analysis: { intelligence_index: 65, coding_agent_index: 60, future_custom_index: 88 },
        design_arena: [
          { category: 'gamedev', elo: 1520, rank: 2, win_rate: 74.0 },
          { category: 'website', elo: 1540, rank: 4, win_rate: 70.0 },
        ],
      },
    });
    const chars = availableCharacteristics([m]);
    expect(chars.get('provider')!.get(m, CTX)).toBe('anthropic');
    expect(chars.get('open-weight')!.get(m, CTX)).toBe('no');
    expect(chars.get('reasoning')!.get(m, CTX)).toBe('always');
    expect(chars.get('modality')!.get(m, CTX)).toBe('text+image+video');
    expect(chars.get('output-modality')!.get(m, CTX)).toBe('text+image');
    expect(chars.get('tokenizer')!.get(m, CTX)).toBe('Claude');
    expect(chars.get('intelligence')!.get(m, CTX)).toBe(65);
    expect(chars.get('coding-agent')!.get(m, CTX)).toBe(60);
    expect(chars.get('aa-future-custom')!.get(m, CTX)).toBe(88);
    expect(chars.get('arena')!.get(m, CTX)).toBe(1530);
    expect(chars.get('arena-rank')!.get(m, CTX)).toBe(3);
    expect(chars.get('arena-win-rate')!.get(m, CTX)).toBe(72);
    expect(chars.get('arena-gamedev')!.get(m, CTX)).toBe(1520);
    expect(chars.get('arena-gamedev-rank')!.get(m, CTX)).toBe(2);
    expect(formatValue(chars.get('knowledge')!, chars.get('knowledge')!.get(m, CTX))).toBe('2026-06-01');
    expect(formatValue(chars.get('arena-rank')!, 2.5)).toBe('#2.5');
    expect(formatValue(chars.get('arena-win-rate')!, 72)).toBe('72.0%');
  });
});

describe('Value parsing, option lists, and --where filters', () => {
  const chars = availableCharacteristics([]);

  it('parses human units and evaluates numeric, range, OR-list, date, and category filters', () => {
    expect(parseValue(chars.get('size')!, '70b')).toBe(70);
    expect(parseValue(chars.get('size')!, '1.5t')).toBe(1500);
    expect(parseValue(chars.get('size')!, '500m')).toBe(0.5);
    expect(parseValue(chars.get('context')!, '128k')).toBe(128_000);
    expect(parseValue(chars.get('context')!, '2m')).toBe(2_000_000);
    expect(parseValue(chars.get('cost')!, '$0.025')).toBeCloseTo(0.025);
    expect(parseValue(chars.get('arena-rank')!, '#12')).toBe(12);

    const fCost = parseFilter(chars, 'cost <= $0.05');
    expect(fCost.test(0.02)).toBe(true);
    expect(fCost.test(0.06)).toBe(false);
    expect(fCost.test(null)).toBe(false);

    const fRange = parseFilter(chars, 'size = 7b..70b');
    expect(fRange.test(7)).toBe(true);
    expect(fRange.test(35)).toBe(true);
    expect(fRange.test(120)).toBe(false);

    const fCat = parseFilter(chars, 'provider = anthropic|openai|google');
    expect(fCat.test('openai')).toBe(true);
    expect(fCat.test('qwen')).toBe(false);

    expect(() => parseFilter(chars, 'provider <= openai')).toThrow('category');
    expect(() => parseFilter(chars, 'size < 7..70')).toThrow('range');
  });

  it('parses --by weights and per-characteristic scales, rejecting duplicates', () => {
    expect(parseByList(chars, 'cost:2, size, intelligence:rank, context:0.5:log, active:linear:3')).toEqual([
      { key: 'cost', weight: 2 },
      { key: 'size', weight: 1 },
      { key: 'intelligence', weight: 1, scale: 'rank' },
      { key: 'context', weight: 0.5, scale: 'log' },
      { key: 'active', weight: 3, scale: 'linear' },
    ]);
    expect(() => parseByList(chars, 'cost,cost:2')).toThrow('more than once');
    expect(() => parseByList(chars, 'provider:log')).toThrow('category');
    expect(parseTiebreakList(chars, 'intelligence:desc, cost:asc, released')).toEqual([
      { key: 'intelligence', desc: true },
      { key: 'cost', desc: false },
      { key: 'released', desc: false },
    ]);
  });
});

describe('Pool filtering and variant deduplication', () => {
  const catalog: OpenRouterModel[] = [
    makeModel('qwen/qwen4-35b-a3b', { canonical_slug: 'qwen/qwen4-35b-20261203' }),
    makeModel('qwen/qwen4-35b-a3b:free', {
      canonical_slug: 'qwen/qwen4-35b-20261203',
      pricing: { prompt: '0', completion: '0' },
    }),
    makeModel('qwen/qwen4-35b-a3b:batch', { canonical_slug: 'qwen/qwen4-35b-20261203' }),
    makeModel('~qwen/qwen4-latest', {
      alias_target: { slug: 'qwen/qwen4-35b-a3b' },
      architecture: { input_modalities: ['text'], output_modalities: ['text'], tokenizer: 'Router' },
    }),
    makeModel('openrouter/free', {
      pricing: { prompt: '0', completion: '0' },
      architecture: { input_modalities: ['text'], output_modalities: ['text'], tokenizer: 'Router' },
    }),
    makeModel('openrouter/auto', {
      pricing: { prompt: '-1', completion: '-1' },
      architecture: { input_modalities: ['text'], output_modalities: ['text'], tokenizer: 'Router' },
    }),
    makeModel('legacy/no-json', { supported_parameters: ['max_tokens'] }),
    makeModel('strict/high-only', {
      supported_parameters: ['structured_outputs', 'reasoning'],
      reasoning: { supported_efforts: ['high'] },
    }),
    makeModel('anthropic/claude-haiku-5.5'),
    makeModel('openai/gpt-6-luna'),
  ];
  const chars = availableCharacteristics(catalog);

  it('keeps playable base models, removes routers and unplayable models, and merges variants unless --variants', () => {
    const pool = buildPool(catalog, chars, CTX, {
      effort: 'low',
      allModels: false,
      variants: false,
      models: [],
      exclude: [],
      where: [],
      keep: [],
    });
    expect(pool.entries.map((e) => e.id)).toEqual([
      'qwen/qwen4-35b-a3b',
      'anthropic/claude-haiku-5.5',
      'openai/gpt-6-luna',
    ]);

    // Anchoring a :free variant with --with preserves that specific variant
    const withFree = buildPool(catalog, chars, CTX, {
      effort: 'low',
      allModels: false,
      variants: false,
      models: [],
      exclude: [],
      where: [],
      keep: ['qwen/qwen4-35b-a3b:free'],
    });
    expect(withFree.entries.map((e) => e.id)).toContain('qwen/qwen4-35b-a3b:free');
    expect(withFree.entries.map((e) => e.id)).not.toContain('qwen/qwen4-35b-a3b');

    // Anchoring two variants of the same model requires --variants
    expect(() =>
      buildPool(catalog, chars, CTX, {
        effort: 'low',
        allModels: false,
        variants: false,
        models: [],
        exclude: [],
        where: [],
        keep: ['qwen/qwen4-35b-a3b', 'qwen/qwen4-35b-a3b:free'],
      })
    ).toThrow('--variants');

    // A --where price filter must not substitute a cheaper :free/:batch twin when --variants is off
    const capped = buildPool(catalog, chars, CTX, {
      effort: 'low',
      allModels: false,
      variants: false,
      models: [],
      exclude: [],
      where: ['cost<=0.0001'],
      keep: [],
    });
    expect(capped.entries).toHaveLength(0);
  });
});

describe('Combinatorial search exactness against brute-force oracle', () => {
  // 18 models across 4 labs with varied pricing, sizes, scores, and missing fields
  const labs = ['anthropic', 'openai', 'google', 'qwen'];
  const catalog: OpenRouterModel[] = Array.from({ length: 18 }, (_, idx) => {
    const lab = labs[idx % labs.length];
    const p = (1 + (idx % 7) * 2.5 + Math.floor(idx / 7) * 0.4) * 1e-7;
    const sizeB = [7, 8, 14, 27, 32, 35, 70, 72, 120][idx % 9];
    const intel = idx % 5 === 0 ? null : 42 + ((idx * 7) % 29);
    return makeModel(`${lab}/model-${idx}-${sizeB}b`, {
      is_open_weight: idx % 2 === 0,
      context_length: [64_000, 128_000, 256_000, 1_000_000][idx % 4],
      pricing: { prompt: String(p), completion: String(p * 4) },
      benchmarks: {
        artificial_analysis: { intelligence_index: intel },
        design_arena: [{ category: 'gamedev', elo: 1200 + ((idx * 37) % 300), rank: 1 + ((idx * 11) % 60) }],
      },
    });
  });
  const chars = availableCharacteristics(catalog);
  const pool = buildPool(catalog, chars, CTX, {
    effort: 'low',
    allModels: false,
    variants: false,
    models: [],
    exclude: [],
    where: [],
    keep: [],
  });

  it('matches unpruned brute-force across scales, weights, mean/max, --differ, --max-spread, --with, and --missing', () => {
    const scenarios: Partial<GroupOptions>[] = [
      { by: [{ key: 'cost', weight: 1 }, { key: 'size', weight: 1 }], scale: 'auto', combine: 'mean', top: 6 },
      { by: [{ key: 'cost', weight: 3 }, { key: 'arena-rank', weight: 1, scale: 'rank' }], scale: 'log', combine: 'max', top: 6 },
      { by: [{ key: 'cost', weight: 1 }, { key: 'open-weight', weight: 2 }], differ: ['provider'], combine: 'mean', top: 5 },
      { by: [{ key: 'size', weight: 1 }, { key: 'context', weight: 1 }], maxSpread: 0.25, combine: 'max', top: 5 },
      { by: [{ key: 'cost', weight: 1 }, { key: 'arena', weight: 1 }], with: [pool.entries[3].id], differ: ['provider'], top: 4 },
      { by: [{ key: 'cost', weight: 1 }, { key: 'intelligence', weight: 1 }], missing: 'penalize', top: 5 },
      { by: [{ key: 'cost', weight: 1 }, { key: 'intelligence', weight: 1 }], missing: 'skip', top: 5 },
    ];

    for (const s of scenarios) {
      const opts = baseOpts(s);
      const actual = findGroups(pool.entries, chars, opts).groups.map((g) => g.members.map((m) => m.id).sort());
      const expected = bruteForceTop(pool.entries, chars, opts);
      expect(actual).toEqual(expected);
    }
  });

  it('handles zero-cost free models cleanly under log scaling', () => {
    const norm = normalize([0, 1, 10, 100], 'log', true);
    expect(norm[0]).toBe(0);
    expect(norm[1]).toBeGreaterThan(0);
    expect(norm[3]).toBe(1);
  });
});

describe('Algorithmic position resolution when 2 or 3 models are similar on >=2 characteristics', () => {
  it('detects non-adjacent alike pairs (slots 0 and 2) and orders them via the algorithmic cascade', () => {
    // Construct 5 models so min/max set a clear 0..1 scale on cost, context, and intelligence:
    // lo=(0,0,0), hi=(1,1,1), plus our trio {A, B, C}:
    //   A: (0.20, 0.60, 0.20) -> mean pos = 0.333
    //   B: (0.40, 0.30, 0.35) -> mean pos = 0.350  (not within 0.05 of A or C on any dim!)
    //   C: (0.22, 0.61, 0.31) -> mean pos = 0.380  (within 0.05 of A on BOTH cost AND context!)
    const mk = (id: string, p: number, ctx: number, intel: number) =>
      makeModel(id, {
        pricing: { prompt: String(p), completion: String(p) },
        context_length: ctx,
        benchmarks: { artificial_analysis: { intelligence_index: intel } },
      });
    const list = [
      mk('lab/lo', 1e-6, 100_000, 0),
      mk('lab/a', 3e-6, 600_000, 20),
      mk('lab/b', 5e-6, 300_000, 35),
      mk('lab/c', 3.2e-6, 610_000, 31),
      mk('lab/hi', 11e-6, 1_000_000, 100),
    ];
    const chars = availableCharacteristics(list);
    const pool = buildPool(list, chars, CTX, {
      effort: 'low',
      allModels: false,
      variants: false,
      models: [],
      exclude: [],
      where: [],
      keep: [],
    });

    // With --tiebreak intelligence:desc, C (intel 31) must take the earlier slot ahead of A (intel 20),
    // while B (not alike to either) stays in its middle slot!
    const res = findGroups(
      pool.entries,
      chars,
      baseOpts({
        by: [
          { key: 'cost', weight: 1 },
          { key: 'context', weight: 1 },
          { key: 'intelligence', weight: 1 },
        ],
        scale: 'linear',
        tolerance: 0.05,
        tieAt: 2,
        tiebreak: [{ key: 'intelligence', desc: true }],
        with: ['lab/a', 'lab/b'],
        top: 1,
      })
    );
    const g = res.groups[0];
    expect(g.members.map((m) => m.id)).toEqual(['lab/c', 'lab/b', 'lab/a']);
    expect(g.alike).toEqual([
      {
        first: 'lab/c',
        second: 'lab/a',
        on: ['cost', 'context'],
        decidedBy: '--tiebreak intelligence:desc',
      },
    ]);
  });

  it('walks through weighted Borda count, centroid distance, and seeded FNV-1a hash in order', () => {
    // 1) Borda tie broken by centroid distance:
    //    Pool of 5 models on linear (price-in, intelligence):
    //    m-skew:    (0.49, 0.53) -> ranks (2, 4) -> Borda sum = 6 (avg 3.0)
    //    m-center:  (0.51, 0.51) -> ranks (3, 3) -> Borda sum = 6 (avg 3.0) -- TIED on Borda!
    //    m-partner: (0.52, 0.50) -> ranks (4, 2) -> Borda sum = 6 (avg 3.0) -- TIED on Borda!
    //    Trio centroid is (0.5067, 0.5133); m-center (0.51, 0.51) is closest to the centroid!
    const mk2 = (id: string, pin: number, intel: number) =>
      makeModel(id, {
        pricing: { prompt: String(pin * 1e-6), completion: '0.000001' },
        benchmarks: { artificial_analysis: { intelligence_index: intel } },
      });
    const listCentroid = [
      mk2('lab/min', 0, 0),
      mk2('lab/skew', 49, 53),
      mk2('lab/center', 51, 51),
      mk2('lab/partner', 52, 50),
      mk2('lab/max', 100, 100),
    ];
    const chars = availableCharacteristics(listCentroid);
    const pool = buildPool(listCentroid, chars, CTX, {
      effort: 'low',
      allModels: false,
      variants: false,
      models: [],
      exclude: [],
      where: [],
      keep: [],
    });
    const gCentroid = findGroups(
      pool.entries,
      chars,
      baseOpts({
        by: [
          { key: 'price-in', weight: 1 },
          { key: 'intelligence', weight: 1 },
        ],
        scale: 'linear',
        tolerance: 0.05,
        tieAt: 2,
        tieMethod: 'cascade',
        top: 1,
      })
    ).groups[0];
    expect(gCentroid.members[0].id).toBe('lab/center');
    expect(gCentroid.alike.some((n) => n.decidedBy === 'centroid distance')).toBe(true);

    // 2) Exact identical characteristics fall through to deterministic seeded FNV-1a hash
    const clones = [mk2('z-ai/clone', 10, 50), mk2('anthropic/clone', 10, 50), mk2('google/clone', 10, 50)];
    const clonePool = buildPool(clones, chars, CTX, {
      effort: 'low',
      allModels: false,
      variants: false,
      models: [],
      exclude: [],
      where: [],
      keep: [],
    });
    const gSeed1 = findGroups(
      clonePool.entries,
      chars,
      baseOpts({
        by: [
          { key: 'price-in', weight: 1 },
          { key: 'intelligence', weight: 1 },
        ],
        tieSeed: 'SEED-A',
        top: 1,
      })
    ).groups[0];
    const gSeed1Repeat = findGroups(
      clonePool.entries,
      chars,
      baseOpts({
        by: [
          { key: 'price-in', weight: 1 },
          { key: 'intelligence', weight: 1 },
        ],
        tieSeed: 'SEED-A',
        top: 1,
      })
    ).groups[0];
    expect(gSeed1.members.map((m) => m.id)).toEqual(gSeed1Repeat.members.map((m) => m.id));
    expect(gSeed1.alike).toHaveLength(3);
    expect(gSeed1.alike.every((n) => n.decidedBy === 'seeded hash')).toBe(true);
  });
});

describe('Combinatorial parameter sweep and disjoint tier partitioning', () => {
  const catalog = Array.from({ length: 10 }, (_, i) =>
    makeModel(`lab${i % 3}/m-${i}-${(i + 1) * 7}b`, {
      pricing: { prompt: String((i + 1) * 1e-7), completion: String((i + 1) * 4e-7) },
      context_length: (i + 1) * 64_000,
      benchmarks: { artificial_analysis: { intelligence_index: 40 + i * 3 } },
    })
  );
  const chars = availableCharacteristics(catalog);
  const pool = buildPool(catalog, chars, CTX, {
    effort: 'low',
    allModels: false,
    variants: false,
    models: [],
    exclude: [],
    where: [],
    keep: [],
  });

  it('evaluates all 2^k - 1 characteristic combinations in --every-combination', () => {
    const rows = everyCombination(
      pool.entries,
      chars,
      baseOpts({
        by: [
          { key: 'cost', weight: 1 },
          { key: 'size', weight: 1 },
          { key: 'context', weight: 1 },
          { key: 'intelligence', weight: 1 },
        ],
        top: 3,
      })
    );
    expect(rows).toHaveLength(15); // 2^4 - 1
    expect(rows[0].by).toHaveLength(1);
    expect(rows[14].by).toHaveLength(4);
    for (const r of rows) {
      expect(r.result.groups).toHaveLength(3);
      const direct = findGroups(pool.entries, chars, baseOpts({ by: r.by, top: 3 }));
      expect(r.result.groups.map((g) => g.members.map((m) => m.id))).toEqual(
        direct.groups.map((g) => g.members.map((m) => m.id))
      );
    }
  });

  it('partitions the pool into disjoint 3-model tiers ordered from lowest to highest', () => {
    const tr = splitIntoTiers(
      pool.entries,
      chars,
      baseOpts({
        by: [
          { key: 'cost', weight: 1 },
          { key: 'size', weight: 1 },
        ],
        differ: ['provider'],
      })
    );
    expect(tr.tiers).toHaveLength(3);
    expect(tr.leftOut).toHaveLength(1);
    const seen = new Set<string>();
    for (const g of tr.tiers) {
      expect(g.members).toHaveLength(3);
      // Every tier respects --differ provider
      expect(new Set(g.members.map((m) => m.values.get('provider'))).size).toBe(3);
      for (const m of g.members) seen.add(m.id);
    }
    for (const m of tr.leftOut) seen.add(m.id);
    expect(seen.size).toBe(10);
  });
});

describe('CLI integration, complete --help, and automatic --players handoff', () => {
  const catalog = [
    makeModel('anthropic/claude-haiku-5.5', {
      pricing: { prompt: '0.000001', completion: '0.000005' },
      benchmarks: { artificial_analysis: { intelligence_index: 52 }, design_arena: [{ category: 'gamedev', elo: 1410, rank: 12 }] },
    }),
    makeModel('openai/gpt-6-luna', {
      pricing: { prompt: '0.00000102', completion: '0.0000051' },
      benchmarks: { artificial_analysis: { intelligence_index: 53 }, design_arena: [{ category: 'gamedev', elo: 1415, rank: 11 }] },
    }),
    makeModel('google/gemini-4-hydrogen', {
      pricing: { prompt: '0.00000098', completion: '0.0000049' },
      benchmarks: { artificial_analysis: { intelligence_index: 52 }, design_arena: [{ category: 'gamedev', elo: 1408, rank: 13 }] },
    }),
    makeModel('openai/gpt-6-astra', {
      pricing: { prompt: '0.000015', completion: '0.000075' },
      benchmarks: { artificial_analysis: { intelligence_index: 68 }, design_arena: [{ category: 'gamedev', elo: 1530, rank: 1 }] },
    }),
  ];

  const run = (argv: string[]) =>
    planBenchCli(
      argv,
      async () => catalog,
      async (ids, effort) =>
        fetchModels(
          ids,
          effort,
          async () => new Response(JSON.stringify({ data: catalog }), { status: 200 })
        ),
      4
    );

  it('provides comprehensive explanations in --help', async () => {
    const plan = await run(['--help']);
    expect(plan.kind).toBe('help');
    expect(plan.output).toBe(HELP);
    for (const term of [
      '--players',
      '--by',
      '--group-by',
      '--differ',
      '--where',
      '--scale',
      '--combine',
      '--max-spread',
      '--missing',
      '--tolerance',
      '--tie-at',
      '--tie-method',
      '--tiebreak',
      '--every-combination',
      '--tiers',
      '--pick',
      '--characteristics',
      'arena-rank',
      'Borda count',
      'centroid',
      'FNV-1a',
    ]) {
      expect(plan.output).toContain(term);
    }
  });

  it('automatically promotes the decided group of 3 into --players ready for dry-run or match play', async () => {
    const plan = await run(['--by', 'cost,intelligence,arena-rank', '--differ', 'provider', '--dry-run']);
    expect(plan.kind).toBe('play');
    if (plan.kind !== 'play') return;
    expect(plan.players).toHaveLength(3);
    expect(new Set(plan.players)).toEqual(
      new Set(['anthropic/claude-haiku-5.5', 'openai/gpt-6-luna', 'google/gemini-4-hydrogen'])
    );
    expect(plan.models.size).toBe(3);
    expect(plan.settings.dryRun).toBe(true);
    expect(plan.grouping).toMatchObject({
      mode: 'top',
      pick: 1,
      by: ['cost', 'intelligence', 'arena-rank'],
      differ: ['provider'],
    });
    expect(plan.output).toContain('Selected --players:');
  });

  it('supports --list, --characteristics, --every-combination --pick, and --tiers --pick', async () => {
    const charsPlan = await run(['--characteristics']);
    expect(charsPlan.kind).toBe('inspect');
    expect(charsPlan.output).toContain('arena-gamedev-rank');

    const listPlan = await run(['--group-by', 'cost,intelligence', '--list']);
    expect(listPlan.kind).toBe('inspect');
    expect(listPlan.output).toContain('Selected --players:');

    const sweepInspect = await run(['--by', 'cost,intelligence', '--every-combination']);
    expect(sweepInspect.kind).toBe('inspect');
    expect(sweepInspect.output).toContain('#3 [cost + intelligence]');

    const sweepTop = await run(['--by', 'cost,intelligence', '--every-combination', '--top', '3']);
    expect(sweepTop.kind).toBe('inspect');
    expect(sweepTop.output).toContain('#3.3');

    const sweepPick = await run(['--by', 'cost,intelligence', '--every-combination', '--pick', '3.2', '--dry-run']);
    expect(sweepPick.kind).toBe('play');
    if (sweepPick.kind === 'play') {
      expect(sweepPick.players).toHaveLength(3);
      expect(sweepPick.grouping).toMatchObject({ mode: 'every-combination', pick: 3, subPick: 2 });
    }

    const sweepTiers = await run(['--by', 'cost,intelligence', '--every-combination', '--tiers']);
    expect(sweepTiers.kind).toBe('inspect');
    expect(sweepTiers.output).toContain('disjoint tier');

    const tierPick = await run(['--by', 'cost', '--tiers', '--pick', '1', '--dry-run']);
    expect(tierPick.kind).toBe('play');
    if (tierPick.kind === 'play') expect(tierPick.players).toHaveLength(3);

    // Multi-pick: comma-separated, ranges, repeated --pick, and compound --every-combination ranges
    const multiStandard = await run(['--by', 'cost,intelligence', '--pick', '1,2,3', '--dry-run']);
    expect(multiStandard.kind).toBe('play');
    if (multiStandard.kind === 'play') {
      expect(multiStandard.matchups).toHaveLength(3);
      expect(multiStandard.models.size).toBe(4);
      expect(multiStandard.output).toContain('Selected 3 trios -> --players:');
    }

    const multiRange = await run(['--by', 'cost,intelligence', '--pick', '1..3', '--pick', '4', '--dry-run']);
    expect(multiRange.kind).toBe('play');
    if (multiRange.kind === 'play') {
      expect(multiRange.matchups).toHaveLength(4);
      expect(multiRange.matchups.map((m) => m.grouping?.pick)).toEqual([1, 2, 3, 4]);
    }

    const multiSweep = await run([
      '--by',
      'cost,intelligence',
      '--every-combination',
      '--pick',
      '1.1,3.1..3',
      '--dry-run',
    ]);
    expect(multiSweep.kind).toBe('play');
    if (multiSweep.kind === 'play') {
      expect(multiSweep.matchups).toHaveLength(4);
      expect(multiSweep.matchups.map((m) => [m.grouping?.pick, m.grouping?.subPick ?? 1])).toEqual([
        [1, 1],
        [3, 1],
        [3, 2],
        [3, 3],
      ]);
    }

    await expect(run(['--by', 'cost', '--pick', '3..1'])).rejects.toThrow('end must be >= start');
    await expect(run(['--by', 'cost,intelligence', '--every-combination', '--pick', '1.1..2.3'])).rejects.toThrow(
      'stay within one combination'
    );
    await expect(run(['--players', 'baseline,baseline,bot', '--by', 'cost'])).rejects.toThrow('cannot be used together');
  });
});
