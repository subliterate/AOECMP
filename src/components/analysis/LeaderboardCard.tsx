import React, { useMemo, useState } from 'react';
import { ArrowUpDown, Sparkles, Zap } from 'lucide-react';
import { TournamentDiagnostics } from '../../analysis/analyze';
import { shortName } from '../../analysis/insights';
import { ModelDossier } from '../../analysis/modelProfile';
import { ParetoChart } from './charts';
import { Card, Swatch, TipRow, useIdentity } from './kit';

const pct = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : `${Math.round(v * 100)}%`);
const secs = (ms: number | null | undefined) => (ms === null || ms === undefined || !Number.isFinite(ms) ? '–' : `${(ms / 1000).toFixed(1)}s`);
const usd = (v: number | null | undefined, d = 3) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : `$${v.toFixed(d)}`);
const signed = (v: number, d = 1) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;

type SortKey = 'rating' | 'winRate' | 'matches' | 'sos' | 'wae' | 'score' | 'latency' | 'cost';

export const LeaderboardSection: React.FC<{
  dossiers: ModelDossier[];
  diag: TournamentDiagnostics;
  onInspectModel: (name: string) => void;
  onCompareModels: (a: string, b: string) => void;
}> = ({ dossiers, diag, onInspectModel, onCompareModels }) => {
  const id = useIdentity();
  const [sortKey, setSortKey] = useState<SortKey>('rating');
  const [asc, setAsc] = useState(false);

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setAsc((v) => !v);
    else {
      setSortKey(k);
      setAsc(k === 'latency' || k === 'cost');
    }
  };

  const sorted = useMemo(() => {
    const val = (d: ModelDossier): number => {
      const s = d.summary;
      switch (sortKey) {
        case 'rating': return s.rating.value;
        case 'winRate': return s.winRate.value;
        case 'matches': return s.matches;
        case 'sos': return s.strengthOfSchedule;
        case 'wae': return s.winsAboveExpected;
        case 'score': return s.medianScore;
        case 'latency': return s.medianLatencyMs ?? Infinity;
        case 'cost': return s.costPerMatch || Infinity;
      }
    };
    return [...dossiers].sort((a, b) => (asc ? val(a) - val(b) : val(b) - val(a)));
  }, [dossiers, sortKey, asc]);

  const costPoints = dossiers
    .filter((d) => d.summary.costPerMatch > 0)
    .map((d) => ({
      name: d.name,
      x: d.summary.costPerMatch,
      y: d.summary.rating.value,
      onFrontier: d.summary.paretoCost,
      onClick: () => onInspectModel(d.name),
      tip: (
        <>
          <TipRow name={d.name} value={`Elo ${Math.round(d.summary.rating.value)}`} />
          <TipRow label="Cost / match" value={usd(d.summary.costPerMatch, 4)} />
          <TipRow label="Cost / win" value={d.summary.costPerWin !== null ? usd(d.summary.costPerWin, 3) : 'No wins'} />
          <TipRow label="Win rate" value={`${d.summary.wins}/${d.summary.matches} (${pct(d.summary.winRate.value)})`} />
          {d.summary.paretoCost && <div className="text-[11px] text-amber-300 mt-1">On Cost-Performance Pareto frontier · Click to inspect</div>}
        </>
      ),
    }));

  const speedPoints = dossiers
    .filter((d) => d.summary.medianLatencyMs !== null)
    .map((d) => ({
      name: d.name,
      x: d.summary.medianLatencyMs! / 1000,
      y: d.summary.rating.value,
      onFrontier: d.summary.paretoSpeed,
      onClick: () => onInspectModel(d.name),
      tip: (
        <>
          <TipRow name={d.name} value={`Elo ${Math.round(d.summary.rating.value)}`} />
          <TipRow label="Median latency" value={secs(d.summary.medianLatencyMs)} />
          <TipRow label="Clock thinking tax" value={pct(d.llmProfile.latencyTax)} />
          <TipRow label="Win rate" value={`${d.summary.wins}/${d.summary.matches} (${pct(d.summary.winRate.value)})`} />
          {d.summary.paretoSpeed && <div className="text-[11px] text-amber-300 mt-1">On Speed-Performance Pareto frontier · Click to inspect</div>}
        </>
      ),
    }));

  const SortTh: React.FC<{ k: SortKey; label: string; title?: string }> = ({ k, label, title }) => (
    <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">
      <button
        onClick={() => toggleSort(k)}
        title={title}
        className={`inline-flex items-center gap-1 cursor-pointer hover:text-white ${sortKey === k ? 'text-amber-300' : 'text-slate-400'}`}
      >
        {label}
        <ArrowUpDown className="w-3 h-3 opacity-70" />
      </button>
    </th>
  );

  return (
    <div className="space-y-4">
      {/* Tournament calibration strip */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-400 px-1">
        <span>
          Graph: <b className={diag.isConnected ? 'text-emerald-300' : 'text-amber-300'}>{diag.isConnected ? 'Connected' : `${diag.connectedComponents} components`}</b>
        </span>
        {diag.anchorModel && (
          <span>Anchor: <b className="text-slate-200">{shortName(diag.anchorModel.name)}</b> ({diag.anchorModel.matches} matches)</span>
        )}
        <span>Plackett-Luce Brier: <b className="text-slate-200 tabular-nums">{Number.isFinite(diag.plackettLuceBrier) ? diag.plackettLuceBrier.toFixed(3) : '–'}</b> <span className="text-slate-500">(chance 0.222)</span></span>
        <span>CoT captured: <b className="text-slate-200 tabular-nums">{pct(diag.cotCoverage)}</b> <span className="text-slate-500">({diag.cotCapturedCalls.toLocaleString('en-US')} calls)</span></span>
      </div>

      {/* Comprehensive Model Leaderboard */}
      <Card
        title={`Model leaderboard & capability overview (${dossiers.length} models)`}
        note="Click any model to open its full 49-metric dossier, 6-axis radar, win-vs-loss analysis, opponent matrix, and CoT telemetry. SoS = Strength of Schedule (mean opponent Elo), WAE = Wins Above Expected."
        table={{
          head: ['#', 'Model', 'Archetype', 'M', 'W-2-3', 'Win %', 'Elo', 'SoS', 'WAE', 'Median Score', 'Latency', '$/Match'],
          rows: sorted.map((d) => [
            d.rank, d.name, d.archetype.label, d.summary.matches, d.summary.places.join('-'),
            pct(d.summary.winRate.value), Math.round(d.summary.rating.value),
            Math.round(d.summary.strengthOfSchedule), signed(d.summary.winsAboveExpected),
            Math.round(d.summary.medianScore), secs(d.summary.medianLatencyMs), usd(d.summary.costPerMatch, 4),
          ]),
        }}
      >
        <div className="overflow-x-auto max-h-[560px]">
          <table className="w-full text-xs text-slate-200">
            <thead>
              <tr className="border-b border-slate-800">
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-left font-medium text-slate-400">#</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-left font-medium text-slate-400">Model &amp; Archetype</th>
                <SortTh k="matches" label="M" title="Matches played" />
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium text-slate-400" title="1st-2nd-3rd finishes">1-2-3</th>
                <SortTh k="winRate" label="Win %" title="Win rate with 95% Wilson CI" />
                <SortTh k="rating" label="Elo" title="Plackett-Luce rating with 95% bootstrap CI" />
                <SortTh k="sos" label="SoS" title="Strength of Schedule (mean opponent Elo)" />
                <SortTh k="wae" label="WAE" title="Wins Above Expected" />
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-center font-medium text-slate-400" title="Strength / Eco / Combat / Tempo / Control / Speed">6 Pillars</th>
                <SortTh k="latency" label="Lat" title="Median reply latency" />
                <SortTh k="cost" label="$/Match" title="Average cost per match" />
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium text-slate-400">Actions</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((d) => {
                const s = d.summary;
                const col = id.color(d.name);
                return (
                  <tr
                    key={d.name}
                    className="border-t border-slate-800/70 hover:bg-slate-800/40 transition tabular-nums"
                    style={{ opacity: id.fade(d.name) }}
                  >
                    <td className="py-2 px-2 font-semibold text-amber-300">#{d.rank}</td>
                    <td className="py-2 px-2">
                      <button onClick={() => onInspectModel(d.name)} className="text-left group cursor-pointer">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-100 group-hover:text-sky-300">
                          <Swatch name={d.name} />
                          <span>{shortName(d.name)}</span>
                          {s.paretoCost && (
                            <span title="Pareto Cost Frontier" className="px-1 py-0.2 rounded bg-emerald-950 border border-emerald-700/60 text-emerald-300 text-[9px] font-bold">
                              $*
                            </span>
                          )}
                          {s.paretoSpeed && (
                            <span title="Pareto Speed Frontier" className="px-1 py-0.2 rounded bg-amber-950 border border-amber-700/60 text-amber-300 text-[9px] font-bold inline-flex items-center">
                              <Zap className="w-2.5 h-2.5" />
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5 flex items-center gap-1">
                          <Sparkles className="w-2.5 h-2.5 text-sky-400/70 shrink-0" />
                          <span>{d.archetype.label}</span>
                        </div>
                      </button>
                    </td>
                    <td className="py-2 px-2 text-right text-slate-300">{s.matches}</td>
                    <td className="py-2 px-2 text-right text-slate-400 whitespace-nowrap">{s.places[0]}-{s.places[1]}-{s.places[2]}</td>
                    <td className="py-2 px-2 text-right">
                      <div className="font-semibold text-slate-100">{pct(s.winRate.value)}</div>
                      <div className="text-[10px] text-slate-500">{pct(s.winRate.low)}–{pct(s.winRate.high)}</div>
                    </td>
                    <td className="py-2 px-2 text-right">
                      <div className="font-bold text-slate-50">{Math.round(s.rating.value)}</div>
                      <div className="text-[10px] text-slate-500">
                        {Number.isFinite(s.rating.low) ? `${Math.round(s.rating.low)}–${Math.round(s.rating.high)}` : '–'}
                      </div>
                    </td>
                    <td className="py-2 px-2 text-right text-slate-300">{Math.round(s.strengthOfSchedule)}</td>
                    <td className={`py-2 px-2 text-right font-medium ${s.winsAboveExpected > 0.3 ? 'text-emerald-300' : s.winsAboveExpected < -0.3 ? 'text-rose-300' : 'text-slate-400'}`}>
                      {signed(s.winsAboveExpected)}
                    </td>
                    <td className="py-2 px-2">
                      <div
                        className="flex items-end justify-center gap-[3px] h-6"
                        title={d.pillars.map((p) => `${p.label}: ${p.score}/100`).join(' | ')}
                      >
                        {d.pillars.map((p) => (
                          <div key={p.key} className="w-2 bg-slate-800 rounded-xs h-full flex items-end overflow-hidden">
                            <div style={{ height: `${Math.max(8, p.score)}%`, backgroundColor: col }} className="w-full" />
                          </div>
                        ))}
                      </div>
                    </td>
                    <td className="py-2 px-2 text-right text-slate-300">{secs(s.medianLatencyMs)}</td>
                    <td className="py-2 px-2 text-right">
                      <div className="text-slate-200">{usd(s.costPerMatch, 3)}</div>
                      <div className="text-[10px] text-slate-500">{s.costPerWin !== null ? `${usd(s.costPerWin, 3)}/W` : '–'}</div>
                    </td>
                    <td className="py-2 px-2 text-right whitespace-nowrap space-x-2">
                      <button onClick={() => onInspectModel(d.name)} className="text-sky-300 hover:text-sky-200 underline underline-offset-2 cursor-pointer">
                        Dossier
                      </button>
                      {dossiers.length >= 2 && (
                        <button
                          onClick={() => {
                            const other = dossiers.find((x) => x.name !== d.name)?.name;
                            if (other) onCompareModels(d.name, other);
                          }}
                          className="text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer"
                        >
                          vs
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Dual Pareto Frontiers: Rating vs Cost & Rating vs Latency */}
      {(costPoints.length >= 2 || speedPoints.length >= 2) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {costPoints.length >= 2 && (
            <Card
              title="Pareto frontier: Strength vs Cost"
              note="Models connected by the gold dashed line are Pareto-optimal — no other model achieved a higher Plackett-Luce rating for the same or lower cost per match. Click any point to open its dossier."
              table={{
                head: ['Model', '$/Match', 'Elo', 'Frontier'],
                rows: costPoints.map((p) => [shortName(p.name), usd(p.x, 4), Math.round(p.y), p.onFrontier ? 'Yes' : 'No']),
              }}
            >
              <ParetoChart
                points={costPoints}
                xLabel="Cost per match"
                yLabel="Plackett-Luce Elo"
                xFormat={(v) => `$${v.toFixed(v < 0.05 ? 3 : 2)}`}
                yFormat={(v) => String(Math.round(v))}
                height={270}
              />
            </Card>
          )}
          {speedPoints.length >= 2 && (
            <Card
              title="Pareto frontier: Strength vs Reply Speed"
              note="Models on the gold dashed line achieve the highest rating for their reply latency. Faster models avoid wall-clock command lag during live battles."
              table={{
                head: ['Model', 'Median latency (s)', 'Elo', 'Frontier'],
                rows: speedPoints.map((p) => [shortName(p.name), p.x.toFixed(1), Math.round(p.y), p.onFrontier ? 'Yes' : 'No']),
              }}
            >
              <ParetoChart
                points={speedPoints}
                xLabel="Median reply time (s)"
                yLabel="Plackett-Luce Elo"
                xFormat={(v) => `${v.toFixed(0)}s`}
                yFormat={(v) => String(Math.round(v))}
                height={270}
              />
            </Card>
          )}
        </div>
      )}
    </div>
  );
};
