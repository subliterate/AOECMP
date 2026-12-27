import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { CIVILIZATIONS } from '../data/civilizations';
import { CivId } from '../engine/types';
import {
  availableCharacteristics,
  buildPool,
  Characteristic,
  characteristic,
  Combine,
  COMBINES,
  CombinationRow,
  CombinationTierRow,
  Context,
  everyCombination,
  everyCombinationTiers,
  findGroups,
  formatValue,
  formatWeighted,
  Group,
  GroupOptions,
  GroupResult,
  MAX_COMBINATION_CHARACTERISTICS,
  MISSINGS,
  parseByList,
  parseDifferList,
  parseTiebreakList,
  Pool,
  Scale,
  SCALES,
  splitIntoTiers,
  TIE_METHODS,
  TieMethod,
  TierResult,
  Weighted,
} from './lineup';
import { checkModels, ModelInfo, OpenRouterModel } from './openrouter';
import type { ChainCliOptions } from './chainCli';
import type { ChainFormat } from './decisionChain';
import { SYSTEM_PROMPT } from './prompt';

export const HELP = `Play benchmark matches between three models on OpenRouter, group OpenRouter models
into matched trios of three by any combination of characteristics, or inspect full
Question -> Reasoning (CoT) -> Decision chains from saved matches.

USAGE
  npm run bench -- --players <a>,<b>,<c> [match options] [chain options]
  npm run bench -- --by <characteristics> [grouping options] [match options] [chain options]
  npm run bench -- --characteristics [pool filter options]
  npm run bench -- --inspect [latest|all|<file-or-substring>] [chain options]
  npm run chains -- [latest|all|<file-or-substring>] [chain options]

  Either name the three players yourself with --players, or describe what makes three models
  comparable with --by. Once a group of three is decided, its three model ids automatically
  become --players (use --dry-run to check prices for free, or --list to inspect without playing).

  Players in --players: an OpenRouter model id (such as anthropic/claude-haiku-5.5), "baseline" or "bot".
  Reads OPENROUTER_API_KEY from the environment or from a .env file when playing a live match.

MATCH OPTIONS
  --players <a>,<b>,<c>       three players separated by commas (cannot be combined with --by)
  --max-usd <n>               spending cap in USD for all matches together         (default 2)
  --games <n>                 matches to play, rotating starting slots             (default 1; multiples of 3 even out slots)
  --parallel <n>              matches to play at the same time, up to CPU cores    (default 1)
  --minutes <n>               game time limit in minutes                           (default 12)
  --every <n>                 game seconds between model decisions                 (default 15)
  --effort <level>            reasoning effort sent to reasoning models            (default low)
  --max-tokens <n>            output token limit per reply, including reasoning    (default 4000)
  --civ <name>                civilization for all players                         (default britons)
                              choices: ${Object.keys(CIVILIZATIONS).join(', ')}
  --seed <text>               map seed                                             (default BENCH)
  --dry-run                   resolve models and show prices, without paid calls
  --help, -h                  show this complete guide

REASONING & DECISION CHAIN OPTIONS (COT CAPTURE, CLI ANALYSIS & EXPORT)
  --inspect [target]          inspect Question -> Reasoning (CoT) -> Decision chains from saved matches
                              without calling any API. <target> can be "latest" (default), "all", a file
                              path, or a filename substring in bench-results/ (such as "game3")
  --chains, --print-chains    print full Question -> Reasoning -> Decision chains after each played match
                              (or inspect the latest saved match when used without --players / --by)
  --format <fmt>              output format for --inspect / --chains (default text):
                                text        readable terminal view of Question, full CoT, and Decision diff
                                markdown    Markdown report (alias: md)
                                html        standalone full-page HTML report (separate from the main page;
                                            pass a directory in --out to split into index.html + per-match pages)
                                html-pages  dedicated index.html + one separate full-page HTML file per match
                                            (aliases: html-dir, html-site; default dir: bench-results/chains-html)
                                json        structured JSON document with match metadata and chains[]
                                jsonl       one self-contained JSON chain per line for jq / Python / pandas
  --player <slot|model>       filter chains to slot 0, 1, 2 or a model name substring (e.g. "mimo")
  --turn <n | a..b>           filter chains to a player turn number or inclusive range (e.g. 3 or 1..5)
  --problems                  only show turns with API errors, token cutoffs, retries, or rejected orders
  --search <text>             filter chains matching text in CoT, notes, problems, or order changes
  --full-question             include the verbatim Observation JSON prompt on every turn in text/markdown
  --raw-reply                 always include the raw model JSON reply on every turn in text/markdown
  --out, --chains-out <path>  write the formatted decision chains to a file on disk

GROUPING OPTIONS (USER-CHOSEN PARAMETERS & COMBINATORIAL SEARCH)
  --by, --group-by <list>     comma-separated characteristics the 3 models should share.
                              You have complete autonomy: nothing is assumed unless you list it.
                              Each item is <name>[:<weight>][:<scale>], in either modifier order:
                                cost                  equal weight (1), default --scale
                                cost:2,size:1         cost weighted 2x relative to size
                                intelligence:rank     compare intelligence by pool rank (0..1)
                                cost:2:log            weight 2 on a logarithmic scale
  --differ <list>             comma-separated characteristics on which all 3 models MUST differ
                              (for example --differ provider for three different labs; numeric
                              characteristics must be separated by more than --tolerance)
  --where <cond[,cond...]>    pre-filter the OpenRouter candidate pool before grouping (repeatable).
                              Syntax: <characteristic><op><value>, where <op> is =, !=, <, <=, >, >=.
                              Use | for OR and a..b for inclusive ranges with = or !=:
                                --where "cost<=0.02,context>=128k"
                                --where "provider=anthropic|openai|google"
                                --where "size=7b..70b" --where "arena-rank<=30"
  --models <globs>            only consider model ids matching comma-separated * wildcards
                              (for example --models "anthropic/*,openai/*,google/*,qwen/*")
  --exclude <globs>           exclude model ids matching comma-separated * wildcards
                              (for example --exclude "*preview*,*audio*")
  --with <id[,id]>            anchor 1 or 2 specific OpenRouter model ids in the trio and search all
                              combinations for the remaining 2 or 1 most similar models
  --scale <mode>              default 0..1 normalization for numeric characteristics (default auto):
                                auto    log10 for cost, price-in, price-out, size, active, context,
                                        max-output; linear for dates, benchmark scores and ranks
                                linear  min-max linear scaling across the filtered pool
                                log     log10 scaling across the filtered pool (zeros placed just below min)
                                rank    even 0..1 spacing by average rank in the filtered pool
  --combine <mean|max>        how per-characteristic spreads combine into one trio score (default mean):
                                mean    weighted arithmetic mean of spreads across --by
                                max     worst weighted spread on any --by characteristic (Chebyshev)
  --max-spread <0..1>         discard any trio whose spread on any single --by characteristic exceeds
                              this normalized 0..1 cap (for example --max-spread 0.12)
  --missing <mode>            how models lacking a chosen characteristic are handled (default exclude):
                                exclude   drop models missing any --by or --differ characteristic
                                penalize  keep them, adding a >=0.5 (1 missing) or 1.0 (2+ missing) spread
                                skip      score each trio on characteristics known for >=2 of its models
  --top <n>                   number of top candidate trios to display (default 1, or 5 with --list;
                              with --every-combination, shows top <n> trios for EACH combination;
                              with --tiers, caps how many tiers are printed)
  --pick <n | c.r>            1-based trio index (from --top or --tiers), or <comb>[.<rank>] for
                              --every-combination (e.g. --pick 7 or --pick 7.3), to promote
                              automatically into --players (default 1 for standard --by)
  --tiers                     partition the filtered pool into disjoint (non-overlapping) 3-model
                              tiers from lowest to highest, refined by 2-opt swaps; can be combined
                              with --every-combination for disjoint tiers per combination
  --every-combination         combinatorial parameter sweep: evaluate all 2^k - 1 non-empty subsets
                              of k --by characteristics (up to ${MAX_COMBINATION_CHARACTERISTICS}, i.e. ${2 ** MAX_COMBINATION_CHARACTERISTICS - 1} combinations). Shows 1
                              trio per subset by default; add --top <n> for <n> trios per subset,
                              --tiers for disjoint tiers per subset, and --pick <c[.r]> to play one
  --list                      print the grouped trio(s) and resolved --players string, then exit
  --characteristics           query OpenRouter and list every characteristic, model coverage and range
  --variants                  keep :free, :tee, :batch and ~latest aliases separate instead of merging
  --all-models                include models that cannot play live matches (no structured_outputs,
                              variable router pricing, or incompatible --effort) for catalog exploration

POSITION & TIE-BREAKING OPTIONS (WHEN 2 OR 3 MODELS ARE SIMILAR ON >=2 CHARACTERISTICS)
  --tolerance <0..1>          maximum normalized difference (0..1) on a numeric characteristic for two
                              models to count as having a similar value (default 0.05 = 5% of pool span;
                              categorical characteristics require an exact match)
  --tie-at <n>                number of --by characteristics on which two models must be similar before
                              the algorithmic position resolver decides their slots (default 2; becomes 1
                              automatically when --by has only a single characteristic)
  --tie-method <method>       algorithmic method that assigns seats 1, 2, 3 (--players order) within
                              connected components of models similar on >= --tie-at characteristics, and
                              breaks ties between equally tight trios (default cascade):
                                cascade   --tiebreak -> weighted Borda count -> group centroid distance
                                          -> deterministic seeded FNV-1a hash
                                borda     --tiebreak -> weighted Borda count (sum of weighted pool ranks
                                          across numeric --by characteristics) -> seeded FNV-1a hash
                                centroid  --tiebreak -> weighted Euclidean (L2) distance to the trio's
                                          normalized centroid (most central/balanced first) -> seeded hash
                                hash      --tiebreak -> seeded FNV-1a hash (unbiased across lab names)
  --tiebreak <list>           optional comma-separated <characteristic>[:asc|:desc] priority keys checked
                              first by --tie-method (for example --tiebreak intelligence:desc,cost:asc)
  --tie-seed <text>           seed for the deterministic FNV-1a hash step (defaults to --seed)

AVAILABLE CHARACTERISTICS
  Cost & pricing
    cost                      worst-case USD per benchmark decision (uses --max-tokens; matches --dry-run)
    price-in                  input token price in USD per 1M tokens
    price-out                 output/reasoning token price in USD per 1M tokens

  Model size & token limits
    size                      total parameter count in billions (from id, name, HF slug or description)
    active                    active parameters per token in billions (MoE active count, or size if dense)
    context                   context window in tokens
    max-output                maximum completion tokens

  Dates
    released                  date the model was added to OpenRouter (YYYY-MM-DD)
    knowledge                 reported knowledge cutoff date (YYYY-MM-DD)

  Benchmark scores & ranks (from OpenRouter's Artificial Analysis & Design Arena metadata)
    intelligence              Artificial Analysis Intelligence Index (combined benchmark score)
    coding                    Artificial Analysis Coding Index
    coding-agent              Artificial Analysis Coding Agent Index
    agentic                   Artificial Analysis Agentic Index
    strategy                  Artificial Analysis Strategy and Operations Index
    decision                  Artificial Analysis Decision Index
    engineering               Artificial Analysis Engineering Index
    economics                 Artificial Analysis Economics Index
    finance                   Artificial Analysis Finance and Accounting Index
    legal                     Artificial Analysis Legal Index
    healthcare                Artificial Analysis Healthcare and Medical Index
    multilingual              Artificial Analysis Multilingual Index
    cyber                     Artificial Analysis Cyber Index
    openness                  Artificial Analysis Openness Index
    arena                     Design Arena Elo rating, averaged across all rated categories
    arena-rank                Design Arena leaderboard rank (#1 is top), averaged across rated categories
    arena-win-rate            Design Arena win rate (%), averaged across rated categories
    arena-<category>          Design Arena Elo in a specific category (e.g. arena-gamedev, arena-website,
                              arena-codecategories, arena-3d, arena-fullstack; see --characteristics)
    arena-<category>-rank     Design Arena rank in a specific category (e.g. arena-gamedev-rank)
    (Tip: append :rank to ANY numeric characteristic in --by, e.g. intelligence:rank or cost:rank,
    or pass --scale rank, to group models by their relative rank in the candidate pool.)

  Categorical traits
    provider                  lab prefix from the model id (anthropic, openai, google, qwen, deepseek, ...)
    open-weight               whether model weights are open: yes or no
    reasoning                 reasoning mode: always, optional or none
    modality                  accepted input modalities (such as text, text+image, text+image+file)
    output-modality           produced output modalities (such as text, text+image)
    tokenizer                 tokenizer family (such as GPT, Claude, Gemini, Qwen, DeepSeek)
    moderated                 whether top provider applies content moderation: yes or no

HOW COMBINATORIAL GROUPING & POSITION RESOLUTION WORK
  1. Pool: OpenRouter's live catalog is filtered to playable non-router models at --effort (unless
     --all-models is set), narrowed by --models, --exclude and --where, and deduplicated across
     :free/:tee/:batch/~latest variants (unless --variants is set).
  2. Combinatorial search: Every valid 3-model combination C(n, 3) in the pool is evaluated using exact
     branch-and-bound pruning. Numeric characteristics are normalized onto 0..1 (--scale); a trio's
     spread on each characteristic is max - min (or 0 / 0.5 / 1 for 1 / 2 / 3 distinct categories),
     combined via --combine (mean or max) and gated by --differ and --max-spread.
  3. Seat order & alike models: Seats 1, 2, 3 (--players order) start from lowest to highest overall
     position. If ANY 2 or 3 models in the trio are similar (within --tolerance, or same category) on
     --tie-at (default 2) or more characteristics, they form a connected similarity component and
     --tie-method (default cascade: --tiebreak -> weighted Borda count -> centroid distance -> seeded
     FNV-1a hash) decides their exact positions and reports which step decided each pair.

EXAMPLES
  # Inspect all live characteristics and how many playable OpenRouter models report each one
  npm run bench -- --characteristics

  # Group 3 models from different labs with similar cost and intelligence, and check prices for free
  npm run bench -- --by cost,intelligence --differ provider --dry-run

  # Group open-weight models of similar total size, active size, and context window (inspect top 5)
  npm run bench -- --by size,active,context --where open-weight=yes --list

  # Group by cost, size, and Design Arena rank, breaking close positions by highest intelligence first
  npm run bench -- --by cost:2,size:1,arena-rank:1 --tiebreak intelligence:desc --dry-run

  # Sweep all 2^3 - 1 = 7 subsets with 3 examples per subset, then dry-run subset #7's 2nd trio
  npm run bench -- --by cost,size,intelligence --every-combination --top 3
  npm run bench -- --by cost,size,intelligence --every-combination --pick 7.2 --dry-run

  # Split budget models into disjoint tiers of 3 and play 3 rotated games with tier #2
  npm run bench -- --by cost,intelligence --where "cost<=0.02" --tiers
  npm run bench -- --by cost,intelligence --where "cost<=0.02" --tiers --pick 2 --games 3 --max-usd 3

  # Find the 2 models from other labs closest in cost and coding score to anthropic/claude-haiku-5.5
  npm run bench -- --by cost,coding --differ provider --with anthropic/claude-haiku-5.5 --dry-run

  # Inspect Question -> Reasoning (CoT) -> Decision chains from the latest saved match or export HTML / JSONL
  npm run chains
  npm run chains -- latest --player 1 --turn 1..5 --full-question
  npm run chains -- latest --format html --out cot-report.html
  npm run chains -- all --format html-pages --out cot-reports/
  npm run chains -- all --problems --format markdown --out problem-turns.md
  npm run chains -- 2026-12-26 --format jsonl --out chains.jsonl`;

