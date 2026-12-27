import React, { lazy, Suspense, useState } from 'react';
import {
  Activity,
  BarChart3,
  Brain,
  Cpu,
  GitCommitHorizontal,
  MapPin,
  Maximize2,
  Minimize2,
  Swords,
  Vote,
} from 'lucide-react';
import { ReplayMatch } from '../bench/replay';
import { getResourceBagTotal } from '../engine/constants';
import { SIM_DT } from '../engine/simulation';
import { FeedEvent, PersistentBuildState, TimelinePoint, WorldState } from '../engine/types';
import { CouncilPanel } from './CouncilPanel';
import { ProviderLogo } from './ProviderLogo';
import { RadarChart } from './RadarChart';

const DecisionChainPanel = lazy(() => import('./DecisionChainPanel'));

interface TelemetryDockProps {
  world: WorldState;
  buildState: PersistentBuildState;
  /** Watching a saved match: hides the council and the catalog's benchmark figures */
  isReplay?: boolean;
  replayMatch?: ReplayMatch | null;
  currentTick?: number;
  fogPerspective?: 'god' | 0 | 1 | 2;
  onFogPerspectiveChange?: (val: 'god' | 0 | 1 | 2) => void;
  onSeekTick?: (tick: number) => void;
  onOpenFullPageChains?: () => void;
  drawerWide?: boolean;
  onToggleWide?: () => void;
  activeTab?: DockTab;
  onTabChange?: (t: DockTab) => void;
  onJumpToCoords: (x: number, y: number) => void;
  onTriggerProposal: (playerId: 0 | 1 | 2) => void;
  onResolveProposalNow: (proposalId: string) => void;
  onShipNextBuild: () => void;
}

export type DockTab = 'chains' | 'charts' | 'thoughts' | 'matrix' | 'council';
type MetricKey =
  | 'scores'
  | 'armyValues'
  | 'resourcesPerMin'
  | 'villagers'
  | 'kills'
  | 'eapm'
  | 'tokensK';

const METRICS: { key: MetricKey; label: string; unit: string }[] = [
  { key: 'scores', label: 'Score', unit: 'pts' },
  { key: 'armyValues', label: 'Army', unit: 'val' },
  { key: 'resourcesPerMin', label: 'Eco/Min', unit: 'r/m' },
  { key: 'villagers', label: 'Villagers', unit: '' },
  { key: 'kills', label: 'Kills', unit: '' },
  { key: 'eapm', label: 'eAPM', unit: '' },
  { key: 'tokensK', label: 'Tokens', unit: 'K' },
];

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

interface MiniLineChartProps {
  timeline: TimelinePoint[];
  metric: MetricKey;
  title: string;
  unit: string;
  colors: [string, string, string];
  labels: [string, string, string];
  height?: number;
}

