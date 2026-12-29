import React, { useMemo, useState } from 'react';
import { ArrowRightLeft, Download } from 'lucide-react';
import { GameRecord } from '../../analysis/extract';
import { pText, shortName } from '../../analysis/insights';
import { MetricGroup } from '../../analysis/metrics';
import { AnalysisContext, compareModels, ModelDossier } from '../../analysis/modelProfile';
import { formatComparisonMarkdown } from '../../analysis/report';
import { BarList, Empty, RadarChart } from './charts';
import { Card, diverging, Segmented, Select, Swatch, TipRow, useIdentity } from './kit';

const pct = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : `${Math.round(v * 100)}%`);
const secs = (ms: number | null | undefined) => (ms === null || ms === undefined || !Number.isFinite(ms) ? '–' : `${(ms / 1000).toFixed(1)}s`);
const usd = (v: number | null | undefined, d = 3) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : `$${v.toFixed(d)}`);
const signed = (v: number, d = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;

const GROUPS: ('All' | MetricGroup)[] = ['All', 'Opening', 'Economy', 'Military', 'Map control', 'Orders', 'Thinking'];

export const ModelCompareView: React.FC<{
  games: GameRecord[];
  ctx: AnalysisContext;
  dossiers: ModelDossier[];
  modelA: string;
  modelB: string;
  onChangeA: (name: string) => void;
  onChangeB: (name: string) => void;
  onInspectModel: (name: string) => void;
  onWatch: (file: string) => void;
}> = ({ games, ctx, dossiers, modelA, modelB, onChangeA, onChangeB, onInspectModel, onWatch }) => {
  const id = useIdentity();
  const [groupFilter, setGroupFilter] = useState<'All' | MetricGroup>('All');

  const safeA = dossiers.some((d) => d.name === modelA) ? modelA : dossiers[0]?.name ?? '';
  const safeB =
    dossiers.some((d) => d.name === modelB) && modelB !== safeA
      ? modelB
      : dossiers.find((d) => d.name !== safeA)?.name ?? safeA;

  const cmp = useMemo(() => {
    if (!safeA || !safeB || safeA === safeB) return null;
    return compareModels(games, safeA, safeB, ctx);
  }, [games, safeA, safeB, ctx]);

  if (!cmp) return <Empty>Need at least two distinct models to compare.</Empty>;

  const colA = id.color(cmp.a.name);
  const colB = id.color(cmp.b.name);
  const filteredMetrics = groupFilter === 'All' ? cmp.metrics : cmp.metrics.filter((m) => m.metric.group === groupFilter);

  const exportMd = () => {
    const blob = new Blob([formatComparisonMarkdown(cmp)], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `compare-${shortName(cmp.a.name)}-vs-${shortName(cmp.b.name)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Selector & Verdict Banner */}
      <div className="rounded-xl border border-slate-700/60 bg-[#10141e] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Select label="Model A" value={safeA} onChange={onChangeA}>
              {dossiers.map((d) => (
                <option key={d.name} value={d.name}>#{d.rank} {shortName(d.name)} (Elo {Math.round(d.summary.rating.value)})</option>
              ))}
            </Select>
            <button
              onClick={() => { onChangeA(safeB); onChangeB(safeA); }}
              title="Swap models"
              className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
            </button>
            <Select label="Model B" value={safeB} onChange={onChangeB}>
              {dossiers.map((d) => (
                <option key={d.name} value={d.name}>#{d.rank} {shortName(d.name)} (Elo {Math.round(d.summary.rating.value)})</option>
              ))}
            </Select>
          </div>
          <button
            onClick={exportMd}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-amber-400" />
            Export MD
          </button>
        </div>

        {/* Implied Odds Bar & Direct H2H */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-3 border-t border-slate-800 items-center">
          <div className="lg:col-span-4 space-y-1">
            <button onClick={() => onInspectModel(cmp.a.name)} className="flex items-center gap-2 text-base font-bold text-slate-50 hover:text-sky-300 cursor-pointer">
              <Swatch name={cmp.a.name} />
              <span>{shortName(cmp.a.name)}</span>
              <span className="text-xs font-normal text-amber-300">#{cmp.a.rank}</span>
            </button>
            <div className="text-xs text-slate-400">{cmp.a.archetype.label} · {cmp.a.summary.wins}/{cmp.a.summary.matches} W · Elo {Math.round(cmp.a.summary.rating.value)} · {secs(cmp.a.llmProfile.latencyMedianMs)} · {usd(cmp.a.summary.costPerMatch, 3)}/m</div>
          </div>

          <div className="lg:col-span-4 space-y-1.5">
            <div className="flex justify-between text-xs font-semibold tabular-nums">
              <span style={{ color: colA }}>{pct(cmp.projectedAOverB)}</span>
              <span className="text-slate-400 font-normal">Plackett-Luce 1v1 odds</span>
              <span style={{ color: colB }}>{pct(1 - cmp.projectedAOverB)}</span>
            </div>
            <div className="h-3 rounded-full overflow-hidden flex bg-slate-800">
              <div style={{ width: `${cmp.projectedAOverB * 100}%`, backgroundColor: colA }} />
              <div style={{ width: `${(1 - cmp.projectedAOverB) * 100}%`, backgroundColor: colB }} />
            </div>
            <div className="text-[11px] text-center text-slate-400 tabular-nums">
              {cmp.sharedMatches > 0
                ? `Direct shared matches: ${cmp.aAhead}–${cmp.bAhead} (${cmp.sharedMatches} played, ${cmp.h2hP !== null ? pText(cmp.h2hP) : ''}, score Δ ${cmp.meanScoreDiffShared !== null ? signed(cmp.meanScoreDiffShared, 0) : '–'})`
                : `No direct shared matches yet · 3-way odds vs avg rival: ${pct(cmp.projected3Way.a)} / ${pct(cmp.projected3Way.b)} / ${pct(cmp.projected3Way.avgThird)}`}
            </div>
          </div>

          <div className="lg:col-span-4 space-y-1 lg:text-right">
            <button onClick={() => onInspectModel(cmp.b.name)} className="inline-flex items-center gap-2 text-base font-bold text-slate-50 hover:text-sky-300 cursor-pointer">
              <Swatch name={cmp.b.name} />
              <span>{shortName(cmp.b.name)}</span>
              <span className="text-xs font-normal text-amber-300">#{cmp.b.rank}</span>
            </button>
            <div className="text-xs text-slate-400">{cmp.b.archetype.label} · {cmp.b.summary.wins}/{cmp.b.summary.matches} W · Elo {Math.round(cmp.b.summary.rating.value)} · {secs(cmp.b.llmProfile.latencyMedianMs)} · {usd(cmp.b.summary.costPerMatch, 3)}/m</div>
          </div>
        </div>
      </div>

      {/* Radar overlay + Top statistical differences */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card
          className="lg:col-span-5"
          title="Overlaid 6-axis capability radar"
          note={`${shortName(cmp.a.name)} (solid) vs ${shortName(cmp.b.name)} (dashed) across all 6 capability pillars.`}
          table={{
            head: ['Pillar', shortName(cmp.a.name), shortName(cmp.b.name), 'Diff'],
            rows: cmp.a.pillars.map((p, i) => [p.label, p.score, cmp.b.pillars[i].score, signed(p.score - cmp.b.pillars[i].score, 0)]),
          }}
        >
          <RadarChart
            axes={cmp.a.pillars.map((p) => ({ key: p.key, label: p.label }))}
            series={[
              { name: cmp.a.name, color: colA, values: cmp.a.pillars.map((p) => p.score) },
              { name: cmp.b.name, color: colB, values: cmp.b.pillars.map((p) => p.score) },
            ]}
            height={280}
          />
          <div className="flex items-center justify-center gap-5 text-xs text-slate-300 pt-1">
            <span className="flex items-center gap-1.5"><Swatch name={cmp.a.name} />{shortName(cmp.a.name)} (solid)</span>
            <span className="flex items-center gap-1.5"><Swatch name={cmp.b.name} />{shortName(cmp.b.name)} (dashed)</span>
          </div>
        </Card>

        <Card
          className="lg:col-span-7"
          title="Largest statistical separations"
          note={`Cliff’s δ across all played matches (+1 means ${shortName(cmp.a.name)} is consistently higher, -1 means ${shortName(cmp.b.name)} is higher).`}
          table={{
            head: ['Metric', shortName(cmp.a.name), shortName(cmp.b.name), 'Cliff δ', 'MW q', 'Paired p'],
            rows: cmp.metrics.slice(0, 14).map((m) => [
              m.metric.label, m.metric.format(m.aMedian), m.metric.format(m.bMedian),
              signed(m.cliffsDelta), m.qUnpaired.toFixed(3), m.pPaired !== null ? `${m.pPaired.toFixed(3)} (n=${m.pairedN})` : '–',
            ]),
          }}
        >
          <BarList
            signed
            max={1}
            rows={cmp.metrics.slice(0, 11).map((m) => ({
              key: m.metric.key,
              label: m.metric.label,
              value: m.cliffsDelta,
              text: signed(m.cliffsDelta),
              color: m.cliffsDelta >= 0 ? colA : colB,
              tip: (
                <>
                  <div className="font-semibold mb-1">{m.metric.label}</div>
                  <TipRow name={cmp.a.name} value={m.metric.format(m.aMedian)} />
                  <TipRow name={cmp.b.name} value={m.metric.format(m.bMedian)} />
                  <TipRow label="Unpaired Mann-Whitney" value={`δ ${signed(m.cliffsDelta)} (q ${m.qUnpaired.toFixed(3)})`} />
                  {m.pPaired !== null && <TipRow label={`Paired (${m.pairedN} shared)`} value={pText(m.pPaired)} />}
                </>
              ),
            }))}
          />
        </Card>
      </div>

      {/* Full Metric-by-Metric Comparison Table */}
      <Card
        title={`Metric-by-metric comparison (${filteredMetrics.length} metrics)`}
        note="Unpaired Mann-Whitney U + Cliff’s δ covers every played match of both models; Paired Sign-Flip p covers matches where both models played on the exact same map together."
        controls={
          <Segmented
            label="Filter group"
            value={groupFilter}
            onChange={setGroupFilter}
            options={GROUPS.map((g) => ({ id: g, label: g }))}
          />
        }
        table={{
          head: ['Group', 'Metric', shortName(cmp.a.name), shortName(cmp.b.name), 'Cliff δ', 'MW q', 'Paired p'],
          rows: filteredMetrics.map((m) => [
            m.metric.group, m.metric.label, m.metric.format(m.aMedian), m.metric.format(m.bMedian),
            signed(m.cliffsDelta), m.qUnpaired.toFixed(3), m.pPaired !== null ? `${m.pPaired.toFixed(3)} (n=${m.pairedN})` : '–',
          ]),
        }}
      >
        <div className="overflow-auto max-h-[460px]">
          <table className="w-full text-xs text-slate-200">
            <thead>
              <tr className="text-slate-400 border-b border-slate-800">
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-left font-medium">Group</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-left font-medium">Metric</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">{shortName(cmp.a.name)}</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">{shortName(cmp.b.name)}</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">Cliff’s δ</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">MW q</th>
                <th className="sticky top-0 bg-[#10141e] py-2 px-2 text-right font-medium">Paired p</th>
              </tr>
            </thead>
            <tbody>
              {filteredMetrics.map((m) => (
                <tr key={m.metric.key} className="border-t border-slate-800/70 hover:bg-slate-800/40 tabular-nums">
                  <td className="py-1.5 px-2 text-slate-400">{m.metric.group}</td>
                  <td className="py-1.5 px-2">{m.metric.label}</td>
                  <td className="py-1.5 px-2 text-right font-semibold">{m.metric.format(m.aMedian)}</td>
                  <td className="py-1.5 px-2 text-right font-semibold">{m.metric.format(m.bMedian)}</td>
                  <td className="py-1.5 px-2 text-right">
                    <span className="px-1.5 py-0.5 rounded text-white text-[11px]" style={{ backgroundColor: diverging(m.cliffsDelta) }}>
                      {signed(m.cliffsDelta)}
                    </span>
                  </td>
                  <td className={`py-1.5 px-2 text-right ${m.qUnpaired < 0.05 ? 'text-amber-300 font-semibold' : 'text-slate-400'}`}>
                    {m.qUnpaired < 0.001 ? '<0.001' : m.qUnpaired.toFixed(3)}
                  </td>
                  <td className={`py-1.5 px-2 text-right ${m.pPaired !== null && m.pPaired < 0.05 ? 'text-emerald-300 font-semibold' : 'text-slate-400'}`}>
                    {m.pPaired !== null ? `${m.pPaired < 0.001 ? '<0.001' : m.pPaired.toFixed(3)} (n=${m.pairedN})` : '–'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Shared matches list if they met directly */}
      {cmp.sharedFiles.length > 0 && (
        <Card
          title={`Shared matches (${cmp.sharedFiles.length})`}
          note={`Matches where both ${shortName(cmp.a.name)} and ${shortName(cmp.b.name)} played on the same map.`}
          table={{
            head: ['File', shortName(cmp.a.name), shortName(cmp.b.name)],
            rows: cmp.sharedFiles.map((f) => {
              const g = games.find((x) => x.file === f)!;
              const pA = g.players.find((p) => p.name === cmp.a.name)!;
              const pB = g.players.find((p) => p.name === cmp.b.name)!;
              return [f, `#${pA.place} (${pA.score})`, `#${pB.place} (${pB.score})`];
            }),
          }}
        >
          <div className="space-y-1.5 text-xs">
            {cmp.sharedFiles.map((f) => {
              const g = games.find((x) => x.file === f)!;
              const pA = g.players.find((p) => p.name === cmp.a.name)!;
              const pB = g.players.find((p) => p.name === cmp.b.name)!;
              return (
                <div key={f} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-900/70 border border-slate-800 px-3 py-2 tabular-nums">
                  <span className="text-slate-400">{new Date(g.savedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })} · {g.seed}</span>
                  <div className="flex items-center gap-4">
                    <span className={pA.place < pB.place ? 'text-emerald-300 font-semibold' : 'text-slate-300'}>
                      {shortName(cmp.a.name)}: #{pA.place} ({pA.score.toLocaleString('en-US')})
                    </span>
                    <span className={pB.place < pA.place ? 'text-emerald-300 font-semibold' : 'text-slate-300'}>
                      {shortName(cmp.b.name)}: #{pB.place} ({pB.score.toLocaleString('en-US')})
                    </span>
                  </div>
                  <div className="space-x-2">
                    <button onClick={() => onWatch(f)} className="text-sky-300 hover:text-sky-200 underline underline-offset-2 cursor-pointer">Watch</button>
                    <a href={`#chains/${encodeURIComponent(f)}`} className="text-amber-300 hover:text-amber-200 underline underline-offset-2">CoT</a>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
};
