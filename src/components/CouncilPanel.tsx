import React from 'react';
import {
  CheckCircle2,
  Clock,
  Dices,
  FastForward,
  GitBranch,
  Lightbulb,
  Rocket,
  Sparkles,
  Vote,
  XCircle,
} from 'lucide-react';
import { CouncilProposal, PersistentBuildState, WorldState } from '../engine/types';
import { ProviderLogo } from './ProviderLogo';

interface CouncilPanelProps {
  world: WorldState;
  buildState: PersistentBuildState;
  onTriggerProposal: (playerId: 0 | 1 | 2) => void;
  onResolveNow: (proposalId: string) => void;
  onShipNextBuild: () => void;
  compact?: boolean;
}

export const ProposalCard: React.FC<{
  proposal: CouncilProposal;
  world: WorldState;
  onResolveNow?: (id: string) => void;
}> = ({ proposal, world, onResolveNow }) => {
  const feat = proposal.feature;
  const yesVotes = proposal.votes.filter((v) => v.choice === 'approve').length;
  const noVotes = proposal.votes.filter((v) => v.choice === 'reject').length;

  return (
    <div className="bg-slate-950/90 border border-amber-500/35 rounded-xl p-3 space-y-2.5 shadow-lg">
      {/* Proposal Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
            <span className="text-sm">{feat.icon}</span>
            <span className="font-bold text-xs text-amber-100">{feat.title}</span>
            <span className="text-[9px] uppercase px-1.5 py-0.2 rounded border font-semibold bg-purple-500/15 text-purple-200 border-purple-400/35 flex items-center gap-0.5">
              <Dices className="w-2.5 h-2.5" />
              RANDOM
            </span>
          </div>
          <div className="text-[10px] text-slate-400 flex items-center gap-1.5">
            <ProviderLogo provider={proposal.proposedByProvider} size={12} />
            <span>
              Invented by <strong className="text-slate-200">{proposal.proposedByModelName}</strong> for{' '}
              <span className="font-mono-num text-amber-300">Build v1.{proposal.targetBuildVersion - 1}</span>
            </span>
          </div>
        </div>

        {/* Status Badge */}
        <div className="shrink-0">
          {proposal.status === 'deliberating' && (
            <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/60 text-amber-200 text-[10px] font-bold flex items-center gap-1 animate-pulse">
              <Clock className="w-2.5 h-2.5" />
              VOTING ({proposal.votes.length}/3)
            </span>
          )}
          {(proposal.status === 'approved' || proposal.status === 'implemented') && (
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/60 text-emerald-200 text-[10px] font-bold flex items-center gap-1">
              <CheckCircle2 className="w-2.5 h-2.5" />
              {proposal.status === 'implemented' ? 'SHIPPED' : `PASSED ${yesVotes}/3`}
            </span>
          )}
          {proposal.status === 'rejected' && (
            <span className="px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/50 text-rose-300 text-[10px] font-bold flex items-center gap-1">
              <XCircle className="w-2.5 h-2.5" />
              REJECTED ({yesVotes}/3)
            </span>
          )}
        </div>
      </div>

      {/* Pitch & Generated Rules */}
      <div className="bg-slate-900/75 border border-slate-800 rounded-lg p-2 space-y-1.5">
        <p className="text-[11px] text-slate-200 leading-snug italic">&ldquo;{proposal.pitch}&rdquo;</p>
        <div className="space-y-0.5">
          {feat.effects.map((eff, idx) => (
            <div key={idx} className="text-[10px] text-amber-200/90 flex items-start gap-1.5">
              <span className="text-amber-400 font-bold">→</span>
              <span>{eff.description}</span>
            </div>
          ))}
        </div>
      </div>

      {/* 3-Model Deliberation Ballots */}
      <div className="space-y-1.5">
        {([0, 1, 2] as const).map((pid) => {
          const player = world.players[pid];
          const vote = proposal.votes.find((v) => v.playerId === pid);
          return (
            <div
              key={pid}
              className="flex items-start justify-between gap-2 bg-slate-900/60 border border-slate-800/80 rounded-lg px-2.5 py-1.5 text-[11px]"
              style={{ borderLeft: `3px solid ${player.config.teamColor}` }}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <ProviderLogo provider={player.model.provider} size={12} />
                  <span className="font-semibold text-slate-100">{player.model.shortName}</span>
                  {pid === proposal.proposedByPlayerId && (
                    <span className="text-[9px] px-1 rounded bg-amber-500/20 text-amber-300 font-semibold">
                      AUTHOR
                    </span>
                  )}
                </div>
                <p className="text-[10px] text-slate-400 mt-0.5 leading-snug">
                  {vote ? vote.rationale : 'Considering proposal...'}
                </p>
              </div>
              <div className="shrink-0 text-right">
                {vote ? (
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      vote.choice === 'approve'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                    }`}
                  >
                    {vote.choice === 'approve' ? 'YES' : 'NO'}
                  </span>
                ) : (
                  <span className="text-[10px] text-amber-400/80 font-mono-num animate-pulse">
                    Voting...
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Tally Footer + Instant Resolve Button */}
      <div className="flex items-center justify-between pt-1 border-t border-slate-800/80 text-[10px]">
        <div className="font-mono-num text-slate-400">
          Tally: <span className="text-emerald-300 font-bold">{yesVotes} Yes</span> •{' '}
          <span className="text-rose-300 font-bold">{noVotes} No</span> (2/3 needed)
        </div>
        {proposal.status === 'deliberating' && onResolveNow && (
          <button
            onClick={() => onResolveNow(proposal.id)}
            className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 font-semibold flex items-center gap-1 cursor-pointer"
          >
            <FastForward className="w-3 h-3" />
            Call Vote Now
          </button>
        )}
      </div>
    </div>
  );
};

export const CouncilPanel: React.FC<CouncilPanelProps> = ({
  world,
  buildState,
  onTriggerProposal,
  onResolveNow,
  onShipNextBuild,
  compact = false,
}) => {
  const allMatchProposals = [...world.councilProposals].reverse();
  const hasQueued = buildState.queuedNextBuild.length > 0;

  return (
    <div className="space-y-3">
      {/* Build Status & Next-Build Ship Banner */}
      <div className="bg-slate-950/85 border border-amber-500/35 rounded-xl p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <GitBranch className="w-4 h-4 text-amber-400" />
            <span className="font-display font-bold text-xs text-amber-100">
              Current Build v1.{buildState.buildVersion - 1}
            </span>
            <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300">
              {buildState.activeFeatures.length} Active Mod{buildState.activeFeatures.length === 1 ? '' : 's'}
            </span>
          </div>
          {hasQueued && (
            <button
              onClick={onShipNextBuild}
              className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-gradient-to-r from-emerald-500 to-teal-400 text-slate-950 hover:brightness-110 flex items-center gap-1 cursor-pointer shadow-md shadow-emerald-950/50"
            >
              <Rocket className="w-3.5 h-3.5" />
              Ship v1.{buildState.buildVersion} (+{buildState.queuedNextBuild.length})
            </button>
          )}
        </div>

        {/* Active Voted Features in Current Build */}
        {buildState.activeFeatures.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {buildState.activeFeatures.map((f) => (
              <span
                key={f.id}
                title={f.summary}
                className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-500/35 text-emerald-200 flex items-center gap-1"
              >
                <span>{f.icon}</span>
                <span>{f.title}</span>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-[10px] text-slate-400">
            Running stock Build v1.0. Models freely invent random features with no preconceived guidelines—invite any model below to pitch &amp; vote right now!
          </p>
        )}

        {/* Approved Queue Waiting for Next Build */}
        {hasQueued && (
          <div className="pt-2 border-t border-slate-800 space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-300 flex items-center gap-1">
              <Sparkles className="w-3 h-3" />
              Approved for Next Build v1.{buildState.buildVersion}:
            </div>
            <div className="flex flex-wrap gap-1">
              {buildState.queuedNextBuild.map((q) => (
                <span
                  key={q.id}
                  title={q.feature.summary}
                  className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/18 border border-amber-400/50 text-amber-200 font-medium"
                >
                  {q.feature.icon} {q.feature.title}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Invite a Model to Randomly Invent & Propose a Feature */}
      {!compact && (
        <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-2.5 space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-slate-200 flex items-center gap-1.5">
              <Lightbulb className="w-3.5 h-3.5 text-amber-400" />
              Prompt Model for Random Feature Pitch
            </span>
            <span className="text-[10px] font-mono-num text-purple-300 flex items-center gap-1">
              <Dices className="w-3 h-3" />
              Unconstrained
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {world.players.map((p) => (
              <button
                key={p.id}
                data-council-invite={p.id}
                onClick={() => onTriggerProposal(p.id)}
                className="px-2 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 hover:border-amber-400/50 text-[10px] font-semibold text-slate-200 flex items-center justify-center gap-1 cursor-pointer transition"
                style={{ borderTop: `2px solid ${p.config.teamColor}` }}
              >
                <ProviderLogo provider={p.model.provider} size={11} />
                <span className="truncate">{p.model.shortName.split(' ').slice(0, 2).join(' ')}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Live & Resolved Proposals Feed */}
      {allMatchProposals.length === 0 ? (
        <div className="bg-slate-950/70 border border-slate-800/80 rounded-xl p-4 text-center space-y-1.5">
          <Vote className="w-6 h-6 text-amber-400/60 mx-auto" />
          <div className="text-xs font-semibold text-slate-200">
            Unconstrained Feature Council Ready
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            Models randomly invent completely unconstrained game mutations and put them to a 3-way vote—click any model above to hear a fresh idea right now!
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {allMatchProposals.map((prop) => (
            <ProposalCard
              key={prop.id}
              proposal={prop}
              world={world}
              onResolveNow={onResolveNow}
            />
          ))}
        </div>
      )}
    </div>
  );
};
