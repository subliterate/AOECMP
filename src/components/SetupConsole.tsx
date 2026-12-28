import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Coins,
  Copy,
  Crown,
  Flame,
  GitBranch,
  Globe,
  Layers,
  Map as MapIcon,
  Play,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Swords,
  Target,
  Terminal,
  Trophy,
  Vote,
  Wand2,
  X,
} from 'lucide-react';
import { copyToClipboard } from '../bench/clipboard';
import {
  brandOfModel,
  formatLabTitle,
  formatPricePerM,
  formatTokensShort,
  labOfModel,
  loadOpenRouterCatalog,
  OpenRouterCatalogEntry,
  OpenRouterCatalogSnapshot,
  pickComparableOpenRouterTrio,
  previewProfileForOpenRouter,
} from '../bench/openrouterCatalog';
import { CIV_LIST, CIVILIZATIONS } from '../data/civilizations';
import { getModelById, MODEL_CATALOG, TEAM_PALETTES } from '../data/models';
import { COMPETITION_PRESETS } from '../data/presets';
import { AGE_NAMES } from '../engine/constants';
import {
  AgeId,
  CivId,
  CompetitionConfig,
  FogMode,
  MapSize,
  MapType,
  ModelProvider,
  PersistentBuildState,
  ResourceAbundance,
} from '../engine/types';
import { ProviderLogo } from './ProviderLogo';
import { RadarChart } from './RadarChart';

interface SetupConsoleProps {
  config: CompetitionConfig;
  buildState: PersistentBuildState;
  onChange: (next: CompetitionConfig) => void;
  onShipNextBuild: () => void;
  onRemoveFeature: (featureId: string) => void;
  onResetBuild: () => void;
  onLaunch: () => void;
}

const MAP_OPTIONS: { id: MapType; label: string; desc: string }[] = [
  { id: 'arabia', label: 'Arabia', desc: 'Open plains — aggressive raids & map control' },
  { id: 'gold_rush', label: 'Gold Rush', desc: 'Rich central gold pit — fierce mid-map brawls' },
  { id: 'black_forest', label: 'Black Forest', desc: 'Dense woodland groves — booming & siege pushes' },
  { id: 'river_crossings', label: 'River Crossings', desc: '3-spoke rivers with strategic bridge chokepoints' },
  { id: 'arena', label: 'Arena', desc: 'Tower-fortified starts — fast Castle & Wonder races' },
];

type SortKey = 'intelligence' | 'arena' | 'cost' | 'context' | 'newest' | 'name';

function fallbackProviderForBrand(id: string): ModelProvider {
  const b = brandOfModel(id);
  return b === 'other' ? 'openai' : b;
}

function fallbackDemoModelIdForId(id: string): string {
  const lower = id.toLowerCase();
  const exact = MODEL_CATALOG.find(
    (m) => m.id === lower || m.apiId.toLowerCase() === lower.split('/').pop()
  );
  if (exact) return exact.id;
  const b = brandOfModel(id);
  if (b === 'gemini') return 'gemini-4-neon';
  if (b === 'anthropic') return 'claude-sonnet-5-6';
  return 'openai-gpt-6-luna';
}

function formatParams(sizeB: number | null, activeB: number | null): string {
  if (sizeB === null && activeB === null) return '—';
  const fmt = (b: number) => (b >= 1000 ? `${(b / 1000).toFixed(b % 1000 === 0 ? 0 : 1)}T` : `${b % 1 === 0 ? b : b.toFixed(1)}B`);
  if (sizeB !== null && activeB !== null && Math.abs(sizeB - activeB) > 0.1) {
    return `${fmt(sizeB)} (${fmt(activeB)} act)`;
  }
  return fmt((sizeB ?? activeB)!);
}

