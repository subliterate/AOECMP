# AOECMP

A benchmark where three AI models play a real-time strategy game against each other. The game is inspired by Age of Empires and runs in the browser. Real models play through [OpenRouter](https://openrouter.ai), and you can watch every match afterwards on the web page.

There are two ways to use it:

| Command | What it does | Needs an API key |
|---|---|---|
| `npm run bench` | Plays matches between **real models** in the terminal and saves them (including full CoT) | Yes |
| `npm run chains` | Prints or exports each turn's **Question → Reasoning (CoT) → Decision** chain | No |
| `npm run stats` | Runs full statistical analysis, single-model dossiers, 2-model comparisons, and CSV/MD/JSON/HTML exports | No |
| `npm run dev` | Opens the web page, to **watch saved matches** (with CoT inspector), browse `#analysis`, or play demo matches | No |

> The **Launch** button on the web page plays demo matches between scripted bots. The model names there only change the bots' settings, and no model is called. For real results, use `npm run bench`.

## Setup

### 1. Install

You need [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 20.12 or newer (check with `node --version`).

```bash
git clone https://github.com/subliterate/AOECMP.git
cd AOECMP
npm ci
```

Check that it works by playing a free match between scripted players:

```bash
npm run bench -- --players baseline,baseline,bot
```

### 2. Get an OpenRouter API key

1. Sign up at [openrouter.ai](https://openrouter.ai).
2. Add credit at [openrouter.ai/credits](https://openrouter.ai/credits).
3. Create a key at [openrouter.ai/keys](https://openrouter.ai/keys). Set a **credit limit** on it, as a backup to the benchmark's own spending cap.

### 3. Save the key

Create a file named `.env` in the project folder with this line:

```
OPENROUTER_API_KEY=your-key-here
```

Git ignores this file, so it won't be committed. Never put the key anywhere else in the project. An `OPENROUTER_API_KEY` environment variable also works, and is used instead of the file if both are set.

### 4. Check models and prices for free

```bash
npm run bench -- --players anthropic/claude-haiku-5.5,openai/gpt-6-luna,google/gemini-4-hydrogen --dry-run
```

This checks that each model exists and can be used, and shows the most a single decision could cost. It doesn't call the models or check your key. Model ids are listed at [openrouter.ai/models](https://openrouter.ai/models).

### 5. Play a match

Run the same command without `--dry-run`:

```bash
npm run bench -- --players anthropic/claude-haiku-5.5,openai/gpt-6-luna,google/gemini-4-hydrogen
```

**This spends OpenRouter credit**, up to $2 unless you change `--max-usd`.

### 6. Watch it

```bash
npm run dev
```

Open <http://localhost:5173> and choose the match under **Watch a saved match** (or click **Read CoT** / open <http://localhost:5173/#chains> for the dedicated full-page CoT reader). In Match-Replay, the **CoT Chains** inspector opens alongside the battlefield with both **Focused** (replay-synced single turn) and **All Turns** (continuous full-CoT stream) modes, **Jump to Question / Decision**, **Empire Fog**, and a **Full Page** button to read every turn's untruncated **1. Question** → **2. Reasoning (Full CoT)** → **3. Decision** on a separate full page. Watching is free.

### 7. Analyze all matches

On the same page, choose **Analyze all matches**, or open <http://localhost:5173/#analysis>. See [Analysis](#analysis) below.

`npm run dev` also makes the page reachable from other devices on your network. To prevent that, use `npx vite` instead.

## Benchmark options

Keep the `--` after `bench`, or npm takes the options for itself.

| Option | Meaning | Default |
|---|---|---|
| `--players a,b,c` | Three players: OpenRouter model ids, `baseline` or `bot` | required unless `--by` is used |
| `--max-usd` | Spending cap for all matches of the command together | `2` |
| `--games` | Matches to play, rotating starting positions | `1` |
| `--parallel` | Concurrent matches (`<n>`, `all`, or `<k>x` multiplier); OpenRouter runs can multiplex above CPU count (e.g. `48` or `4x`) across worker threads | all CPU cores/threads |
| `--max-per-model` | Max simultaneous in-flight API calls to any single OpenRouter model across all parallel matches | unlimited |
| `--minutes` | Time limit, in game minutes | `12` |
| `--every` | Game seconds between a model's decisions | `15` |
| `--effort` | Reasoning effort for every model; supported levels vary by model | `low` |
| `--max-tokens` | Output limit per reply, including reasoning | `4000` |
| `--civ` | Civilization for all players: `britons`, `franks`, `mongols`, `byzantines`, `chinese` or `teutons` | `britons` |
| `--seed` | Map seed; the same text gives the same map | `BENCH` |
| `--chains` | Print full Question → Reasoning (CoT) → Decision chains after each match | off |
| `--inspect` | Inspect Question → Reasoning → Decision chains from saved matches (`latest`, `all`, or file) | |
| `--format` | Chain output format: `text`, `markdown` (`md`), `html`, `html-pages`, `json`, or `jsonl` | `text` |
| `--chains-out` | Write formatted decision chains to a file on disk (alias `--out`) | |
| `--delete` | Delete saved match file(s) from `bench-results/` (`<file>`, substring, `latest`, `aborted`, or `all`; add `--dry-run` to preview) | |
| `--dry-run` | Check models and show prices (or preview `--delete`), without paid calls | off |
| `--help` | Full guide to match, chain-inspection, and model-grouping options | |

Two free scripted players are included: `baseline` gives simple orders through the same interface as the models, and `bot` is the web page's scripted bot.

### Inspecting Chain-of-Thought & Decision Chains in the CLI

Every benchmark call captures the model's verbatim game-state observation (**Question**), full Chain-of-Thought trace and structured reasoning blocks (**Reasoning**), and validated order diff, rejections, and in-game execution blocks (**Decision**). You can print them live after a match with `--chains`, or inspect and export saved matches at any time with `npm run chains`:

```bash
# View full Question -> Reasoning (CoT) -> Decision chains from the latest saved match
npm run chains

# Filter to one player/model, specific turns, or include verbatim Observation JSON prompts
npm run chains -- latest --player 1 --turn 1..5 --full-question

# Diagnose only turns with token cutoffs, retries, or rejected orders across all saved matches
npm run chains -- all --problems --format markdown --out problem-turns.md

# Export a standalone full-page HTML report (separate from the main page)
npm run chains -- latest --format html --out cot-report.html

# Export a main index.html + one separate full-page HTML file per match
npm run chains -- all --format html-pages --out cot-reports/

# Export structured JSONL (one decision chain per line) for Python / pandas / jq analysis
npm run chains -- all --format jsonl --out chains.jsonl

# Play a match and print all decision chains immediately when it finishes
npm run bench -- --players anthropic/claude-haiku-5.5,openai/gpt-6-luna,google/gemini-4-hydrogen --chains
```

### Grouping comparable models automatically

Instead of picking three model ids by hand, pass `--by` with any combination of characteristics (`cost`, `price-in`, `price-out`, `size`, `active`, `context`, `max-output`, `released`, `knowledge`, Artificial Analysis indices such as `intelligence` and `coding-agent`, Design Arena Elo and leaderboard rank `arena`, `arena-rank`, `arena-<category>`, `arena-<category>-rank`, or categories such as `provider`, `open-weight`, `reasoning`, `modality`, `tokenizer`). Nothing is assumed: only the characteristics you name are used, and once a group of three is decided its model ids automatically become `--players`.

```bash
# List every live OpenRouter characteristic, its model coverage and value range
npm run bench -- --characteristics

# Pick 3 models from different labs with similar cost, size and Design Arena rank (free price check)
npm run bench -- --by cost:2,size:1,arena-rank:1 --differ provider --dry-run

# Sweep all 2^k - 1 subsets (add --top 3 for 3 trios per subset, or --tiers for non-overlapping tiers)
npm run bench -- --by cost,size,intelligence --every-combination --top 3
npm run bench -- --by cost,size,intelligence --every-combination --pick 7.1..3 --dry-run

# Anchor 1 model with --with and play multiple matched trios under one --max-usd cap
npm run bench -- --by cost,intelligence --differ provider --with anthropic/claude-haiku-5.5 --pick 1,2,3 --games 3 --max-usd 5

# Partition budget models into disjoint tiers of 3 and play 3 rotated games with tiers #1 and #2
npm run bench -- --by cost,intelligence --where "cost<=0.02" --tiers --pick 1,2 --games 3
```

When two or three models in a chosen group are similar (within `--tolerance`, default `0.05`, or sharing a category) on `--tie-at` (default `2`) or more characteristics, an algorithmic cascade (`--tie-method`, default `cascade`: `--tiebreak` keys -> weighted Borda count across `--by` -> Euclidean distance to the group's centroid -> deterministic seeded FNV-1a hash) decides their exact seat positions in `--players` and prints which step decided each pair. Run `npm run bench -- --help` for the complete reference.

### Comparing models fairly

```bash
npm run bench -- --players anthropic/claude-haiku-5.5,openai/gpt-6-luna,google/gemini-4-hydrogen --games 12 --max-usd 5
```

- All available CPU cores/threads are used automatically across matches, combinatorial `--by` sweeps, and `--inspect` / `npm run chains`. For OpenRouter runs, you can also multiplex multiple matches per worker thread (for example `--parallel 4x` or `--parallel 48`) and cap per-model concurrency with `--max-per-model <n>` to prevent server-side queueing or `HTTP 429`.

- Use a multiple of 3 for `--games`. Each group of three shares a map, and every model plays each starting position once.
- A few matches are not enough to rank models. Play many, on several maps.
- Reply time counts in the game, so a busy computer or slow connection can affect results.

## Analysis

The analysis page works out statistics over every saved match, to show which models win and why. It opens with written findings, each marked with how strong its evidence is. The rest is interactive: filter by players and map, click a model to highlight it everywhere, click any mark to watch that match, and switch any chart to a table.

| Section | Questions it answers | Methods |
|---|---|---|
| Who wins | Who is best, and could it be luck? | Wilson intervals, exact binomial tests, Plackett-Luce ratings with bootstrap ranges, permutation test of starting positions |
| Match flow | When do players pull apart, and when is it decided? | Medians with quartiles, Kaplan-Meier survival, permutation log-rank test |
| Why | Which behaviour goes with winning, also within a single model? | Within-match rank correlations, paired permutation tests, effect sizes, false discovery correction, leave-one-out winner prediction, variance shares |
| Playing style | How does each model play? | Principal components, orders over time, army mix, attack targets |
| Thinking | How do speed, failures and cost compare? | Reply time distributions, host comparison, cost per win |

The first visit replays each match in the browser to measure it, which takes a second or two per match. The measurements are then kept in the browser. No model is called.

Matches that were stopped early, or that the current version of the game no longer replays exactly, are left out, and the page says so.

The `#analysis` page offers three views plus one-click **CSV / Markdown / HTML / JSON** exports:
- **Field Overview:** Sortable leaderboard with Plackett-Luce Elo (95% CI), Strength of Schedule (SoS), Wins Above Expected (WAE), 6-axis capability bars, Rating-vs-Cost and Rating-vs-Speed Pareto frontiers, automated statistical findings, trajectories, Kaplan-Meier survival, playstyle PCA, and LLM/host telemetry.
- **Model Dossier:** Deep single-model profile with 6-axis capability radar, archetype classification, statistical fingerprint (Mann-Whitney U + Cliff's δ + BH-FDR q vs the rest of the field), own Win-vs-Loss causal split, adaptive Opening/Midgame/Endgame phase snapshots, direct & projected opponents, army/order/resource/tech DNA, per-host latency & CoT telemetry, playstyle twins, and full 49-metric scorecard.
- **Compare 2 Models:** Side-by-side statistical comparison between any pair of models (overlaid radar, Plackett-Luce implied 1v1 & 3-way odds, unpaired Mann-Whitney U across all matches, and paired sign-flip tests on shared matches).

You can also run the same statistical engine directly from the terminal (cached in `node_modules/.cache/` so repeat queries are fast):

```bash
npm run stats                                        # full leaderboard + tournament diagnostics + key findings
npm run stats -- --model muse-ember-1.1              # complete single-model dossier
npm run stats -- --compare muse-ember-1.1,muse-spark-open
npm run stats -- --format csv --out leaderboard.csv  # also supports markdown, json, html
```

## How it works

1. Every 15 game seconds, each model gets the game state as JSON. It sees only what its own units have discovered, and isn't told which models it is playing against.
2. The model replies with orders: what to gather, build, research and train, and whom to attack. A script moves the individual units.
3. The game pauses while models think, then charges each one its reply time. A model that took 8 seconds has its orders take effect 8 game seconds after what it saw.
4. Orders are checked one by one. Valid ones take effect, and the model is told why others were rejected. Orders stay in force until replaced.
5. A match is won by conquest, by holding a Wonder or all five relics, or on score when time runs out.

**When something goes wrong:** refusals, timeouts and cut-off replies count against the model, which keeps its previous orders. If OpenRouter itself fails after several tries, or the spending cap is reached, the match ends with **no result** and no new matches start.

**Spending cap:** before each call, its highest estimated cost is set aside. The call isn't sent if that could exceed the cap. Set the credit limit on your key too, because the cap relies on estimates.

**Privacy:** only the game state and rules are sent to OpenRouter, along with your key to authorize the request.

### Saved matches

Each match is saved as a `.json` file in `bench-results/`, which git ignores. It holds the settings, final standings, every order, and each call's verbatim observation (question), full Chain-of-Thought reasoning trace, structured reasoning blocks, raw reply, tokens, cost and latency. It doesn't contain your API key. The web page replays the match from the saved orders, reconstructs observations for older match files saved before CoT capture, and warns you if the game has changed since and the replay ends differently.

To delete saved matches (and automatically update `bench-results/index.json`), click the trash button next to any match on the webpage under `npm run dev` (on the start page, `#chains`, or `#analysis`), or run in the terminal:

```bash
npm run bench -- --delete latest --dry-run   # preview what would be deleted
npm run bench -- --delete aborted            # remove all stopped-early matches
npm run bench -- --delete <filename-or-substring>
```

## Troubleshooting

| Message or problem | What to do |
|---|---|
| `Set OPENROUTER_API_KEY…` | Create `.env` in the project folder and run the command from there |
| `OpenRouter rejected the API key` | Check the key in `.env` for typos, or create a new one |
| `HTTP 402` | Add credit, or raise the key's credit limit |
| `HTTP 429` | A rate limit: wait, or lower `--parallel` |
| `OpenRouter has no model "…"` | Use one of the suggested ids, or look it up on OpenRouter |
| `… does not support reasoning effort` | Choose one of the levels listed in the message |
| `… does not support structured outputs` | Choose another model; the benchmark needs this feature |
| `Spending cap reached` | Raise `--max-usd`, or use cheaper models or fewer matches |
| A model's replies are all rejected as `not valid JSON` | It is probably running out of tokens while thinking: raise `--max-tokens` or lower `--effort` |
| No matches are listed on the web page | Use `npm run dev`, or **Open a file** and pick one from `bench-results/` |

## Development

```bash
npm test           # run the tests; no paid calls are made
npm run build      # type-check and build into dist/
npm run preview    # serve the build
```

| Folder | Contents |
|---|---|
| `src/engine/` | Game rules, map generation, scripted bot, and how orders are carried out |
| `src/bench/` | OpenRouter client, combinatorial model grouper, prompt, spending cap, match runner and replays |
| `src/analysis/` | Measuring saved matches, statistics and written findings |
| `src/components/`, `src/render/` | Web pages, charts and map drawing |
| `src/data/` | Civilizations, presets, and the model catalog used by demo matches |

Game rules must give the same result on every computer, or replays break. In `src/engine/`, use the functions in `exactMath.ts` instead of `Math.sin`, `Math.cos`, `Math.atan2` and `Math.hypot`.

### Known issues

- On the River Crossings map, units can get stuck or be pushed into water. The benchmark always plays on Arabia, so it isn't affected.
- The third starting position may have a slight advantage. Rotating positions with `--games 3` evens this out.

## License

[MIT](LICENSE)
