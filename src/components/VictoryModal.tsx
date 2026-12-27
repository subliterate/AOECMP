import React from 'react';
import {
  Award,
  Download,
  Eye,
  GitCommitHorizontal,
  Lightbulb,
  RefreshCw,
  Rocket,
  RotateCcw,
  Sliders,
  Sparkles,
  Trophy,
  Vote,
} from 'lucide-react';
import { CIVILIZATIONS } from '../data/civilizations';
import { AGE_NAMES, getResourceBagTotal } from '../engine/constants';
import { PersistentBuildState, WorldState } from '../engine/types';
import { ProposalCard } from './CouncilPanel';
import { ProviderLogo } from './ProviderLogo';
import { formatClock, LiveSvgChart } from './TelemetryDock';

interface VictoryModalProps {
  world: WorldState;
  buildState: PersistentBuildState;
  /** Set when this is a replay, which offers no rematch or council */
  onWatchAgain?: () => void;
  onTriggerProposal: (playerId: 0 | 1 | 2) => void;
  onResolveProposalNow: (proposalId: string) => void;
  onShipNextBuildAndPlay: () => void;
  onRematchSameSeed: () => void;
  onRematchNewSeed: () => void;
  onBackToSetup: () => void;
  onInspectMap: () => void;
  onInspectChains?: () => void;
  onExportJson: () => void;
}