export const LiveSvgChart: React.FC<MiniLineChartProps> = ({
  timeline,
  metric,
  title,
  unit,
  colors,
  labels,
  height = 150,
}) => {
  const w = 360;
  const h = height;
  const padL = 38;
  const padR = 10;
  const padT = 12;
  const padB = 20;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const pts = timeline.length >= 2 ? timeline : [
    {
      timeSec: 0,
      scores: [0, 0, 0],
      armyValues: [0, 0, 0],
      villagers: [5, 5, 5],
      resourcesPerMin: [0, 0, 0],
      kills: [0, 0, 0],
      eapm: [100, 100, 100],
      tokensK: [0, 0, 0],
    } as TimelinePoint,
  ];

  let maxVal = 10;
  for (const pt of pts) {
    for (const v of pt[metric]) {
      if (v > maxVal) maxVal = v;
    }
  }
  maxVal = Math.ceil(maxVal * 1.12);
  const maxTime = Math.max(10, pts[pts.length - 1].timeSec);

  const buildPath = (playerIdx: 0 | 1 | 2) => {
    return pts
      .map((pt, i) => {
        const x = padL + (pt.timeSec / maxTime) * innerW;
        const y = padT + innerH - (pt[metric][playerIdx] / maxVal) * innerH;
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };

  const latest = pts[pts.length - 1][metric];

  return (
    <div className="bg-slate-950/80 border border-slate-800/90 rounded-xl p-3">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
          {title}
        </span>
        <div className="flex items-center gap-2 font-mono-num text-[10px]">
          {([0, 1, 2] as const).map((idx) => (
            <span key={idx} className="flex items-center gap-1" title={labels[idx]}>
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: colors[idx] }} />
              <span className="text-slate-200 font-semibold">
                {latest[idx].toLocaleString()}
                {unit}
              </span>
            </span>
          ))}
        </div>
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto overflow-visible">
        {/* Horizontal Gridlines */}
        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const y = padT + innerH * (1 - frac);
          const val = Math.round(maxVal * frac);
          return (
            <g key={frac}>
              <line
                x1={padL}
                y1={y}
                x2={w - padR}
                y2={y}
                stroke="rgba(148,163,184,0.12)"
                strokeWidth={1}
              />
              <text
                x={padL - 5}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-500 text-[9px] font-mono-num"
              >
                {val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val}
              </text>
            </g>
          );
        })}

        {/* Time X-Axis Labels */}
        {[0, 0.5, 1].map((frac) => {
          const x = padL + innerW * frac;
          return (
            <text
              key={frac}
              x={x}
              y={h - 4}
              textAnchor={frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle'}
              className="fill-slate-500 text-[9px] font-mono-num"
            >
              {formatClock(maxTime * frac)}
            </text>
          );
        })}

        {/* 3 Model Curves */}
        {([0, 1, 2] as const).map((idx) => (
          <path
            key={idx}
            d={buildPath(idx)}
            fill="none"
            stroke={colors[idx]}
            strokeWidth={2.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </svg>
    </div>
  );
};

export const TelemetryDock: React.FC<TelemetryDockProps> = ({
  world,
  buildState,
  isReplay = false,
  replayMatch = null,
  currentTick,
  fogPerspective = 'god',
  onFogPerspectiveChange,
  onSeekTick,
  onOpenFullPageChains,
  drawerWide = false,
  onToggleWide,
  activeTab,
  onTabChange,
  onJumpToCoords,
  onTriggerProposal,
  onResolveProposalNow,
  onShipNextBuild,
}) => {
  const [internalTab, setInternalTab] = useState<DockTab>('charts');
  const tab = activeTab ?? internalTab;
  const setTab = (next: DockTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  const [primaryMetric, setPrimaryMetric] = useState<MetricKey>('scores');
  const [feedFilter, setFeedFilter] = useState<'all' | 'thoughts' | 'events'>('all');
  const [selectedTurnRequest, setSelectedTurnRequest] = useState<{
    playerId: number;
    tick: number;
    seq: number;
  } | null>(null);
  const activeDebates = world.councilProposals.filter((p) => p.status === 'deliberating').length;
  const queuedCount = buildState.queuedNextBuild.length;

  const colors: [string, string, string] = [
    world.players[0].config.teamColor,
    world.players[1].config.teamColor,
    world.players[2].config.teamColor,
  ];
  const labels: [string, string, string] = [
    world.players[0].model.shortName,
    world.players[1].model.shortName,
    world.players[2].model.shortName,
  ];

  const filteredEvents: FeedEvent[] = [...world.events]
    .reverse()
    .filter((ev) => {
      if (feedFilter === 'thoughts') return ev.kind === 'ai_thought';
      if (feedFilter === 'events') return ev.kind !== 'ai_thought';
      return true;
    })
    .slice(0, 60);

  const visibleTabs = [
    ...(isReplay && replayMatch
      ? [{ id: 'chains' as const, label: 'CoT Chains', icon: GitCommitHorizontal, badge: 0 }]
      : []),
    { id: 'charts' as const, label: 'Charts', icon: BarChart3, badge: 0 },
    { id: 'thoughts' as const, label: 'Stream', icon: Brain, badge: 0 },
    { id: 'council' as const, label: 'Council', icon: Vote, badge: activeDebates + queuedCount },
    { id: 'matrix' as const, label: 'H2H', icon: Cpu, badge: 0 },
  ].filter((t) => !isReplay || t.id !== 'council');

  return (
    <div className="imperial-panel rounded-xl flex flex-col h-full min-h-[480px] overflow-hidden">
      {/* Dock Tab Bar */}
      <div className="flex items-center border-b border-slate-800 bg-slate-950/60 p-1 gap-1 shrink-0">
        <div
          className="grid flex-1 gap-1"
          style={{ gridTemplateColumns: `repeat(${visibleTabs.length}, minmax(0, 1fr))` }}
        >
          {visibleTabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`py-2 px-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition cursor-pointer relative ${
                  active
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900 border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t.label}</span>
                {t.badge > 0 && (
                  <span className="px-1 py-0.2 rounded-full bg-emerald-400 text-slate-950 text-[9px] font-bold leading-none">
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {onToggleWide && (
          <button
            onClick={onToggleWide}
            title={drawerWide ? 'Switch to compact sidebar width' : 'Expand drawer for wide Chain-of-Thought reading'}
            className="p-2 rounded-lg text-slate-300 hover:text-amber-200 hover:bg-slate-900 border border-slate-800 cursor-pointer shrink-0"
          >
            {drawerWide ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {tab === 'chains' && isReplay && replayMatch && (
          <Suspense fallback={<p className="py-8 text-center text-xs text-slate-400">Loading decision chains...</p>}>
            <DecisionChainPanel
              match={replayMatch}
              world={world}
              currentTick={currentTick ?? world.tickCount}
              fogPerspective={fogPerspective}
              onFogPerspectiveChange={(val) => onFogPerspectiveChange?.(val)}
              onSeekTick={(t) => onSeekTick?.(t)}
              onOpenFullPage={onOpenFullPageChains}
              selectedTurnRequest={selectedTurnRequest}
            />
          </Suspense>
        )}
        {tab === 'charts' && (
          <>
            {/* Metric Selector Pills */}
            <div className="flex flex-wrap gap-1">
              {METRICS.map((m) => (
                <button
                  key={m.key}
                  onClick={() => setPrimaryMetric(m.key)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer ${
                    primaryMetric === m.key
                      ? 'bg-amber-500/25 text-amber-200 border border-amber-400/50'
                      : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <LiveSvgChart
              timeline={world.timeline}
              metric={primaryMetric}
              title={METRICS.find((m) => m.key === primaryMetric)?.label ?? 'Score'}
              unit={METRICS.find((m) => m.key === primaryMetric)?.unit ?? ''}
              colors={colors}
              labels={labels}
              height={165}
            />

            <LiveSvgChart
              timeline={world.timeline}
              metric={primaryMetric === 'armyValues' ? 'resourcesPerMin' : 'armyValues'}
              title={primaryMetric === 'armyValues' ? 'Economy (Res/Min)' : 'Military Army Value'}
              unit={primaryMetric === 'armyValues' ? 'r/m' : ''}
              colors={colors}
              labels={labels}
              height={125}
            />

            <LiveSvgChart
              timeline={world.timeline}
              metric={primaryMetric === 'kills' ? 'eapm' : 'kills'}
              title={primaryMetric === 'kills' ? 'Effective APM' : 'Cumulative Unit Kills'}
              unit=""
              colors={colors}
              labels={labels}
              height={120}
            />

            {/* Live Score Breakdown Stacked Bars */}
            <div className="bg-slate-950/80 border border-slate-800/90 rounded-xl p-3 space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 flex items-center justify-between">
                <span>AoE Score Pillars</span>
                <span className="text-[10px] text-slate-400 font-normal">Mil • Eco • Tech • Soc</span>
              </div>
              {world.players.map((p) => {
                const tot = Math.max(1, p.score);
                const sb = p.scoreBreakdown;
                return (
                  <div key={p.id} className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="font-medium text-slate-200 flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: p.config.teamColor }}
                        />
                        {p.model.shortName}
                      </span>
                      <span className="font-mono-num text-amber-200 font-semibold">
                        {p.score.toLocaleString()}
                      </span>
                    </div>
                    <div className="h-2 rounded-full overflow-hidden flex bg-slate-900">
                      <div style={{ width: `${(sb.military / tot) * 100}%` }} className="bg-rose-500" title={`Military: ${sb.military}`} />
                      <div style={{ width: `${(sb.economy / tot) * 100}%` }} className="bg-emerald-500" title={`Economy: ${sb.economy}`} />
                      <div style={{ width: `${(sb.technology / tot) * 100}%` }} className="bg-sky-500" title={`Technology: ${sb.technology}`} />
                      <div style={{ width: `${(sb.society / tot) * 100}%` }} className="bg-amber-400" title={`Society: ${sb.society}`} />
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {tab === 'thoughts' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="flex gap-1">
                {(
                  [
                    { id: 'all', label: 'All Feed' },
                    { id: 'thoughts', label: 'AI Reasoning' },
                    { id: 'events', label: 'Combat & Ages' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setFeedFilter(f.id)}
                    className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                      feedFilter === f.id
                        ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                        : 'bg-slate-900 text-slate-400 border border-slate-800'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <span className="text-[10px] font-mono-num text-slate-500">
                {world.events.length} logs
              </span>
            </div>

            <div className="space-y-2">
              {filteredEvents.map((ev) => {
                const p = ev.playerId !== null ? world.players[ev.playerId] : null;
                const borderCol = p ? p.config.teamColor : '#eab308';
                const canInspectChain = isReplay && replayMatch && ev.kind === 'ai_thought' && ev.playerId !== null;
                return (
                  <div
                    key={ev.id}
                    onClick={() => {
                      if (canInspectChain && ev.playerId !== null) {
                        setSelectedTurnRequest((prev) => ({
                          playerId: ev.playerId!,
                          tick: Math.round(ev.timeSec / SIM_DT),
                          seq: (prev?.seq ?? 0) + 1,
                        }));
                        setTab('chains');
                      } else if (ev.x !== undefined && ev.y !== undefined) {
                        onJumpToCoords(ev.x, ev.y);
                      }
                    }}
                    className={`bg-slate-950/85 border border-slate-800 rounded-lg p-2.5 text-xs transition ${
                      ev.x !== undefined || canInspectChain ? 'cursor-pointer hover:border-amber-500/45' : ''
                    }`}
                    style={{ borderLeft: `3px solid ${borderCol}` }}
                  >
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <span className="font-semibold text-slate-100 text-[11px] flex items-center gap-1.5">
                        {p && <ProviderLogo provider={p.model.provider} size={13} />}
                        {ev.title}
                      </span>
                      <span className="font-mono-num text-[10px] text-slate-500 shrink-0 flex items-center gap-1">
                        {ev.x !== undefined && <MapPin className="w-2.5 h-2.5 text-amber-400/70" />}
                        {formatClock(ev.timeSec)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-snug">{ev.detail}</p>
                    {(ev.latencyMs !== undefined || ev.tokens !== undefined || canInspectChain) && (!isReplay || p?.command) && (
                      <div className="mt-1 flex items-center justify-between gap-2 text-[10px] font-mono-num text-slate-500">
                        <div className="flex items-center gap-2">
                          {ev.latencyMs !== undefined && <span>{isReplay ? 'Reply' : 'TTFT'} {ev.latencyMs}ms</span>}
                          {ev.tokens !== undefined && <span>• {ev.tokens.toLocaleString()} tok</span>}
                        </div>
                        {canInspectChain && (
                          <span className="text-amber-300 font-sans font-semibold">Inspect CoT Chain →</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        {tab === 'council' && !isReplay && (
          <CouncilPanel
            world={world}
            buildState={buildState}
            onTriggerProposal={onTriggerProposal}
            onResolveNow={onResolveProposalNow}
            onShipNextBuild={onShipNextBuild}
          />
        )}

        {tab === 'matrix' && (
          <div className="space-y-3">
            {/* Comparative Live Telemetry Table */}
            <div className="bg-slate-950/80 border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-amber-200 flex items-center gap-1.5">
                <Swords className="w-3.5 h-3.5 text-amber-400" />
                Live Match Telemetry
              </div>
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="border-b border-slate-800/80 text-slate-400">
                    <th className="text-left py-1.5 px-2.5 font-medium">Metric</th>
                    {world.players.map((p) => (
                      <th key={p.id} className="text-right py-1.5 px-2 font-semibold">
                        <span
                          className="inline-flex items-center gap-1"
                          style={{ color: p.config.teamColorLight }}
                          title={p.model.name}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full"
                            style={{ backgroundColor: p.config.teamColor }}
                          />
                          {p.model.shortName.split(' ').slice(0, 2).join(' ')}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono-num">
                  {[
                    {
                      label: 'Kills / Lost',
                      fn: (p: WorldState['players'][number]) =>
                        `${p.telemetry.unitsKilled}/${p.telemetry.unitsLost}`,
                    },
                    {
                      label: 'K/D Ratio',
                      fn: (p: WorldState['players'][number]) =>
                        (p.telemetry.unitsKilled / Math.max(1, p.telemetry.unitsLost)).toFixed(2),
                    },
                    {
                      label: 'Damage Dealt',
                      fn: (p: WorldState['players'][number]) =>
                        p.telemetry.damageDealt.toLocaleString(),
                    },
                    {
                      label: 'Bldgs Razed',
                      fn: (p: WorldState['players'][number]) => String(p.telemetry.buildingsRazed),
                    },
                    {
                      label: 'Total Gathered',
                      fn: (p: WorldState['players'][number]) =>
                        Math.round(getResourceBagTotal(p.telemetry.totalGathered)).toLocaleString(),
                    },
                    {
                      label: 'Idle Vil %',
                      fn: (p: WorldState['players'][number]) =>
                        `${Math.round(
                          (p.telemetry.idleVillagerSamples /
                            Math.max(1, p.telemetry.totalVillagerSamples)) *
                            100
                        )}%`,
                    },
                    {
                      label: 'Techs Done',
                      fn: (p: WorldState['players'][number]) => String(p.researchedTechs.length),
                    },
                    {
                      label: 'AI Decisions',
                      fn: (p: WorldState['players'][number]) => String(p.telemetry.decisionsMade),
                    },
                    {
                      label: 'Avg Latency',
                      modelOnly: true, // Simulated for the scripted bot
                      fn: (p: WorldState['players'][number]) => `${p.telemetry.avgLatencyMs}ms`,
                    },
                    {
                      label: 'Tokens Used',
                      modelOnly: true,
                      fn: (p: WorldState['players'][number]) =>
                        `${(p.telemetry.tokensUsed / 1000).toFixed(1)}K`,
                    },
                    {
                      label: 'Est. Cost',
                      modelOnly: true,
                      fn: (p: WorldState['players'][number]) =>
                        `$${p.telemetry.estimatedCostUsd.toFixed(3)}`,
                    },
                  ].map((row) => (
                    <tr key={row.label} className="hover:bg-slate-900/60">
                      <td className="py-1.5 px-2.5 font-sans text-slate-300">{row.label}</td>
                      {world.players.map((p) => (
                        <td key={p.id} className="py-1.5 px-2 text-right text-slate-100">
                          {isReplay && !p.command && row.modelOnly ? '–' : row.fn(p)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Underlying Benchmark Profile Radar */}
            {!isReplay && <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5 mb-1">
                <Activity className="w-3.5 h-3.5 text-amber-400" />
                Model Benchmark Capabilities
              </div>
              <div className="flex justify-center">
                <RadarChart
                  size={195}
                  series={world.players.map((p) => ({
                    label: `${p.id}-${p.model.id}`,
                    color: p.config.teamColor,
                    profile: p.model.rtsProfile,
                  }))}
                />
              </div>
              <div className="mt-1 space-y-1 text-[10px]">
                {world.players.map((p) => (
                  <div key={p.id} className="flex items-center justify-between text-slate-300">
                    <span className="flex items-center gap-1.5 truncate">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: p.config.teamColor }}
                      />
                      {p.model.shortName}
                    </span>
                    <span className="font-mono-num text-slate-400">
                      GPQA {p.model.benchmarks.gpqaDiamond}% • SWE {p.model.benchmarks.sweBench}% • ARC {p.model.benchmarks.arcAgi}%
                    </span>
                  </div>
                ))}
              </div>
            </div>}
          </div>
        )}
      </div>
    </div>
  );
};