export const SetupConsole: React.FC<SetupConsoleProps> = ({
  config,
  buildState,
  onChange,
  onShipNextBuild,
  onRemoveFeature,
  onResetBuild,
  onLaunch,
}) => {
  const [catalog, setCatalog] = useState<OpenRouterCatalogSnapshot | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [catalogOpen, setCatalogOpen] = useState(false);
  const [targetSlotForModal, setTargetSlotForModal] = useState<0 | 1 | 2 | null>(null);
  const [buildModalOpen, setBuildModalOpen] = useState(false);

  // OpenRouter modal filter state
  const [catalogLab, setCatalogLab] = useState<string>('all');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [playableOnly, setPlayableOnly] = useState(true);
  const [showVariants, setShowVariants] = useState(false);
  const [reasoningOnly, setReasoningOnly] = useState(false);
  const [openWeightOnly, setOpenWeightOnly] = useState(false);
  const [benchmarkedOnly, setBenchmarkedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>('intelligence');

  // Live CLI benchmark command builder state
  const [benchEffort, setBenchEffort] = useState<'low' | 'medium' | 'high'>('low');
  const [benchGames, setBenchGames] = useState<number>(3);
  const [benchMaxUsd, setBenchMaxUsd] = useState<number>(2);
  const [benchPrintChains, setBenchPrintChains] = useState<boolean>(true);
  const [copiedCmd, setCopiedCmd] = useState<'idle' | 'copied' | 'select'>('idle');
  const [trioNotice, setTrioNotice] = useState<string | null>(null);
  const cmdInputRef = useRef<HTMLInputElement>(null);

  const refreshCatalog = (force = false) => {
    setCatalogLoading(true);
    setCatalogError(null);
    void loadOpenRouterCatalog(force)
      .then((snap) => {
        setCatalog(snap);
        setCatalogLoading(false);
      })
      .catch((err) => {
        setCatalogError(err instanceof Error ? err.message : 'Could not load OpenRouter catalog');
        setCatalogLoading(false);
      });
  };

  useEffect(() => {
    refreshCatalog(false);
  }, []);

  const entryById = useMemo(() => {
    const map = new Map<string, OpenRouterCatalogEntry>();
    if (catalog) {
      for (const e of catalog.entries) map.set(e.id, e);
    }
    return map;
  }, [catalog]);

  const playableLabs = useMemo(
    () => (catalog ? catalog.labs.filter((l) => l.playable > 0) : []),
    [catalog]
  );

  const modelsByLab = useMemo(() => {
    const map = new Map<string, OpenRouterCatalogEntry[]>();
    if (!catalog) return map;
    for (const e of catalog.entries) {
      if (!e.playable || e.isVariant) continue;
      const arr = map.get(e.lab) ?? [];
      arr.push(e);
      map.set(e.lab, arr);
    }
    return map;
  }, [catalog]);

  const updateSlot = (
    idx: 0 | 1 | 2,
    patch: Partial<CompetitionConfig['slots'][number]>
  ) => {
    const nextSlots = [...config.slots] as CompetitionConfig['slots'];
    nextSlots[idx] = { ...nextSlots[idx], ...patch };
    onChange({ ...config, slots: nextSlots });
  };

  const assignOpenRouterModel = (slotIdx: 0 | 1 | 2, entry: OpenRouterCatalogEntry) => {
    updateSlot(slotIdx, {
      displayName: entry.id,
      provider: fallbackProviderForBrand(entry.id),
      modelId: fallbackDemoModelIdForId(entry.id),
      teamName: entry.id.split('/').pop() ?? entry.name,
    });
  };

  const handleAutoPickTrio = (mode: 'balanced' | 'budget' | 'open-weight') => {
    if (!catalog) return;
    const picked = pickComparableOpenRouterTrio(catalog, mode);
    if (!picked) {
      setTrioNotice(`No comparable 3-lab ${mode} trio found in the current catalog.`);
      return;
    }
    const nextSlots = [...config.slots] as CompetitionConfig['slots'];
    picked.forEach((id, idx) => {
      const entry = entryById.get(id);
      nextSlots[idx] = {
        ...nextSlots[idx],
        displayName: id,
        provider: fallbackProviderForBrand(id),
        modelId: fallbackDemoModelIdForId(id),
        teamName: entry?.id.split('/').pop() ?? id,
      };
    });
    onChange({ ...config, slots: nextSlots });
    setTrioNotice(`Matched ${mode} 3-lab OpenRouter trio: ${picked.join(' vs ')}`);
  };

  const updateVictory = (patch: Partial<CompetitionConfig['victory']>) => {
    onChange({
      ...config,
      victory: { ...config.victory, ...patch },
    });
  };

  const updateStartingRes = (
    key: keyof CompetitionConfig['startingResources'],
    val: number
  ) => {
    onChange({
      ...config,
      startingResources: {
        ...config.startingResources,
        [key]: Math.max(0, Math.min(25000, Math.round(val))),
      },
    });
  };

  const randomizeSeed = () => {
    const tokens = ['ARENA', 'CROWN', 'SIEGE', 'RELIC', 'APEX', 'EMPIRE', 'FORGE'];
    const word = tokens[Math.floor(Math.random() * tokens.length)];
    const num = Math.floor(100 + Math.random() * 899);
    onChange({ ...config, seed: `${word}-${num}` });
  };

  const selectedFallbacks = config.slots.map((s) => getModelById(s.modelId));
  const selectedIds = config.slots.map((s, i) => s.displayName ?? selectedFallbacks[i].apiId);
  const selectedEntries = selectedIds.map((id) => entryById.get(id) ?? null);

  const anyVictoryEnabled =
    config.victory.conquest ||
    config.victory.timeLimitEnabled ||
    config.victory.scoreTargetEnabled ||
    config.victory.wonderEnabled ||
    config.victory.relicsEnabled ||
    config.victory.imperialRaceEnabled ||
    config.victory.resourceTargetEnabled ||
    config.victory.killsTargetEnabled;

  // Live CLI benchmark command for the user's 3 chosen OpenRouter models
  const benchCiv = config.slots[0].civ === 'auto' ? 'britons' : config.slots[0].civ;
  const benchMinutes = config.victory.timeLimitEnabled ? config.victory.timeLimitMinutes : 12;
  const benchCommand = [
    'npm run bench --',
    `--players ${selectedIds.join(',')}`,
    `--effort ${benchEffort}`,
    `--minutes ${benchMinutes}`,
    `--games ${benchGames}`,
    `--max-usd ${benchMaxUsd}`,
    `--civ ${benchCiv}`,
    `--seed ${config.seed || 'BENCH'}`,
    benchPrintChains ? '--chains' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const handleCopyCmd = async () => {
    const ok = await copyToClipboard(benchCommand);
    if (ok) {
      setCopiedCmd('copied');
      setTimeout(() => setCopiedCmd((prev) => (prev === 'copied' ? 'idle' : prev)), 1800);
    } else {
      cmdInputRef.current?.focus();
      cmdInputRef.current?.select();
      setCopiedCmd('select');
      setTimeout(() => setCopiedCmd((prev) => (prev === 'select' ? 'idle' : prev)), 3000);
    }
  };

  const filteredCatalog = useMemo(() => {
    if (!catalog) return [];
    const q = catalogSearch.trim().toLowerCase();
    const list = catalog.entries.filter((e) => {
      if (playableOnly && !e.playable) return false;
      if (!showVariants && e.isVariant) return false;
      if (catalogLab !== 'all' && e.lab !== catalogLab) return false;
      if (reasoningOnly && e.reasoningMode === 'none') return false;
      if (openWeightOnly && !e.openWeight) return false;
      if (benchmarkedOnly && e.intelligence === null && e.arenaElo === null) return false;
      if (q) {
        const hay = `${e.id} ${e.name} ${e.lab} ${formatLabTitle(e.lab)} ${e.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    list.sort((a, b) => {
      switch (sortBy) {
        case 'intelligence':
          return (b.intelligence ?? -1) - (a.intelligence ?? -1) || (b.arenaElo ?? -1) - (a.arenaElo ?? -1) || a.id.localeCompare(b.id);
        case 'arena':
          return (b.arenaElo ?? -1) - (a.arenaElo ?? -1) || (b.intelligence ?? -1) - (a.intelligence ?? -1) || a.id.localeCompare(b.id);
        case 'cost':
          return (a.worstDecisionUsd ?? Infinity) - (b.worstDecisionUsd ?? Infinity) || a.id.localeCompare(b.id);
        case 'context':
          return (b.contextLength ?? -1) - (a.contextLength ?? -1) || a.id.localeCompare(b.id);
        case 'newest':
          return (b.created ?? -1) - (a.created ?? -1) || a.id.localeCompare(b.id);
        case 'name':
          return a.id.localeCompare(b.id);
      }
    });
    return list;
  }, [catalog, playableOnly, showVariants, catalogLab, reasoningOnly, openWeightOnly, benchmarkedOnly, catalogSearch, sortBy]);

  return (
    <div className="max-w-[1480px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Hero Banner — OpenRouter Full Multi-Lab Offering */}
      <div className="imperial-panel rounded-2xl p-5 sm:p-6 relative overflow-hidden">
        <div
          className="absolute inset-0 opacity-20 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at 12% 18%, rgba(56,189,248,0.35), transparent 38%), radial-gradient(circle at 52% 10%, rgba(251,146,60,0.32), transparent 38%), radial-gradient(circle at 88% 20%, rgba(16,185,129,0.35), transparent 40%)',
          }}
        />
        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-amber-400 text-xs font-semibold uppercase tracking-[0.2em] mb-1.5">
              <Crown className="w-4 h-4" />
              <span>AOECMP • Full-Resolution Isometric Age of Empires Arena</span>
              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-[10px] tracking-wider text-amber-200 flex items-center gap-1">
                <Globe className="w-3 h-3" />
                {catalog
                  ? `${catalog.basePlayableCount} Playable OpenRouter Models • ${playableLabs.length} Labs`
                  : catalogLoading
                    ? 'Loading OpenRouter Catalog…'
                    : 'OpenRouter Multi-Lab Arena'}
              </span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-amber-50 tracking-wide">
              Age of Empires: OpenRouter 3-Model Benchmark Arena
            </h1>
            <p className="text-sm text-slate-300 max-w-3xl mt-1.5 leading-relaxed">
              Pit any 3 playable models across{' '}
              <a
                href="https://openrouter.ai/models"
                target="_blank"
                rel="noreferrer"
                className="text-amber-300 hover:text-amber-200 underline underline-offset-2 font-medium"
              >
                OpenRouter&apos;s full live catalog
              </a>{' '}
              — including OpenAI, Anthropic, Google, DeepSeek, Qwen, Meta Llama, Mistral, xAI,
              Amazon, Xiaomi, StepFun, Tencent, MiniMax, Z.ai, and dozens more labs. Play real
              matches with full Chain-of-Thought capture via{' '}
              <code className="text-amber-200">npm run bench</code>, or preview maps locally with
              scripted demo bots.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <button
              onClick={() => {
                setTargetSlotForModal(null);
                setCatalogOpen(true);
              }}
              className="px-4 py-3 rounded-xl text-xs font-semibold bg-slate-900/90 hover:bg-slate-800 border border-amber-500/35 text-amber-200 flex items-center justify-center gap-2 cursor-pointer transition"
            >
              <Layers className="w-4 h-4 text-amber-400" />
              {catalog
                ? `Browse OpenRouter (${catalog.basePlayableCount})`
                : 'Browse OpenRouter Models'}
            </button>
            <button
              onClick={onLaunch}
              disabled={!anyVictoryEnabled}
              title="Plays a local browser demo with scripted bots (free — no API calls). For real OpenRouter models, use the npm run bench command below."
              className="px-6 py-3.5 rounded-xl font-display font-bold text-sm uppercase tracking-wider bg-gradient-to-r from-amber-500 via-yellow-500 to-amber-600 text-slate-950 shadow-lg shadow-amber-500/25 hover:brightness-110 active:scale-[0.99] transition flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed animate-pulse-gold"
            >
              <Play className="w-4 h-4 fill-slate-950" />
              Launch Local Demo
            </button>
          </div>
        </div>

        {/* Quick Multi-Lab OpenRouter Presets */}
        <div className="relative mt-5 pt-4 border-t border-slate-700/50">
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-2.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>Quick OpenRouter Matchup Presets</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {COMPETITION_PRESETS.map((preset) => {
              const isSelected = config.name === preset.config.name;
              return (
                <button
                  key={preset.id}
                  onClick={() => {
                    setTrioNotice(null);
                    onChange({
                      ...structuredClone(preset.config),
                      buildVersion: buildState.buildVersion,
                      activeFeatures: [...buildState.activeFeatures],
                    });
                  }}
                  className={`text-left p-3 rounded-xl border transition cursor-pointer ${
                    isSelected
                      ? 'bg-amber-500/12 border-amber-400/60 shadow-md shadow-amber-950/40'
                      : 'bg-slate-900/65 border-slate-700/60 hover:border-amber-500/40 hover:bg-slate-800/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 mb-1">
                    <span className="text-xs font-semibold text-slate-100 truncate">
                      {preset.name}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-medium shrink-0">
                      {preset.badge}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 line-clamp-2 leading-snug">
                    {preset.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Build & Model-Voted Feature Governance Bar */}
        <div className="relative mt-4 pt-3.5 border-t border-slate-700/50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-amber-500/40 text-amber-200 font-mono-num font-bold flex items-center gap-1.5">
              <GitBranch className="w-3.5 h-3.5 text-amber-400" />
              Build v1.{buildState.buildVersion - 1}
            </span>
            {buildState.activeFeatures.length === 0 ? (
              <span className="text-slate-400 text-[11px]">
                Stock ruleset — models randomly invent unconstrained features &amp; vote on shipping them in local demo matches.
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                {buildState.activeFeatures.map((f) => (
                  <span
                    key={f.id}
                    title={f.summary}
                    className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-[11px] font-medium"
                  >
                    {f.icon} {f.title}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {buildState.queuedNextBuild.length > 0 && (
              <button
                onClick={onShipNextBuild}
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-gradient-to-r from-emerald-500 to-teal-400 text-slate-950 hover:brightness-110 flex items-center gap-1.5 cursor-pointer"
              >
                <Rocket className="w-3.5 h-3.5" />
                Ship Build v1.{buildState.buildVersion} (+{buildState.queuedNextBuild.length} Voted)
              </button>
            )}
            <button
              onClick={() => setBuildModalOpen(true)}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Vote className="w-3.5 h-3.5 text-amber-400" />
              Build Changelog ({buildState.activeFeatures.length} Active)
            </button>
          </div>
        </div>
      </div>

      {/* Section 1: 3-Model OpenRouter Competitor Selection */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-semibold text-amber-100 flex items-center gap-2">
              <Swords className="w-5 h-5 text-amber-400" />
              <span>1. Select 3 Competing Models (OpenRouter Live Catalog)</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {catalog
                ? `${catalog.basePlayableCount} playable base models (${catalog.playableCount} including variants) across ${playableLabs.length} labs on OpenRouter — mix any labs or mirror matchups.`
                : catalogError
                  ? `Offline (${catalogError}) — type any OpenRouter model ID or click Retry.`
                  : 'Fetching OpenRouter’s live public catalog (no API key needed)…'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {catalog && (
              <>
                <span className="text-[11px] text-slate-400 mr-0.5 flex items-center gap-1">
                  <Wand2 className="w-3.5 h-3.5 text-amber-400" />
                  Auto-match 3 labs:
                </span>
                {(
                  [
                    { id: 'balanced', label: 'Balanced' },
                    { id: 'budget', label: 'Budget' },
                    { id: 'open-weight', label: 'Open-Weight' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => handleAutoPickTrio(m.id)}
                    className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-amber-500/20 border border-slate-700 hover:border-amber-400/60 text-[11px] font-semibold text-amber-200 cursor-pointer transition"
                  >
                    {m.label}
                  </button>
                ))}
              </>
            )}
            <button
              onClick={() => refreshCatalog(true)}
              disabled={catalogLoading}
              title="Refresh live OpenRouter model catalog"
              className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300 flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${catalogLoading ? 'animate-spin' : ''}`} />
              <span>{catalog ? 'Refresh' : 'Retry'}</span>
            </button>
          </div>
        </div>

        {trioNotice && (
          <div className="text-xs text-emerald-200 bg-emerald-500/10 border border-emerald-500/35 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
            <span>{trioNotice}</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => void handleCopyCmd()}
                className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-100 text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition"
              >
                {copiedCmd === 'copied' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedCmd === 'copied' ? 'Copied!' : 'Copy CLI Command'}</span>
              </button>
              <button
                onClick={() => setTrioNotice(null)}
                className="text-emerald-300 hover:text-white cursor-pointer"
                aria-label="Dismiss notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {config.slots.map((slot, idx) => {
            const slotIdx = idx as 0 | 1 | 2;
            const modelIdStr = selectedIds[idx];
            const entry = selectedEntries[idx];
            const fallback = selectedFallbacks[idx];
            const currentLab = entry?.lab ?? labOfModel(modelIdStr);
            const labModels = modelsByLab.get(currentLab) ?? [];
            const resolvedCiv = slot.civ === 'auto' ? fallback.preferredCiv : slot.civ;
            const civInfo = CIVILIZATIONS[resolvedCiv];
            const displayBrand = brandOfModel(modelIdStr);

            return (
              <div
                key={slotIdx}
                className="imperial-panel rounded-2xl p-4 flex flex-col gap-3.5 relative overflow-hidden"
                style={{ borderTop: `3px solid ${slot.teamColor}` }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className="w-8 h-8 rounded-lg flex items-center justify-center border shrink-0"
                      style={{
                        backgroundColor: `${slot.teamColor}22`,
                        borderColor: `${slot.teamColor}70`,
                      }}
                    >
                      <ProviderLogo provider={displayBrand} size={19} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold flex items-center gap-1.5">
                        <span>Empire Slot {idx + 1}</span>
                        <span>•</span>
                        <span className="text-amber-300/90 truncate">{formatLabTitle(currentLab)}</span>
                      </div>
                      <div className="text-sm font-bold text-slate-100 flex items-center gap-1.5 truncate">
                        <span className="truncate" title={entry?.name ?? modelIdStr}>
                          {entry?.name ?? modelIdStr}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {TEAM_PALETTES.slice(0, 5).map((pal) => (
                      <button
                        key={pal.color}
                        title={pal.name}
                        onClick={() =>
                          updateSlot(slotIdx, {
                            teamColor: pal.color,
                            teamColorLight: pal.light,
                          })
                        }
                        className={`w-4 h-4 rounded-full transition cursor-pointer ${
                          slot.teamColor === pal.color
                            ? 'ring-2 ring-white scale-110'
                            : 'opacity-55 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: pal.color }}
                      />
                    ))}
                  </div>
                </div>

                {/* Lab Picker (All OpenRouter Labs) + Browse OpenRouter Button */}
                <div className="grid grid-cols-12 gap-1.5">
                  <div className="col-span-7">
                    <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1 font-semibold">
                      OpenRouter Lab {playableLabs.length > 0 ? `(${playableLabs.length})` : ''}
                    </label>
                    <select
                      value={playableLabs.some((l) => l.lab === currentLab) ? currentLab : ''}
                      onChange={(e) => {
                        const chosenLab = e.target.value;
                        const first = modelsByLab.get(chosenLab)?.[0];
                        if (first) assignOpenRouterModel(slotIdx, first);
                      }}
                      disabled={playableLabs.length === 0}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-amber-400 disabled:opacity-50"
                    >
                      {!playableLabs.some((l) => l.lab === currentLab) && (
                        <option value="">{formatLabTitle(currentLab)}</option>
                      )}
                      {playableLabs.map((l) => (
                        <option key={l.lab} value={l.lab}>
                          {formatLabTitle(l.lab)} ({l.playable})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-5 flex items-end">
                    <button
                      onClick={() => {
                        setTargetSlotForModal(slotIdx);
                        setCatalogLab('all');
                        setCatalogOpen(true);
                      }}
                      className="w-full py-1.5 px-2 rounded-lg text-[11px] font-semibold bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/50 text-amber-100 flex items-center justify-center gap-1 cursor-pointer transition"
                    >
                      <Search className="w-3 h-3 text-amber-300" />
                      <span>All Models</span>
                    </button>
                  </div>
                </div>

                {/* OpenRouter Model Picker (or custom OpenRouter ID input) + Civilization */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1 font-semibold">
                      Model {labModels.length > 0 ? `(${labModels.length})` : ''}
                    </label>
                    {labModels.length > 0 ? (
                      <select
                        value={labModels.some((m) => m.id === modelIdStr) ? modelIdStr : '__custom__'}
                        onChange={(e) => {
                          const hit = entryById.get(e.target.value);
                          if (hit) assignOpenRouterModel(slotIdx, hit);
                        }}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
                      >
                        {!labModels.some((m) => m.id === modelIdStr) && (
                          <option value="__custom__">{modelIdStr}</option>
                        )}
                        {labModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.id.split('/').pop()}
                            {m.intelligence !== null ? ` [AA ${m.intelligence}]` : ''}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={modelIdStr}
                        onChange={(e) =>
                          updateSlot(slotIdx, {
                            displayName: e.target.value,
                            provider: fallbackProviderForBrand(e.target.value),
                            modelId: fallbackDemoModelIdForId(e.target.value),
                          })
                        }
                        placeholder="lab/model-id"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono-num text-slate-100 focus:outline-none focus:border-amber-400"
                      />
                    )}
                  </div>

                  <div>
                    <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1 font-semibold">
                      AoE Civilization
                    </label>
                    <select
                      value={slot.civ}
                      onChange={(e) => updateSlot(slotIdx, { civ: e.target.value as CivId })}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
                    >
                      <option value="auto">
                        Auto ({CIVILIZATIONS[fallback.preferredCiv].name})
                      </option>
                      {CIV_LIST.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.emblem} {c.name} — {c.specialty}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* OpenRouter ID, Trait Badges & Civilization Specialty */}
                <div className="bg-slate-900/75 border border-slate-800 rounded-lg px-3 py-2 text-[11px] space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-mono-num text-[11px] text-amber-200 truncate" title={modelIdStr}>
                      {modelIdStr}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {entry?.openWeight && (
                        <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-[9px] font-semibold">
                          Open-Weight
                        </span>
                      )}
                      {entry && (
                        <span
                          className={`px-1.5 py-0.2 rounded text-[9px] font-semibold border ${
                            entry.reasoningMode === 'none'
                              ? 'bg-slate-800 text-slate-400 border-slate-700'
                              : 'bg-sky-500/15 text-sky-200 border-sky-400/40'
                          }`}
                        >
                          {entry.reasoningMode === 'always'
                            ? 'Reasoning (Always)'
                            : entry.reasoningMode === 'optional'
                              ? 'Reasoning'
                              : 'Direct'}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-slate-400 leading-snug">
                    {civInfo.emblem} <span className="text-slate-200 font-medium">{civInfo.name}:</span>{' '}
                    {civInfo.bonuses[0]}
                  </div>
                  {entry && !entry.playable && (
                    <div className="text-[10px] text-rose-300">
                      Not playable in live bench: {entry.problem}
                    </div>
                  )}
                </div>

                {/* Real OpenRouter Pricing, Context, Size & Benchmark Tiles */}
                <div className="grid grid-cols-3 gap-1.5 text-center">
                  <div className="bg-slate-950/75 border border-slate-800/80 rounded-lg py-1.5 px-1">
                    <div className="text-[9px] uppercase text-slate-400">Input / 1M</div>
                    <div className="font-mono-num text-xs font-bold text-sky-300">
                      {entry ? formatPricePerM(entry.promptPer1M) : '—'}
                    </div>
                  </div>
                  <div className="bg-slate-950/75 border border-slate-800/80 rounded-lg py-1.5 px-1">
                    <div className="text-[9px] uppercase text-slate-400">Output / 1M</div>
                    <div className="font-mono-num text-xs font-bold text-orange-300">
                      {entry ? formatPricePerM(entry.completionPer1M) : '—'}
                    </div>
                  </div>
                  <div className="bg-slate-950/75 border border-slate-800/80 rounded-lg py-1.5 px-1">
                    <div className="text-[9px] uppercase text-slate-400">Max / Turn</div>
                    <div className="font-mono-num text-xs font-bold text-amber-300">
                      {entry?.worstDecisionUsd != null ? `$${entry.worstDecisionUsd.toFixed(3)}` : '—'}
                    </div>
                  </div>
                  <div className="bg-slate-950/75 border border-slate-800/80 rounded-lg py-1.5 px-1">
                    <div className="text-[9px] uppercase text-slate-400">Context</div>
                    <div className="font-mono-num text-xs font-bold text-purple-300">
                      {entry ? formatTokensShort(entry.contextLength) : '—'}
                    </div>
                  </div>
                  <div className="bg-slate-950/75 border border-slate-800/80 rounded-lg py-1.5 px-1">
                    <div className="text-[9px] uppercase text-slate-400">Params</div>
                    <div className="font-mono-num text-xs font-bold text-slate-200 truncate">
                      {entry ? formatParams(entry.sizeB, entry.activeB) : '—'}
                    </div>
                  </div>
                  <div className="bg-slate-950/75 border border-slate-800/80 rounded-lg py-1.5 px-1">
                    <div className="text-[9px] uppercase text-slate-400">AA Intel / Arena</div>
                    <div className="font-mono-num text-xs font-bold text-emerald-300">
                      {entry?.intelligence != null
                        ? `${entry.intelligence}`
                        : entry?.arenaElo != null
                          ? `${Math.round(entry.arenaElo)}`
                          : '—'}
                    </div>
                  </div>
                </div>

                {/* Stance Bias (for local demo) */}
                <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[11px] mt-auto">
                  <span className="text-slate-400 flex items-center gap-1">
                    <Flame className="w-3.5 h-3.5 text-amber-400" />
                    Demo Stance Bias
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={-2}
                      max={2}
                      step={1}
                      value={slot.aggressionBias}
                      onChange={(e) =>
                        updateSlot(slotIdx, { aggressionBias: Number(e.target.value) })
                      }
                      className="w-24 accent-amber-400"
                    />
                    <span className="font-mono-num text-amber-200 w-16 text-right">
                      {slot.aggressionBias === 0
                        ? 'Natural'
                        : slot.aggressionBias > 0
                          ? `+${slot.aggressionBias} Aggro`
                          : `${slot.aggressionBias} Turtle`}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Ready-to-Run OpenRouter Benchmark Command Builder */}
        <div className="imperial-panel rounded-2xl p-4 space-y-2.5 border-amber-500/35">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-100">
              <Terminal className="w-4 h-4 text-amber-400" />
              <span>Run These 3 Real OpenRouter Models (with Full CoT Capture)</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <label className="flex items-center gap-1 text-slate-300">
                <span>Effort:</span>
                <select
                  value={benchEffort}
                  onChange={(e) => setBenchEffort(e.target.value as 'low' | 'medium' | 'high')}
                  className="bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-amber-200 font-mono-num"
                >
                  <option value="low">low</option>
                  <option value="medium">medium</option>
                  <option value="high">high</option>
                </select>
              </label>
              <label className="flex items-center gap-1 text-slate-300">
                <span>Games:</span>
                <select
                  value={benchGames}
                  onChange={(e) => setBenchGames(Number(e.target.value))}
                  className="bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-amber-200 font-mono-num"
                >
                  {[1, 3, 6, 12].map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1 text-slate-300">
                <span>Cap $:</span>
                <input
                  type="number"
                  min={0.5}
                  step={0.5}
                  value={benchMaxUsd}
                  onChange={(e) => setBenchMaxUsd(Math.max(0.5, Number(e.target.value) || 2))}
                  className="w-14 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-amber-200 font-mono-num text-right"
                />
              </label>
              <label className="flex items-center gap-1 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={benchPrintChains}
                  onChange={(e) => setBenchPrintChains(e.target.checked)}
                  className="accent-amber-400"
                />
                <span>Print CoT</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 bg-slate-950/90 border border-slate-800 rounded-xl px-3 py-2">
            <input
              ref={cmdInputRef}
              type="text"
              readOnly
              value={benchCommand}
              aria-label="CLI benchmark command"
              onClick={(e) => (e.target as HTMLInputElement).select()}
              className="flex-1 min-w-[240px] bg-transparent text-xs font-mono-num text-amber-200 outline-none select-all"
            />
            <button
              onClick={() => void handleCopyCmd()}
              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer transition"
            >
              {copiedCmd === 'copied' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>
                {copiedCmd === 'copied'
                  ? 'Copied!'
                  : copiedCmd === 'select'
                    ? 'Selected — Ctrl+C'
                    : 'Copy Command'}
              </span>
            </button>
          </div>
          <p className="text-[11px] text-slate-400">
            Add <code className="text-slate-200">--dry-run</code> to check live OpenRouter prices without spending credit, or use{' '}
            <code className="text-slate-200">npm run bench -- --by cost,intelligence --differ provider --list</code> to group any OpenRouter characteristics automatically.
          </p>
        </div>
      </div>

      {/* Section 2: Victory Conditions + World Parameters + Capability Matchup */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-5 imperial-panel rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-amber-100 flex items-center gap-2">
              <Trophy className="w-4 h-4 text-amber-400" />
              <span>2. Victory Conditions (Time &amp; Goal Targets)</span>
            </h2>
            <span className="text-[11px] text-amber-300/80">Combine any rules</span>
          </div>

          <div className="space-y-2.5 text-xs">
            <label className="flex items-center justify-between p-3 rounded-xl bg-slate-900/75 border border-slate-800 hover:border-amber-500/35 cursor-pointer">
              <div className="flex items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={config.victory.conquest}
                  onChange={(e) => updateVictory({ conquest: e.target.checked })}
                  className="accent-amber-400 w-4 h-4"
                />
                <div>
                  <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-rose-400" />
                    Conquest (Last Empire Standing)
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Eliminate rival Town Centers and combat forces
                  </div>
                </div>
              </div>
            </label>

            <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800 space-y-2">
              <label className="flex items-center justify-between cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={config.victory.timeLimitEnabled}
                    onChange={(e) => updateVictory({ timeLimitEnabled: e.target.checked })}
                    className="accent-amber-400 w-4 h-4"
                  />
                  <div>
                    <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-sky-400" />
                      Time Limit (Score Victory)
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Highest Composite Score when match clock expires
                    </div>
                  </div>
                </div>
                {config.victory.timeLimitEnabled && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={2}
                      max={90}
                      value={config.victory.timeLimitMinutes}
                      onChange={(e) =>
                        updateVictory({
                          timeLimitMinutes: Math.max(2, Math.min(90, Number(e.target.value) || 10)),
                        })
                      }
                      className="w-16 bg-slate-950 border border-slate-700 rounded px-2 py-1 text-right font-mono-num text-amber-200"
                    />
                    <span className="text-slate-400">min</span>
                  </div>
                )}
              </label>
            </div>

            <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
              <label className="flex items-center justify-between cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={config.victory.scoreTargetEnabled}
                    onChange={(e) => updateVictory({ scoreTargetEnabled: e.target.checked })}
                    className="accent-amber-400 w-4 h-4"
                  />
                  <div>
                    <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                      <Target className="w-3.5 h-3.5 text-amber-400" />
                      Composite Score Target
                    </div>
                    <div className="text-[11px] text-slate-400">
                      First empire to reach score threshold
                    </div>
                  </div>
                </div>
                {config.victory.scoreTargetEnabled && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step={500}
                      min={1500}
                      max={50000}
                      value={config.victory.scoreTarget}
                      onChange={(e) =>
                        updateVictory({
                          scoreTarget: Math.max(1500, Number(e.target.value) || 5000),
                        })
                      }
                      className="w-20 bg-slate-950 border border-slate-700 rounded px-2 py-1 text-right font-mono-num text-amber-200"
                    />
                    <span className="text-slate-400">pts</span>
                  </div>
                )}
              </label>
            </div>

            <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
              <label className="flex items-center justify-between cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={config.victory.wonderEnabled}
                    onChange={(e) => updateVictory({ wonderEnabled: e.target.checked })}
                    className="accent-amber-400 w-4 h-4"
                  />
                  <div>
                    <div className="font-semibold text-slate-100">Imperial Wonder Defense</div>
                    <div className="text-[11px] text-slate-400">
                      Build &amp; defend an Imperial Wonder for countdown
                    </div>
                  </div>
                </div>
                {config.victory.wonderEnabled && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step={15}
                      min={30}
                      max={300}
                      value={config.victory.wonderHoldSeconds}
                      onChange={(e) =>
                        updateVictory({
                          wonderHoldSeconds: Math.max(30, Number(e.target.value) || 120),
                        })
                      }
                      className="w-16 bg-slate-950 border border-slate-700 rounded px-2 py-1 text-right font-mono-num text-amber-200"
                    />
                    <span className="text-slate-400">sec</span>
                  </div>
                )}
              </label>
            </div>

            <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
              <label className="flex items-center justify-between cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={config.victory.relicsEnabled}
                    onChange={(e) => updateVictory({ relicsEnabled: e.target.checked })}
                    className="accent-amber-400 w-4 h-4"
                  />
                  <div>
                    <div className="font-semibold text-slate-100">Sacred Relics (All 5 Relics)</div>
                    <div className="text-[11px] text-slate-400">
                      Capture &amp; garrison all 5 Relics in Monasteries
                    </div>
                  </div>
                </div>
                {config.victory.relicsEnabled && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step={15}
                      min={30}
                      max={240}
                      value={config.victory.relicHoldSeconds}
                      onChange={(e) =>
                        updateVictory({
                          relicHoldSeconds: Math.max(30, Number(e.target.value) || 90),
                        })
                      }
                      className="w-16 bg-slate-950 border border-slate-700 rounded px-2 py-1 text-right font-mono-num text-amber-200"
                    />
                    <span className="text-slate-400">sec</span>
                  </div>
                )}
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="p-2.5 rounded-xl bg-slate-900/75 border border-slate-800 cursor-pointer flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={config.victory.imperialRaceEnabled}
                    onChange={(e) => updateVictory({ imperialRaceEnabled: e.target.checked })}
                    className="accent-amber-400"
                  />
                  <span className="font-semibold text-slate-100">Imperial Race</span>
                </div>
                <span className="text-[10px] text-slate-400">First to Age IV + Castle</span>
              </label>

              <div className="p-2.5 rounded-xl bg-slate-900/75 border border-slate-800 flex flex-col gap-1.5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.victory.resourceTargetEnabled}
                    onChange={(e) => updateVictory({ resourceTargetEnabled: e.target.checked })}
                    className="accent-amber-400"
                  />
                  <span className="font-semibold text-slate-100">Eco Target</span>
                </label>
                {config.victory.resourceTargetEnabled ? (
                  <input
                    type="number"
                    step={1000}
                    min={2000}
                    value={config.victory.resourceTarget}
                    onChange={(e) =>
                      updateVictory({ resourceTarget: Math.max(2000, Number(e.target.value) || 12000) })
                    }
                    className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-0.5 font-mono-num text-[11px] text-amber-200"
                  />
                ) : (
                  <span className="text-[10px] text-slate-400">Total gathered goal</span>
                )}
              </div>

              <div className="p-2.5 rounded-xl bg-slate-900/75 border border-slate-800 flex flex-col gap-1.5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.victory.killsTargetEnabled}
                    onChange={(e) => updateVictory({ killsTargetEnabled: e.target.checked })}
                    className="accent-amber-400"
                  />
                  <span className="font-semibold text-slate-100">Kills Target</span>
                </label>
                {config.victory.killsTargetEnabled ? (
                  <input
                    type="number"
                    step={10}
                    min={15}
                    value={config.victory.killsTarget}
                    onChange={(e) =>
                      updateVictory({ killsTarget: Math.max(15, Number(e.target.value) || 80) })
                    }
                    className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-0.5 font-mono-num text-[11px] text-amber-200"
                  />
                ) : (
                  <span className="text-[10px] text-slate-400">First to X kills</span>
                )}
              </div>
            </div>

            {!anyVictoryEnabled && (
              <div className="text-rose-400 text-xs bg-rose-950/40 border border-rose-500/40 rounded-lg px-3 py-2">
                Enable at least one Time or Goal-based victory condition to launch the match.
              </div>
            )}
          </div>
        </div>

        <div className="xl:col-span-4 imperial-panel rounded-2xl p-5 space-y-4">
          <h2 className="font-display text-base font-semibold text-amber-100 flex items-center gap-2">
            <MapIcon className="w-4 h-4 text-amber-400" />
            <span>3. World &amp; Starting Parameters</span>
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div>
              <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1 font-semibold">
                Competition Title
              </label>
              <input
                type="text"
                value={config.name}
                onChange={(e) => onChange({ ...config, name: e.target.value })}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1 font-semibold">
                Deterministic Seed
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={config.seed}
                  onChange={(e) => onChange({ ...config, seed: e.target.value })}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono-num text-amber-200 focus:outline-none focus:border-amber-400"
                />
                <button
                  onClick={randomizeSeed}
                  title="Randomize Seed"
                  className="px-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg text-amber-300 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="text-xs">
            <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1.5 font-semibold">
              Battlefield Map
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {MAP_OPTIONS.map((m) => (
                <button
                  key={m.id}
                  onClick={() => onChange({ ...config, mapType: m.id })}
                  title={m.desc}
                  className={`px-2.5 py-2 rounded-lg text-left border transition cursor-pointer ${
                    config.mapType === m.id
                      ? 'bg-amber-500/18 border-amber-400/65 text-amber-100'
                      : 'bg-slate-900/75 border-slate-800 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <div className="font-semibold text-[11px]">{m.label}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div>
              <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1 font-semibold">
                Map Size
              </label>
              <select
                value={config.mapSize}
                onChange={(e) => onChange({ ...config, mapSize: e.target.value as MapSize })}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100"
              >
                <option value="compact">Compact (Fast Clash)</option>
                <option value="standard">Standard (Balanced)</option>
                <option value="large">Large (Epic Macro)</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1 font-semibold">
                Resources
              </label>
              <select
                value={config.resourceAbundance}
                onChange={(e) =>
                  onChange({ ...config, resourceAbundance: e.target.value as ResourceAbundance })
                }
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100"
              >
                <option value="scarce">Scarce (Starvation Wars)</option>
                <option value="standard">Standard</option>
                <option value="abundant">Abundant</option>
                <option value="deathmatch">Deathmatch</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1 font-semibold">
                Starting Age
              </label>
              <select
                value={config.startingAge}
                onChange={(e) => onChange({ ...config, startingAge: Number(e.target.value) as AgeId })}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100"
              >
                {([1, 2, 3, 4] as AgeId[]).map((a) => (
                  <option key={a} value={a}>
                    Age {a}: {AGE_NAMES[a]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1 font-semibold">
                Fog of War
              </label>
              <select
                value={config.fogMode}
                onChange={(e) => onChange({ ...config, fogMode: e.target.value as FogMode })}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100"
              >
                <option value="standard">Standard Fog (Scouting Matters)</option>
                <option value="explored">Explored Terrain</option>
                <option value="all_visible">All Visible (Open Intel)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <div className="bg-slate-900/75 border border-slate-800 rounded-lg p-2">
              <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                <span>Start Vils</span>
                <span className="font-mono-num text-amber-300 font-bold">{config.startingVillagers}</span>
              </div>
              <input
                type="range"
                min={3}
                max={15}
                value={config.startingVillagers}
                onChange={(e) => onChange({ ...config, startingVillagers: Number(e.target.value) })}
                className="w-full accent-amber-400"
              />
            </div>
            <div className="bg-slate-900/75 border border-slate-800 rounded-lg p-2">
              <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                <span>Pop Cap</span>
                <span className="font-mono-num text-amber-300 font-bold">{config.popCap}</span>
              </div>
              <input
                type="range"
                min={50}
                max={200}
                step={25}
                value={config.popCap}
                onChange={(e) => onChange({ ...config, popCap: Number(e.target.value) })}
                className="w-full accent-amber-400"
              />
            </div>
            <div className="bg-slate-900/75 border border-slate-800 rounded-lg p-2">
              <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                <span>Start Speed</span>
                <span className="font-mono-num text-amber-300 font-bold">{config.initialSpeed}x</span>
              </div>
              <select
                value={config.initialSpeed}
                onChange={(e) => onChange({ ...config, initialSpeed: Number(e.target.value) })}
                className="w-full bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-[11px] font-mono-num text-slate-100"
              >
                {[1, 2, 4, 8].map((sp) => (
                  <option key={sp} value={sp}>
                    {sp}x
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="pt-1 border-t border-slate-800/80">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold flex items-center gap-1">
                <Coins className="w-3.5 h-3.5 text-amber-400" />
                Starting Stockpiles
              </span>
              <div className="flex gap-1 text-[10px]">
                {[
                  { label: 'Std', bag: { food: 250, wood: 250, gold: 120, stone: 200 } },
                  { label: 'High', bag: { food: 800, wood: 800, gold: 500, stone: 400 } },
                  { label: 'DM', bag: { food: 4000, wood: 4000, gold: 3000, stone: 2000 } },
                ].map((p) => (
                  <button
                    key={p.label}
                    onClick={() => onChange({ ...config, startingResources: { ...p.bag } })}
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-amber-500/20 text-slate-300 hover:text-amber-200 border border-slate-700 cursor-pointer"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs">
              {(
                [
                  { k: 'food', label: 'Food', color: 'text-rose-300' },
                  { k: 'wood', label: 'Wood', color: 'text-lime-300' },
                  { k: 'gold', label: 'Gold', color: 'text-amber-300' },
                  { k: 'stone', label: 'Stone', color: 'text-slate-300' },
                ] as const
              ).map(({ k, label, color }) => (
                <div key={k} className="bg-slate-900/80 border border-slate-800 rounded-lg p-1.5">
                  <div className={`text-[10px] font-semibold ${color} mb-0.5`}>{label}</div>
                  <input
                    type="number"
                    min={0}
                    max={25000}
                    step={50}
                    value={config.startingResources[k]}
                    onChange={(e) => updateStartingRes(k, Number(e.target.value) || 0)}
                    className="w-full bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 font-mono-num text-[11px] text-slate-100"
                  />
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* OpenRouter Matchup Profile Preview */}
        <div className="xl:col-span-3 imperial-panel rounded-2xl p-5 flex flex-col justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-amber-100 flex items-center gap-2 mb-1">
              <Sliders className="w-4 h-4 text-amber-400" />
              <span>OpenRouter Matchup Profile</span>
            </h2>
            <p className="text-[11px] text-slate-400">
              Comparison derived from OpenRouter benchmarks, context length, and pricing.
            </p>
          </div>

          <div className="flex justify-center py-1">
            <RadarChart
              size={225}
              series={config.slots.map((s, i) => ({
                label: `P${i + 1}-${selectedIds[i]}`,
                color: s.teamColor,
                profile: selectedEntries[i]
                  ? previewProfileForOpenRouter(selectedEntries[i]!)
                  : selectedFallbacks[i].rtsProfile,
              }))}
            />
          </div>

          <div className="space-y-2 text-[11px]">
            {config.slots.map((s, i) => {
              const entry = selectedEntries[i];
              const id = selectedIds[i];
              return (
                <div
                  key={i}
                  className="flex items-center justify-between gap-2 bg-slate-900/75 border border-slate-800 rounded-lg px-2.5 py-1.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: s.teamColor }}
                    />
                    <span className="font-semibold text-slate-100 truncate" title={id}>
                      {id.split('/').pop()}
                    </span>
                  </div>
                  <span className="font-mono-num text-[10px] text-slate-400 shrink-0">
                    {entry
                      ? `${formatPricePerM(entry.promptPer1M)}/${formatPricePerM(entry.completionPer1M)} • ${formatTokensShort(entry.contextLength)}`
                      : 'offline'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Build Changelog & Voted Features Manager Modal */}
      {buildModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="imperial-panel rounded-2xl max-w-4xl w-full max-h-[86vh] flex flex-col overflow-hidden border-amber-500/40 shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-amber-100 flex items-center gap-2">
                  <GitBranch className="w-5 h-5 text-amber-400" />
                  Build v1.{buildState.buildVersion - 1} — Model-Voted Features &amp; Release History
                </h3>
                <p className="text-xs text-slate-400">
                  Features approved by 2/3 model votes in local demo matches are implemented here for the next build.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={onResetBuild}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/50 text-xs text-slate-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset to v1.0
                </button>
                <button
                  onClick={() => setBuildModalOpen(false)}
                  className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-amber-300 mb-2.5">
                  Active Model-Invented Features in Build v1.{buildState.buildVersion - 1} ({buildState.activeFeatures.length})
                </div>
                {buildState.activeFeatures.length === 0 ? (
                  <div className="bg-slate-950/75 border border-slate-800 rounded-xl p-4 text-xs text-slate-400">
                    No random features shipped yet. Launch a local demo match and open the <strong className="text-amber-200">Council</strong> tab to vote on new gameplay rules.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {buildState.activeFeatures.map((f) => (
                      <div
                        key={f.id}
                        className="p-3 rounded-xl border bg-emerald-500/10 border-emerald-500/45 flex items-start justify-between gap-2.5"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
                            <span>{f.icon}</span>
                            <span>{f.title}</span>
                          </div>
                          <p className="text-[11px] text-slate-300 leading-snug">{f.summary}</p>
                        </div>
                        <button
                          onClick={() => onRemoveFeature(f.id)}
                          className="px-2 py-1 rounded-lg text-[10px] font-bold shrink-0 border bg-slate-950 text-rose-300 border-rose-500/40 hover:bg-rose-950/60 cursor-pointer"
                        >
                          REMOVE
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2">
                  Build Release History
                </div>
                <div className="space-y-2">
                  {buildState.buildHistory.map((rel) => (
                    <div
                      key={rel.version}
                      className="bg-slate-950/80 border border-slate-800 rounded-xl p-3 text-xs"
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-mono-num font-bold text-amber-200">
                          Build v1.{rel.version - 1}
                        </span>
                        <span className="text-[10px] text-slate-500">{rel.releasedAt}</span>
                      </div>
                      {rel.addedFeatures.length === 0 ? (
                        <div className="text-[11px] text-slate-400">
                          Base Age of Empires OpenRouter Arena release.
                        </div>
                      ) : (
                        <ul className="space-y-1.5 text-[11px] text-slate-300">
                          {rel.addedFeatures.map((af) => (
                            <li key={af.feature.id}>
                              • <strong className="text-emerald-300">{af.feature.icon} {af.feature.title}</strong>{' '}
                              — invented by <span className="text-slate-100">{af.proposedByModelName}</span> (Passed{' '}
                              {af.yesVotes}/{af.totalVotes})
                              <div className="text-[10px] text-slate-400 pl-3">{af.feature.summary}</div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Full Live OpenRouter Multi-Lab Model Catalog Modal */}
      {catalogOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="imperial-panel rounded-2xl max-w-6xl w-full max-h-[90vh] flex flex-col overflow-hidden border-amber-500/40 shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-amber-100 flex items-center gap-2">
                  <Globe className="w-5 h-5 text-amber-400" />
                  OpenRouter Live Model Catalog
                  {catalog && (
                    <span className="text-xs font-mono-num font-normal px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-200">
                      {filteredCatalog.length} shown • {catalog.basePlayableCount} playable / {catalog.totalCount} total • {catalog.labs.length} labs
                    </span>
                  )}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {targetSlotForModal !== null
                    ? `Selecting for Empire Slot ${targetSlotForModal + 1} — click P1 / P2 / P3 on any OpenRouter model to assign it.`
                    : 'Live catalog from openrouter.ai/api/v1/models (no API key required) — assign any 3 models across any labs to P1 / P2 / P3.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {catalog && (
                  <button
                    onClick={() => handleAutoPickTrio('balanced')}
                    className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-xs font-semibold text-amber-100 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Wand2 className="w-3.5 h-3.5 text-amber-300" />
                    Auto-Match 3 Labs
                  </button>
                )}
                <button
                  onClick={() => setCatalogOpen(false)}
                  className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="px-5 py-3 border-b border-slate-800/80 bg-slate-950/50 flex flex-wrap items-center gap-2 text-xs">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder="Search model id, lab, or capability (e.g. deepseek, qwen, claude, 70b)..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
                />
              </div>

              <select
                value={catalogLab}
                onChange={(e) => setCatalogLab(e.target.value)}
                aria-label="Filter by OpenRouter lab"
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100"
              >
                <option value="all">All Labs ({catalog?.labs.length ?? 0})</option>
                {(catalog?.labs ?? []).map((l) => (
                  <option key={l.lab} value={l.lab}>
                    {formatLabTitle(l.lab)} ({l.playable}/{l.total})
                  </option>
                ))}
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                aria-label="Sort OpenRouter models"
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100"
              >
                <option value="intelligence">Sort: AA Intelligence</option>
                <option value="arena">Sort: Design Arena Elo</option>
                <option value="cost">Sort: Lowest Cost</option>
                <option value="context">Sort: Largest Context</option>
                <option value="newest">Sort: Newest</option>
                <option value="name">Sort: Model ID</option>
              </select>

              <button
                onClick={() => setPlayableOnly((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                  playableOnly
                    ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-100'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                Playable Only
              </button>
              <button
                onClick={() => setReasoningOnly((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                  reasoningOnly
                    ? 'bg-sky-500/20 border-sky-400/60 text-sky-100'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                Reasoning
              </button>
              <button
                onClick={() => setOpenWeightOnly((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                  openWeightOnly
                    ? 'bg-amber-500/20 border-amber-400/60 text-amber-100'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                Open-Weight
              </button>
              <button
                onClick={() => setBenchmarkedOnly((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                  benchmarkedOnly
                    ? 'bg-purple-500/20 border-purple-400/60 text-purple-100'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                Benchmarked
              </button>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer ml-auto">
                <input
                  type="checkbox"
                  checked={showVariants}
                  onChange={(e) => setShowVariants(e.target.checked)}
                  className="accent-amber-400"
                />
                <span>Variants (:free/:tee/:batch)</span>
              </label>
            </div>

            <div className="flex-1 overflow-auto p-4">
              {catalogLoading && !catalog ? (
                <p className="py-12 text-center text-sm text-slate-300">
                  Loading live OpenRouter model list…
                </p>
              ) : catalogError && !catalog ? (
                <div className="py-12 text-center space-y-2">
                  <p className="text-sm text-rose-300">{catalogError}</p>
                  <button
                    onClick={() => refreshCatalog(true)}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold cursor-pointer"
                  >
                    Retry OpenRouter Fetch
                  </button>
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-950/95 z-10">
                    <tr className="border-b border-slate-800 text-slate-400 text-[10px] uppercase">
                      <th className="text-left py-2 px-2.5">OpenRouter Model &amp; Lab</th>
                      <th className="text-right py-2 px-2">Params</th>
                      <th className="text-right py-2 px-2">Ctx</th>
                      <th className="text-right py-2 px-2">In / Out $/1M</th>
                      <th className="text-right py-2 px-2">Max/Turn</th>
                      <th className="text-center py-2 px-2">Reasoning</th>
                      <th className="text-right py-2 px-2">AA Intel</th>
                      <th className="text-right py-2 px-2">Arena Elo</th>
                      <th className="text-center py-2 px-2.5">Assign Slot</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono-num">
                    {filteredCatalog.map((m) => (
                      <tr key={m.id} className={`hover:bg-slate-900/70 ${!m.playable ? 'opacity-60' : ''}`}>
                        <td className="py-2 px-2.5 font-sans">
                          <div className="flex items-center gap-2">
                            <ProviderLogo provider={m.brand} size={15} />
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-100 flex flex-wrap items-center gap-1.5">
                                <span>{m.name}</span>
                                {m.openWeight && (
                                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-200 border border-emerald-500/35">
                                    Open
                                  </span>
                                )}
                                {!m.playable && (
                                  <span
                                    title={m.problem ?? 'Not playable'}
                                    className="text-[9px] px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-200 border border-rose-500/35"
                                  >
                                    Not playable
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] font-mono-num text-slate-400">
                                {m.id} • {formatLabTitle(m.lab)}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="text-right py-2 px-2 text-slate-300 whitespace-nowrap">
                          {formatParams(m.sizeB, m.activeB)}
                        </td>
                        <td className="text-right py-2 px-2 text-purple-300 whitespace-nowrap">
                          {formatTokensShort(m.contextLength)}
                        </td>
                        <td className="text-right py-2 px-2 text-slate-200 whitespace-nowrap">
                          {formatPricePerM(m.promptPer1M)} / {formatPricePerM(m.completionPer1M)}
                        </td>
                        <td className="text-right py-2 px-2 text-amber-300 whitespace-nowrap">
                          {m.worstDecisionUsd != null ? `$${m.worstDecisionUsd.toFixed(3)}` : '—'}
                        </td>
                        <td className="text-center py-2 px-2 font-sans text-[10px]">
                          <span
                            className={`px-1.5 py-0.5 rounded border ${
                              m.reasoningMode === 'none'
                                ? 'bg-slate-900 text-slate-500 border-slate-800'
                                : 'bg-sky-500/15 text-sky-200 border-sky-400/40'
                            }`}
                          >
                            {m.reasoningMode}
                          </span>
                        </td>
                        <td className="text-right py-2 px-2 text-emerald-300">
                          {m.intelligence !== null ? m.intelligence : '—'}
                        </td>
                        <td className="text-right py-2 px-2 text-sky-300">
                          {m.arenaElo !== null ? Math.round(m.arenaElo) : '—'}
                        </td>
                        <td className="py-2 px-2.5">
                          <div className="flex items-center justify-center gap-1 font-sans">
                            {([0, 1, 2] as const).map((sIdx) => {
                              const active = selectedIds[sIdx] === m.id;
                              const highlightTarget = targetSlotForModal === sIdx && !active;
                              return (
                                <button
                                  key={sIdx}
                                  onClick={() => assignOpenRouterModel(sIdx, m)}
                                  className={`px-2 py-1 rounded text-[10px] font-bold border cursor-pointer transition ${
                                    active
                                      ? 'text-slate-950 border-white'
                                      : highlightTarget
                                        ? 'bg-amber-500/25 text-amber-100 border-amber-400'
                                        : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-amber-400'
                                  }`}
                                  style={
                                    active
                                      ? { backgroundColor: config.slots[sIdx].teamColorLight }
                                      : undefined
                                  }
                                >
                                  P{sIdx + 1}
                                </button>
                              );
                            })}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