export const VictoryModal: React.FC<VictoryModalProps> = ({
  world,
  buildState,
  onWatchAgain,
  onTriggerProposal,
  onResolveProposalNow,
  onShipNextBuildAndPlay,
  onRematchSameSeed,
  onRematchNewSeed,
  onBackToSetup,
  onInspectMap,
  onInspectChains,
  onExportJson,
}) => {
  if (!world.victory) return null;

  const v = world.victory;
  const winner = world.players[v.winnerId];
  const ranked = [...world.players].sort((a, b) => {
    if (a.id === v.winnerId) return -1;
    if (b.id === v.winnerId) return 1;
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    return b.score - a.score;
  });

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

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/82 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto">
      <div className="imperial-panel rounded-2xl max-w-4xl w-full p-6 space-y-5 my-auto relative border-amber-400/50 shadow-2xl">
        {/* Header Champion Banner */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3.5">
            <div
              className="w-14 h-14 rounded-2xl flex items-center justify-center border-2 shadow-lg shrink-0"
              style={{
                backgroundColor: `${winner.config.teamColor}26`,
                borderColor: '#facc15',
              }}
            >
              <ProviderLogo provider={winner.model.provider} size={32} />
            </div>
            <div>
              <div className="flex items-center gap-2 text-amber-400 text-xs font-bold uppercase tracking-[0.2em]">
                <Trophy className="w-4 h-4" />
                <span>{v.reasonLabel}</span>
                <span>•</span>
                <span className="font-mono-num">{formatClock(v.decidedAtSec)}</span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-amber-50 mt-0.5">
                {winner.model.name} Claims Victory
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">{v.summary}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
            {onInspectChains && (
              <button
                onClick={onInspectChains}
                className="px-3 py-2 rounded-lg text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/60 text-amber-100 flex items-center gap-1.5 cursor-pointer"
              >
                <GitCommitHorizontal className="w-3.5 h-3.5 text-amber-300" />
                Inspect CoT Chains
              </button>
            )}
            <button
              onClick={onInspectMap}
              className="px-3 py-2 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 flex items-center gap-1.5 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              Inspect Map
            </button>
          </div>
        </div>

        {/* Benchmark Attribution Insights ("Why This Model Won") */}
        {/* For a scripted winner of a replay these would quote an unrelated catalog model */}
        {(!onWatchAgain || winner.command) && <div className="bg-amber-500/8 border border-amber-500/30 rounded-xl p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-amber-300 flex items-center gap-1.5 mb-2">
            <Sparkles className="w-4 h-4" />
            {onWatchAgain ? 'Why they won' : 'Benchmark Attribution Analysis'}
          </div>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs text-slate-200">
            {v.attributionInsights.map((ins, i) => (
              <li
                key={i}
                className="bg-slate-950/70 border border-slate-800/80 rounded-lg px-3 py-2 leading-relaxed"
              >
                {ins}
              </li>
            ))}
          </ul>
        </div>}

        {/* Final Standings Table */}
        <div className="bg-slate-950/80 border border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 text-[11px] uppercase">
                <th className="text-left py-2.5 px-3">Rank &amp; Model</th>
                <th className="text-right py-2.5 px-2.5">Score</th>
                <th className="text-right py-2.5 px-2.5">Age</th>
                <th className="text-right py-2.5 px-2.5">Kills / Lost</th>
                <th className="text-right py-2.5 px-2.5">Gathered</th>
                <th className="text-right py-2.5 px-2.5">Relics</th>
                <th className="text-right py-2.5 px-2.5">Decisions</th>
                <th className="text-right py-2.5 px-3">Est. Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono-num">
              {ranked.map((p, idx) => (
                <tr key={p.id} className={idx === 0 ? 'bg-amber-500/8' : ''}>
                  <td className="py-2.5 px-3 font-sans">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                          idx === 0
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <ProviderLogo provider={p.model.provider} size={15} />
                      <div>
                        <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                          <span>{p.model.name}</span>
                          {idx === 0 && <Award className="w-3.5 h-3.5 text-amber-400" />}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {CIVILIZATIONS[p.resolvedCiv].emblem} {CIVILIZATIONS[p.resolvedCiv].name}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="text-right py-2.5 px-2.5 font-bold text-amber-200">
                    {p.score.toLocaleString()}
                  </td>
                  <td className="text-right py-2.5 px-2.5 font-sans text-slate-300">
                    {AGE_NAMES[p.age].replace(' Age', '')}
                  </td>
                  <td className="text-right py-2.5 px-2.5 text-slate-200">
                    {p.telemetry.unitsKilled}/{p.telemetry.unitsLost}
                  </td>
                  <td className="text-right py-2.5 px-2.5 text-emerald-300">
                    {Math.round(getResourceBagTotal(p.telemetry.totalGathered)).toLocaleString()}
                  </td>
                  <td className="text-right py-2.5 px-2.5 text-yellow-300">{p.relicsHeld}</td>
                  <td className="text-right py-2.5 px-2.5 text-slate-300">
                    {p.telemetry.decisionsMade}
                  </td>
                  <td className="text-right py-2.5 px-3 text-sky-300">
                    {/* The scripted bot's figures are simulated, so a replay leaves them out */}
                    {onWatchAgain && !p.command ? '–' : `$${p.telemetry.estimatedCostUsd.toFixed(3)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Post-Match Model Feature Council & Next-Build Voting */}
        {!onWatchAgain && <div className="bg-slate-950/75 border border-amber-500/35 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                <Vote className="w-4 h-4" />
                Post-Match Model Feature Council (Next Build v1.{buildState.buildVersion})
              </div>
              <p className="text-[11px] text-slate-400">
                Models suggest new gameplay features based on this match and vote (2/3 majority) whether to ship them in the next build.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {world.players.map((p) => (
                <button
                  key={p.id}
                  onClick={() => onTriggerProposal(p.id)}
                  className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 hover:border-amber-400/60 text-[10px] font-semibold text-slate-200 flex items-center gap-1 cursor-pointer"
                >
                  <Lightbulb className="w-3 h-3 text-amber-400" />
                  <span>{p.model.shortName.split(' ').slice(0, 2).join(' ')} Pitch</span>
                </button>
              ))}
            </div>
          </div>

          {world.councilProposals.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {[...world.councilProposals].reverse().slice(0, 2).map((prop) => (
                <ProposalCard
                  key={prop.id}
                  proposal={prop}
                  world={world}
                  onResolveNow={onResolveProposalNow}
                />
              ))}
            </div>
          )}
        </div>}

        {/* Final Timeline Charts */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <LiveSvgChart
            timeline={world.timeline}
            metric="scores"
            title="Match Score Progression"
            unit="pts"
            colors={colors}
            labels={labels}
            height={130}
          />
          <LiveSvgChart
            timeline={world.timeline}
            metric="armyValues"
            title="Military Power Over Time"
            unit=""
            colors={colors}
            labels={labels}
            height={130}
          />
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-800">
          {!onWatchAgain && <button
            onClick={onExportJson}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-amber-400" />
            Export Telemetry JSON
          </button>}

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={onBackToSetup}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5" />
              {onWatchAgain ? 'Back to Start Page' : 'Configure Parameters'}
            </button>
            <button
              onClick={onWatchAgain ?? onRematchSameSeed}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 text-amber-200 flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {onWatchAgain ? 'Watch Again' : 'Replay Same Seed'}
            </button>
            {onWatchAgain ? null : buildState.queuedNextBuild.length > 0 ? (
              <button
                onClick={onShipNextBuildAndPlay}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-emerald-500 to-teal-400 text-slate-950 hover:brightness-110 flex items-center gap-1.5 cursor-pointer shadow-lg shadow-emerald-950/50"
              >
                <Rocket className="w-3.5 h-3.5" />
                Ship Build v1.{buildState.buildVersion} (+{buildState.queuedNextBuild.length}) &amp; Play
              </button>
            ) : (
              <button
                onClick={onRematchNewSeed}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-amber-500 to-yellow-500 text-slate-950 hover:brightness-110 flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Rematch (New Seed)
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
