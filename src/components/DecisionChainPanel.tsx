import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileJson,
  HelpCircle,
  List,
  Radio,
  Search,
  Sparkles,
  Square,
} from 'lucide-react';
import {
  buildDecisionChains,
  createChainReconstructor,
  DecisionChain,
  describeUnavailableReasoning,
  filterDecisionChains,
  formatBagCompact,
  formatCountsCompact,
  formatDecisionChains,
  formatOrderValue,
  formatSecPrecise,
  hasChainIssue,
} from '../bench/decisionChain';
import { SYSTEM_PROMPT } from '../bench/prompt';
import { ReplayMatch } from '../bench/replay';
import { AGE_NAMES } from '../engine/constants';
import { WorldState } from '../engine/types';
import { ProviderLogo } from './ProviderLogo';

interface DecisionChainPanelProps {
  match: ReplayMatch;
  world: WorldState;
  currentTick: number;
  fogPerspective: 'god' | 0 | 1 | 2;
  onFogPerspectiveChange: (p: 'god' | 0 | 1 | 2) => void;
  onSeekTick: (tick: number) => void;
  onOpenFullPage?: () => void;
  selectedTurnRequest?: { playerId: number; tick: number; seq: number } | null;
}

function outcomeBadge(c: DecisionChain): { label: string; cls: string } {
  if (c.problem || c.outcome === 'all_rejected') {
    return {
      label: c.outcome === 'unapplied' ? 'Unapplied' : 'Failed / Cut Off',
      cls: 'bg-rose-500/20 text-rose-200 border-rose-400/50',
    };
  }
  if (c.outcome === 'unapplied') {
    return {
      label: 'Unapplied (Match Ended)',
      cls: 'bg-slate-800 text-slate-300 border-slate-600',
    };
  }
  if (c.outcome === 'partial' || c.rejected.length > 0 || c.attempts.length > 1) {
    return {
      label: c.rejected.length > 0 ? `Partial (${c.rejected.length} rejected)` : 'Applied (Retried)',
      cls: 'bg-amber-500/20 text-amber-200 border-amber-400/50',
    };
  }
  return {
    label: c.outcome === 'scripted_order' ? 'Baseline Script' : 'Applied',
    cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50',
  };
}

interface ChainCardProps {
  chain: DecisionChain;
  match: ReplayMatch;
  world: WorldState;
  playerNames: string[];
  isLiveAtClock: boolean;
  fogPerspective: 'god' | 0 | 1 | 2;
  onFogPerspectiveChange: (p: 'god' | 0 | 1 | 2) => void;
  onSeekTick: (tick: number) => void;
  onManualInteract: () => void;
  defaultQuestionOpen?: boolean;
  defaultReasoningOpen?: boolean;
  defaultDecisionOpen?: boolean;
}