export interface MatchSettings {
  maxUsd: number;
  games: number;
  parallel: number;
  minutes: number;
  every: number;
  effort: string;
  maxTokens: number;
  civ: CivId;
  seed: string;
  dryRun: boolean;
}

export interface GroupingMetadata {
  mode: 'top' | 'tiers' | 'every-combination' | 'every-combination-tiers';
  pick: number;
  subPick?: number;
  by: string[];
  differ: string[];
  where: string[];
  scale: Scale;
  combine: Combine;
  tolerance: number;
  tieAt: number;
  tieMethod: TieMethod;
  tiebreak: string[];
  score: number;
}

export type CliPlan =
  | { kind: 'help'; output: string }
  | { kind: 'inspect'; output: string }
  | { kind: 'chains'; target: string; chainOptions: ChainCliOptions; output: string }
  | {
      kind: 'play';
      players: string[];
      models: Map<string, ModelInfo>;
      settings: MatchSettings;
      grouping?: GroupingMetadata;
      chainOptions?: ChainCliOptions;
      output: string;
    };

function positive(name: string, value: string, whole = false): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || (whole && !Number.isInteger(n))) {
    throw new Error(`--${name} must be a positive ${whole ? 'whole ' : ''}number`);
  }
  return n;
}

function parsePick(value: string, allowCompound: boolean): { main: number; sub: number } {
  const parts = value.trim().split(/[.:-]/);
  if (allowCompound && parts.length === 2) {
    return { main: positive('pick', parts[0], true), sub: positive('pick', parts[1], true) };
  }
  if (parts.length !== 1) {
    throw new Error(
      allowCompound
        ? '--pick must be <combination> or <combination>.<rank> (such as 7 or 7.2)'
        : '--pick must be a positive whole number'
    );
  }
  return { main: positive('pick', parts[0], true), sub: 1 };
}

