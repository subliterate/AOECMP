import React, { useState } from 'react';
import {
  Clock,
  Coins,
  Crown,
  Flame,
  GitBranch,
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
  Trophy,
  Vote,
  X,
} from 'lucide-react';
import { CIV_LIST, CIVILIZATIONS } from '../data/civilizations';
import {
  getGroupedModelsByProvider,
  getModelById,
  getModelsByProvider,
  MODEL_CATALOG,
  PROVIDER_META,
  TEAM_PALETTES,
} from '../data/models';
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
  ModelSpec,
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

const PROVIDERS: ModelProvider[] = ['gemini', 'anthropic', 'openai'];

const MAP_OPTIONS: { id: MapType; label: string; desc: string }[] = [
  { id: 'arabia', label: 'Arabia', desc: 'Open plains — aggressive raids & map control' },
  { id: 'gold_rush', label: 'Gold Rush', desc: 'Rich central gold pit — fierce mid-map brawls' },
  { id: 'black_forest', label: 'Black Forest', desc: 'Dense woodland groves — booming & siege pushes' },
  { id: 'river_crossings', label: 'River Crossings', desc: '3-spoke rivers with strategic bridge chokepoints' },
  { id: 'arena', label: 'Arena', desc: 'Tower-fortified starts — fast Castle & Wonder races' },
];