const ReplayChainCard: React.FC<ChainCardProps> = ({
  chain,
  world,
  playerNames,
  isLiveAtClock,
  fogPerspective,
  onFogPerspectiveChange,
  onSeekTick,
  onManualInteract,
  defaultQuestionOpen = true,
  defaultReasoningOpen = true,
  defaultDecisionOpen = true,
}) => {
  const [showQuestionStage, setShowQuestionStage] = useState(defaultQuestionOpen);
  const [showReasoningStage, setShowReasoningStage] = useState(defaultReasoningOpen);
  const [showDecisionStage, setShowDecisionStage] = useState(defaultDecisionOpen);
  const [showRawQuestion, setShowRawQuestion] = useState(false);
  const [showSystemPrompt, setShowSystemPrompt] = useState(false);
  const [showRawReply, setShowRawReply] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'cot' | 'q' | null>(null);

  const p = world.players[chain.playerId];
  const badge = outcomeBadge(chain);
  const obs = chain.question;
  const nonNoteChanges = chain.changes.filter((ch) => ch.field !== 'note');
  const showingPlayerFog = fogPerspective === chain.playerId;
  const showReplyBox = showRawReply || Boolean(chain.problem) || chain.rejected.length > 0;

  const copyText = async (text: string, key: 'cot' | 'q') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div
      className={`space-y-2.5 rounded-xl p-2.5 border transition ${
        isLiveAtClock
          ? 'bg-slate-950/95 border-amber-400/65 shadow-lg shadow-amber-950/30'
          : 'bg-slate-950/75 border-slate-800/90'
      }`}
    >
      {/* Identity & Replay Sync Actions */}
      <div
        className="rounded-lg bg-slate-900/90 border border-slate-800 p-2 flex flex-wrap items-center justify-between gap-2"
        style={{ borderLeft: `4px solid ${p.config.teamColor}` }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <ProviderLogo provider={p.model.provider} size={16} />
          <div className="min-w-0">
            <div className="font-bold text-slate-100 truncate flex flex-wrap items-center gap-1.5">
              <span className="font-mono-num text-amber-300">#{chain.index}</span>
              <span>{chain.playerName}</span>
              <span className="text-[10px] font-mono-num px-1.5 py-0.2 rounded bg-slate-800 text-amber-200 border border-slate-700">
                Slot {chain.playerId} • Turn {chain.playerTurn}
              </span>
              {isLiveAtClock && (
                <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded bg-amber-400 text-slate-950">
                  Active
                </span>
              )}
            </div>
            <div className="text-[10px] font-mono-num text-slate-400">
              {chain.provider ?? 'host n/a'} • {chain.inputTokens.toLocaleString()} in /{' '}
              <span className="text-amber-300 font-semibold">{chain.reasoningTokens.toLocaleString()} think</span> /{' '}
              {chain.outputTokens.toLocaleString()} out tok • ${chain.costUsd.toFixed(4)}
            </div>
          </div>
        </div>

        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.cls}`}>
          {badge.label}
        </span>
      </div>

      {/* Replay Clock & Fog Perspective Sync Buttons */}
      <div className="flex flex-wrap items-center gap-1.5 font-mono-num text-[10px]">
        <button
          onClick={() => {
            onManualInteract();
            onSeekTick(chain.askedTick);
          }}
          title="Jump the match replay to the exact tick this Question was observed"
          className="px-2 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-200 flex items-center gap-1 cursor-pointer transition"
        >
          <Clock className="w-3 h-3 text-sky-400" />
          <span>Jump to Question ({formatSecPrecise(chain.askedSec)})</span>
        </button>

        {chain.appliedTick !== null && chain.appliedSec !== null && (
          <button
            onClick={() => {
              onManualInteract();
              onSeekTick(chain.appliedTick!);
            }}
            title="Jump the match replay to the exact tick this Decision took effect"
            className="px-2 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 flex items-center gap-1 cursor-pointer transition"
          >
            <ArrowRight className="w-3 h-3 text-emerald-400" />
            <span>
              Jump to Decision ({formatSecPrecise(chain.appliedSec)}, +{(chain.latencyMs / 1000).toFixed(1)}s)
            </span>
          </button>
        )}

        <button
          onClick={() => onFogPerspectiveChange(showingPlayerFog ? 'god' : chain.playerId)}
          title="Toggle battlefield fog-of-war to see strictly what this empire could see"
          className={`px-2 py-1 rounded-md border flex items-center gap-1 cursor-pointer transition ml-auto ${
            showingPlayerFog
              ? 'bg-amber-500/25 border-amber-400 text-amber-100 font-bold'
              : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-300'
          }`}
        >
          <Eye className="w-3 h-3 text-amber-400" />
          <span>{showingPlayerFog ? 'Viewing Empire Fog' : 'Empire Fog'}</span>
        </button>
      </div>

      {/* STAGE 1: QUESTION */}
      <section className="bg-slate-950/90 border border-sky-500/35 rounded-xl overflow-hidden">
        <header
          onClick={() => setShowQuestionStage((v) => !v)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') setShowQuestionStage((v) => !v);
          }}
          className="px-3 py-1.5 bg-sky-500/10 border-b border-sky-500/25 flex items-center justify-between gap-2 cursor-pointer select-none"
        >
          <div className="flex items-center gap-1.5 font-bold text-sky-200 text-[11px] uppercase tracking-wider">
            <HelpCircle className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span>1. Question — Game State Sent at {formatSecPrecise(chain.askedSec)}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-slate-950/80 text-sky-300 border border-sky-500/30">
              tick {chain.askedTick} • {chain.questionSource}
            </span>
            {showQuestionStage ? <ChevronUp className="w-3.5 h-3.5 text-sky-300" /> : <ChevronDown className="w-3.5 h-3.5 text-sky-300" />}
          </div>
        </header>

        {showQuestionStage && (
          <div className="p-2.5 space-y-2">
            {!obs ? (
              <p className="text-slate-400 italic">Reconstructing observation snapshot...</p>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 font-mono-num text-[11px]">
                  <div className="bg-slate-900/85 border border-slate-800 rounded-lg px-2 py-1.5">
                    <div className="text-[9px] uppercase text-slate-400 font-sans">Age &amp; Civ</div>
                    <div className="text-amber-200 font-semibold truncate">
                      {AGE_NAMES[obs.you.age].replace(' Age', '')} • {obs.you.civ}
                    </div>
                    {obs.you.advancingToAge && (
                      <div className="text-[9px] text-amber-400">→ Age {obs.you.advancingToAge}</div>
                    )}
                  </div>
                  <div className="bg-slate-900/85 border border-slate-800 rounded-lg px-2 py-1.5">
                    <div className="text-[9px] uppercase text-slate-400 font-sans">Score &amp; Vision</div>
                    <div className="text-slate-100 font-semibold">
                      {obs.you.score.toLocaleString()} pts • {obs.map.exploredPct}% map
                    </div>
                  </div>
                  <div className="bg-slate-900/85 border border-slate-800 rounded-lg px-2 py-1.5">
                    <div className="text-[9px] uppercase text-slate-400 font-sans">Population</div>
                    <div className="text-sky-200 font-semibold">
                      {obs.you.popUsed}/{obs.you.popCap} <span className="text-slate-500">(max {obs.you.popCapLimit})</span>
                    </div>
                  </div>
                  <div className="bg-slate-900/85 border border-slate-800 rounded-lg px-2 py-1.5">
                    <div className="text-[9px] uppercase text-slate-400 font-sans">Threats &amp; Relics</div>
                    <div className={obs.you.enemiesNearBase > 0 ? 'text-rose-300 font-bold' : 'text-slate-200 font-semibold'}>
                      {obs.you.enemiesNearBase} threat{obs.you.enemiesNearBase === 1 ? '' : 's'} • {obs.you.relicsHeld} relic ({obs.knownFreeRelics} free)
                    </div>
                  </div>
                </div>

                <div className="bg-slate-900/65 border border-slate-800/90 rounded-lg p-2.5 space-y-1.5 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono-num">
                    <span>
                      <span className="text-slate-400 font-sans">Stockpile: </span>
                      <span className="text-rose-300">F:{obs.you.resources.food}</span>{' '}
                      <span className="text-lime-300">W:{obs.you.resources.wood}</span>{' '}
                      <span className="text-amber-300">G:{obs.you.resources.gold}</span>{' '}
                      <span className="text-slate-300">S:{obs.you.resources.stone}</span>
                    </span>
                    <span>
                      <span className="text-slate-400 font-sans">Villagers ({obs.you.villagers.total}): </span>
                      F:{obs.you.villagers.food} W:{obs.you.villagers.wood} G:{obs.you.villagers.gold} S:{obs.you.villagers.stone}
                      {obs.you.villagers.building > 0 && <span className="text-sky-300"> • bld:{obs.you.villagers.building}</span>}
                      {obs.you.villagers.idle > 0 && <span className="text-amber-300"> • idle:{obs.you.villagers.idle}</span>}
                    </span>
                  </div>

                  <div className="text-slate-300">
                    <span className="text-slate-400">Military: </span>
                    <span className="font-mono-num text-slate-100">
                      {formatCountsCompact(
                        Object.fromEntries(Object.entries(obs.you.units).filter(([u]) => u !== 'villager'))
                      )}
                    </span>
                    {Object.keys(obs.you.training).length > 0 && (
                      <span className="text-amber-200 font-mono-num">
                        {' '}• Queued: {formatCountsCompact(obs.you.training)}
                      </span>
                    )}
                  </div>

                  <div className="text-slate-300">
                    <span className="text-slate-400">Buildings: </span>
                    <span className="font-mono-num text-slate-100">{formatCountsCompact(obs.you.buildings)}</span>
                    {Object.keys(obs.you.unfinishedBuildings).length > 0 && (
                      <span className="text-sky-300 font-mono-num">
                        {' '}• Building: {formatCountsCompact(obs.you.unfinishedBuildings)}
                      </span>
                    )}
                  </div>

                  {obs.you.techs.length > 0 && (
                    <div className="text-slate-300">
                      <span className="text-slate-400">Techs: </span>
                      <span className="font-mono-num text-emerald-200">{obs.you.techs.join(', ')}</span>
                    </div>
                  )}

                  <div className="pt-1 border-t border-slate-800/80 space-y-1">
                    {obs.rivals.map((r) => {
                      const bldCounts = r.knownBuildings.reduce<Record<string, number>>((acc, b) => {
                        acc[b.type] = (acc[b.type] ?? 0) + 1;
                        return acc;
                      }, {});
                      return (
                        <div key={r.playerId} className="flex flex-wrap items-baseline gap-x-2 text-[10px]">
                          <span className="font-semibold text-slate-200">
                            Rival Slot {r.playerId} ({world.players[r.playerId]?.model.shortName}):
                          </span>
                          <span className={r.alive ? 'text-emerald-300 font-mono-num' : 'text-rose-400 font-mono-num'}>
                            {r.alive ? `${r.score} pts` : 'ELIMINATED'}
                          </span>
                          <span className="text-slate-400">
                            • Visible units: <span className="font-mono-num text-slate-200">{formatCountsCompact(r.visibleUnits)}</span>
                          </span>
                          <span className="text-slate-400">
                            • Known bldgs: <span className="font-mono-num text-slate-200">{formatCountsCompact(bldCounts)}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5 text-[11px]">
                  <div className="bg-slate-900/70 border border-slate-800 rounded-lg px-2.5 py-1.5">
                    <span className="text-slate-400 font-semibold">Incoming Memory (currentOrders.note): </span>
                    <span className="text-slate-200 italic">
                      {obs.currentOrders.note ? `"${obs.currentOrders.note}"` : '(empty — first turn or no note set)'}
                    </span>
                  </div>

                  {obs.rejected.length > 0 && (
                    <div className="bg-rose-500/10 border border-rose-500/35 rounded-lg px-2.5 py-1.5 text-rose-200">
                      <span className="font-semibold">Rejected Last Turn (told to model): </span>
                      <span className="font-mono-num">{obs.rejected.join('; ')}</span>
                    </div>
                  )}

                  {obs.blocked.length > 0 && (
                    <div className="bg-amber-500/10 border border-amber-500/35 rounded-lg px-2.5 py-1.5 text-amber-200">
                      <span className="font-semibold">Blocked Orders (told to model): </span>
                      <span className="font-mono-num">{obs.blocked.join('; ')}</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    onClick={() => setShowRawQuestion((v) => !v)}
                    className="text-[10px] font-semibold text-sky-300 hover:text-sky-200 flex items-center gap-1 cursor-pointer"
                  >
                    <FileJson className="w-3 h-3" />
                    <span>{showRawQuestion ? 'Hide Verbatim Prompt JSON' : 'Show Verbatim Prompt JSON'}</span>
                    {showRawQuestion ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  </button>
                  <button
                    onClick={() => setShowSystemPrompt((v) => !v)}
                    className="text-[10px] font-semibold text-slate-400 hover:text-slate-200 flex items-center gap-1 cursor-pointer"
                  >
                    <span>{showSystemPrompt ? 'Hide System Rules Prompt' : 'Show System Rules Prompt'}</span>
                  </button>
                  {showRawQuestion && (
                    <button
                      onClick={() => void copyText(JSON.stringify(obs, null, 2), 'q')}
                      className="ml-auto text-[10px] text-sky-300 hover:text-white flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'q' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedKey === 'q' ? 'Copied' : 'Copy JSON'}</span>
                    </button>
                  )}
                </div>

                {showRawQuestion && (
                  <pre className="bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-[10px] font-mono-num text-sky-100/90 overflow-x-auto leading-relaxed">
                    {JSON.stringify(obs, null, 2)}
                  </pre>
                )}
                {showSystemPrompt && (
                  <pre className="bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-[10px] font-mono-num text-slate-300 whitespace-pre-wrap leading-relaxed">
                    {SYSTEM_PROMPT}
                  </pre>
                )}
              </>
            )}
          </div>
        )}
      </section>

      {/* STAGE 2: REASONING (100% UNTRUNCATED FULL CHAIN OF THOUGHT) */}
      <section className="bg-slate-950/90 border border-amber-500/40 rounded-xl overflow-hidden">
        <header className="px-3 py-1.5 bg-amber-500/12 border-b border-amber-500/25 flex items-center justify-between gap-2">
          <button
            onClick={() => setShowReasoningStage((v) => !v)}
            className="flex items-center gap-1.5 font-bold text-amber-200 text-[11px] uppercase tracking-wider cursor-pointer text-left"
          >
            <Brain className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>2. Reasoning — Full Chain of Thought</span>
            {showReasoningStage ? <ChevronUp className="w-3.5 h-3.5 text-amber-300" /> : <ChevronDown className="w-3.5 h-3.5 text-amber-300" />}
          </button>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-slate-950/80 text-amber-200 border border-amber-500/30">
              {chain.reasoningTokens.toLocaleString()} think tok • {(chain.latencyMs / 1000).toFixed(2)}s
            </span>
            {chain.reasoning && (
              <button
                onClick={() => void copyText(chain.reasoning, 'cot')}
                title="Copy full Chain of Thought"
                className="p-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-amber-200 cursor-pointer"
              >
                {copiedKey === 'cot' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              </button>
            )}
          </div>
        </header>

        {showReasoningStage && (
          <div className="p-2.5 space-y-2">
            {chain.problem && (
              <div className="bg-rose-500/15 border border-rose-400/50 rounded-lg px-2.5 py-2 text-rose-100 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-[11px]">Reply Problem: {chain.problem}</div>
                  <div className="text-[10px] text-rose-200/85">
                    finish_reason={chain.finishReason ?? 'n/a'} • output={chain.outputTokens.toLocaleString()} tok (reasoning={chain.reasoningTokens.toLocaleString()} tok)
                  </div>
                </div>
              </div>
            )}

            {chain.reasoningSource === 'captured' ? (
              chain.reasoningBlocks.length > 1 ? (
                <div className="space-y-2">
                  {chain.reasoningBlocks.map((b, idx) =>
                    b.type === 'encrypted' ? (
                      <div
                        key={idx}
                        className="bg-slate-900/80 border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-[10px] font-mono-num text-slate-400"
                      >
                        Encrypted provider reasoning block ({b.chars.toLocaleString()} chars{b.format ? `, ${b.format}` : ''})
                      </div>
                    ) : (
                      <div key={idx} className="bg-[#0b0f19] border border-amber-500/25 rounded-lg p-3 space-y-1">
                        <div className="text-[9px] font-bold uppercase tracking-wider text-amber-400">
                          {b.type === 'summary' ? 'Reasoning Summary' : 'Full Chain of Thought'}
                        </div>
                        <div className="text-[12.5px] text-slate-100 whitespace-pre-wrap break-words leading-relaxed">
                          {b.text}
                        </div>
                      </div>
                    )
                  )}
                </div>
              ) : (
                <div className="bg-[#0b0f19] border border-amber-500/25 rounded-lg p-3 text-[12.5px] text-slate-100 whitespace-pre-wrap break-words leading-relaxed">
                  {chain.reasoning}
                </div>
              )
            ) : (
              <div className="bg-slate-900/75 border border-slate-800 rounded-lg p-2.5 text-[11px] text-slate-300 leading-relaxed">
                {describeUnavailableReasoning(chain)}
              </div>
            )}

            <div className="bg-amber-500/8 border border-amber-500/30 rounded-lg px-2.5 py-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300 mb-0.5">
                Scratchpad Note Saved for Next Turn (note)
              </div>
              <div className="text-[11.5px] text-amber-50 leading-snug">
                {chain.note ? `"${chain.note}"` : <span className="text-slate-400 italic">(No note written)</span>}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* STAGE 3: DECISION */}
      <section className="bg-slate-950/90 border border-emerald-500/35 rounded-xl overflow-hidden">
        <header
          onClick={() => setShowDecisionStage((v) => !v)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') setShowDecisionStage((v) => !v);
          }}
          className="px-3 py-1.5 bg-emerald-500/10 border-b border-emerald-500/25 flex items-center justify-between gap-2 cursor-pointer select-none"
        >
          <div className="flex items-center gap-1.5 font-bold text-emerald-200 text-[11px] uppercase tracking-wider">
            <ArrowRight className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>
              3. Decision —{' '}
              {chain.appliedSec !== null
                ? `Applied at ${formatSecPrecise(chain.appliedSec)}`
                : 'Not Applied Before Match End'}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-slate-950/80 text-emerald-200 border border-emerald-500/30">
              {nonNoteChanges.length} order change{nonNoteChanges.length === 1 ? '' : 's'}
            </span>
            {showDecisionStage ? <ChevronUp className="w-3.5 h-3.5 text-emerald-300" /> : <ChevronDown className="w-3.5 h-3.5 text-emerald-300" />}
          </div>
        </header>

        {showDecisionStage && (
          <div className="p-2.5 space-y-2">
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Changes vs Previous Standing Orders
              </div>
              {nonNoteChanges.length === 0 ? (
                <div className="bg-slate-900/65 border border-slate-800 rounded-lg px-2.5 py-1.5 text-[11px] text-slate-400 italic">
                  {chain.outcome === 'unapplied'
                    ? 'Reply did not take effect before the match ended.'
                    : chain.outcome === 'all_rejected'
                      ? 'No valid orders in reply — previous standing orders stayed in force.'
                      : 'No gameplay order fields changed — previous standing orders kept.'}
                </div>
              ) : (
                <div className="bg-slate-900/80 border border-slate-800 rounded-lg divide-y divide-slate-800/80 font-mono-num text-[11px]">
                  {nonNoteChanges.map((ch) => (
                    <div key={ch.field} className="px-2.5 py-1.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                      <span className="font-bold text-amber-200 min-w-[78px]">{ch.field}:</span>
                      <span className="text-slate-400 line-through decoration-slate-600">
                        {formatOrderValue(ch.field, ch.before, playerNames)}
                      </span>
                      <span className="text-emerald-400 font-bold">→</span>
                      <span className="text-emerald-200 font-semibold">
                        {formatOrderValue(ch.field, ch.after, playerNames)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-slate-900/65 border border-slate-800 rounded-lg p-2.5 space-y-1 text-[11px]">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Resulting Active Orders
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono-num text-[10.5px]">
                <div>
                  <span className="text-slate-400 font-sans">Stance: </span>
                  <span className="text-amber-200 font-bold uppercase">{chain.ordersAfter.stance}</span>
                  {chain.ordersAfter.target !== null && (
                    <span className="text-rose-300">
                      {' '}→ Slot {chain.ordersAfter.target} ({world.players[chain.ordersAfter.target]?.model.shortName})
                    </span>
                  )}
                </div>
                <div>
                  <span className="text-slate-400 font-sans">Villagers / Age: </span>
                  <span className="text-slate-100">
                    {chain.ordersAfter.villagers} vils • advance={String(chain.ordersAfter.advanceAge)} • relics={String(chain.ordersAfter.collectRelics)}
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-400 font-sans">Gather: </span>
                  <span className="text-slate-100">{formatBagCompact(chain.ordersAfter.gather)}</span>
                  <span className="text-slate-500"> • </span>
                  <span className="text-slate-400 font-sans">Priority: </span>
                  <span className="text-sky-200">{chain.ordersAfter.priority.join(' > ')}</span>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-400 font-sans">Build Queue: </span>
                  <span className="text-slate-100">
                    {chain.ordersAfter.build.length > 0 ? chain.ordersAfter.build.join(' → ') : 'none'}
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-400 font-sans">Research: </span>
                  <span className="text-slate-100">
                    {chain.ordersAfter.research.length > 0 ? chain.ordersAfter.research.join(' → ') : 'none'}
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-400 font-sans">Army Target: </span>
                  <span className="text-slate-100">{formatCountsCompact(chain.ordersAfter.army)}</span>
                </div>
              </div>
            </div>

            {chain.rejected.length > 0 && (
              <div className="bg-rose-500/12 border border-rose-400/45 rounded-lg px-2.5 py-2 text-rose-200 text-[11px]">
                <div className="font-bold text-[10px] uppercase tracking-wider text-rose-300 mb-0.5">
                  Validation Rejected ({chain.rejected.length})
                </div>
                <div className="font-mono-num">{chain.rejected.join('; ')}</div>
              </div>
            )}

            {chain.blockedAfter.length > 0 && (
              <div className="bg-amber-500/10 border border-amber-400/40 rounded-lg px-2.5 py-2 text-amber-200 text-[11px]">
                <div className="font-bold text-[10px] uppercase tracking-wider text-amber-300 mb-0.5">
                  In-Game Execution Blocked After Apply
                </div>
                <div className="font-mono-num">{chain.blockedAfter.join('; ')}</div>
              </div>
            )}

            {chain.attempts.length > 1 && (
              <div className="bg-slate-900/80 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[10px] font-mono-num text-slate-300">
                HTTP Attempts ({chain.attempts.length}):{' '}
                {chain.attempts.map((a) => `#${a.attempt} ${a.problem ?? 'OK'} (${a.latencyMs}ms)`).join(' → ')}
              </div>
            )}

            {chain.rawContent && (
              <div>
                <button
                  onClick={() => setShowRawReply((v) => !v)}
                  className="text-[10px] font-semibold text-emerald-300 hover:text-emerald-200 flex items-center gap-1 cursor-pointer"
                >
                  <FileJson className="w-3 h-3" />
                  <span>{showReplyBox ? 'Hide Raw Model Reply JSON' : 'Show Raw Model Reply JSON'}</span>
                  {showReplyBox ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
                {showReplyBox && (
                  <pre className="mt-1.5 bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-[10px] font-mono-num text-emerald-100/90 whitespace-pre-wrap break-all leading-relaxed">
                    {chain.rawContent}
                  </pre>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};

export const DecisionChainPanel: React.FC<DecisionChainPanelProps> = ({
  match,
  world,
  currentTick,
  fogPerspective,
  onFogPerspectiveChange,
  onSeekTick,
  onOpenFullPage,
  selectedTurnRequest,
}) => {
  const [chains, setChains] = useState<DecisionChain[]>(() =>
    buildDecisionChains(match, { reconstruct: false })
  );
  const [reconstructing, setReconstructing] = useState(false);

  const [viewMode, setViewMode] = useState<'focused' | 'all'>('focused');
  const [playerFilter, setPlayerFilter] = useState<'all' | 0 | 1 | 2>('all');
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [followClock, setFollowClock] = useState(true);
  const [selectedChainIndex, setSelectedChainIndex] = useState<number>(1);
  const [copiedMd, setCopiedMd] = useState(false);

  // Build chains immediately and reconstruct any legacy observations in smooth ~18ms animation-frame slices
  useEffect(() => {
    const working = buildDecisionChains(match, { reconstruct: false });
    setChains(working);
    setSelectedChainIndex(working[0]?.index ?? 1);
    const reconstructor = createChainReconstructor(match, working);
    if (reconstructor.done) {
      setReconstructing(false);
      return;
    }
    setReconstructing(true);
    let rafId = 0;
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      const done = reconstructor.step(18);
      setChains([...working]);
      if (!done) {
        rafId = requestAnimationFrame(tick);
      } else {
        setReconstructing(false);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [match]);

  // Jump directly to a specific turn when clicked from the Stream tab
  useEffect(() => {
    if (!selectedTurnRequest) return;
    const hit = chains.find(
      (c) =>
        c.playerId === selectedTurnRequest.playerId &&
        (c.appliedTick === selectedTurnRequest.tick || Math.abs((c.appliedTick ?? c.askedTick) - selectedTurnRequest.tick) <= 2)
    );
    if (hit) {
      setFollowClock(false);
      setViewMode('focused');
      if (playerFilter !== 'all' && playerFilter !== hit.playerId) setPlayerFilter('all');
      if (problemsOnly) setProblemsOnly(false);
      setSelectedChainIndex(hit.index);
    }
  }, [selectedTurnRequest, chains, playerFilter, problemsOnly]);

  const issueCount = useMemo(() => chains.filter(hasChainIssue).length, [chains]);

  const filtered = useMemo(
    () =>
      filterDecisionChains(chains, {
        player: playerFilter === 'all' ? undefined : String(playerFilter),
        problemsOnly,
        search,
      }),
    [chains, playerFilter, problemsOnly, search]
  );

  const liveClockChainIndex = useMemo(() => {
    if (filtered.length === 0) return null;
    let latest = filtered[0];
    for (const c of filtered) {
      const triggerTick = c.appliedTick !== null && c.appliedTick <= currentTick ? c.appliedTick : c.askedTick;
      if (c.askedTick <= currentTick || triggerTick <= currentTick) {
        latest = c;
      }
    }
    return latest.index;
  }, [filtered, currentTick]);

  // Sync active chain with the live replay clock while Follow Clock is active
  useEffect(() => {
    if (!followClock || liveClockChainIndex === null) return;
    setSelectedChainIndex(liveClockChainIndex);
  }, [followClock, liveClockChainIndex]);

  const activePos = Math.max(
    0,
    filtered.findIndex((c) => c.index === selectedChainIndex)
  );
  const active: DecisionChain | null = filtered[activePos] ?? filtered[0] ?? null;

  const selectManual = (chain: DecisionChain) => {
    setFollowClock(false);
    setSelectedChainIndex(chain.index);
  };

  const downloadFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyMarkdown = async () => {
    try {
      const md = formatDecisionChains(match, filtered, { format: 'markdown', totalChains: chains.length });
      await navigator.clipboard.writeText(md);
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleDownloadHtml = () => {
    const html = formatDecisionChains(match, filtered, {
      format: 'html',
      totalChains: chains.length,
    });
    downloadFile(html, `aoecmp-chains-${match.config.seed.toLowerCase()}.html`, 'text/html;charset=utf-8');
  };

  const handleDownloadJsonl = () => {
    const content = formatDecisionChains(match, filtered, {
      format: 'jsonl',
      totalChains: chains.length,
    });
    downloadFile(`${content}\n`, `aoecmp-chains-${match.config.seed.toLowerCase()}.jsonl`, 'application/x-ndjson');
  };

  if (chains.length === 0) {
    return (
      <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 text-xs text-slate-400">
        This match contains only built-in scripted bots with no order-driven decision chains.
      </div>
    );
  }

  const orderPlayers = ([0, 1, 2] as const).filter((pid) => chains.some((c) => c.playerId === pid));
  const playerNames = match.players ?? world.players.map((pl) => pl.model.name);

  return (
    <div className="space-y-2.5 text-xs">
      {/* Player Filter, View Mode & Export Bar */}
      <div className="bg-slate-950/85 border border-slate-800 rounded-xl p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1">
            <button
              onClick={() => setPlayerFilter('all')}
              className={`px-2 py-1 rounded-md text-[11px] font-semibold border cursor-pointer transition ${
                playerFilter === 'all'
                  ? 'bg-amber-500/25 text-amber-100 border-amber-400/60'
                  : 'bg-slate-900 text-slate-400 hover:text-slate-200 border-slate-800'
              }`}
            >
              All ({chains.length})
            </button>
            {orderPlayers.map((pid) => {
              const p = world.players[pid];
              const count = chains.filter((c) => c.playerId === pid).length;
              const isSel = playerFilter === pid;
              return (
                <button
                  key={pid}
                  onClick={() => setPlayerFilter(isSel ? 'all' : pid)}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition ${
                    isSel
                      ? 'bg-slate-800 text-white border-amber-400/65'
                      : 'bg-slate-900/90 text-slate-300 hover:text-white border-slate-800'
                  }`}
                  style={{ borderLeft: `3px solid ${p.config.teamColor}` }}
                  title={playerNames[pid]}
                >
                  <ProviderLogo provider={p.model.provider} size={12} />
                  <span className="truncate max-w-[105px]">{p.model.shortName}</span>
                  <span className="text-[10px] font-mono-num text-slate-400">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {onOpenFullPage && (
              <button
                onClick={onOpenFullPage}
                title="Open all Question -> Reasoning (CoT) -> Decision chains in a dedicated full-page reader"
                className="px-2 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/60 text-[10px] font-bold text-amber-100 flex items-center gap-1 cursor-pointer"
              >
                <ExternalLink className="w-3 h-3 text-amber-300" />
                <span>Full Page</span>
              </button>
            )}
            <button
              onClick={handleDownloadHtml}
              title="Download standalone full-page HTML report"
              className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[10px] font-semibold text-slate-200 flex items-center gap-1 cursor-pointer"
            >
              <FileCode2 className="w-3 h-3 text-amber-400" />
              <span>HTML</span>
            </button>
            <button
              onClick={() => void handleCopyMarkdown()}
              title="Copy shown Question -> Reasoning -> Decision chains as Markdown"
              className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[10px] font-semibold text-slate-200 flex items-center gap-1 cursor-pointer"
            >
              {copiedMd ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-amber-400" />}
              <span>{copiedMd ? 'Copied' : 'MD'}</span>
            </button>
            <button
              onClick={handleDownloadJsonl}
              title="Download shown chains as JSONL for analysis"
              className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[10px] font-semibold text-slate-200 flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3 h-3 text-amber-400" />
              <span>JSONL</span>
            </button>
          </div>
        </div>

        {/* View Mode (Focused vs All Turns), Search, Follow Clock & Issues Filter */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center bg-slate-900 border border-slate-800 rounded-md p-0.5 shrink-0">
            <button
              onClick={() => setViewMode('focused')}
              title="Inspect one turn at a time with Prev/Next and replay clock sync"
              className={`px-2 py-0.5 rounded text-[10.5px] font-semibold flex items-center gap-1 cursor-pointer ${
                viewMode === 'focused'
                  ? 'bg-amber-500/25 text-amber-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Square className="w-3 h-3" />
              <span>Focused</span>
            </button>
            <button
              onClick={() => setViewMode('all')}
              title="Read ALL turns and full CoT continuously in one scrollable feed"
              className={`px-2 py-0.5 rounded text-[10.5px] font-semibold flex items-center gap-1 cursor-pointer ${
                viewMode === 'all'
                  ? 'bg-amber-500/25 text-amber-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <List className="w-3 h-3" />
              <span>All Turns ({filtered.length})</span>
            </button>
          </div>

          <div className="relative flex-1 min-w-[140px]">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search CoT, notes, orders, errors..."
              aria-label="Search decision chains"
              className="w-full bg-slate-900 border border-slate-800 focus:border-amber-500/60 rounded-md pl-7 pr-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 outline-none"
            />
          </div>

          {viewMode === 'focused' && (
            <button
              onClick={() => setFollowClock((f) => !f)}
              title="Automatically track the active turn at the current replay timestamp"
              className={`px-2 py-1 rounded-md text-[11px] font-semibold border flex items-center gap-1 cursor-pointer transition ${
                followClock
                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                  : 'bg-slate-900 text-slate-400 hover:text-slate-200 border-slate-800'
              }`}
            >
              <Radio className={`w-3 h-3 ${followClock ? 'text-emerald-400 animate-pulse' : ''}`} />
              <span>Follow</span>
            </button>
          )}

          <button
            onClick={() => setProblemsOnly((p) => !p)}
            title="Show only turns with token cutoffs, API errors, retries, or rejected orders"
            className={`px-2 py-1 rounded-md text-[11px] font-semibold border flex items-center gap-1 cursor-pointer transition ${
              problemsOnly
                ? 'bg-rose-500/25 text-rose-100 border-rose-400/60'
                : issueCount > 0
                  ? 'bg-slate-900 text-rose-300 hover:border-rose-500/40 border-slate-800'
                  : 'bg-slate-900 text-slate-500 border-slate-800'
            }`}
          >
            <AlertTriangle className="w-3 h-3" />
            <span>Issues ({issueCount})</span>
          </button>
        </div>

        {reconstructing && (
          <div className="text-[10px] text-amber-300/90 flex items-center gap-1.5">
            <Sparkles className="w-3 h-3 animate-spin" />
            <span>Reconstructing fog-of-war observations from replay ticks...</span>
          </div>
        )}
      </div>

      {/* Turn Content: Focused Single Turn OR All Turns Full-CoT Stream */}
      {filtered.length === 0 ? (
        <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 text-center text-slate-400">
          No decision chains match these filters.
        </div>
      ) : viewMode === 'focused' ? (
        active && (
          <>
            <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-2 flex items-center justify-between gap-2">
              <button
                onClick={() => activePos > 0 && selectManual(filtered[activePos - 1])}
                disabled={activePos <= 0}
                title="Previous turn"
                className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-35 border border-slate-700 text-slate-200 flex items-center gap-1 cursor-pointer disabled:cursor-default"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>

              <div className="min-w-0 flex-1 text-center">
                <select
                  aria-label="Select decision chain turn"
                  value={active.index}
                  onChange={(e) => {
                    const found = filtered.find((c) => c.index === Number(e.target.value));
                    if (found) selectManual(found);
                  }}
                  className="max-w-full bg-slate-900 border border-slate-700 rounded-md px-2 py-1 text-[11px] font-semibold text-amber-100 outline-none cursor-pointer"
                >
                  {filtered.map((c) => {
                    const flag = c.problem ? ' [!] ' : c.rejected.length > 0 ? ' [~] ' : ' ';
                    return (
                      <option key={c.index} value={c.index}>
                        #{c.index} • {formatSecPrecise(c.askedSec)} • {world.players[c.playerId].model.shortName} (Turn {c.playerTurn}){flag}
                      </option>
                    );
                  })}
                </select>
              </div>

              <button
                onClick={() => activePos < filtered.length - 1 && selectManual(filtered[activePos + 1])}
                disabled={activePos >= filtered.length - 1}
                title="Next turn"
                className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-35 border border-slate-700 text-slate-200 flex items-center gap-1 cursor-pointer disabled:cursor-default"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <ReplayChainCard
              key={active.index}
              chain={active}
              match={match}
              world={world}
              playerNames={playerNames}
              isLiveAtClock={active.index === liveClockChainIndex}
              fogPerspective={fogPerspective}
              onFogPerspectiveChange={onFogPerspectiveChange}
              onSeekTick={onSeekTick}
              onManualInteract={() => setFollowClock(false)}
            />
          </>
        )
      ) : (
        <div className="space-y-3">
          {filtered.map((c) => (
            <ReplayChainCard
              key={c.index}
              chain={c}
              match={match}
              world={world}
              playerNames={playerNames}
              isLiveAtClock={c.index === liveClockChainIndex}
              fogPerspective={fogPerspective}
              onFogPerspectiveChange={onFogPerspectiveChange}
              onSeekTick={onSeekTick}
              onManualInteract={() => setFollowClock(false)}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export default DecisionChainPanel;