function unitInterval(name: string, value: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1) throw new Error(`--${name} must be a number between 0 and 1`);
  return n;
}

function oneOf<T extends string>(name: string, value: string, choices: readonly T[]): T {
  const lower = value.trim().toLowerCase();
  if ((choices as readonly string[]).includes(lower)) return lower as T;
  throw new Error(`--${name} must be one of ${choices.join(', ')}`);
}

const splitCsv = (items: string[]): string[] => items.flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean);

function formatPoolSteps(pool: Pool, dropped: { key: string; count: number }[]): string {
  const parts = pool.steps.map((s, i) => (i === 0 ? `${s.left} ${s.label}` : `${s.left} ${s.label}`));
  let left = pool.entries.length;
  for (const d of dropped) {
    left -= d.count;
    parts.push(`${left} with known ${d.key}`);
  }
  return `Pool: ${parts.join(' -> ')}`;
}

function displayColumns(chars: Map<string, Characteristic>, opts: GroupOptions, byOverride?: Weighted[]): Characteristic[] {
  const seen = new Set<string>();
  const keys = [
    ...(byOverride ?? opts.by).map((w) => w.key),
    ...opts.differ,
    ...opts.tiebreak.map((t) => t.key),
  ];
  const cols: Characteristic[] = [];
  for (const k of keys) {
    if (seen.has(k)) continue;
    seen.add(k);
    cols.push(characteristic(chars, k));
  }
  return cols;
}