export const SetupConsole: React.FC<SetupConsoleProps> = ({
  config,
  buildState,
  onChange,
  onShipNextBuild,
  onRemoveFeature,
  onResetBuild,
  onLaunch,
}) => {
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [buildModalOpen, setBuildModalOpen] = useState(false);
  const [catalogProvider, setCatalogProvider] = useState<'all' | ModelProvider>('all');
  const [catalogSearch, setCatalogSearch] = useState('');

  const updateSlot = (
    idx: 0 | 1 | 2,
    patch: Partial<CompetitionConfig['slots'][number]>
  ) => {
    const nextSlots = [...config.slots] as CompetitionConfig['slots'];
    nextSlots[idx] = { ...nextSlots[idx], ...patch };
    onChange({ ...config, slots: nextSlots });
  };

  const assignModelToSlot = (slotIdx: 0 | 1 | 2, model: ModelSpec) => {
    updateSlot(slotIdx, { provider: model.provider, modelId: model.id });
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

  const selectedModels = config.slots.map((s) => getModelById(s.modelId));
  const anyVictoryEnabled =
    config.victory.conquest ||
    config.victory.timeLimitEnabled ||
    config.victory.scoreTargetEnabled ||
    config.victory.wonderEnabled ||
    config.victory.relicsEnabled ||
    config.victory.imperialRaceEnabled ||
    config.victory.resourceTargetEnabled ||
    config.victory.killsTargetEnabled;

  const filteredCatalog = MODEL_CATALOG.filter((m) => {
    if (catalogProvider !== 'all' && m.provider !== catalogProvider) return false;
    if (catalogSearch.trim()) {
      const q = catalogSearch.toLowerCase();
      return (
        m.name.toLowerCase().includes(q) ||
        m.apiId.toLowerCase().includes(q) ||
        m.generation.toLowerCase().includes(q) ||
        m.tier.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="max-w-[1480px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Hero Banner */}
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
              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-[10px] tracking-wider text-amber-200">
                {MODEL_CATALOG.length} Frontier Models
              </span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-amber-50 tracking-wide">
              Age of Empires: 3-Model Frontier Benchmark Arena
            </h1>
            <p className="text-sm text-slate-300 max-w-3xl mt-1.5 leading-relaxed">
              Pit any combination of all{' '}
              <span className="text-sky-300 font-medium">
                {getModelsByProvider('gemini').length} Google Gemini
              </span>
              ,{' '}
              <span className="text-orange-300 font-medium">
                {getModelsByProvider('anthropic').length} Anthropic Claude
              </span>
              , and{' '}
              <span className="text-emerald-300 font-medium">
                {getModelsByProvider('openai').length} OpenAI
              </span>{' '}
              models in a full-resolution 2.5D isometric Age of Empires battleground. Models also
              propose new gameplay features to each other and vote on shipping them in the next build.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <button
              onClick={() => setCatalogOpen(true)}
              className="px-4 py-3 rounded-xl text-xs font-semibold bg-slate-900/90 hover:bg-slate-800 border border-amber-500/35 text-amber-200 flex items-center justify-center gap-2 cursor-pointer transition"
            >
              <Layers className="w-4 h-4 text-amber-400" />
              Browse All {MODEL_CATALOG.length} Models
            </button>
            <button
              onClick={onLaunch}
              disabled={!anyVictoryEnabled}
              className="px-6 py-3.5 rounded-xl font-display font-bold text-sm uppercase tracking-wider bg-gradient-to-r from-amber-500 via-yellow-500 to-amber-600 text-slate-950 shadow-lg shadow-amber-500/25 hover:brightness-110 active:scale-[0.99] transition flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed animate-pulse-gold"
            >
              <Play className="w-4 h-4 fill-slate-950" />
              Launch Full-Res Arena
            </button>
          </div>
        </div>

        {/* Quick Competition Presets */}
        <div className="relative mt-5 pt-4 border-t border-slate-700/50">
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-2.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>Quick Competition Presets</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {COMPETITION_PRESETS.map((preset) => {
              const isSelected = config.name === preset.config.name;
              return (
                <button
                  key={preset.id}
                  onClick={() =>
                    onChange({
                      ...structuredClone(preset.config),
                      buildVersion: buildState.buildVersion,
                      activeFeatures: [...buildState.activeFeatures],
                    })
                  }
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
                Stock ruleset — models randomly invent unconstrained features &amp; vote on shipping them into the next build.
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

      {/* Section 1: 3-Model Competitor Selection (All Frontier Lab Models) */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="font-display text-lg font-semibold text-amber-100 flex items-center gap-2">
            <Swords className="w-5 h-5 text-amber-400" />
            <span>1. Select 3 Competing Models (All 36 Frontier Lab Models)</span>
          </h2>
          <span className="text-xs text-slate-400">
            12 Gemini • 12 Anthropic Claude • 12 OpenAI — mix any combination or mirror matchup
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {config.slots.map((slot, idx) => {
            const slotIdx = idx as 0 | 1 | 2;
            const model = selectedModels[idx];
            const groupedModels = getGroupedModelsByProvider(slot.provider);
            const resolvedCiv = slot.civ === 'auto' ? model.preferredCiv : slot.civ;
            const civInfo = CIVILIZATIONS[resolvedCiv];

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
                      <ProviderLogo provider={slot.provider} size={19} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold flex items-center gap-1.5">
                        <span>Empire Slot {idx + 1}</span>
                        <span>•</span>
                        <span className="text-amber-300/80 truncate">{model.generation}</span>
                      </div>
                      <div className="text-sm font-bold text-slate-100 flex items-center gap-1.5 truncate">
                        <span className="truncate">{model.name}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 border border-slate-700 font-medium shrink-0">
                          {model.tier}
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

                <div className="grid grid-cols-3 gap-1.5">
                  {PROVIDERS.map((prov) => {
                    const active = slot.provider === prov;
                    const meta = PROVIDER_META[prov];
                    const count = getModelsByProvider(prov).length;
                    return (
                      <button
                        key={prov}
                        onClick={() => {
                          const firstModel = getModelsByProvider(prov)[0];
                          updateSlot(slotIdx, {
                            provider: prov,
                            modelId: firstModel.id,
                          });
                        }}
                        className={`py-2 px-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 border transition cursor-pointer ${
                          active
                            ? 'text-white shadow-sm'
                            : 'bg-slate-900/70 text-slate-400 border-slate-700/60 hover:text-slate-200 hover:border-slate-600'
                        }`}
                        style={
                          active
                            ? {
                                backgroundColor: meta.bgSoft,
                                borderColor: meta.borderSoft,
                              }
                            : undefined
                        }
                      >
                        <ProviderLogo provider={prov} size={13} />
                        <span>{meta.shortLabel}</span>
                        <span className="text-[9px] opacity-70">({count})</span>
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1 font-semibold">
                      Model ({getModelsByProvider(slot.provider).length} Available)
                    </label>
                    <select
                      value={slot.modelId}
                      onChange={(e) => updateSlot(slotIdx, { modelId: e.target.value })}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
                    >
                      {groupedModels.map((grp) => (
                        <optgroup key={grp.generation} label={`── ${grp.generation} ──`}>
                          {grp.models.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.shortName} [{m.tier}]
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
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
                        Auto ({CIVILIZATIONS[model.preferredCiv].name})
                      </option>
                      {CIV_LIST.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.emblem} {c.name} — {c.specialty}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="bg-slate-900/75 border border-slate-800 rounded-lg px-3 py-2 text-[11px] space-y-1">
                  <div className="flex items-center justify-between text-amber-200 font-medium gap-1">
                    <span className="truncate">
                      {civInfo.emblem} {civInfo.name}: {civInfo.specialty}
                    </span>
                    <span className="font-mono-num text-[10px] text-slate-500 shrink-0">
                      {model.apiId}
                    </span>
                  </div>
                  <p className="text-slate-400 leading-snug">
                    {model.tagline} — {civInfo.bonuses[0]}
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-1.5 text-center">
                  <div className="bg-slate-950/75 border border-slate-800/80 rounded-lg py-1.5 px-1">
                    <div className="text-[9px] uppercase text-slate-400">GPQA / Math</div>
                    <div className="font-mono-num text-xs font-bold text-sky-300">
                      {model.benchmarks.gpqaDiamond}%
                    </div>
                  </div>
                  <div className="bg-slate-950/75 border border-slate-800/80 rounded-lg py-1.5 px-1">
                    <div className="text-[9px] uppercase text-slate-400">SWE-Bench</div>
                    <div className="font-mono-num text-xs font-bold text-orange-300">
                      {model.benchmarks.sweBench}%
                    </div>
                  </div>
                  <div className="bg-slate-950/75 border border-slate-800/80 rounded-lg py-1.5 px-1">
                    <div className="text-[9px] uppercase text-slate-400">ARC-AGI-2</div>
                    <div className="font-mono-num text-xs font-bold text-emerald-300">
                      {model.benchmarks.arcAgi}%
                    </div>
                  </div>
                  <div className="bg-slate-950/75 border border-slate-800/80 rounded-lg py-1.5 px-1">
                    <div className="text-[9px] uppercase text-slate-400">Context</div>
                    <div className="font-mono-num text-xs font-bold text-purple-300">
                      {model.benchmarks.contextWindowK >= 1000
                        ? `${(model.benchmarks.contextWindowK / 1000).toFixed(model.benchmarks.contextWindowK % 1000 === 0 ? 0 : 1)}M`
                        : `${model.benchmarks.contextWindowK}K`}
                    </div>
                  </div>
                  <div className="bg-slate-950/75 border border-slate-800/80 rounded-lg py-1.5 px-1">
                    <div className="text-[9px] uppercase text-slate-400">Latency / TPS</div>
                    <div className="font-mono-num text-xs font-bold text-amber-300">
                      {model.benchmarks.decisionLatencyMs}ms
                    </div>
                  </div>
                  <div className="bg-slate-950/75 border border-slate-800/80 rounded-lg py-1.5 px-1">
                    <div className="text-[9px] uppercase text-slate-400">Base eAPM</div>
                    <div className="font-mono-num text-xs font-bold text-rose-300">
                      {model.rtsProfile.baseEapm}
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {[
                    { label: 'Macro IQ', val: model.rtsProfile.macroIQ, color: '#38bdf8' },
                    { label: 'Eco Discipline', val: model.rtsProfile.ecoDiscipline, color: '#fb923c' },
                    { label: 'Micro Speed', val: model.rtsProfile.microSpeed, color: '#f43f5e' },
                    { label: 'Counter-Play', val: model.rtsProfile.tacticalAdapt, color: '#10b981' },
                    { label: 'Map Vision', val: model.rtsProfile.mapVision, color: '#a855f7' },
                  ].map((stat) => (
                    <div key={stat.label} className="flex items-center gap-2 text-[11px]">
                      <span className="w-24 text-slate-400">{stat.label}</span>
                      <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{ width: `${stat.val}%`, backgroundColor: stat.color }}
                        />
                      </div>
                      <span className="font-mono-num w-6 text-right text-slate-200 font-semibold">
                        {stat.val}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-400 flex items-center gap-1">
                    <Flame className="w-3.5 h-3.5 text-amber-400" />
                    Stance Bias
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

        <div className="xl:col-span-3 imperial-panel rounded-2xl p-5 flex flex-col justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-amber-100 flex items-center gap-2 mb-1">
              <Sliders className="w-4 h-4 text-amber-400" />
              <span>Capability Matchup</span>
            </h2>
            <p className="text-[11px] text-slate-400">
              Live comparison of derived RTS traits from real model benchmarks.
            </p>
          </div>

          <div className="flex justify-center py-1">
            <RadarChart
              size={225}
              series={config.slots.map((s, i) => ({
                label: `P${i + 1}-${selectedModels[i].id}`,
                color: s.teamColor,
                profile: selectedModels[i].rtsProfile,
              }))}
            />
          </div>

          <div className="space-y-2 text-[11px]">
            {config.slots.map((s, i) => {
              const m = selectedModels[i];
              return (
                <div
                  key={i}
                  className="flex items-center justify-between bg-slate-900/75 border border-slate-800 rounded-lg px-2.5 py-1.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: s.teamColor }}
                    />
                    <span className="font-semibold text-slate-100 truncate">{m.shortName}</span>
                  </div>
                  <span className="font-mono-num text-[10px] text-slate-400 shrink-0">
                    {m.benchmarks.decisionLatencyMs}ms • ${m.benchmarks.costPer1MTokens}/1M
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
                  Features approved by 2/3 model votes are implemented here for the next build. Inspect past votes or toggle features manually.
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
                    No random features shipped yet. Launch a match and open the <strong className="text-amber-200">Council</strong> tab (or let models pitch automatically) — features are generated randomly with no preconceived catalog!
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
                          Base Age of Empires Frontier Arena release.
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

      {/* Full 36-Model Frontier Lab Catalog Modal */}
      {catalogOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="imperial-panel rounded-2xl max-w-6xl w-full max-h-[88vh] flex flex-col overflow-hidden border-amber-500/40 shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-amber-100 flex items-center gap-2">
                  <Layers className="w-5 h-5 text-amber-400" />
                  Complete Frontier Labs Model Roster ({MODEL_CATALOG.length} Models)
                </h3>
                <p className="text-xs text-slate-400">
                  Compare benchmarks across Google Gemini, Anthropic Claude, and OpenAI — click P1 / P2 / P3 to assign directly to a competition slot.
                </p>
              </div>
              <button
                onClick={() => setCatalogOpen(false)}
                className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-slate-800/80 bg-slate-950/50 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(['all', 'gemini', 'anthropic', 'openai'] as const).map((prov) => {
                  const active = catalogProvider === prov;
                  const count = prov === 'all' ? MODEL_CATALOG.length : getModelsByProvider(prov).length;
                  return (
                    <button
                      key={prov}
                      onClick={() => setCatalogProvider(prov)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 border cursor-pointer transition ${
                        active
                          ? 'bg-amber-500/20 border-amber-400/60 text-amber-100'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {prov !== 'all' && <ProviderLogo provider={prov} size={13} />}
                      <span>
                        {prov === 'all' ? 'All Labs' : PROVIDER_META[prov].label} ({count})
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="relative min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder="Search model, tier, generation..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            <div className="flex-1 overflow-auto p-4">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-950/95 z-10">
                  <tr className="border-b border-slate-800 text-slate-400 text-[10px] uppercase">
                    <th className="text-left py-2 px-2.5">Model &amp; Generation</th>
                    <th className="text-right py-2 px-2">GPQA</th>
                    <th className="text-right py-2 px-2">SWE</th>
                    <th className="text-right py-2 px-2">ARC-2</th>
                    <th className="text-right py-2 px-2">Ctx</th>
                    <th className="text-right py-2 px-2">TTFT</th>
                    <th className="text-right py-2 px-2">TPS</th>
                    <th className="text-right py-2 px-2">$/1M</th>
                    <th className="text-right py-2 px-2">eAPM</th>
                    <th className="text-center py-2 px-2.5">Assign Slot</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono-num">
                  {filteredCatalog.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-900/70">
                      <td className="py-2 px-2.5 font-sans">
                        <div className="flex items-center gap-2">
                          <ProviderLogo provider={m.provider} size={15} />
                          <div>
                            <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                              <span>{m.name}</span>
                              <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800 text-amber-300 border border-slate-700">
                                {m.tier}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {m.generation} • {m.rtsProfile.signatureStyle}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="text-right py-2 px-2 text-sky-300">{m.benchmarks.gpqaDiamond}%</td>
                      <td className="text-right py-2 px-2 text-orange-300">{m.benchmarks.sweBench}%</td>
                      <td className="text-right py-2 px-2 text-emerald-300">{m.benchmarks.arcAgi}%</td>
                      <td className="text-right py-2 px-2 text-purple-300">
                        {m.benchmarks.contextWindowK >= 1000
                          ? `${(m.benchmarks.contextWindowK / 1000).toFixed(m.benchmarks.contextWindowK % 1000 === 0 ? 0 : 1)}M`
                          : `${m.benchmarks.contextWindowK}K`}
                      </td>
                      <td className="text-right py-2 px-2 text-amber-300">{m.benchmarks.decisionLatencyMs}ms</td>
                      <td className="text-right py-2 px-2 text-slate-200">{m.benchmarks.outputTps}</td>
                      <td className="text-right py-2 px-2 text-slate-300">${m.benchmarks.costPer1MTokens}</td>
                      <td className="text-right py-2 px-2 text-rose-300">{m.rtsProfile.baseEapm}</td>
                      <td className="py-2 px-2.5">
                        <div className="flex items-center justify-center gap-1 font-sans">
                          {([0, 1, 2] as const).map((sIdx) => {
                            const active = config.slots[sIdx].modelId === m.id;
                            return (
                              <button
                                key={sIdx}
                                onClick={() => assignModelToSlot(sIdx, m)}
                                className={`px-2 py-1 rounded text-[10px] font-bold border cursor-pointer transition ${
                                  active
                                    ? 'text-slate-950 border-white'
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
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
