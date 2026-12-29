import React, { useMemo, useState } from 'react';
import { ArrowRightLeft, Download, Sparkles } from 'lucide-react';
import { pText, shortName } from '../../analysis/insights';
import { clock, MetricGroup } from '../../analysis/metrics';
import { ModelDossier } from '../../analysis/modelProfile';
import { formatModelDossierMarkdown } from '../../analysis/report';
import { BarList, Empty, IntervalChart, RadarChart, ShareBar } from './charts';
import { Card, CATEGORY, diverging, Key, Segmented, Select, Swatch, TipRow, useIdentity } from './kit';

const pct = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : `${Math.round(v * 100)}%`);
const pct1 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : `${(v * 100).toFixed(1)}%`);
const secs = (ms: number | null | undefined) => (ms === null || ms === undefined || !Number.isFinite(ms) ? '–' : `${(ms / 1000).toFixed(1)}s`);
const usd = (v: number | null | undefined, d = 3) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : `$${v.toFixed(d)}`);
const signed = (v: number, d = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;

const REASONS: Record<string, string> = {
  conquest: 'Conquest', wonder: 'Wonder', relics: 'Relics', time_limit: 'Time limit',
  score_target: 'Score target', imperial_race: 'Imperial race', resource_target: 'Resources', kills_target: 'Kills',
};

const GROUPS: ('All' | MetricGroup)[] = ['All', 'Opening', 'Economy', 'Military', 'Map control', 'Orders', 'Thinking'];

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const ModelDossierView: React.FC<{
  dossiers: ModelDossier[];
  selectedModel: string;
  onSelectModel: (name: string) => void;
  onCompareWith: (other: string) => void;
  onExploreMetric: (key: string) => void;
  onWatch: (file: string) => void;
}> = ({ dossiers, selectedModel, onSelectModel, onCompareWith, onExploreMetric, onWatch }) => {
  const id = useIdentity();
  const [groupFilter, setGroupFilter] = useState<'All' | MetricGroup>('All');
  const [oppTab, setOppTab] = useState<'direct' | 'projected'>('direct');
  const [scorecardSort, setScorecardSort] = useState<'group' | 'delta' | 'rank'>('group');

  const dossier = useMemo(
    () => dossiers.find((d) => d.name === selectedModel) ?? dossiers[0] ?? null,
    [dossiers, selectedModel]
  );

  if (!dossier) return <Empty>No models available in the current filter.</Empty>;

  const s = dossier.summary;
  const llm = dossier.llmProfile;
  const filteredScorecard = useMemo(() => {
    const base = groupFilter === 'All' ? dossier.scorecard : dossier.scorecard.filter((r) => r.metric.group === groupFilter);
    if (scorecardSort === 'delta') return [...base].sort((a, b) => Math.abs(b.cliffsDelta) - Math.abs(a.cliffsDelta));
    if (scorecardSort === 'rank') return [...base].sort((a, b) => a.rank / a.totalRanked - b.rank / b.totalRanked);
    return base;
  }, [dossier.scorecard, groupFilter, scorecardSort]);

  const oppRows = oppTab === 'direct' ? dossier.opponents : dossier.projectedRivals;
  const modelColor = id.color(dossier.name);
  const slug = shortName(dossier.name).replace(/[^a-zA-Z0-9._-]+/g, '-');

  return (
    <div className="space-y-5">
      {/* Top model selector & actions */}
      <div className="rounded-xl border border-slate-700/60 bg-[#10141e] p-4 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Select label="Inspect model" value={dossier.name} onChange={onSelectModel}>
              {dossiers.map((d) => (
                <option key={d.name} value={d.name}>
                  #{d.rank} {shortName(d.name)} ({d.summary.wins}/{d.summary.matches} W · Elo {Math.round(d.summary.rating.value)})
                </option>
              ))}
            </Select>
            {dossiers.length >= 2 && (
              <button
                onClick={() => {
                  const rival = dossiers.find((d) => d.name !== dossier.name)?.name;
                  if (rival) onCompareWith(rival);
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowRightLeft className="w-3.5 h-3.5 text-sky-400" />
                Compare head-to-head
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => downloadText(`${slug}-dossier.md`, formatModelDossierMarkdown(dossier), 'text/markdown')}
              className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-amber-400" />
              Export MD
            </button>
            <button
              onClick={() => downloadText(`${slug}-dossier.json`, JSON.stringify(dossier, null, 2), 'application/json')}
              className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-sky-400" />
              Export JSON
            </button>
          </div>
        </div>

        {/* Hero identity + archetype */}
        <div className="border-t border-slate-800 pt-4 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/40 text-amber-200 text-xs font-bold tabular-nums">
                #{dossier.rank} of {dossier.totalModels}
              </span>
              <Swatch name={dossier.name} />
              <h2 className="text-xl font-bold text-slate-50">{dossier.name}</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 font-semibold text-sky-300">
                <Sparkles className="w-3.5 h-3.5" />
                {dossier.archetype.label}
              </span>
              {dossier.archetype.tags.map((t) => (
                <span key={t} className="px-2 py-0.5 rounded-full bg-slate-800/90 border border-slate-700 text-slate-300 text-[11px]">
                  {t}
                </span>
              ))}
            </div>
            <p className="text-xs text-slate-400 max-w-[76ch]">{dossier.archetype.tagline}</p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 shrink-0">
            {[
              {
                k: 'Win rate',
                v: pct(s.winRate.value),
                sub: `${s.wins}/${s.matches} · 95% ${pct(s.winRate.low)}–${pct(s.winRate.high)}`,
              },
              {
                k: 'Plackett-Luce',
                v: String(Math.round(s.rating.value)),
                sub: Number.isFinite(s.rating.low) ? `95% ${Math.round(s.rating.low)}–${Math.round(s.rating.high)}` : 'Single match',
              },
              {
                k: 'Schedule / WAE',
                v: signed(s.winsAboveExpected, 1),
                sub: `SoS ${Math.round(s.strengthOfSchedule)} · Exp ${s.expectedWins.toFixed(1)}W`,
              },
              {
                k: 'Finishes',
                v: `${s.places[0]}-${s.places[1]}-${s.places[2]}`,
                sub: `Avg #${s.meanPlace.toFixed(2)} · Surv ${pct(s.survivalRate)}`,
              },
              {
                k: 'Median score',
                v: Math.round(s.medianScore).toLocaleString('en-US'),
                sub: `IQR ${Math.round(s.scoreIqr).toLocaleString('en-US')} · SD ${Math.round(s.scoreSd).toLocaleString('en-US')}`,
              },
              {
                k: 'Speed & cost',
                v: secs(llm.latencyMedianMs),
                sub: `${usd(s.costPerMatch, 3)}/m${s.costPerWin !== null ? ` · ${usd(s.costPerWin, 3)}/W` : ''}`,
              },
            ].map((tile) => (
              <div key={tile.k} className="rounded-lg bg-slate-900/80 border border-slate-800 px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">{tile.k}</div>
                <div className="text-lg font-bold text-slate-50 tabular-nums mt-0.5">{tile.v}</div>
                <div className="text-[10px] text-slate-400 tabular-nums truncate" title={tile.sub}>{tile.sub}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Row 1: 6-Axis Radar + Signature Strengths/Weaknesses */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card
          className="lg:col-span-5"
          title="6-Axis capability profile"
          note="Normalized 0–100 field percentiles across all played models. The dashed ring at 50 is the field median."
          table={{
            head: ['Pillar', 'Score', 'Key sub-metrics'],
            rows: dossier.pillars.map((p) => [p.label, `${p.score}/100`, p.details.map((d) => `${d.label}: ${d.valueText} (${d.percentile}p)`).join('; ')]),
          }}
        >
          <RadarChart
            axes={dossier.pillars.map((p) => ({ key: p.key, label: p.label }))}
            series={[{ name: dossier.name, color: modelColor, values: dossier.pillars.map((p) => p.score) }]}
            height={270}
          />
          <div className="grid grid-cols-2 gap-x-4 gap-y-2 pt-2 border-t border-slate-800">
            {dossier.pillars.map((p) => (
              <div key={p.key} className="text-xs">
                <div className="flex justify-between text-slate-200 mb-0.5">
                  <span>{p.label}</span>
                  <span className="font-semibold tabular-nums">{p.score}/100</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${p.score}%`, backgroundColor: modelColor }} />
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card
          className="lg:col-span-7"
          title="Statistical fingerprint: strengths, bottlenecks & style"
          note="Metrics where this model stands furthest apart from the rest of the field (Mann-Whitney U with BH-FDR q-value and Cliff’s δ effect size). Click any item to open it in the metric explorer."
          table={{
            head: ['Category', 'Metric', 'Model', 'Field', 'Rank', 'Cliff δ', 'q'],
            rows: [
              ...dossier.standoutTraits.strengths.map((t) => ['Strength', t.label, t.valueText, t.fieldText, `#${t.rank}/${t.totalRanked}`, signed(t.cliffsDelta), t.q.toFixed(3)]),
              ...dossier.standoutTraits.weaknesses.map((t) => ['Bottleneck', t.label, t.valueText, t.fieldText, `#${t.rank}/${t.totalRanked}`, signed(t.cliffsDelta), t.q.toFixed(3)]),
              ...dossier.standoutTraits.styleTraits.map((t) => ['Style', t.label, t.valueText, t.fieldText, `#${t.rank}/${t.totalRanked}`, signed(t.cliffsDelta), t.q.toFixed(3)]),
            ],
          }}
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              { title: 'Signature strengths', items: dossier.standoutTraits.strengths, badge: 'bg-emerald-950/70 border-emerald-700/60 text-emerald-200', accent: 'text-emerald-300' },
              { title: 'Weaknesses & bottlenecks', items: dossier.standoutTraits.weaknesses, badge: 'bg-rose-950/70 border-rose-700/60 text-rose-200', accent: 'text-rose-300' },
              { title: 'Distinctive style choices', items: dossier.standoutTraits.styleTraits, badge: 'bg-sky-950/70 border-sky-700/60 text-sky-200', accent: 'text-sky-300' },
            ].map((col) => (
              <div key={col.title} className="space-y-2">
                <h4 className={`text-xs font-semibold ${col.accent}`}>{col.title}</h4>
                {col.items.length === 0 ? (
                  <p className="text-xs text-slate-500">Close to field median.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {col.items.map((t) => (
                      <li key={t.metric.key}>
                        <button
                          onClick={() => onExploreMetric(t.metric.key)}
                          className={`w-full text-left rounded-lg border px-2.5 py-2 transition hover:brightness-110 cursor-pointer ${col.badge}`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                            <span className="truncate">{t.label}</span>
                            <span className="tabular-nums shrink-0">{t.valueText}</span>
                          </div>
                          <div className="text-[11px] opacity-80 flex items-center justify-between mt-0.5 tabular-nums">
                            <span>Field {t.fieldText} · #{t.rank}/{t.totalRanked}</span>
                            <span>δ {signed(t.cliffsDelta)}</span>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Row 2: Win vs Loss Internal Split + Phase-by-Phase Trajectory */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card
          className="lg:col-span-6"
          title="What changes when this model wins vs loses?"
          note="Compares this model’s own winning matches against its own losing matches (Cliff’s δ from -1 to +1). Eliminates cross-model confounding and pinpoints its true win conditions."
          table={{
            head: ['Metric', 'Win median', 'Loss median', 'Cliff δ', 'Mann-Whitney p'],
            rows: dossier.winVsLoss.slice(0, 15).map((w) => [w.metric.label, w.metric.format(w.winMedian), w.metric.format(w.lossMedian), signed(w.cliffsDelta), w.p.toFixed(4)]),
          }}
        >
          {dossier.winVsLoss.length === 0 ? (
            <Empty>Needs at least one win and one loss for this model to compare its own wins against losses.</Empty>
          ) : (
            <BarList
              signed
              max={1}
              rows={dossier.winVsLoss.slice(0, 10).map((w) => ({
                key: w.metric.key,
                label: w.metric.label,
                value: w.cliffsDelta,
                text: `${signed(w.cliffsDelta)}`,
                color: w.cliffsDelta >= 0 ? '#10b981' : '#f43f5e',
                tip: (
                  <>
                    <div className="font-semibold mb-1">{w.metric.label}</div>
                    <TipRow label={`In ${w.winN} wins`} value={w.metric.format(w.winMedian)} />
                    <TipRow label={`In ${w.lossN} losses`} value={w.metric.format(w.lossMedian)} />
                    <TipRow label="Cliff’s δ" value={`${signed(w.cliffsDelta)} (${pText(w.p)})`} />
                  </>
                ),
              }))}
            />
          )}
        </Card>

        <Card
          className="lg:col-span-6"
          title="Phase-by-phase breakdown vs field"
          note="Typical standing at the end of Opening (0–3m), Midgame (3–7m), and Endgame (7m+), compared directly against the field median."
          table={{
            head: ['Phase', 'Score (Field)', 'Avg Army (Field)', 'Villagers (Field)', 'Unspent Float (Field)', 'Kills (Field)', 'Stance'],
            rows: dossier.phases.map((p) => [
              `${p.label} (${p.rangeLabel})`,
              `${Math.round(p.score)} (${Math.round(p.fieldScore)})`,
              `${Math.round(p.army)} (${Math.round(p.fieldArmy)})`,
              `${p.villagers.toFixed(1)} (${p.fieldVillagers.toFixed(1)})`,
              `${Math.round(p.resourcesFloat)} (${Math.round(p.fieldFloat)})`,
              `${Math.round(p.kills)} (${Math.round(p.fieldKills)})`,
              p.dominantStance ?? '–',
            ]),
          }}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-slate-200">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800">
                  <th className="py-1.5 text-left font-medium">Phase</th>
                  <th className="py-1.5 text-right font-medium">Score</th>
                  <th className="py-1.5 text-right font-medium">Army</th>
                  <th className="py-1.5 text-right font-medium">Villagers</th>
                  <th className="py-1.5 text-right font-medium">Float</th>
                  <th className="py-1.5 text-right font-medium">Kills</th>
                  <th className="py-1.5 text-right font-medium">Stance</th>
                </tr>
              </thead>
              <tbody>
                {dossier.phases.filter((p) => p.n > 0).map((p) => {
                  const deltaCls = (v: number, f: number, invert = false) => {
                    const diff = invert ? f - v : v - f;
                    return diff > Math.abs(f) * 0.08 ? 'text-emerald-300' : diff < -Math.abs(f) * 0.08 ? 'text-rose-300' : 'text-slate-200';
                  };
                  return (
                    <tr key={p.phase} className="border-t border-slate-800/80 tabular-nums">
                      <td className="py-2">
                        <div className="font-medium text-slate-100">{p.label}</div>
                        <div className="text-[10px] text-slate-400">{p.rangeLabel} · n={p.n}</div>
                      </td>
                      <td className="py-2 text-right">
                        <div className={`font-semibold ${deltaCls(p.score, p.fieldScore)}`}>{Math.round(p.score).toLocaleString('en-US')}</div>
                        <div className="text-[10px] text-slate-500">vs {Math.round(p.fieldScore).toLocaleString('en-US')}</div>
                      </td>
                      <td className="py-2 text-right">
                        <div className={`font-semibold ${deltaCls(p.army, p.fieldArmy)}`}>{Math.round(p.army).toLocaleString('en-US')}</div>
                        <div className="text-[10px] text-slate-500">vs {Math.round(p.fieldArmy).toLocaleString('en-US')}</div>
                      </td>
                      <td className="py-2 text-right">
                        <div className={`font-semibold ${deltaCls(p.villagers, p.fieldVillagers)}`}>{p.villagers.toFixed(1)}</div>
                        <div className="text-[10px] text-slate-500">vs {p.fieldVillagers.toFixed(1)}</div>
                      </td>
                      <td className="py-2 text-right">
                        <div className={`font-semibold ${deltaCls(p.resourcesFloat, p.fieldFloat, true)}`}>{Math.round(p.resourcesFloat).toLocaleString('en-US')}</div>
                        <div className="text-[10px] text-slate-500">vs {Math.round(p.fieldFloat).toLocaleString('en-US')}</div>
                      </td>
                      <td className="py-2 text-right">
                        <div className={`font-semibold ${deltaCls(p.kills, p.fieldKills)}`}>{Math.round(p.kills)}</div>
                        <div className="text-[10px] text-slate-500">vs {Math.round(p.fieldKills)}</div>
                      </td>
                      <td className="py-2 text-right capitalize">
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 text-[11px]">{p.dominantStance ?? '–'}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* Victory anatomy summary */}
          <div className="pt-2 border-t border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="rounded bg-slate-900/70 px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">Median win margin</div>
              <div className="font-semibold text-emerald-300 tabular-nums">
                {dossier.victoryAnatomy.medianWinMargin !== null ? `+${Math.round(dossier.victoryAnatomy.medianWinMargin).toLocaleString('en-US')}` : '–'}
              </div>
            </div>
            <div className="rounded bg-slate-900/70 px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">Median loss margin</div>
              <div className="font-semibold text-rose-300 tabular-nums">
                {dossier.victoryAnatomy.medianLossMargin !== null ? Math.round(dossier.victoryAnatomy.medianLossMargin).toLocaleString('en-US') : '–'}
              </div>
            </div>
            <div className="rounded bg-slate-900/70 px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">Win routes</div>
              <div className="font-semibold text-slate-200 truncate">
                {dossier.victoryAnatomy.winReasons.length
                  ? dossier.victoryAnatomy.winReasons.map((r) => `${REASONS[r.reason] ?? r.reason} (${r.count})`).join(', ')
                  : 'None'}
              </div>
            </div>
            <div className="rounded bg-slate-900/70 px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">Implied vs avg 3-way</div>
              <div className="font-semibold text-sky-300 tabular-nums">{pct(s.impliedWinVsAvg)}</div>
            </div>
          </div>
        </Card>
      </div>

      {/* Row 3: Direct Opponents / Projected Rivals + Playstyle Twins & Slot Fairness */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card
          className="lg:col-span-7"
          title={oppTab === 'direct' ? 'Direct opponent record' : 'Projected matchups vs unplayed rivals'}
          note={oppTab === 'direct' ? 'Every rival this model actually played against, with head-to-head finish order, average score differential, Holm-adjusted sign test, and Plackett-Luce implied 1v1 odds.' : 'Models not yet faced directly, ranked by rating with Plackett-Luce transitive 1v1 win probability.'}
          controls={
            <Segmented
              label="Opponent view"
              value={oppTab}
              onChange={setOppTab}
              options={[
                { id: 'direct', label: `Direct rivals (${dossier.opponents.length})` },
                { id: 'projected', label: `Unplayed (${dossier.projectedRivals.length})` },
              ]}
            />
          }
          table={{
            head: ['Opponent', 'Elo', 'Matches', 'Ahead-Behind', 'Score diff', 'PL 1v1', 'p (Holm)'],
            rows: oppRows.map((o) => [
              shortName(o.opponent),
              Math.round(o.opponentRating),
              o.matches,
              o.metDirectly ? `${o.ahead}-${o.behind}` : '–',
              o.meanScoreDiff !== null ? signed(o.meanScoreDiff, 0) : '–',
              pct(o.projected1v1),
              o.p !== null ? o.p.toFixed(4) : '–',
            ]),
          }}
        >
          {oppRows.length === 0 ? (
            <Empty>No opponents in this list.</Empty>
          ) : (
            <div className="overflow-auto max-h-[300px]">
              <table className="w-full text-xs text-slate-200">
                <thead>
                  <tr className="text-slate-400 border-b border-slate-800">
                    <th className="py-1.5 text-left font-medium">Opponent</th>
                    <th className="py-1.5 text-right font-medium">Elo</th>
                    {oppTab === 'direct' && <th className="py-1.5 text-right font-medium">Record</th>}
                    {oppTab === 'direct' && <th className="py-1.5 text-right font-medium">Score Δ</th>}
                    <th className="py-1.5 text-right font-medium">PL 1v1</th>
                    <th className="py-1.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {oppRows.map((o) => (
                    <tr key={o.opponent} className="border-t border-slate-800/70 hover:bg-slate-800/30 tabular-nums">
                      <td className="py-1.5">
                        <button onClick={() => onSelectModel(o.opponent)} className="inline-flex items-center gap-1.5 hover:text-white cursor-pointer">
                          <Swatch name={o.opponent} />
                          <span>{shortName(o.opponent)}</span>
                        </button>
                      </td>
                      <td className="py-1.5 text-right text-slate-300">{Math.round(o.opponentRating)}</td>
                      {oppTab === 'direct' && (
                        <td className="py-1.5 text-right">
                          <span className={o.ahead > o.behind ? 'text-emerald-300 font-semibold' : o.ahead < o.behind ? 'text-rose-300' : 'text-slate-300'}>
                            {o.ahead}-{o.behind}
                          </span>{' '}
                          <span className="text-slate-500">({pct(o.aheadRate)})</span>
                        </td>
                      )}
                      {oppTab === 'direct' && (
                        <td className={`py-1.5 text-right ${(o.meanScoreDiff ?? 0) >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                          {o.meanScoreDiff !== null ? signed(o.meanScoreDiff, 0) : '–'}
                        </td>
                      )}
                      <td className="py-1.5 text-right font-medium text-sky-300">{pct(o.projected1v1)}</td>
                      <td className="py-1.5 text-right">
                        <button onClick={() => onCompareWith(o.opponent)} className="text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer">
                          Compare
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card
          className="lg:col-span-5"
          title="Playstyle twins & slot sensitivity"
          note="Cosine similarity over standardized playing-style traits, plus win rate across the three map corners."
          table={{
            head: ['Relation', 'Model / Slot', 'Detail'],
            rows: [
              ...dossier.neighbors.similar.map((n) => ['Similar', shortName(n.name), `cos ${n.similarity.toFixed(2)} · Elo ${Math.round(n.rating)}`]),
              ...dossier.neighbors.contrasting.map((n) => ['Contrasting', shortName(n.name), `cos ${n.similarity.toFixed(2)} · Elo ${Math.round(n.rating)}`]),
              ...dossier.slotPerformance.map((sl) => ['Slot', `Position ${sl.slot + 1}`, `${sl.wins}/${sl.matches} wins, avg #${Number.isFinite(sl.meanPlace) ? sl.meanPlace.toFixed(2) : '–'}`]),
            ],
          }}
        >
          <div className="space-y-3 text-xs">
            <div>
              <div className="text-slate-400 font-medium mb-1.5">Most similar playstyles</div>
              <div className="space-y-1.5">
                {dossier.neighbors.similar.map((n) => (
                  <div key={n.name} className="flex items-center justify-between gap-2 rounded-lg bg-slate-900/70 border border-slate-800 px-2.5 py-1.5">
                    <button onClick={() => onSelectModel(n.name)} className="flex items-center gap-1.5 hover:text-white cursor-pointer truncate">
                      <Swatch name={n.name} />
                      <span className="font-medium truncate">{shortName(n.name)}</span>
                    </button>
                    <span className="text-[11px] text-emerald-300 tabular-nums shrink-0">sim {n.similarity.toFixed(2)} · Elo {Math.round(n.rating)}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="text-slate-400 font-medium mb-1.5">Most contrasting playstyles</div>
              <div className="flex flex-wrap gap-1.5">
                {dossier.neighbors.contrasting.map((n) => (
                  <button
                    key={n.name}
                    onClick={() => onCompareWith(n.name)}
                    className="px-2 py-1 rounded-md bg-slate-900/70 border border-slate-800 hover:border-slate-600 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Swatch name={n.name} />
                    <span>{shortName(n.name)}</span>
                    <span className="text-slate-400 tabular-nums">({n.similarity.toFixed(2)})</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="pt-2 border-t border-slate-800">
              <div className="text-slate-400 font-medium mb-1.5">Performance by starting corner</div>
              <div className="grid grid-cols-3 gap-2">
                {dossier.slotPerformance.map((sl) => (
                  <div key={sl.slot} className="rounded-lg bg-slate-900/70 border border-slate-800 px-2.5 py-1.5 text-center tabular-nums">
                    <div className="text-[10px] text-slate-400">Corner {sl.slot + 1}</div>
                    <div className="font-semibold text-slate-100">{sl.matches ? `${sl.wins}/${sl.matches}` : '–'}</div>
                    <div className="text-[10px] text-slate-400">{Number.isFinite(sl.meanPlace) ? `avg #${sl.meanPlace.toFixed(2)}` : 'unplayed'}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* Row 4: Strategic DNA (Army, Stance & Priorities, Resources, Score & Tech) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card
          title="Army composition & unit preferences"
          note="Unit class mix compared to the field average, plus top specific military units trained per match."
          table={{
            head: ['Class', 'Model', 'Field'],
            rows: dossier.armyComposition.map((a) => [a.unitClass, pct(a.share), pct(a.fieldShare)]),
          }}
        >
          <Key items={dossier.armyComposition.map((a, i) => ({ label: a.unitClass, color: CATEGORY[i % CATEGORY.length] }))} />
          <div className="space-y-1.5">
            <div className="text-[11px] text-slate-400">This model</div>
            <ShareBar
              format={(sh) => pct(sh)}
              parts={dossier.armyComposition.map((a, i) => ({
                label: a.unitClass, value: a.share, color: CATEGORY[i % CATEGORY.length],
                tip: <TipRow color={CATEGORY[i % CATEGORY.length]} label={a.unitClass} value={`${pct(a.share)} (field ${pct(a.fieldShare)})`} />,
              }))}
            />
            <div className="text-[11px] text-slate-500">Field average</div>
            <ShareBar
              format={(sh) => pct(sh)}
              parts={dossier.armyComposition.map((a, i) => ({
                label: a.unitClass, value: a.fieldShare, color: CATEGORY[i % CATEGORY.length],
                tip: <TipRow color={CATEGORY[i % CATEGORY.length]} label={`Field ${a.unitClass}`} value={pct(a.fieldShare)} />,
              }))}
            />
          </div>
          {dossier.topUnits.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-800">
              {dossier.topUnits.slice(0, 6).map((u) => (
                <span key={u.unit} className="px-2 py-1 rounded bg-slate-900 border border-slate-800 text-[11px] text-slate-200 tabular-nums">
                  {u.label}: <b>{u.avgPerMatch.toFixed(1)}</b>/m ({pct(u.share)})
                </span>
              ))}
            </div>
          )}
        </Card>

        <Card
          title="Orders, resource balance & tech preferences"
          note="How this model allocates stances, top spending priority, gather weights vs actual resources collected, and tech upgrades."
          table={{
            head: ['Category', 'Item', 'Model', 'Field'],
            rows: [
              ...dossier.stanceProfile.map((st) => ['Stance', st.stance, pct(st.share), pct(st.fieldShare)]),
              ...dossier.priorityProfile.map((pr) => ['Top priority', pr.priority, pct(pr.share), pct(pr.fieldShare)]),
              ...dossier.resourceProfile.map((r) => ['Resource gathered', r.resource, pct(r.gatheredShare), pct(r.fieldGatheredShare)]),
            ],
          }}
        >
          <div className="space-y-3">
            <div>
              <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                <span>Stance split (defend / rally / attack)</span>
                <span>Field: {dossier.stanceProfile.map((x) => pct(x.fieldShare)).join(' / ')}</span>
              </div>
              <ShareBar
                format={(sh) => pct(sh)}
                parts={dossier.stanceProfile.map((st, i) => ({
                  label: st.stance, value: st.share, color: CATEGORY[i],
                  tip: <TipRow color={CATEGORY[i]} label={st.stance} value={`${pct(st.share)} (field ${pct(st.fieldShare)})`} />,
                }))}
              />
            </div>
            <div>
              <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                <span>Top spending priority (age / research / build / villagers / army)</span>
              </div>
              <ShareBar
                format={(sh) => pct(sh)}
                parts={dossier.priorityProfile.map((pr, i) => ({
                  label: pr.priority, value: pr.share, color: CATEGORY[i % CATEGORY.length],
                  tip: <TipRow color={CATEGORY[i % CATEGORY.length]} label={pr.priority} value={`${pct(pr.share)} (field ${pct(pr.fieldShare)})`} />,
                }))}
              />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-xs">
              {dossier.resourceProfile.map((r) => (
                <div key={r.resource} className="rounded bg-slate-900/70 border border-slate-800 px-2.5 py-1.5 tabular-nums">
                  <div className="text-[10px] uppercase text-slate-400">{r.resource}</div>
                  <div className="font-semibold text-slate-100">{pct(r.gatheredShare)} <span className="text-[10px] text-slate-400 font-normal">gathered</span></div>
                  <div className="text-[10px] text-slate-400">Ord {pct(r.orderedShare)} · Field {pct(r.fieldGatheredShare)}</div>
                </div>
              ))}
            </div>
            {dossier.techProfile.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-800">
                {dossier.techProfile.slice(0, 8).map((t) => (
                  <span key={t.tech} className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-[11px] text-slate-300 tabular-nums">
                    {t.label}: <b className="text-slate-100">{pct(t.rate)}</b> <span className="text-slate-500">(field {pct(t.fieldRate)})</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Row 5: LLM, CoT & Provider Host Telemetry */}
      <Card
        title="LLM thinking, Chain-of-Thought, latency & OpenRouter hosts"
        note="Complete API and reasoning breakdown across all calls made by this model. Wall-clock latency directly delays in-game commands."
        table={{
          head: ['Host', 'Calls', 'Median latency', '95% CI', 'Unusable rate', 'Avg $/call'],
          rows: llm.hosts.map((h) => [
            h.host, h.calls, secs(h.medianLatencyMs.value),
            Number.isFinite(h.medianLatencyMs.low) ? `${secs(h.medianLatencyMs.low)}–${secs(h.medianLatencyMs.high)}` : '–',
            pct1(h.unusableRate), usd(h.avgCostUsd, 5),
          ]),
        }}
      >
        {llm.totalCalls === 0 ? (
          <Empty>Scripted player — no LLM API calls.</Empty>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              {[
                ['Total calls', llm.totalCalls.toLocaleString('en-US'), `Usable ${pct1(llm.usableRate)} · Retries ${pct1(llm.retryRate)}`],
                ['Latency p50 / p90', `${secs(llm.latencyMedianMs)} / ${secs(llm.latencyP90Ms)}`, `p10 ${secs(llm.latencyP10Ms)} · max ${secs(llm.latencyMaxMs)}`],
                ['Clock thinking tax', pct(llm.latencyTax), `Throughput ${llm.throughputTps ? `${llm.throughputTps.toFixed(1)} tok/s` : '–'}`],
                ['CoT & reasoning', pct(llm.reasoningShare), `CoT ${pct(llm.cotCoverage)} · ${llm.medianCotWords ? `${Math.round(llm.medianCotWords)} words` : 'no text'}`],
                ['Input tokens (p50)', llm.medianInputTokens ? Math.round(llm.medianInputTokens).toLocaleString('en-US') : '–', 'Observation prompt size'],
                ['Output tokens (p50)', llm.medianOutputTokens ? Math.round(llm.medianOutputTokens).toLocaleString('en-US') : '–', `Reasoning p50 ${llm.medianReasoningTokens ? Math.round(llm.medianReasoningTokens) : 0}`],
                ['Total spend', usd(llm.totalCostUsd, 3), `${usd(llm.costPerMatch, 4)} / match`],
                ['Cost per win', llm.costPerWin !== null ? usd(llm.costPerWin, 3) : 'No wins', `${llm.cutoffCalls} token cutoffs · ${llm.serviceFailures} net fails`],
              ].map(([k, v, sub]) => (
                <div key={String(k)} className="rounded-lg bg-slate-900/75 border border-slate-800 px-3 py-2 tabular-nums">
                  <div className="text-[10px] text-slate-400">{k}</div>
                  <div className="text-sm font-bold text-slate-100 mt-0.5">{v}</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">{sub}</div>
                </div>
              ))}
            </div>
            <div className="lg:col-span-5">
              <div className="text-xs text-slate-300 font-medium mb-1">Reply time by OpenRouter host (median & 95% CI)</div>
              {llm.hosts.length > 0 ? (
                <IntervalChart
                  rows={llm.hosts.slice(0, 8).map((h) => ({
                    key: h.host,
                    label: `${h.host} (${h.calls})`,
                    name: dossier.name,
                    interval: h.medianLatencyMs,
                    tip: (
                      <>
                        <TipRow label="Host" value={h.host} />
                        <TipRow label="Calls" value={h.calls} />
                        <TipRow label="Median latency" value={secs(h.medianLatencyMs.value)} />
                        <TipRow label="Unusable rate" value={pct1(h.unusableRate)} />
                        <TipRow label="Avg cost / call" value={usd(h.avgCostUsd, 5)} />
                      </>
                    ),
                  }))}
                  domain={[0, Math.max(1000, ...llm.hosts.map((h) => Number.isFinite(h.medianLatencyMs.high) ? h.medianLatencyMs.high : h.medianLatencyMs.value)) * 1.08]}
                  format={secs}
                />
              ) : (
                <Empty>No host telemetry recorded.</Empty>
              )}
            </div>
          </div>
        )}
      </Card>

      {/* Row 6: Full 49-Metric Scorecard */}
      <Card
        title={`Complete metric scorecard (${filteredScorecard.length} metrics)`}
        note="Every extracted gameplay, strategic, and LLM metric for this model with distribution (median, mean, IQR, min–max), field rank, Cliff’s δ vs the rest of the field, and BH-FDR adjusted q-value."
        controls={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segmented
              label="Metric group"
              value={groupFilter}
              onChange={setGroupFilter}
              options={GROUPS.map((g) => ({ id: g, label: g }))}
            />
            <Segmented
              label="Sort scorecard"
              value={scorecardSort}
              onChange={setScorecardSort}
              options={[
                { id: 'group', label: 'By group' },
                { id: 'delta', label: 'Most distinct (|δ|)' },
                { id: 'rank', label: 'Top ranked' },
              ]}
            />
          </div>
        }
        table={{
          head: ['Group', 'Metric', 'Median', 'Mean', 'IQR', 'Min–Max', 'Field', 'Rank', 'Cliff δ', 'q'],
          rows: filteredScorecard.map((r) => [
            r.metric.group, r.metric.label, r.metric.format(r.median), r.metric.format(r.mean),
            `${r.metric.format(r.p25)}–${r.metric.format(r.p75)}`, `${r.metric.format(r.min)}–${r.metric.format(r.max)}`,
            r.metric.format(r.fieldMedian), `#${r.rank}/${r.totalRanked}`, signed(r.cliffsDelta), r.qVsField.toFixed(3),
          ]),
        }}
      >
        <div className="overflow-auto max-h-[460px]">
          <table className="w-full text-xs text-slate-200">
            <thead>
              <tr className="text-slate-400 border-b border-slate-800">
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-left font-medium">Group</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-left font-medium">Metric</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">Median</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">IQR (25–75%)</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">Min–Max</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">Field</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">Rank</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">Cliff’s δ</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">q</th>
              </tr>
            </thead>
            <tbody>
              {filteredScorecard.map((r) => (
                <tr key={r.metric.key} className="border-t border-slate-800/70 hover:bg-slate-800/40 tabular-nums">
                  <td className="py-1.5 px-2 text-slate-400">{r.metric.group}</td>
                  <td className="py-1.5 px-2">
                    <button onClick={() => onExploreMetric(r.metric.key)} className="text-left hover:text-sky-300 cursor-pointer" title={r.metric.help}>
                      {r.metric.label}
                    </button>
                  </td>
                  <td className="py-1.5 px-2 text-right font-semibold text-slate-50">{r.metric.format(r.median)}</td>
                  <td className="py-1.5 px-2 text-right text-slate-400">{r.metric.format(r.p25)} – {r.metric.format(r.p75)}</td>
                  <td className="py-1.5 px-2 text-right text-slate-500">{r.metric.format(r.min)} – {r.metric.format(r.max)}</td>
                  <td className="py-1.5 px-2 text-right text-slate-300">{r.metric.format(r.fieldMedian)}</td>
                  <td className="py-1.5 px-2 text-right">
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 text-[11px]">#{r.rank}/{r.totalRanked}</span>
                  </td>
                  <td className="py-1.5 px-2 text-right">
                    <span className="px-1.5 py-0.5 rounded text-white text-[11px]" style={{ backgroundColor: diverging(r.cliffsDelta) }}>
                      {signed(r.cliffsDelta)}
                    </span>
                  </td>
                  <td className={`py-1.5 px-2 text-right ${r.qVsField < 0.05 ? 'text-amber-300 font-semibold' : 'text-slate-400'}`}>
                    {r.qVsField < 0.001 ? '<0.001' : r.qVsField.toFixed(3)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Row 7: Model Match History */}
      <Card
        title={`Match history for ${shortName(dossier.name)} (${dossier.matchHistory.length} matches)`}
        note="Every played match chronologically, with score margin vs best rival, latency, cost, and direct Replay / CoT links."
        table={{
          head: ['Date', 'Place', 'Score', 'Margin', 'Opponents', 'K/L', 'Latency', 'Cost'],
          rows: dossier.matchHistory.map((m) => [
            new Date(m.savedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }),
            m.won ? '1st (Won)' : `#${m.place}`,
            m.score,
            signed(m.scoreMargin, 0),
            m.opponents.map(shortName).join(', '),
            `${m.kills}/${m.losses}`,
            secs(m.medianLatencyMs),
            usd(m.costUsd, 3),
          ]),
        }}
      >
        <div className="overflow-auto max-h-[360px]">
          <table className="w-full text-xs text-slate-200">
            <thead>
              <tr className="text-slate-400 border-b border-slate-800">
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-left font-medium">Played</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-left font-medium">Result</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-left font-medium">Opponents</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">Corner</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">Score (Δ)</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">K/L</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">Lat</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">Cost</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">Open</th>
              </tr>
            </thead>
            <tbody>
              {dossier.matchHistory.map((m) => (
                <tr key={m.file} className="border-t border-slate-800/70 hover:bg-slate-800/40 tabular-nums">
                  <td className="py-1.5 px-2 whitespace-nowrap text-slate-300">{new Date(m.savedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</td>
                  <td className="py-1.5 px-2 whitespace-nowrap">
                    <span className={`px-1.5 py-0.5 rounded text-[11px] font-semibold ${m.won ? 'bg-emerald-950 text-emerald-300' : m.place === 2 ? 'bg-slate-800 text-slate-200' : 'bg-rose-950/70 text-rose-300'}`}>
                      {m.won ? '1st · Won' : `#${m.place}${m.eliminatedSec !== null ? ` (elim ${clock(m.eliminatedSec)})` : ''}`}
                    </span>
                  </td>
                  <td className="py-1.5 px-2">
                    <div className="flex flex-wrap gap-2">
                      {m.opponents.map((op) => (
                        <button key={op} onClick={() => onSelectModel(op)} className="inline-flex items-center gap-1 hover:text-white cursor-pointer">
                          <Swatch name={op} />
                          <span>{shortName(op)}</span>
                        </button>
                      ))}
                    </div>
                  </td>
                  <td className="py-1.5 px-2 text-right text-slate-400">{m.slot + 1}</td>
                  <td className="py-1.5 px-2 text-right">
                    <span className="font-semibold">{m.score.toLocaleString('en-US')}</span>{' '}
                    <span className={m.scoreMargin >= 0 ? 'text-emerald-400' : 'text-rose-400'}>({signed(m.scoreMargin, 0)})</span>
                  </td>
                  <td className="py-1.5 px-2 text-right text-slate-300">{m.kills}/{m.losses}</td>
                  <td className="py-1.5 px-2 text-right text-slate-300">{secs(m.medianLatencyMs)}</td>
                  <td className="py-1.5 px-2 text-right text-slate-300">{usd(m.costUsd, 3)}</td>
                  <td className="py-1.5 px-2 text-right whitespace-nowrap space-x-2">
                    <button onClick={() => onWatch(m.file)} className="text-sky-300 hover:text-sky-200 underline underline-offset-2 cursor-pointer">Watch</button>
                    <a href={`#chains/${encodeURIComponent(m.file)}`} className="text-amber-300 hover:text-amber-200 underline underline-offset-2">CoT</a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};