function formatGroupBlock(
  label: string,
  group: Group,
  chars: Map<string, Characteristic>,
  opts: GroupOptions,
  selected: boolean,
  byOverride?: Weighted[]
): string[] {
  const activeBy = byOverride ?? opts.by;
  const cols = displayColumns(chars, opts, activeBy);
  const spreadDetail = activeBy
    .map((w, i) => `${formatWeighted(w)} ${Number.isNaN(group.spreads[i]) ? 'n/a' : group.spreads[i].toFixed(4)}`)
    .join(', ');
  const tag = selected ? '  [selected -> --players]' : '';
  const lines = [`${label}  spread ${group.score.toFixed(4)} (${spreadDetail})${tag}`];
  const idWidth = Math.max(...group.members.map((m) => m.id.length));
  group.members.forEach((m, idx) => {
    const metrics = cols.map((c) => `${c.key}=${formatValue(c, m.values.get(c.key) ?? null)}`).join('  ');
    lines.push(`  ${idx + 1}. ${m.id.padEnd(idWidth)}  ${metrics}`);
  });
  for (const note of group.alike) {
    lines.push(`  position: ${note.first} before ${note.second} (similar on ${note.on.join(', ')}; decided by ${note.decidedBy})`);
  }
  return lines;
}

export function renderCharacteristicsReport(models: OpenRouterModel[], chars: Map<string, Characteristic>, pool: Pool): string {
  const lines: string[] = [formatPoolSteps(pool, []), ''];
  const rows = [...chars.values()].map((c) => {
    const known = pool.entries.map((e) => e.values.get(c.key) ?? null).filter((v) => v !== null);
    let summary = '-';
    if (known.length > 0) {
      if (c.kind === 'number') {
        const nums = known as number[];
        let lo = Infinity;
        let hi = -Infinity;
        for (const v of nums) {
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        summary = lo === hi ? formatValue(c, lo) : `${formatValue(c, lo)} .. ${formatValue(c, hi)}`;
      } else {
        const counts = new Map<string, number>();
        for (const v of known) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
        const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        summary = top.slice(0, 4).map(([k]) => k).join(', ') + (top.length > 4 ? `, +${top.length - 4} more` : '');
      }
    }
    const kind = c.kind === 'category' ? 'category' : `number (${c.log ? 'log' : 'linear'})`;
    return { key: c.key, kind, count: `${known.length}/${pool.entries.length}`, summary, about: c.about };
  });
  const kw = Math.max(14, ...rows.map((r) => r.key.length));
  const tw = Math.max(15, ...rows.map((r) => r.kind.length));
  const cw = Math.max(8, ...rows.map((r) => r.count.length));
  const sw = Math.max(18, ...rows.map((r) => Math.min(28, r.summary.length)));
  lines.push(
    `${'Characteristic'.padEnd(kw)}  ${'Kind (auto)'.padEnd(tw)}  ${'Models'.padStart(cw)}  ${'Range / values'.padEnd(sw)}  Description`
  );
  lines.push(`${'-'.repeat(kw)}  ${'-'.repeat(tw)}  ${'-'.repeat(cw)}  ${'-'.repeat(sw)}  -----------`);
  for (const r of rows) {
    const sumCell = r.summary.length > sw ? `${r.summary.slice(0, sw - 1)}…` : r.summary.padEnd(sw);
    lines.push(`${r.key.padEnd(kw)}  ${r.kind.padEnd(tw)}  ${r.count.padStart(cw)}  ${sumCell}  ${r.about}`);
  }
  lines.push(`\nCatalog total: ${models.length} OpenRouter entries, ${chars.size} characteristics available.`);
  return lines.join('\n');
}

/**
 * Parses CLI arguments, runs model grouping or characteristic listing when requested, and returns
 * either help/inspection text or the resolved 3-player match plan ready to execute.
 */
export async function planBenchCli(
  rawArgv: string[],
  loadModelList: () => Promise<OpenRouterModel[]>,
  loadModelsById: (ids: string[], effort: string) => Promise<Map<string, ModelInfo>>,
  maxParallel = availableParallelism()
): Promise<CliPlan> {
  const cleanedArgs = rawArgv.filter((a) => a !== '--');
  const normalizedArgs: string[] = [];
  for (let i = 0; i < cleanedArgs.length; i++) {
    const arg = cleanedArgs[i];
    if (arg === '--inspect') {
      const next = cleanedArgs[i + 1];
      if (!next || next.startsWith('-')) {
        normalizedArgs.push('--inspect=latest');
        continue;
      }
    }
    normalizedArgs.push(arg);
  }

  const { values, positionals } = parseArgs({
    args: normalizedArgs,
    allowPositionals: true,
    options: {
      players: { type: 'string' },
      'max-usd': { type: 'string', default: '2' },
      games: { type: 'string', default: '1' },
      parallel: { type: 'string', default: '1' },
      minutes: { type: 'string', default: '12' },
      every: { type: 'string', default: '15' },
      effort: { type: 'string', default: 'low' },
      'max-tokens': { type: 'string', default: '4000' },
      civ: { type: 'string', default: 'britons' },
      seed: { type: 'string', default: 'BENCH' },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      // Chain capture / inspection options
      inspect: { type: 'string' },
      chains: { type: 'boolean', default: false },
      'print-chains': { type: 'boolean', default: false },
      format: { type: 'string', default: 'text' },
      player: { type: 'string' },
      turn: { type: 'string' },
      problems: { type: 'boolean', default: false },
      search: { type: 'string' },
      'full-question': { type: 'boolean', default: false },
      'raw-reply': { type: 'boolean', default: false },
      out: { type: 'string' },
      'chains-out': { type: 'string' },
      // Grouping options
      by: { type: 'string' },
      'group-by': { type: 'string' },
      differ: { type: 'string' },
      where: { type: 'string', multiple: true },
      models: { type: 'string', multiple: true },
      exclude: { type: 'string', multiple: true },
      with: { type: 'string', multiple: true },
      scale: { type: 'string', default: 'auto' },
      combine: { type: 'string', default: 'mean' },
      'max-spread': { type: 'string' },
      missing: { type: 'string', default: 'exclude' },
      tolerance: { type: 'string', default: '0.05' },
      'tie-at': { type: 'string', default: '2' },
      'tie-method': { type: 'string', default: 'cascade' },
      tiebreak: { type: 'string' },
      'tie-seed': { type: 'string' },
      top: { type: 'string' },
      pick: { type: 'string' },
      tiers: { type: 'boolean', default: false },
      'every-combination': { type: 'boolean', default: false },
      list: { type: 'boolean', default: false },
      characteristics: { type: 'boolean', default: false },
      variants: { type: 'boolean', default: false },
      'all-models': { type: 'boolean', default: false },
    },
  });

  if (values.help) return { kind: 'help', output: HELP };
  if (values.out && values['chains-out']) throw new Error('Pass either --out or --chains-out, not both');
  const rawFormat = oneOf('format', values.format, [
    'text',
    'markdown',
    'md',
    'json',
    'jsonl',
    'html',
    'html-pages',
    'html-dir',
    'html-site',
  ] as const);
  const format: ChainFormat =
    rawFormat === 'md'
      ? 'markdown'
      : rawFormat === 'html-dir' || rawFormat === 'html-site'
        ? 'html-pages'
        : rawFormat;
  const outPath = values.out ?? values['chains-out'];
  const printChains = Boolean(values.chains || values['print-chains']);
  const chainOptions: ChainCliOptions = {
    enabled: Boolean(printChains || outPath || values.inspect !== undefined),
    format,
    ...(values.player !== undefined ? { player: values.player } : {}),
    ...(values.turn !== undefined ? { turn: values.turn } : {}),
    problemsOnly: Boolean(values.problems),
    ...(values.search !== undefined ? { search: values.search } : {}),
    fullQuestion: Boolean(values['full-question']),
    rawReply: Boolean(values['raw-reply']),
    ...(outPath !== undefined ? { outPath } : {}),
  };

  if (values.by && values['group-by']) throw new Error('Pass either --by or --group-by, not both');
  const byText = values.by ?? values['group-by'];
  const hasGroupingMode = Boolean(byText || values.tiers || values['every-combination'] || values.list);

  // Saved-match chain inspection mode (`--inspect [target]` or standalone `--chains`)
  if (values.inspect !== undefined || (printChains && !values.players && !hasGroupingMode && !values.characteristics)) {
    if (values.players || hasGroupingMode || values.characteristics) {
      throw new Error('--inspect cannot be combined with --players, --by, or --characteristics (use --chains when playing a match)');
    }
    if (positionals.length > 1 || (positionals.length === 1 && values.inspect && values.inspect !== 'latest')) {
      throw new Error(`Unexpected extra argument "${positionals[positionals.length - 1]}"`);
    }
    const target = positionals[0] ?? values.inspect ?? 'latest';
    return { kind: 'chains', target, chainOptions, output: '' };
  }
  if (positionals.length > 0) {
    throw new Error(`Unexpected argument "${positionals[0]}" (use --inspect ${positionals[0]} to inspect a saved match)`);
  }
  if (!values.players && !hasGroupingMode && !values.characteristics) {
    return { kind: 'help', output: HELP };
  }
  if (values.players && (hasGroupingMode || values.characteristics)) {
    throw new Error('--players and --by cannot be used together (use --with <model> to build a group around one or two chosen models)');
  }

  const maxUsd = positive('max-usd', values['max-usd']);
  const games = positive('games', values.games, true);
  const parallel = positive('parallel', values.parallel, true);
  // More matches than cores slow each other down without finishing sooner
  if (parallel > maxParallel) throw new Error(`--parallel can be at most ${maxParallel} on this computer, one per processor core`);
  const minutes = positive('minutes', values.minutes);
  const every = positive('every', values.every);
  const maxTokens = positive('max-tokens', values['max-tokens'], true);
  if (!Object.hasOwn(CIVILIZATIONS, values.civ)) throw new Error(`--civ must be one of ${Object.keys(CIVILIZATIONS).join(', ')}`);

  const settings: MatchSettings = {
    maxUsd,
    games,
    parallel,
    minutes,
    every,
    effort: values.effort,
    maxTokens,
    civ: values.civ as CivId,
    seed: values.seed,
    dryRun: values['dry-run'],
  };
  const ctx: Context = { promptChars: SYSTEM_PROMPT.length + 4000, maxTokens };

  // Direct --players mode (no grouping requested)
  if (values.players) {
    const players = values.players.split(',').map((p) => p.trim());
    if (players.length !== 3 || players.some((p) => !p)) throw new Error('--players needs exactly three names separated by commas');
    const modelIds = players.filter((p) => p !== 'baseline' && p !== 'bot');
    const models = modelIds.length > 0 ? await loadModelsById(modelIds, values.effort) : new Map<string, ModelInfo>();
    return { kind: 'play', players, models, settings, chainOptions, output: '' };
  }

  // Grouping or characteristic-discovery mode
  const scale = oneOf('scale', values.scale, SCALES);
  const combine = oneOf('combine', values.combine, COMBINES);
  const missing = oneOf('missing', values.missing, MISSINGS);
  const tieMethod = oneOf('tie-method', values['tie-method'], TIE_METHODS);
  const tolerance = unitInterval('tolerance', values.tolerance);
  const maxSpread = values['max-spread'] !== undefined ? unitInterval('max-spread', values['max-spread']) : null;
  const tieAt = positive('tie-at', values['tie-at'], true);
  const parsedPick = values.pick !== undefined ? parsePick(values.pick, values['every-combination']) : undefined;
  const explicitTop = values.top !== undefined ? positive('top', values.top, true) : undefined;
  const requestedTop = explicitTop ?? (values.list ? 5 : 1);
  const withIds = splitCsv(values.with ?? []);
  const modelGlobs = splitCsv(values.models ?? []);
  const excludeGlobs = splitCsv(values.exclude ?? []);
  const whereConds = splitCsv(values.where ?? []);

  if (!values.characteristics && !byText) {
    throw new Error('Choose at least one characteristic with --by <list> (run with --characteristics or --help to see all options)');
  }

  const catalog = await loadModelList();
  const chars = availableCharacteristics(catalog);
  const pool = buildPool(catalog, chars, ctx, {
    effort: values.effort,
    allModels: values['all-models'],
    variants: values.variants,
    models: modelGlobs,
    exclude: excludeGlobs,
    where: whereConds,
    keep: withIds,
  });

  if (values.characteristics) {
    return { kind: 'inspect', output: renderCharacteristicsReport(catalog, chars, pool) };
  }

  const by = parseByList(chars, byText!);
  const differ = values.differ ? parseDifferList(chars, values.differ) : [];
  const overlap = differ.find((k) => by.some((w) => w.key === k));
  if (overlap) throw new Error(`Characteristic "${overlap}" cannot be in both --by (alike) and --differ (different)`);
  const tiebreak = values.tiebreak ? parseTiebreakList(chars, values.tiebreak) : [];
  const chosenPick = parsedPick?.main ?? 1;
  const chosenSubPick = parsedPick?.sub ?? 1;
  const top = values['every-combination']
    ? Math.max(requestedTop, chosenSubPick)
    : values.tiers
      ? requestedTop
      : Math.max(requestedTop, chosenPick);

  const groupOpts: GroupOptions = {
    by,
    differ,
    scale,
    combine,
    tolerance,
    tieAt,
    tieMethod,
    tiebreak,
    tieSeed: values['tie-seed'] ?? values.seed,
    maxSpread,
    missing,
    with: withIds,
    top,
  };

  const finalizeSelection = (
    chosen: Group,
    activeBy: Weighted[],
    mode: GroupingMetadata['mode'],
    pickIndex: number,
    lines: string[],
    subPickIndex?: number
  ): CliPlan => {
    const players = chosen.members.map((m) => m.id);
    lines.push('', `Selected --players: ${players.join(',')}`);
    if (values.list) return { kind: 'inspect', output: lines.join('\n') };
    const models = checkModels(catalog, players, values.effort);
    const grouping: GroupingMetadata = {
      mode,
      pick: pickIndex,
      ...(subPickIndex !== undefined && subPickIndex > 1 ? { subPick: subPickIndex } : {}),
      by: activeBy.map(formatWeighted),
      differ,
      where: whereConds,
      scale,
      combine,
      tolerance,
      tieAt,
      tieMethod,
      tiebreak: tiebreak.map((t) => `${t.key}${t.desc ? ':desc' : ''}`),
      score: Number(chosen.score.toFixed(6)),
    };
    return { kind: 'play', players, models, settings, grouping, chainOptions, output: lines.join('\n') };
  };

  if (values['every-combination'] && values.tiers) {
    const rows: CombinationTierRow[] = everyCombinationTiers(pool.entries, chars, groupOpts);
    const lines: string[] = [
      formatPoolSteps(pool, []),
      `Combinatorial tier sweep: ${rows.length} parameter combinations from --by ${by.map(formatWeighted).join(', ')} partitioned into disjoint tiers${explicitTop ? ` (showing up to ${explicitTop} per combination)` : ''} [scale: ${scale}, combine: ${combine}].`,
      '',
    ];
    rows.forEach((row, idx) => {
      const n = idx + 1;
      const comboName = row.by.map(formatWeighted).join(' + ');
      const allTiers = row.result.tiers;
      if (!allTiers.length) {
        lines.push(`#${n} [${comboName}]  no valid group of 3 (${row.result.poolSize} comparable models)`);
        return;
      }
      const limit = explicitTop ? Math.min(allTiers.length, Math.max(explicitTop, parsedPick?.main === n ? chosenSubPick : 0)) : allTiers.length;
      lines.push(`#${n} [${comboName}] — ${allTiers.length} disjoint tier${allTiers.length === 1 ? '' : 's'} across ${row.result.poolSize} models`);
      allTiers.slice(0, limit).forEach((g, tIdx) => {
        const rank = tIdx + 1;
        const selected = parsedPick?.main === n && chosenSubPick === rank && !values.list;
        lines.push(...formatGroupBlock(`  #${n}.${rank}`, g, chars, groupOpts, selected, row.by));
      });
      if (allTiers.length > limit) {
        lines.push(`  ... ${allTiers.length - limit} more tier${allTiers.length - limit === 1 ? '' : 's'} (raise --top or omit --top to list all)`);
      }
    });
    if (!parsedPick) {
      lines.push('', `Add --pick <1..${rows.length}>.<tier> (for example --pick ${rows.length}.1) to promote any tier directly into --players.`);
      return { kind: 'inspect', output: lines.join('\n') };
    }
    if (chosenPick > rows.length) throw new Error(`--pick ${chosenPick} is out of range; there are ${rows.length} combinations`);
    const pickedRow = rows[chosenPick - 1];
    if (chosenSubPick > pickedRow.result.tiers.length) {
      throw new Error(
        `--pick ${chosenPick}.${chosenSubPick} is out of range; combination #${chosenPick} formed ${pickedRow.result.tiers.length} tiers`
      );
    }
    return finalizeSelection(
      pickedRow.result.tiers[chosenSubPick - 1],
      pickedRow.by,
      'every-combination-tiers',
      chosenPick,
      lines,
      chosenSubPick
    );
  }

  if (values['every-combination']) {
    const rows: CombinationRow[] = everyCombination(pool.entries, chars, groupOpts);
    const multi = top > 1;
    const lines: string[] = [
      formatPoolSteps(pool, []),
      `Combinatorial sweep: ${rows.length} parameter combinations from --by ${by.map(formatWeighted).join(', ')}${multi ? `, top ${top} trios each` : ''} (scale: ${scale}, combine: ${combine}).`,
      '',
    ];
    rows.forEach((row, idx) => {
      const n = idx + 1;
      const comboName = row.by.map(formatWeighted).join(' + ');
      const groups = row.result.groups;
      if (!groups.length) {
        lines.push(`#${n} [${comboName}]  no valid group of 3 (${row.result.poolSize} comparable models)`);
      } else if (!multi) {
        const selected = parsedPick?.main === n && chosenSubPick === 1 && !values.list;
        lines.push(...formatGroupBlock(`#${n} [${comboName}]`, groups[0], chars, groupOpts, selected, row.by));
      } else {
        lines.push(`#${n} [${comboName}] — top ${groups.length} of ${row.result.possible.toLocaleString('en-US')} combinations (${row.result.poolSize} models)`);
        groups.forEach((g, gIdx) => {
          const rank = gIdx + 1;
          const selected = parsedPick?.main === n && chosenSubPick === rank && !values.list;
          lines.push(...formatGroupBlock(`  #${n}.${rank}`, g, chars, groupOpts, selected, row.by));
        });
      }
    });
    if (!parsedPick) {
      const hint = multi
        ? `Add --pick <1..${rows.length}>.<1..${top}> (for example --pick ${rows.length}.2) to promote any trio directly into --players (add --dry-run to check prices).`
        : `Add --top <n> for more trios per combination, --tiers for non-overlapping tiers, or --pick <1..${rows.length}>[.<rank>] to promote one into --players.`;
      lines.push('', hint);
      return { kind: 'inspect', output: lines.join('\n') };
    }
    if (chosenPick > rows.length) throw new Error(`--pick ${chosenPick} is out of range; there are ${rows.length} combinations`);
    const pickedRow = rows[chosenPick - 1];
    const chosen = pickedRow.result.groups[chosenSubPick - 1];
    if (!chosen) {
      throw new Error(
        `Combination #${chosenPick} (${pickedRow.by.map(formatWeighted).join(' + ')}) has only ${pickedRow.result.groups.length} valid group${pickedRow.result.groups.length === 1 ? '' : 's'}`
      );
    }
    return finalizeSelection(chosen, pickedRow.by, 'every-combination', chosenPick, lines, chosenSubPick);
  }

  if (values.tiers) {
    const tr: TierResult = splitIntoTiers(pool.entries, chars, groupOpts);
    const limit = explicitTop ? Math.min(tr.tiers.length, Math.max(explicitTop, parsedPick ? chosenPick : 0)) : tr.tiers.length;
    const lines: string[] = [
      formatPoolSteps(pool, tr.dropped),
      `Partitioned ${tr.poolSize} comparable models into ${tr.tiers.length} disjoint tiers of 3 on ${by.map(formatWeighted).join(', ')}.`,
      '',
    ];
    if (!tr.tiers.length) throw new Error('Could not form any valid group of 3 with these parameters');
    tr.tiers.slice(0, limit).forEach((g, idx) => {
      const n = idx + 1;
      lines.push(...formatGroupBlock(`Tier ${n}`, g, chars, groupOpts, parsedPick?.main === n && !values.list));
    });
    if (tr.tiers.length > limit) {
      lines.push(`... ${tr.tiers.length - limit} more tier${tr.tiers.length - limit === 1 ? '' : 's'} (omit --top to list all ${tr.tiers.length})`);
    }
    if (tr.leftOut.length) {
      lines.push(`Left out (${tr.leftOut.length}): ${tr.leftOut.map((e) => e.id).join(', ')}`);
    }
    if (!parsedPick) {
      lines.push('', `Add --pick <1..${tr.tiers.length}> to promote any tier directly into --players (add --dry-run to check prices).`);
      return { kind: 'inspect', output: lines.join('\n') };
    }
    if (chosenPick > tr.tiers.length) throw new Error(`--pick ${chosenPick} is out of range; only ${tr.tiers.length} tiers were formed`);
    return finalizeSelection(tr.tiers[chosenPick - 1], by, 'tiers', chosenPick, lines);
  }

  const res: GroupResult = findGroups(pool.entries, chars, groupOpts);
  const lines: string[] = [
    formatPoolSteps(pool, res.dropped),
    `Evaluated ${res.possible.toLocaleString('en-US')} combinations of 3 across ${res.poolSize} models on ${by.map(formatWeighted).join(', ')}${differ.length ? ` (differ: ${differ.join(', ')})` : ''} [scale: ${scale}, combine: ${combine}].`,
    '',
  ];
  if (!res.groups.length) {
    throw new Error(
      `No group of 3 models satisfied these constraints (${res.poolSize} comparable models after filtering). Try relaxing --where, --differ, or --max-spread.`
    );
  }
  if (chosenPick > res.groups.length) {
    throw new Error(`--pick ${chosenPick} is out of range; only ${res.groups.length} valid group${res.groups.length === 1 ? '' : 's'} found`);
  }
  const shown = res.groups.slice(0, Math.max(requestedTop, chosenPick));
  shown.forEach((g, idx) => {
    const n = idx + 1;
    lines.push(...formatGroupBlock(`#${n}`, g, chars, groupOpts, n === chosenPick));
  });
  return finalizeSelection(res.groups[chosenPick - 1], by, 'top', chosenPick, lines);
}
