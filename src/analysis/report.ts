import { TournamentDiagnostics } from './analyze';
import { GameRecord } from './extract';
import { Insight, pText, shortName } from './insights';
import { clock } from './metrics';
import { ModelComparison, ModelDossier } from './modelProfile';

const pct = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : `${Math.round(v * 100)}%`);
const pct1 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : `${(v * 100).toFixed(1)}%`);
const num = (v: number | null | undefined, digits = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : v.toFixed(digits));
const usd = (v: number | null | undefined, digits = 3) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : `$${v.toFixed(digits)}`);
const secs = (ms: number | null | undefined) => (ms === null || ms === undefined || !Number.isFinite(ms) ? '–' : `${(ms / 1000).toFixed(1)}s`);
const signed = (v: number, digits = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`;
const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const bar = (score: number, width = 16) => {
  const filled = Math.max(0, Math.min(width, Math.round((score / 100) * width)));
  return '█'.repeat(filled) + '░'.repeat(width - filled);
};

const pad = (s: string, w: number, right = false) => {
  const cut = s.length > w ? `${s.slice(0, Math.max(1, w - 1))}…` : s;
  return right ? cut.padStart(w) : cut.padEnd(w);
};

export function formatLeaderboardCsv(dossiers: ModelDossier[]): string {
  const keyMetrics = [
    'villagersEarly', 'armyEarly', 'feudal', 'castle', 'income', 'villagersPeak', 'idleRate', 'meanFloat',
    'techs', 'armyPeak', 'trained', 'exchange', 'kdRatio', 'damagePerMin', 'razed', 'variety',
    'explored', 'relics', 'attacking', 'defending', 'targetLeader', 'rejectionRate', 'decisions',
    'latency', 'latencyP90', 'latencyTax', 'throughput', 'unusable', 'reasoning', 'cotWords', 'cost',
  ];
  const head = [
    'rank', 'model', 'archetype', 'matches', 'wins', 'second', 'third', 'win_rate', 'win_rate_ci_low', 'win_rate_ci_high',
    'p_vs_chance', 'pl_rating', 'pl_rating_low', 'pl_rating_high', 'mean_place', 'expected_wins', 'wins_above_expected',
    'strength_of_schedule', 'implied_win_vs_avg', 'survival_rate', 'median_score', 'score_iqr', 'total_cost_usd',
    'cost_per_match', 'cost_per_win', 'pareto_cost', 'pareto_speed',
    'pillar_strength', 'pillar_economy', 'pillar_military', 'pillar_tempo', 'pillar_control', 'pillar_efficiency',
    ...keyMetrics.map((k) => `median_${k}`),
  ];
  const rows = dossiers.map((d) => {
    const s = d.summary;
    const sc = new Map(d.scorecard.map((r) => [r.metric.key, r.median]));
    const pMap = new Map(d.pillars.map((p) => [p.key, p.score]));
    return [
      d.rank, d.name, d.archetype.label, s.matches, s.wins, s.places[1], s.places[2],
      s.winRate.value.toFixed(4), s.winRate.low.toFixed(4), s.winRate.high.toFixed(4),
      s.pVersusChance.toFixed(5), Math.round(s.rating.value),
      Number.isFinite(s.rating.low) ? Math.round(s.rating.low) : '',
      Number.isFinite(s.rating.high) ? Math.round(s.rating.high) : '',
      s.meanPlace.toFixed(3), s.expectedWins.toFixed(3), s.winsAboveExpected.toFixed(3),
      Math.round(s.strengthOfSchedule), s.impliedWinVsAvg.toFixed(4), s.survivalRate.toFixed(4),
      Math.round(s.medianScore), Math.round(s.scoreIqr), s.cost.toFixed(4),
      s.costPerMatch.toFixed(4), s.costPerWin !== null ? s.costPerWin.toFixed(4) : '',
      s.paretoCost ? 'yes' : 'no', s.paretoSpeed ? 'yes' : 'no',
      pMap.get('strength') ?? '', pMap.get('economy') ?? '', pMap.get('military') ?? '',
      pMap.get('tempo') ?? '', pMap.get('control') ?? '', pMap.get('efficiency') ?? '',
      ...keyMetrics.map((k) => {
        const v = sc.get(k);
        return v !== undefined && Number.isFinite(v) ? Number(v.toFixed(4)) : '';
      }),
    ].map(csvCell).join(',');
  });
  return [head.map(csvCell).join(','), ...rows].join('\n');
}

export function formatFullReportJson(
  games: GameRecord[],
  dossiers: ModelDossier[],
  diag: TournamentDiagnostics,
  insights: Insight[]
): string {
  return JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      diagnostics: diag,
      insights,
      models: dossiers.map((d) => ({
        ...d,
        scorecard: d.scorecard.map((r) => ({ ...r, metric: { key: r.metric.key, label: r.metric.label, group: r.metric.group } })),
        standoutTraits: {
          strengths: d.standoutTraits.strengths.map(({ metric, ...rest }) => ({ key: metric.key, ...rest })),
          weaknesses: d.standoutTraits.weaknesses.map(({ metric, ...rest }) => ({ key: metric.key, ...rest })),
          styleTraits: d.standoutTraits.styleTraits.map(({ metric, ...rest }) => ({ key: metric.key, ...rest })),
        },
        winVsLoss: d.winVsLoss.map(({ metric, ...rest }) => ({ key: metric.key, label: metric.label, ...rest })),
      })),
      matchCount: games.length,
    },
    null,
    2
  );
}

export function formatLeaderboardText(
  dossiers: ModelDossier[],
  diag: TournamentDiagnostics,
  insights: Insight[]
): string {
  const lines: string[] = [];
  lines.push('AOECMP — COMPREHENSIVE STATISTICAL BENCHMARK REPORT');
  lines.push('='.repeat(96));
  lines.push(
    `Matches: ${diag.matches}  |  Models: ${diag.uniqueModels}  |  Graph: ${diag.isConnected ? 'Connected' : `${diag.connectedComponents} components`}  |  Calls: ${diag.totalCalls.toLocaleString('en-US')} (CoT ${pct(diag.cotCoverage)})  |  Cost: $${diag.totalCostUsd.toFixed(2)}`
  );
  lines.push(
    `Plackett-Luce calibration: Brier ${num(diag.plackettLuceBrier, 3)} (uniform 0.222)  |  LogLoss ${num(diag.plackettLuceLogLoss, 3)} (uniform 1.099)  |  Median length: ${clock(diag.medianDurationSec)}`
  );
  lines.push('');
  lines.push('LEADERBOARD (sorted by Plackett-Luce rating)');
  lines.push('-'.repeat(118));
  lines.push(
    [
      pad('#', 3, true),
      pad('Model', 28),
      pad('M', 3, true),
      pad('W-2-3', 9, true),
      pad('Win%', 6, true),
      pad('Elo (95% CI)', 17, true),
      pad('SoS', 5, true),
      pad('WAE', 6, true),
      pad('Lat', 6, true),
      pad('$/Match', 8, true),
      pad('Archetype', 24),
    ].join(' ')
  );
  lines.push('-'.repeat(118));
  for (const d of dossiers) {
    const s = d.summary;
    const ci = Number.isFinite(s.rating.low) ? `${Math.round(s.rating.value)} (${Math.round(s.rating.low)}-${Math.round(s.rating.high)})` : `${Math.round(s.rating.value)}`;
    const flags = [s.paretoCost ? '$*' : '', s.paretoSpeed ? '⚡*' : ''].filter(Boolean).join('');
    lines.push(
      [
        pad(String(d.rank), 3, true),
        pad(shortName(d.name) + (flags ? ` ${flags}` : ''), 28),
        pad(String(s.matches), 3, true),
        pad(`${s.places[0]}-${s.places[1]}-${s.places[2]}`, 9, true),
        pad(pct(s.winRate.value), 6, true),
        pad(ci, 17, true),
        pad(String(Math.round(s.strengthOfSchedule)), 5, true),
        pad(signed(s.winsAboveExpected, 1), 6, true),
        pad(secs(s.medianLatencyMs), 6, true),
        pad(usd(s.costPerMatch, 3), 8, true),
        pad(d.archetype.label, 24),
      ].join(' ')
    );
  }
  lines.push('-'.repeat(118));
  lines.push('Legend: SoS = Strength of Schedule (mean rival Elo), WAE = Wins Above Expected, $* = Pareto Cost, ⚡* = Pareto Speed');
  lines.push('');

  if (insights.length > 0) {
    lines.push('KEY STATISTICAL FINDINGS');
    lines.push('-'.repeat(96));
    for (const ins of insights) {
      lines.push(`• [${ins.evidence.toUpperCase()}] ${ins.title}`);
      lines.push(`    ${ins.detail}`);
    }
    lines.push('');
  }
  lines.push('Tip: Run `npm run stats -- --model <name>` for a full single-model dossier, or `--compare <a> <b>` to compare two models.');
  return lines.join('\n');
}

export function formatModelDossierText(d: ModelDossier): string {
  const s = d.summary;
  const lines: string[] = [];
  lines.push(`MODEL DOSSIER: ${d.name}  (#${d.rank} of ${d.totalModels})`);
  lines.push('='.repeat(96));
  lines.push(`Archetype: ${d.archetype.label}${d.archetype.tags.length ? `  [${d.archetype.tags.join(' · ')}]` : ''}`);
  lines.push(`Summary:   ${d.archetype.tagline}`);
  lines.push('');
  lines.push('TOURNAMENT STANDING & CONSISTENCY');
  lines.push('-'.repeat(96));
  lines.push(
    `Record: ${s.wins}W / ${s.matches}M (${pct(s.winRate.value)}, 95% CI ${pct(s.winRate.low)}–${pct(s.winRate.high)}, ${pText(s.pVersusChance)})  |  Places: 1st=${s.places[0]}, 2nd=${s.places[1]}, 3rd=${s.places[2]} (avg ${s.meanPlace.toFixed(2)})`
  );
  lines.push(
    `Plackett-Luce Rating: ${Math.round(s.rating.value)}${Number.isFinite(s.rating.low) ? ` (95% CI ${Math.round(s.rating.low)}–${Math.round(s.rating.high)})` : ''}  |  SoS: ${Math.round(s.strengthOfSchedule)}  |  Expected Wins: ${s.expectedWins.toFixed(2)} (WAE ${signed(s.winsAboveExpected, 2)})  |  Implied vs Avg 3-way: ${pct(s.impliedWinVsAvg)}`
  );
  lines.push(
    `Score: median ${Math.round(s.medianScore).toLocaleString('en-US')} (mean ${Math.round(s.meanScore).toLocaleString('en-US')}, SD ${Math.round(s.scoreSd)}, IQR ${Math.round(s.scoreIqr)})  |  Survival: ${pct(s.survivalRate)} (${s.eliminated} elim)`
  );
  lines.push(
    `Slot win rates: ${d.slotPerformance.map((sl) => `Slot ${sl.slot + 1}: ${sl.wins}/${sl.matches} (avg #${Number.isFinite(sl.meanPlace) ? sl.meanPlace.toFixed(1) : '–'})`).join('  |  ')}`
  );
  lines.push('');

  lines.push('6-AXIS CAPABILITY RADAR (0-100 field percentile)');
  lines.push('-'.repeat(96));
  for (const p of d.pillars) {
    lines.push(`  ${pad(p.label, 22)} ${bar(p.score, 20)} ${String(p.score).padStart(3)}/100`);
  }
  lines.push('');

  if (d.standoutTraits.strengths.length > 0 || d.standoutTraits.weaknesses.length > 0) {
    lines.push('SIGNATURE STRENGTHS & WEAKNESSES (Mann-Whitney vs rest of field)');
    lines.push('-'.repeat(96));
    if (d.standoutTraits.strengths.length > 0) {
      lines.push('  Strengths:');
      for (const t of d.standoutTraits.strengths) {
        lines.push(`    + ${pad(t.label, 26)} ${pad(t.valueText, 10, true)} vs field ${pad(t.fieldText, 10, true)}  (#${t.rank}/${t.totalRanked}, Cliff's δ=${signed(t.cliffsDelta)}, q=${t.q.toFixed(3)})`);
      }
    }
    if (d.standoutTraits.weaknesses.length > 0) {
      lines.push('  Weaknesses / Bottlenecks:');
      for (const t of d.standoutTraits.weaknesses) {
        lines.push(`    - ${pad(t.label, 26)} ${pad(t.valueText, 10, true)} vs field ${pad(t.fieldText, 10, true)}  (#${t.rank}/${t.totalRanked}, Cliff's δ=${signed(t.cliffsDelta)}, q=${t.q.toFixed(3)})`);
      }
    }
    if (d.standoutTraits.styleTraits.length > 0) {
      lines.push('  Distinctive Style Choices:');
      for (const t of d.standoutTraits.styleTraits.slice(0, 4)) {
        lines.push(`    * ${pad(t.label, 26)} ${pad(t.valueText, 10, true)} vs field ${pad(t.fieldText, 10, true)}  (#${t.rank}/${t.totalRanked}, δ=${signed(t.cliffsDelta)})`);
      }
    }
    lines.push('');
  }

  if (d.winVsLoss.length > 0) {
    lines.push('WHAT SEPARATES THIS MODEL’S WINS FROM ITS LOSSES');
    lines.push('-'.repeat(96));
    for (const w of d.winVsLoss.slice(0, 8)) {
      lines.push(
        `  ${pad(w.metric.label, 28)} Wins: ${pad(w.metric.format(w.winMedian), 10, true)}  |  Losses: ${pad(w.metric.format(w.lossMedian), 10, true)}  |  δ=${signed(w.cliffsDelta)} (${pText(w.p)})`
      );
    }
    lines.push('');
  }

  lines.push('PHASE-BY-PHASE TRAJECTORY (Model vs Field Median)');
  lines.push('-'.repeat(96));
  for (const ph of d.phases) {
    if (ph.n === 0) continue;
    lines.push(
      `  ${pad(`${ph.label} (${ph.rangeLabel})`, 22)} Score ${Math.round(ph.score)} (${Math.round(ph.fieldScore)}) | Army ${Math.round(ph.army)} (${Math.round(ph.fieldArmy)}) | Vill ${ph.villagers.toFixed(1)} (${ph.fieldVillagers.toFixed(1)}) | Float ${Math.round(ph.resourcesFloat)} (${Math.round(ph.fieldFloat)}) | Stance: ${ph.dominantStance ?? '–'}`
    );
  }
  lines.push('');

  lines.push('DIRECT OPPONENTS');
  lines.push('-'.repeat(96));
  if (d.opponents.length === 0) {
    lines.push('  No direct opponents recorded.');
  } else {
    for (const o of d.opponents) {
      lines.push(
        `  vs ${pad(shortName(o.opponent), 26)} ${o.ahead}-${o.behind} (${pct(o.aheadRate)})  Avg Score Diff: ${o.meanScoreDiff !== null ? signed(o.meanScoreDiff, 0) : '–'}  PL 1v1: ${pct(o.projected1v1)}  (${o.p !== null ? pText(o.p) : '–'})`
      );
    }
  }
  lines.push('');

  const llm = d.llmProfile;
  lines.push('LLM, CHAIN-OF-THOUGHT & COST TELEMETRY');
  lines.push('-'.repeat(96));
  lines.push(
    `  Calls: ${llm.totalCalls} (Usable ${pct1(llm.usableRate)}, Cut-off ${llm.cutoffCalls}, Service/Retry ${pct1(llm.retryRate)})  |  Latency: p50=${secs(llm.latencyMedianMs)}, p90=${secs(llm.latencyP90Ms)}, max=${secs(llm.latencyMaxMs)}  |  Clock Tax: ${pct(llm.latencyTax)}`
  );
  lines.push(
    `  Tokens: in=${num(llm.medianInputTokens, 0)}, out=${num(llm.medianOutputTokens, 0)}, reasoning=${num(llm.medianReasoningTokens, 0)} (${pct(llm.reasoningShare)})  |  CoT: ${pct(llm.cotCoverage)} captured, median ${num(llm.medianCotWords, 0)} words  |  Speed: ${num(llm.throughputTps, 1)} tok/s`
  );
  lines.push(
    `  Cost: total ${usd(llm.totalCostUsd, 3)}, per match ${usd(llm.costPerMatch, 4)}, per win ${llm.costPerWin !== null ? usd(llm.costPerWin, 3) : 'N/A'}`
  );
  if (llm.hosts.length > 0) {
    lines.push(`  Hosts: ${llm.hosts.map((h) => `${h.host} (${h.calls} calls, p50 ${secs(h.medianLatencyMs.value)})`).join(' · ')}`);
  }
  lines.push('');

  if (d.neighbors.similar.length > 0) {
    lines.push('PLAYSTYLE TWINS & CONTRASTS');
    lines.push('-'.repeat(96));
    lines.push(`  Most similar:     ${d.neighbors.similar.map((n) => `${shortName(n.name)} (cos ${n.similarity.toFixed(2)})`).join('  |  ')}`);
    lines.push(`  Most contrasting: ${d.neighbors.contrasting.map((n) => `${shortName(n.name)} (cos ${n.similarity.toFixed(2)})`).join('  |  ')}`);
    lines.push('');
  }

  lines.push('FULL METRIC SCORECARD');
  lines.push('-'.repeat(108));
  lines.push(
    [
      pad('Group', 11),
      pad('Metric', 26),
      pad('Median', 10, true),
      pad('IQR', 10, true),
      pad('Field', 10, true),
      pad('Rank', 8, true),
      pad('Cliff δ', 8, true),
      pad('q', 7, true),
    ].join(' ')
  );
  for (const r of d.scorecard) {
    lines.push(
      [
        pad(r.metric.group, 11),
        pad(r.metric.label, 26),
        pad(r.metric.format(r.median), 10, true),
        pad(`${r.metric.format(r.p25)}–${r.metric.format(r.p75)}`, 10, true),
        pad(r.metric.format(r.fieldMedian), 10, true),
        pad(`#${r.rank}/${r.totalRanked}`, 8, true),
        pad(signed(r.cliffsDelta, 2), 8, true),
        pad(r.qVsField.toFixed(3), 7, true),
      ].join(' ')
    );
  }
  return lines.join('\n');
}

export function formatComparisonText(cmp: ModelComparison): string {
  const lines: string[] = [];
  lines.push(`HEAD-TO-HEAD COMPARISON: ${cmp.a.name} vs ${cmp.b.name}`);
  lines.push('='.repeat(104));
  lines.push(
    `Ratings: ${shortName(cmp.a.name)} ${Math.round(cmp.a.summary.rating.value)} (#${cmp.a.rank})  vs  ${shortName(cmp.b.name)} ${Math.round(cmp.b.summary.rating.value)} (#${cmp.b.rank})`
  );
  lines.push(
    `Plackett-Luce Implied Odds: ${shortName(cmp.a.name)} ${pct(cmp.projectedAOverB)} vs ${shortName(cmp.b.name)} ${pct(1 - cmp.projectedAOverB)} (1v1)  |  3-way vs avg 3rd: ${pct(cmp.projected3Way.a)} / ${pct(cmp.projected3Way.b)} / ${pct(cmp.projected3Way.avgThird)}`
  );
  lines.push(
    cmp.sharedMatches > 0
      ? `Direct Shared Matches: ${cmp.sharedMatches}  (${shortName(cmp.a.name)} ahead ${cmp.aAhead}–${cmp.bAhead}, ${cmp.h2hP !== null ? pText(cmp.h2hP) : ''}, mean score diff ${cmp.meanScoreDiffShared !== null ? signed(cmp.meanScoreDiffShared, 0) : '–'})`
      : 'Direct Shared Matches: 0 (comparison below uses unpaired Mann-Whitney U across all played matches + Plackett-Luce transitivity)'
  );
  lines.push('');
  lines.push('PILLAR COMPARISON (0-100 field percentile)');
  lines.push('-'.repeat(80));
  for (let i = 0; i < cmp.a.pillars.length; i++) {
    const pa = cmp.a.pillars[i];
    const pb = cmp.b.pillars[i];
    lines.push(
      `  ${pad(pa.label, 22)} ${pad(shortName(cmp.a.name), 18)}: ${String(pa.score).padStart(3)}  |  ${pad(shortName(cmp.b.name), 18)}: ${String(pb.score).padStart(3)}  (diff ${signed(pa.score - pb.score, 0)})`
    );
  }
  lines.push('');
  lines.push('BIGGEST STATISTICAL DIFFERENCES (sorted by |Cliff’s δ|)');
  lines.push('-'.repeat(104));
  lines.push(
    [
      pad('Metric', 28),
      pad(shortName(cmp.a.name), 14, true),
      pad(shortName(cmp.b.name), 14, true),
      pad('Cliff δ', 9, true),
      pad('MW q', 8, true),
      pad('Paired p', 10, true),
    ].join(' ')
  );
  for (const m of cmp.metrics.slice(0, 20)) {
    lines.push(
      [
        pad(m.metric.label, 28),
        pad(m.metric.format(m.aMedian), 14, true),
        pad(m.metric.format(m.bMedian), 14, true),
        pad(signed(m.cliffsDelta, 2), 9, true),
        pad(m.qUnpaired.toFixed(3), 8, true),
        pad(m.pPaired !== null ? `${m.pPaired.toFixed(3)} (n=${m.pairedN})` : '–', 10, true),
      ].join(' ')
    );
  }
  return lines.join('\n');
}

export function formatFullReportMarkdown(
  _games: GameRecord[],
  dossiers: ModelDossier[],
  diag: TournamentDiagnostics,
  insights: Insight[]
): string {
  const lines: string[] = [];
  lines.push('# AOECMP Statistical Benchmark Report');
  lines.push('');
  lines.push(
    `**Matches:** ${diag.matches} | **Models:** ${diag.uniqueModels} | **Graph:** ${diag.isConnected ? 'Connected' : `${diag.connectedComponents} components`} | **API Calls:** ${diag.totalCalls.toLocaleString('en-US')} (CoT ${pct(diag.cotCoverage)}) | **Total Cost:** $${diag.totalCostUsd.toFixed(2)}`
  );
  lines.push('');
  lines.push('## Leaderboard');
  lines.push('');
  lines.push('| # | Model | Archetype | M | 1st-2nd-3rd | Win Rate (95% CI) | Elo (95% CI) | SoS | WAE | Latency | $/Match |');
  lines.push('|---:|---|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const d of dossiers) {
    const s = d.summary;
    const eloCi = Number.isFinite(s.rating.low) ? `${Math.round(s.rating.value)} (${Math.round(s.rating.low)}–${Math.round(s.rating.high)})` : `${Math.round(s.rating.value)}`;
    lines.push(
      `| ${d.rank} | \`${d.name}\` | ${d.archetype.label} | ${s.matches} | ${s.places[0]}-${s.places[1]}-${s.places[2]} | ${pct(s.winRate.value)} (${pct(s.winRate.low)}–${pct(s.winRate.high)}) | ${eloCi} | ${Math.round(s.strengthOfSchedule)} | ${signed(s.winsAboveExpected, 1)} | ${secs(s.medianLatencyMs)} | ${usd(s.costPerMatch, 3)} |`
    );
  }
  lines.push('');
  lines.push('## Key Findings');
  lines.push('');
  for (const ins of insights) {
    lines.push(`- **${ins.title}** *(${ins.evidence} evidence)* — ${ins.detail}`);
  }
  lines.push('');
  lines.push('## Model Profiles');
  lines.push('');
  for (const d of dossiers) {
    lines.push(`### #${d.rank} \`${d.name}\` — ${d.archetype.label}`);
    lines.push('');
    lines.push(`${d.archetype.tagline}`);
    lines.push('');
    lines.push(
      `- **Pillars (0–100):** ${d.pillars.map((p) => `${p.label} ${p.score}`).join(' · ')}`
    );
    if (d.standoutTraits.strengths.length > 0) {
      lines.push(
        `- **Top strengths:** ${d.standoutTraits.strengths.slice(0, 3).map((t) => `${t.label} (${t.valueText} vs ${t.fieldText}, #${t.rank}/${t.totalRanked})`).join('; ')}`
      );
    }
    if (d.standoutTraits.weaknesses.length > 0) {
      lines.push(
        `- **Key bottlenecks:** ${d.standoutTraits.weaknesses.slice(0, 3).map((t) => `${t.label} (${t.valueText} vs ${t.fieldText}, #${t.rank}/${t.totalRanked})`).join('; ')}`
      );
    }
    lines.push(
      `- **LLM & Cost:** p50 ${secs(d.llmProfile.latencyMedianMs)}, p90 ${secs(d.llmProfile.latencyP90Ms)}, ${num(d.llmProfile.throughputTps, 1)} tok/s, CoT ${pct(d.llmProfile.cotCoverage)} (${num(d.llmProfile.medianCotWords, 0)}w), ${usd(d.llmProfile.costPerMatch, 3)}/match`
    );
    lines.push('');
  }
  return lines.join('\n');
}

export function formatModelDossierMarkdown(d: ModelDossier): string {
  const s = d.summary;
  const lines: string[] = [];
  lines.push(`# Model Dossier: \`${d.name}\` (#${d.rank} of ${d.totalModels})`);
  lines.push('');
  lines.push(`**${d.archetype.label}** — ${d.archetype.tagline}`);
  if (d.archetype.tags.length > 0) lines.push(`\n*Tags:* ${d.archetype.tags.join(' · ')}`);
  lines.push('');
  lines.push('## Overview');
  lines.push('');
  lines.push(`- **Record:** ${s.wins}/${s.matches} wins (${pct(s.winRate.value)}, 95% CI ${pct(s.winRate.low)}–${pct(s.winRate.high)}, ${pText(s.pVersusChance)})`);
  lines.push(`- **Plackett-Luce Rating:** ${Math.round(s.rating.value)} (${Number.isFinite(s.rating.low) ? `95% CI ${Math.round(s.rating.low)}–${Math.round(s.rating.high)}` : 'n=1'}), SoS ${Math.round(s.strengthOfSchedule)}, WAE ${signed(s.winsAboveExpected, 2)}`);
  lines.push(`- **Places:** 1st: ${s.places[0]}, 2nd: ${s.places[1]}, 3rd: ${s.places[2]} (mean ${s.meanPlace.toFixed(2)}, survival ${pct(s.survivalRate)})`);
  lines.push(`- **Cost & Speed:** ${usd(s.costPerMatch, 4)}/match (${s.costPerWin !== null ? `${usd(s.costPerWin, 3)}/win` : 'no wins'}), median latency ${secs(s.medianLatencyMs)}`);
  lines.push('');
  lines.push('## 6-Axis Capability Profile');
  lines.push('');
  lines.push('| Pillar | Score (0–100) |');
  lines.push('|---|---:|');
  for (const p of d.pillars) lines.push(`| ${p.label} | ${p.score} |`);
  lines.push('');
  lines.push('## Full Metric Scorecard');
  lines.push('');
  lines.push('| Group | Metric | Median | IQR | Field | Rank | Cliff δ | q |');
  lines.push('|---|---|---:|---:|---:|---:|---:|---:|');
  for (const r of d.scorecard) {
    lines.push(
      `| ${r.metric.group} | ${r.metric.label} | ${r.metric.format(r.median)} | ${r.metric.format(r.p25)}–${r.metric.format(r.p75)} | ${r.metric.format(r.fieldMedian)} | #${r.rank}/${r.totalRanked} | ${signed(r.cliffsDelta, 2)} | ${r.qVsField.toFixed(3)} |`
    );
  }
  return lines.join('\n');
}

export function formatComparisonMarkdown(cmp: ModelComparison): string {
  const lines: string[] = [];
  lines.push(`# Comparison: \`${cmp.a.name}\` vs \`${cmp.b.name}\``);
  lines.push('');
  lines.push(`- **Plackett-Luce Rating:** ${Math.round(cmp.a.summary.rating.value)} (#${cmp.a.rank}) vs ${Math.round(cmp.b.summary.rating.value)} (#${cmp.b.rank})`);
  lines.push(`- **Implied 1v1 Odds:** ${shortName(cmp.a.name)} ${pct(cmp.projectedAOverB)} vs ${shortName(cmp.b.name)} ${pct(1 - cmp.projectedAOverB)}`);
  lines.push(`- **Shared Matches:** ${cmp.sharedMatches}${cmp.sharedMatches > 0 ? ` (${cmp.aAhead}–${cmp.bAhead}, ${cmp.h2hP !== null ? pText(cmp.h2hP) : ''})` : ''}`);
  lines.push('');
  lines.push('| Metric | ' + shortName(cmp.a.name) + ' | ' + shortName(cmp.b.name) + ' | Cliff δ | MW q | Paired p |');
  lines.push('|---|---:|---:|---:|---:|---:|');
  for (const m of cmp.metrics.slice(0, 25)) {
    lines.push(
      `| ${m.metric.label} | ${m.metric.format(m.aMedian)} | ${m.metric.format(m.bMedian)} | ${signed(m.cliffsDelta, 2)} | ${m.qUnpaired.toFixed(3)} | ${m.pPaired !== null ? `${m.pPaired.toFixed(3)} (n=${m.pairedN})` : '–'} |`
    );
  }
  return lines.join('\n');
}

export function formatHtmlStatsReport(
  _games: GameRecord[],
  dossiers: ModelDossier[],
  diag: TournamentDiagnostics,
  insights: Insight[]
): string {
  const rows = dossiers
    .map((d) => {
      const s = d.summary;
      const llm = d.llmProfile;
      const pillarsHtml = d.pillars
        .map(
          (p) =>
            `<div class="pillar"><span>${esc(p.label)}</span><div class="bar"><div style="width:${p.score}%"></div></div><b>${p.score}</b></div>`
        )
        .join('');
      const strengths = d.standoutTraits.strengths
        .slice(0, 4)
        .map((t) => `<span class="chip good">+ ${esc(t.label)}: ${esc(t.valueText)} (#${t.rank}/${t.totalRanked}, δ ${signed(t.cliffsDelta)})</span>`)
        .join('');
      const weaknesses = d.standoutTraits.weaknesses
        .slice(0, 4)
        .map((t) => `<span class="chip bad">- ${esc(t.label)}: ${esc(t.valueText)} (#${t.rank}/${t.totalRanked}, δ ${signed(t.cliffsDelta)})</span>`)
        .join('');
      const styles = d.standoutTraits.styleTraits
        .slice(0, 3)
        .map((t) => `<span class="chip style">* ${esc(t.label)}: ${esc(t.valueText)} (field ${esc(t.fieldText)})</span>`)
        .join('');
      const phasesHtml = d.phases
        .filter((ph) => ph.n > 0)
        .map(
          (ph) =>
            `<tr><td>${esc(ph.label)} <span class="muted">(${esc(ph.rangeLabel)})</span></td><td class="r">${Math.round(ph.score)} <span class="muted">(${Math.round(ph.fieldScore)})</span></td><td class="r">${Math.round(ph.army)} <span class="muted">(${Math.round(ph.fieldArmy)})</span></td><td class="r">${ph.villagers.toFixed(1)} <span class="muted">(${ph.fieldVillagers.toFixed(1)})</span></td><td class="r">${Math.round(ph.resourcesFloat)} <span class="muted">(${Math.round(ph.fieldFloat)})</span></td><td class="r">${esc(ph.dominantStance ?? '–')}</td></tr>`
        )
        .join('');
      const oppHtml = d.opponents
        .slice(0, 6)
        .map(
          (o) =>
            `<tr><td>${esc(shortName(o.opponent))}</td><td class="r">${o.ahead}-${o.behind} (${pct(o.aheadRate)})</td><td class="r">${o.meanScoreDiff !== null ? signed(o.meanScoreDiff, 0) : '–'}</td><td class="r">${pct(o.projected1v1)}</td></tr>`
        )
        .join('');
      const wlHtml = d.winVsLoss
        .slice(0, 5)
        .map(
          (w) =>
            `<tr><td>${esc(w.metric.label)}</td><td class="r">${esc(w.metric.format(w.winMedian))}</td><td class="r">${esc(w.metric.format(w.lossMedian))}</td><td class="r">${signed(w.cliffsDelta)}</td></tr>`
        )
        .join('');
      const hostsHtml = llm.hosts
        .slice(0, 4)
        .map((h) => `${esc(h.host)} (${h.calls}, p50 ${secs(h.medianLatencyMs.value)})`)
        .join(' · ');
      const tagsHtml = d.archetype.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('');
      const eloCi = Number.isFinite(s.rating.low) ? `${Math.round(s.rating.low)}–${Math.round(s.rating.high)}` : '–';
      const flags = [s.paretoCost ? '<span class="badge cost">$*</span>' : '', s.paretoSpeed ? '<span class="badge speed">⚡</span>' : ''].join('');
      return `
      <details class="dossier">
        <summary>
          <span class="rank">#${d.rank}</span>
          <span class="name">${esc(shortName(d.name))}${flags}<span class="fullid">${esc(d.name)}</span></span>
          <span class="arch">${esc(d.archetype.label)}</span>
          <span class="num">${s.wins}/${s.matches} (${pct(s.winRate.value)})</span>
          <span class="num"><b>${Math.round(s.rating.value)}</b> <span class="muted">(${eloCi})</span></span>
          <span class="num">${Math.round(s.strengthOfSchedule)}</span>
          <span class="num ${s.winsAboveExpected > 0.3 ? 'pos' : s.winsAboveExpected < -0.3 ? 'neg' : ''}">${signed(s.winsAboveExpected, 1)}</span>
          <span class="num">${secs(s.medianLatencyMs)}</span>
          <span class="num">${usd(s.costPerMatch, 3)}</span>
        </summary>
        <div class="body">
          <div class="toprow">
            <div><p class="tagline">${esc(d.archetype.tagline)}</p>${tagsHtml ? `<div class="tags">${tagsHtml}</div>` : ''}</div>
            <div class="kpis">
              <div><span>1st-2nd-3rd</span><b>${s.places.join('-')}</b></div>
              <div><span>Survival</span><b>${pct(s.survivalRate)}</b></div>
              <div><span>Median Score</span><b>${Math.round(s.medianScore).toLocaleString('en-US')}</b></div>
              <div><span>Implied 3-way</span><b>${pct(s.impliedWinVsAvg)}</b></div>
              <div><span>Latency p50/p90</span><b>${secs(llm.latencyMedianMs)} / ${secs(llm.latencyP90Ms)}</b></div>
              <div><span>Clock Tax / Speed</span><b>${pct(llm.latencyTax)} · ${num(llm.throughputTps, 0)} t/s</b></div>
              <div><span>CoT / Reasoning</span><b>${pct(llm.cotCoverage)} (${num(llm.medianCotWords, 0)}w)</b></div>
              <div><span>Cost / Win</span><b>${s.costPerWin !== null ? usd(s.costPerWin, 3) : 'N/A'}</b></div>
            </div>
          </div>
          <div class="pillars">${pillarsHtml}</div>
          ${strengths || weaknesses || styles ? `<div class="chips">${strengths}${weaknesses}${styles}</div>` : ''}
          <div class="subgrid">
            ${phasesHtml ? `<div><h4>Phase Trajectory (vs Field)</h4><table class="mini"><thead><tr><th>Phase</th><th class="r">Score</th><th class="r">Army</th><th class="r">Vill</th><th class="r">Float</th><th class="r">Stance</th></tr></thead><tbody>${phasesHtml}</tbody></table></div>` : ''}
            ${oppHtml ? `<div><h4>Direct Opponents</h4><table class="mini"><thead><tr><th>Rival</th><th class="r">Ahead</th><th class="r">Score Δ</th><th class="r">PL 1v1</th></tr></thead><tbody>${oppHtml}</tbody></table></div>` : ''}
            ${wlHtml ? `<div><h4>Wins vs Losses (Internal)</h4><table class="mini"><thead><tr><th>Metric</th><th class="r">Wins</th><th class="r">Losses</th><th class="r">Cliff δ</th></tr></thead><tbody>${wlHtml}</tbody></table></div>` : ''}
          </div>
          <div class="foot">
            <span>Slots: ${d.slotPerformance.map((sl) => `C${sl.slot + 1} ${sl.wins}/${sl.matches}`).join(' · ')}</span>
            ${hostsHtml ? `<span>Hosts: ${hostsHtml}</span>` : ''}
            ${d.neighbors.similar.length ? `<span>Playstyle twins: ${d.neighbors.similar.map((n) => `${esc(shortName(n.name))} (${n.similarity.toFixed(2)})`).join(', ')}</span>` : ''}
          </div>
        </div>
      </details>`;
    })
    .join('\n');

  const findingsHtml = insights
    .map((i) => `<li><b>${esc(i.title)}</b> <span class="ev ev-${esc(i.evidence)}">${esc(i.evidence)}</span><p>${esc(i.detail)}</p></li>`)
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>AOECMP Statistical Report</title>
<style>
  * { box-sizing: border-box; }
  body { background:#0b0f19; color:#e8ebf1; font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; max-width:1360px; margin:0 auto; padding:20px 18px 28px; line-height:1.45; }
  h1 { margin:0 0 6px; font-size:22px; color:#fef3c7; letter-spacing:-0.01em; }
  h2 { margin:22px 0 10px; font-size:15px; text-transform:uppercase; letter-spacing:0.06em; color:#cbd5e1; border-bottom:1px solid #1e293b; padding-bottom:6px; }
  h4 { margin:0 0 6px; font-size:11px; text-transform:uppercase; letter-spacing:0.05em; color:#94a3b8; }
  .meta { display:flex; flex-wrap:wrap; gap:8px 16px; color:#94a3b8; font-size:12px; margin-bottom:16px; }
  .meta b { color:#f1f5f9; }
  .findings { display:grid; grid-template-columns:repeat(auto-fit,minmax(300px,1fr)); gap:10px; list-style:none; padding:0; margin:0; }
  .findings li { background:#111726; border:1px solid #1e293b; border-radius:10px; padding:10px 12px; font-size:12.5px; }
  .findings p { margin:4px 0 0; color:#94a3b8; font-size:12px; }
  .ev { font-size:10px; text-transform:uppercase; padding:1px 6px; border-radius:999px; margin-left:6px; font-weight:700; }
  .ev-strong { background:#064e3b; color:#6ee7b7; }
  .ev-moderate { background:#451a03; color:#fcd34d; }
  .ev-weak { background:#1e293b; color:#94a3b8; }
  .tblhead { display:grid; grid-template-columns:34px 2.1fr 1.4fr 0.95fr 1.25fr 0.55fr 0.55fr 0.6fr 0.7fr; gap:8px; padding:6px 14px; font-size:11px; color:#94a3b8; text-transform:uppercase; letter-spacing:0.04em; }
  .tblhead .num { text-align:right; }
  .dossier { background:#111726; border:1px solid #1e293b; border-radius:10px; margin-bottom:6px; overflow:hidden; }
  .dossier[open] { border-color:#334155; }
  .dossier summary { display:grid; grid-template-columns:34px 2.1fr 1.4fr 0.95fr 1.25fr 0.55fr 0.55fr 0.6fr 0.7fr; gap:8px; align-items:center; padding:9px 14px; cursor:pointer; font-size:12.5px; list-style:none; }
  .dossier summary::-webkit-details-marker { display:none; }
  .dossier summary:hover { background:#172033; }
  .rank { font-weight:700; color:#fbbf24; font-variant-numeric:tabular-nums; }
  .name { font-weight:600; color:#f8fafc; min-width:0; }
  .fullid { display:block; font-size:10.5px; font-weight:400; color:#64748b; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .arch { color:#94a3b8; font-size:12px; }
  .num { text-align:right; font-variant-numeric:tabular-nums; color:#cbd5e1; }
  .muted { color:#64748b; font-size:11px; }
  .pos { color:#6ee7b7; font-weight:600; }
  .neg { color:#fda4af; font-weight:600; }
  .badge { display:inline-block; font-size:9.5px; padding:0 5px; border-radius:4px; margin-left:6px; vertical-align:middle; }
  .badge.cost { background:#064e3b; color:#6ee7b7; }
  .badge.speed { background:#451a03; color:#fcd34d; }
  .body { padding:12px 16px 14px; border-top:1px solid #1e293b; background:#0d121f; }
  .toprow { display:flex; flex-wrap:wrap; justify-content:space-between; gap:12px; margin-bottom:12px; }
  .tagline { margin:0 0 6px; color:#cbd5e1; font-size:12.5px; }
  .tags { display:flex; flex-wrap:wrap; gap:5px; }
  .tag { font-size:10.5px; padding:2px 7px; border-radius:999px; background:#1e293b; color:#cbd5e1; }
  .kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(125px,1fr)); gap:6px; flex:1 1 520px; }
  .kpis > div { background:#111726; border:1px solid #1e293b; border-radius:8px; padding:6px 8px; }
  .kpis span { display:block; font-size:10px; color:#94a3b8; }
  .kpis b { font-size:12.5px; color:#f8fafc; font-variant-numeric:tabular-nums; }
  .pillars { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:6px 18px; margin-bottom:10px; }
  .pillar { display:grid; grid-template-columns:132px 1fr 28px; align-items:center; gap:8px; font-size:11.5px; color:#cbd5e1; }
  .bar { height:7px; background:#1e293b; border-radius:4px; overflow:hidden; }
  .bar > div { height:100%; background:linear-gradient(90deg,#38bdf8,#818cf8); border-radius:4px; }
  .chips { display:flex; flex-wrap:wrap; gap:6px; margin-bottom:12px; }
  .chip { font-size:11px; padding:3px 8px; border-radius:999px; }
  .chip.good { background:#064e3b; color:#a7f3d0; }
  .chip.bad { background:#4c0519; color:#fecdd3; }
  .chip.style { background:#0c4a6e; color:#bae6fd; }
  .subgrid { display:grid; grid-template-columns:repeat(auto-fit,minmax(280px,1fr)); gap:12px; margin-bottom:10px; }
  .mini { width:100%; border-collapse:collapse; font-size:11.5px; font-variant-numeric:tabular-nums; }
  .mini th { text-align:left; color:#94a3b8; font-weight:500; padding:3px 4px; border-bottom:1px solid #1e293b; }
  .mini td { padding:4px; border-bottom:1px solid #162033; color:#e2e8f0; }
  .mini .r { text-align:right; }
  .foot { display:flex; flex-wrap:wrap; gap:6px 18px; font-size:11px; color:#94a3b8; padding-top:8px; border-top:1px solid #1e293b; }
  @media (max-width: 900px) {
    .tblhead { display:none; }
    .dossier summary { grid-template-columns:30px 1fr auto; }
    .dossier summary .arch, .dossier summary .num:nth-child(n+6) { display:none; }
  }
</style>
</head>
<body>
  <h1>AOECMP Comprehensive Statistical Report</h1>
  <div class="meta">
    <span>Matches: <b>${diag.matches}</b></span>
    <span>Models: <b>${diag.uniqueModels}</b></span>
    <span>Graph: <b>${diag.isConnected ? 'Connected' : `${diag.connectedComponents} groups`}</b></span>
    <span>Plackett-Luce Brier: <b>${num(diag.plackettLuceBrier, 3)}</b> (chance 0.222)</span>
    <span>API Calls: <b>${diag.totalCalls.toLocaleString('en-US')}</b> (CoT ${pct(diag.cotCoverage)})</span>
    <span>Total Cost: <b>$${diag.totalCostUsd.toFixed(2)}</b></span>
  </div>
  <h2>Key Statistical Findings</h2>
  <ul class="findings">${findingsHtml}</ul>
  <h2>Model Leaderboard &amp; Expandable Dossiers (click any model to inspect)</h2>
  <div class="tblhead">
    <span>#</span><span>Model</span><span>Archetype</span><span class="num">Record</span><span class="num">Elo (95% CI)</span><span class="num">SoS</span><span class="num">WAE</span><span class="num">Lat</span><span class="num">$/M</span>
  </div>
  ${rows}
</body>
</html>`;
}
