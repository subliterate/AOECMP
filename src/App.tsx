import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Clock,
  Crown,
  Download,
  GitBranch,
  GitCommitHorizontal,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  Shield,
  SkipForward,
  Skull,
  Sliders,
  Sparkles,
  Swords,
  Target,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  Vote,
  X,
} from 'lucide-react';
import { Replay, SavedMatch } from './bench/replay';
import { soundEngine } from './audio/soundEngine';
import { BattlefieldCanvas } from './components/BattlefieldCanvas';
import { HomeStatsReport } from './components/HomeStatsReport';
import { ProviderLogo } from './components/ProviderLogo';
import { SavedMatches } from './components/SavedMatches';
import { SetupConsole } from './components/SetupConsole';
import { DockTab, formatClock, TelemetryDock } from './components/TelemetryDock';
import { VictoryModal } from './components/VictoryModal';
import { CIVILIZATIONS } from './data/civilizations';
import { COMPETITION_PRESETS, createDefaultConfig } from './data/presets';
import { AGE_NAMES, AGE_ROMAN, getResourceBagTotal, UNIT_DEFS } from './engine/constants';
import {
  createCouncilProposal,
  createInitialBuildState,
  loadBuildState,
  recordResolvedProposal,
  resolveProposalImmediately,
  saveBuildState,
  shipNextBuild,
} from './engine/council';
import { createWorld } from './engine/mapGen';
import { SimClock } from './engine/simClock';
import { SIM_DT, stepSimulation } from './engine/simulation';
import {
  CompetitionConfig,
  PersistentBuildState,
  PlayerState,
  WorldState,
} from './engine/types';

// Loaded on demand, so the start page stays light
const AnalysisPage = lazy(() => import('./components/analysis/AnalysisPage'));
const ChainsPage = lazy(() => import('./components/ChainsPage'));

function parseHashRoute(): { view: 'setup' | 'analysis' | 'chains'; chainsFile: string | null } {
  const hash = window.location.hash;
  if (hash === '#analysis') return { view: 'analysis', chainsFile: null };
  if (hash === '#chains' || hash.startsWith('#chains/')) {
    const raw = hash.slice('#chains/'.length);
    return { view: 'chains', chainsFile: raw ? decodeURIComponent(raw) : null };
  }
  return { view: 'setup', chainsFile: null };
}

const SPEED_OPTIONS = [0.5, 1, 2, 4, 8, 16];

const STANCE_BADGE: Record<string, string> = {
  ECO_BOOM: 'text-emerald-300',
  EARLY_RUSH: 'text-rose-300',
  TECH_RACE: 'text-sky-300',
  COUNTER_DEFEND: 'text-amber-300',
  MAP_CONTROL: 'text-indigo-300',
  SIEGE_PUSH: 'text-orange-300',
  RELIC_HUNT: 'text-yellow-300',
  WONDER_DEFENSE: 'text-purple-300',
};

export const App: React.FC = () => {
  const initialRoute = parseHashRoute();
  const [view, setView] = useState<'setup' | 'arena' | 'analysis' | 'chains'>(initialRoute.view);
  const [savedMatchesVersion, setSavedMatchesVersion] = useState(0);
  const [chainsTarget, setChainsTarget] = useState<{
    match: SavedMatch | null;
    file: string | null;
    fromReplay: boolean;
  }>({ match: null, file: initialRoute.chainsFile, fromReplay: false });
  const [buildState, setBuildState] = useState<PersistentBuildState>(() => loadBuildState());
  const [config, setConfig] = useState<CompetitionConfig>(() => {
    const b = loadBuildState();
    const base = structuredClone(COMPETITION_PRESETS[0]?.config ?? createDefaultConfig());
    return {
      ...base,
      buildVersion: b.buildVersion,
      activeFeatures: [...b.activeFeatures],
    };
  });

  const worldRef = useRef<WorldState>(createWorld(config));
  const [simClock] = useState(() => new SimClock());
  const arenaRootRef = useRef<HTMLDivElement>(null);
  const [, setUiTick] = useState(0);
  const [running, setRunning] = useState(false);
  /** Set while watching a saved match instead of playing a new one */
  const [replay, setReplay] = useState<Replay | null>(null);
  /** Tick the viewer asked to jump to, until the replay has got there */
  const [seekTick, setSeekTick] = useState<number | null>(null);
  const [speed, setSpeed] = useState(2);
  const [fogPerspective, setFogPerspective] = useState<'god' | 0 | 1 | 2>('god');
  const [autoDirector, setAutoDirector] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerWide, setDrawerWide] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DockTab>('charts');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showVictoryModal, setShowVictoryModal] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{
    x: number;
    y: number;
    zoom?: number;
    seq: number;
  } | null>(null);
  const lastEventIdRef = useRef(0);
  const syncedProposalIdsRef = useRef<Set<string>>(new Set());

  const startCompetition = useCallback(
    (cfg: CompetitionConfig, overrideBuild?: PersistentBuildState) => {
      const b = overrideBuild ?? buildState;
      const syncedCfg: CompetitionConfig = {
        ...cfg,
        buildVersion: b.buildVersion,
        activeFeatures: [...b.activeFeatures],
      };
      setConfig(syncedCfg);
      setReplay(null);
      setSeekTick(null);
      setDrawerWide(false);
      setDrawerTab((prev) => (prev === 'chains' ? 'charts' : prev));
      const fresh = createWorld(syncedCfg);
      worldRef.current = fresh;
      simClock.reset();
      lastEventIdRef.current = fresh.nextEventId;
      syncedProposalIdsRef.current = new Set();
      setSpeed(syncedCfg.initialSpeed);
      setFogPerspective('god');
      setShowVictoryModal(false);
      setRunning(true);
      setView('arena');
      setUiTick((t) => t + 1);
    },
    [buildState, simClock]
  );

  const startReplay = useCallback(
    (next: Replay) => {
      const fresh = next.start();
      worldRef.current = fresh;
      simClock.reset();
      lastEventIdRef.current = fresh.nextEventId;
      setReplay(next);
      setSeekTick(null);
      setFogPerspective('god');
      setShowVictoryModal(false);
      setRunning(true);
      setView('arena');
    },
    [simClock]
  );

  const handleWatch = (match: SavedMatch, initialSeekTick?: number) => {
    startReplay(new Replay(match)); // Throws on a damaged file, before anything else changes
    // A history entry of its own, so the browser's Back button returns to the analysis or chains page
    if (window.location.hash === '#analysis' || window.location.hash.startsWith('#chains')) {
      window.history.pushState(null, '', window.location.pathname);
    }
    setSpeed(2);
    setDrawerTab('chains');
    setDrawerWide(true);
    setDrawerOpen(true);
    if (initialSeekTick !== undefined && initialSeekTick > 0) {
      setRunning(false);
      setSeekTick(initialSeekTick);
    }
  };

  const handleOpenChainsFile = (file: string) => {
    setRunning(false);
    setChainsTarget({ match: null, file, fromReplay: false });
    window.history.pushState(null, '', `#chains/${encodeURIComponent(file)}`);
    setView('chains');
    window.scrollTo(0, 0);
  };

  const handleOpenChainsFromReplay = () => {
    if (!replay) return;
    setRunning(false);
    setChainsTarget({
      match: replay.match as SavedMatch,
      file: null,
      fromReplay: true,
    });
    window.history.pushState(null, '', '#chains');
    setView('chains');
    window.scrollTo(0, 0);
  };

  // Analysis and full-page CoT Chains have their own hash routes, so Back/Forward and bookmarks work
  useEffect(() => {
    const onNavigate = () => {
      setRunning(false);
      const route = parseHashRoute();
      if (route.view === 'chains') {
        setChainsTarget({ match: null, file: route.chainsFile, fromReplay: false });
      }
      setView(route.view);
      window.scrollTo(0, 0);
    };
    window.addEventListener('popstate', onNavigate);
    window.addEventListener('hashchange', onNavigate);
    return () => {
      window.removeEventListener('popstate', onNavigate);
      window.removeEventListener('hashchange', onNavigate);
    };
  }, []);

  const handleSeek = (tick: number) => {
    setShowVictoryModal(false);
    // The slider moves in whole seconds, so its last stop may fall just short of the final tick
    const end = replay?.match.ticks ?? tick;
    setSeekTick(end - tick < Math.round(1 / SIM_DT) ? end : tick);
  };

  const handlePlayPause = useCallback(() => {
    const w = worldRef.current;
    if (replay?.finished(w)) startReplay(replay);
    else if (!w.victory) setRunning((r) => !r);
  }, [replay, startReplay]);

  // Jump within a replay by computing up to the chosen tick, in slices so the page stays responsive
  useEffect(() => {
    if (!replay || seekTick === null) return;
    // Rewinding starts over on a new world, shown only once it is ready
    const w = worldRef.current.tickCount > seekTick ? replay.start() : worldRef.current;
    let rafId = 0;
    const slice = () => {
      const until = performance.now() + 30;
      while (w.tickCount < seekTick && !replay.finished(w) && performance.now() < until) replay.step(w);
      if (w.tickCount < seekTick && !replay.finished(w)) {
        rafId = requestAnimationFrame(slice);
        return;
      }
      worldRef.current = w;
      simClock.reset();
      lastEventIdRef.current = w.nextEventId - 1;
      setSeekTick(null);
      if (replay.finished(w)) {
        setRunning(false);
        if (w.victory) setShowVictoryModal(true);
      }
    };
    rafId = requestAnimationFrame(slice);
    return () => cancelAnimationFrame(rafId);
  }, [replay, seekTick, simClock]);

  const handleLaunch = () => startCompetition(config);
  const handleRematchSameSeed = () => startCompetition(config);
  const handleRematchNewSeed = () => {
    const nextCfg: CompetitionConfig = {
      ...config,
      seed: `AOE-${Math.floor(1000 + Math.random() * 8999)}`,
    };
    startCompetition(nextCfg);
  };

  const syncResolvedProposalsToBuild = useCallback((world: WorldState) => {
    const newlyResolved = world.councilProposals.filter(
      (p) => p.status !== 'deliberating' && !syncedProposalIdsRef.current.has(p.id)
    );
    if (newlyResolved.length === 0) return;
    setBuildState((prev) => {
      let curr = prev;
      for (const prop of newlyResolved) {
        syncedProposalIdsRef.current.add(prop.id);
        curr = recordResolvedProposal(curr, prop);
      }
      return curr;
    });
  }, []);

  const handleTriggerProposal = useCallback(
    (playerId: 0 | 1 | 2) => {
      const created = createCouncilProposal(worldRef.current, playerId);
      if (created && (!running || worldRef.current.victory)) {
        resolveProposalImmediately(worldRef.current, created.id);
        syncResolvedProposalsToBuild(worldRef.current);
      }
      setUiTick((t) => t + 1);
    },
    [running, syncResolvedProposalsToBuild]
  );

  const handleResolveProposalNow = useCallback(
    (proposalId: string) => {
      resolveProposalImmediately(worldRef.current, proposalId);
      syncResolvedProposalsToBuild(worldRef.current);
      setUiTick((t) => t + 1);
    },
    [syncResolvedProposalsToBuild]
  );

  const handleShipNextBuild = useCallback(
    (relaunch = false) => {
      const nextBuild = shipNextBuild(buildState);
      setBuildState(nextBuild);
      const nextCfg: CompetitionConfig = {
        ...config,
        buildVersion: nextBuild.buildVersion,
        activeFeatures: [...nextBuild.activeFeatures],
        seed: relaunch ? `BUILD-V1-${nextBuild.buildVersion - 1}-${Math.floor(100 + Math.random() * 899)}` : config.seed,
      };
      setConfig(nextCfg);
      if (relaunch) {
        startCompetition(nextCfg, nextBuild);
      }
    },
    [buildState, config, startCompetition]
  );

  const handleRemoveFeatureManual = useCallback((featureId: string) => {
    setBuildState((prev) => {
      const nextFeatures = prev.activeFeatures.filter((f) => f.id !== featureId);
      const next: PersistentBuildState = { ...prev, activeFeatures: nextFeatures };
      saveBuildState(next);
      return next;
    });
  }, []);

  const handleResetBuild = useCallback(() => {
    const fresh = createInitialBuildState();
    saveBuildState(fresh);
    setBuildState(fresh);
    setConfig((c) => ({ ...c, buildVersion: 1, activeFeatures: [] }));
  }, []);

  const handleToggleSound = () => {
    const next = !soundEnabled;
    soundEngine.enabled = next;
    setSoundEnabled(next);
  };

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await (arenaRootRef.current ?? document.documentElement).requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Headless or restricted environment
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleStep = () => {
    setRunning(false);
    simClock.reset();
    const ticksPerSecond = Math.round(1 / SIM_DT);
    for (let i = 0; i < ticksPerSecond; i++) {
      if (worldRef.current.victory || replay?.finished(worldRef.current)) break;
      if (replay) replay.step(worldRef.current);
      else stepSimulation(worldRef.current);
    }
    if (worldRef.current.victory) setShowVictoryModal(true);
    setUiTick((t) => t + 1);
  };

  const handleJumpToCoords = useCallback((x: number, y: number, zoom?: number) => {
    setAutoDirector(false);
    setFocusRequest((prev) => ({ x, y, zoom, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const handleFocusPlayer = useCallback(
    (p: PlayerState) => {
      handleJumpToCoords(p.baseCenter.x, p.baseCenter.y, 1.25);
    },
    [handleJumpToCoords]
  );

  // Authentic RTS Arena Keyboard Shortcuts (Space, 1/2/3, 0, T, F)
  useEffect(() => {
    if (view !== 'arena') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const key = e.key.toLowerCase();
      const w = worldRef.current;
      if (key === ' ') {
        e.preventDefault();
        handlePlayPause();
      } else if (key === '1') {
        handleFocusPlayer(w.players[0]);
      } else if (key === '2') {
        handleFocusPlayer(w.players[1]);
      } else if (key === '3') {
        handleFocusPlayer(w.players[2]);
      } else if (key === '0') {
        handleJumpToCoords(w.width * 0.5, w.height * 0.5, 0.95);
      } else if (key === 't') {
        setDrawerOpen((o) => !o);
      } else if (key === 'c' && replay) {
        setDrawerTab('chains');
        setDrawerOpen((o) => (drawerTab === 'chains' ? !o : true));
      } else if (key === 'f') {
        void handleToggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view, replay, drawerTab, handlePlayPause, handleFocusPlayer, handleJumpToCoords, handleToggleFullscreen]);

  const handleExportJson = () => {
    const w = worldRef.current;
    const payload = {
      exportedAt: new Date().toISOString(),
      competition: w.config,
      simDt: SIM_DT,
      orderLog: w.orderLog,
      durationSec: Number(w.timeSec.toFixed(1)),
      victory: w.victory,
      standings: w.players.map((p) => ({
        slot: p.id + 1,
        provider: p.model.provider,
        model: p.model.name,
        apiId: p.model.apiId,
        civilization: p.resolvedCiv,
        age: p.age,
        alive: p.alive,
        score: p.score,
        scoreBreakdown: p.scoreBreakdown,
        relicsHeld: p.relicsHeld,
        benchmarks: p.model.benchmarks,
        rtsProfile: p.model.rtsProfile,
        telemetry: p.telemetry,
      })),
      timeline: w.timeline,
      events: w.events,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aoecmp-${w.config.seed.toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Core Simulation Heartbeat Loop
  useEffect(() => {
    if (view !== 'arena' || !running || seekTick !== null) return;
    let lastTs = performance.now();
    let uiAccum = 0;
    let rafId = 0;

    const loop = (now: number) => {
      const realDt = Math.min(0.08, (now - lastTs) / 1000);
      lastTs = now;
      const world = worldRef.current;

      if (!world.victory) {
        simClock.advance(world, realDt * speed, replay?.step, replay?.match.ticks);

        if (world.events.length > 0) {
          for (const ev of world.events) {
            if (ev.id <= lastEventIdRef.current) continue;
            if (ev.kind === 'age_up') soundEngine.playAgeUp();
            else if (ev.kind === 'relic') soundEngine.playRelicCapture();
            else if (ev.kind === 'wonder') soundEngine.playWonderHorn();
          }
          lastEventIdRef.current = world.events[world.events.length - 1].id;
        }

        const finalVictory = worldRef.current.victory;
        if (replay) {
          // Nothing said in a replay may change the build, so council proposals are not synced
          if (replay.finished(world)) {
            if (finalVictory) soundEngine.playVictory();
            setRunning(false);
            setShowVictoryModal(Boolean(finalVictory));
            setUiTick((t) => t + 1);
          }
        } else if (finalVictory) {
          // Ensure any deliberating proposals finish & convene a Post-Match Proposal if none yet!
          for (const prop of world.councilProposals) {
            if (prop.status === 'deliberating') {
              resolveProposalImmediately(world, prop.id);
            }
          }
          if (world.councilProposals.length === 0) {
            const p = createCouncilProposal(world, finalVictory.winnerId);
            if (p) resolveProposalImmediately(world, p.id);
          }
          syncResolvedProposalsToBuild(world);
          soundEngine.playVictory();
          setRunning(false);
          setShowVictoryModal(true);
          setUiTick((t) => t + 1);
        } else {
          syncResolvedProposalsToBuild(world);
        }
      }

      uiAccum += realDt;
      if (uiAccum >= 0.16) {
        uiAccum = 0;
        setUiTick((t) => t + 1);
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [view, running, speed, replay, seekTick, simClock, syncResolvedProposalsToBuild]);

  if (view === 'analysis') {
    return (
      <Suspense fallback={<p className="py-20 text-center text-sm text-slate-300">Loading the analysis</p>}>
        <AnalysisPage onWatch={handleWatch} />
      </Suspense>
    );
  }

  if (view === 'chains') {
    return (
      <Suspense fallback={<p className="py-20 text-center text-sm text-slate-300">Loading Chain-of-Thought reader</p>}>
        <ChainsPage
          initialMatch={chainsTarget.match}
          initialFile={chainsTarget.file}
          onReturnToReplay={
            chainsTarget.fromReplay && replay
              ? () => {
                  window.history.pushState(null, '', window.location.pathname);
                  setView('arena');
                }
              : undefined
          }
          onWatch={handleWatch}
        />
      </Suspense>
    );
  }

  if (view === 'setup') {
    return (
      <div className="min-h-screen pb-10">
        <SavedMatches
          onWatch={handleWatch}
          onReadChains={handleOpenChainsFile}
          onChanged={() => setSavedMatchesVersion((v) => v + 1)}
        />
        <HomeStatsReport refreshKey={savedMatchesVersion} />
        <SetupConsole
          config={config}
          buildState={buildState}
          onChange={setConfig}
          onShipNextBuild={() => handleShipNextBuild(false)}
          onRemoveFeature={handleRemoveFeatureManual}
          onResetBuild={handleResetBuild}
          onLaunch={handleLaunch}
        />
      </div>
    );
  }

  const world = worldRef.current;
  const v = world.config.victory;
  const aliveCount = world.players.filter((p) => p.alive).length;
  const topScore = Math.max(...world.players.map((p) => p.score));
  const topKills = Math.max(...world.players.map((p) => p.telemetry.unitsKilled));
  const topGathered = Math.max(
    ...world.players.map((p) => Math.round(getResourceBagTotal(p.telemetry.totalGathered)))
  );
  const activeWonderPlayer = world.players.find((p) => p.wonderHoldTimer > 0);
  const activeRelicPlayer = world.players.find((p) => p.relicHoldTimer > 0);
  const timeRemainingSec = v.timeLimitEnabled
    ? Math.max(0, v.timeLimitMinutes * 60 - world.timeSec)
    : null;

  const rankedPlayers = [...world.players].sort((a, b) => {
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    return b.score - a.score;
  });

  // Latest major milestone toast (Age Up, Relic, Wonder, Elimination, Combat)
  const latestBanner = [...world.events]
    .reverse()
    .find(
      (ev) =>
        ev.kind !== 'ai_thought' &&
        ev.kind !== 'tech' &&
        world.timeSec - ev.timeSec < 7
    );

  return (
    <div
      ref={arenaRootRef}
      className="fixed inset-0 w-screen h-screen overflow-hidden flex flex-col bg-[#05070b] text-slate-100"
    >
      {/* Slim Authentic Age of Empires II Top Medieval Broadcast Bar */}
      <header className="h-12 shrink-0 border-b border-amber-500/30 bg-gradient-to-b from-[#171c28]/95 to-[#0c1018]/95 backdrop-blur-md px-3 flex items-center justify-between gap-2 z-30 shadow-xl">
        {/* Left: Brand, Match Name & Clock */}
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={() => {
              setRunning(false);
              setView('setup');
            }}
            className="flex items-center gap-1.5 text-amber-300 hover:text-amber-200 transition cursor-pointer shrink-0"
            title="Back to Setup Console"
          >
            <Crown className="w-4 h-4" />
            <span className="font-display font-bold text-xs tracking-wider hidden sm:inline">
              AOECMP
            </span>
          </button>

          <div className="h-4 w-px bg-slate-700/80 hidden sm:block" />

          <div className="bg-slate-900/90 border border-amber-500/40 rounded-md px-2 py-0.5 flex items-center gap-1.5 font-mono-num text-xs text-amber-200 shrink-0">
            <Clock className="w-3.5 h-3.5 text-amber-400" />
            <span className="font-bold">{formatClock(world.timeSec)}</span>
            {timeRemainingSec !== null && (
              <span className="text-[10px] text-slate-400">(-{formatClock(timeRemainingSec)})</span>
            )}
          </div>

          <span className="text-xs font-semibold text-slate-200 truncate hidden lg:inline max-w-[230px]">
            {world.config.name}
          </span>
        </div>

        {/* Center: Active Victory Targets Live Pills */}
        <div className="hidden md:flex items-center gap-1.5 text-[11px] font-mono-num">
          {v.conquest && (
            <span className="px-2 py-0.5 rounded bg-slate-900/90 border border-slate-700/80 text-slate-200 flex items-center gap-1">
              <Shield className="w-3 h-3 text-rose-400" />
              {aliveCount}/3 Alive
            </span>
          )}
          {v.scoreTargetEnabled && (
            <span className="px-2 py-0.5 rounded bg-slate-900/90 border border-slate-700/80 text-amber-200 flex items-center gap-1">
              <Target className="w-3 h-3 text-amber-400" />
              {topScore.toLocaleString()}/{v.scoreTarget.toLocaleString()}
            </span>
          )}
          {v.killsTargetEnabled && (
            <span className="px-2 py-0.5 rounded bg-slate-900/90 border border-slate-700/80 text-rose-200 flex items-center gap-1">
              <Swords className="w-3 h-3 text-rose-400" />
              {topKills}/{v.killsTarget}
            </span>
          )}
          {v.resourceTargetEnabled && (
            <span className="px-2 py-0.5 rounded bg-slate-900/90 border border-slate-700/80 text-emerald-200">
              Eco {Math.round((topGathered / v.resourceTarget) * 100)}%
            </span>
          )}
          {activeWonderPlayer && (
            <span className="px-2 py-0.5 rounded bg-amber-500/25 border border-amber-400 text-amber-200 font-bold flex items-center gap-1 animate-pulse">
              <Trophy className="w-3 h-3" />
              WONDER {activeWonderPlayer.model.shortName}:{' '}
              {Math.max(0, Math.ceil(v.wonderHoldSeconds - activeWonderPlayer.wonderHoldTimer))}s
            </span>
          )}
          {activeRelicPlayer && (
            <span className="px-2 py-0.5 rounded bg-yellow-500/25 border border-yellow-400 text-yellow-200 font-bold flex items-center gap-1 animate-pulse">
              <Sparkles className="w-3 h-3" />
              5 RELICS: {Math.max(0, Math.ceil(v.relicHoldSeconds - activeRelicPlayer.relicHoldTimer))}s
            </span>
          )}
          {world.victory && (
            <button
              onClick={() => setShowVictoryModal(true)}
              className="px-2.5 py-0.5 rounded bg-amber-500 text-slate-950 font-bold flex items-center gap-1 cursor-pointer"
            >
              <Trophy className="w-3 h-3" />
              Results
            </button>
          )}
        </div>

        {/* Right: Playback, Speed, Telemetry Drawer, Fullscreen & Setup */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => {
              if (world.victory && !replay) setShowVictoryModal(true);
              else handlePlayPause();
            }}
            className="px-2.5 py-1 rounded-md text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 flex items-center gap-1 cursor-pointer transition"
          >
            {running ? (
              <Pause className="w-3.5 h-3.5 fill-slate-950" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-slate-950" />
            )}
            <span className="hidden sm:inline">{running ? 'Pause' : 'Play'}</span>
          </button>

          <button
            onClick={handleStep}
            title="Step +1s"
            className="p-1.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>

          <div className="flex items-center bg-slate-900 border border-slate-700/80 rounded-md p-0.5 font-mono-num">
            {SPEED_OPTIONS.map((sp) => (
              <button
                key={sp}
                onClick={() => setSpeed(sp)}
                className={`px-1.5 py-0.5 rounded text-[11px] font-semibold transition cursor-pointer ${
                  speed === sp
                    ? 'bg-amber-500/25 text-amber-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {sp}x
              </button>
            ))}
          </div>

          {!replay && <button
            onClick={() => {
              setDrawerTab('council');
              setDrawerOpen(true);
            }}
            title="Open Model Feature Council & Next Build Voting"
            className={`px-2 py-1 rounded-md text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition ${
              world.councilProposals.some((p) => p.status === 'deliberating')
                ? 'bg-amber-500/25 border-amber-400 text-amber-100 animate-pulse'
                : buildState.queuedNextBuild.length > 0
                  ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                  : 'bg-slate-900 border-slate-700 text-slate-200 hover:border-amber-500/40'
            }`}
          >
            <Vote className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden lg:inline">Council</span>
            <span className="font-mono-num text-[10px] px-1 rounded bg-slate-950/80 text-amber-300 flex items-center gap-0.5">
              <GitBranch className="w-2.5 h-2.5" />
              v1.{world.config.buildVersion - 1}
            </span>
            {buildState.queuedNextBuild.length > 0 && (
              <span className="px-1 rounded-full bg-emerald-400 text-slate-950 text-[9px] font-bold">
                +{buildState.queuedNextBuild.length}
              </span>
            )}
          </button>}

          {replay && (
            <button
              onClick={() => {
                if (drawerOpen && drawerTab === 'chains') {
                  setDrawerOpen(false);
                } else {
                  setDrawerTab('chains');
                  setDrawerWide(true);
                  setDrawerOpen(true);
                }
              }}
              title="Toggle Question -> Reasoning (CoT) -> Decision Chains Inspector (C)"
              className={`px-2.5 py-1 rounded-md text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition ${
                drawerOpen && drawerTab === 'chains'
                  ? 'bg-amber-500/25 border-amber-400/70 text-amber-100'
                  : 'bg-slate-900 border-slate-700 text-slate-200 hover:border-amber-500/40'
              }`}
            >
              <GitCommitHorizontal className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">CoT Chains</span>
            </button>
          )}

          <button
            onClick={() => setDrawerOpen((o) => !o)}
            title="Toggle Live Charts, AI Stream & H2H Telemetry Drawer (T)"
            className={`px-2.5 py-1 rounded-md text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition ${
              drawerOpen && drawerTab !== 'chains'
                ? 'bg-amber-500/25 border-amber-400/60 text-amber-100'
                : 'bg-slate-900 border-slate-700 text-slate-200 hover:border-amber-500/40'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden sm:inline">Live Stats</span>
          </button>

          <button
            onClick={() => void handleToggleFullscreen()}
            title="Toggle Native Fullscreen (F)"
            className="p-1.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 hover:text-amber-300 cursor-pointer"
          >
            {isFullscreen ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
          </button>

          <button
            onClick={handleToggleSound}
            title={soundEnabled ? 'Mute Audio' : 'Enable Audio Cues'}
            className={`p-1.5 rounded-md border cursor-pointer ${
              soundEnabled
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          </button>

          {!replay && <button
            onClick={handleRematchNewSeed}
            title="Rematch (New Seed)"
            className="p-1.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-amber-200 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>}

          {!replay && <button
            onClick={handleExportJson}
            title="Export Match Telemetry JSON"
            className="p-1.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-amber-200 cursor-pointer hidden sm:inline-flex"
          >
            <Download className="w-3.5 h-3.5" />
          </button>}

          <button
            onClick={() => {
              setRunning(false);
              setView('setup');
            }}
            className="px-2 py-1 rounded-md text-xs font-medium bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1 cursor-pointer"
          >
            <Sliders className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden md:inline">Setup</span>
          </button>
        </div>
      </header>

      {replay && (
        <div className="shrink-0 border-b border-slate-800 bg-slate-950 px-3 py-1.5 flex items-center gap-3 text-xs z-30">
          <span className="font-semibold text-amber-200 shrink-0">Replay</span>
          <input
            type="range"
            aria-label="Position in the match"
            min={0}
            max={replay.match.ticks}
            step={Math.round(1 / SIM_DT)}
            value={seekTick ?? world.tickCount}
            onChange={(e) => handleSeek(Number(e.target.value))}
            className="flex-1 accent-amber-500 cursor-pointer"
          />
          <span className="font-mono-num text-slate-300 shrink-0">
            {seekTick !== null && 'Jumping to '}
            {formatClock((seekTick ?? world.tickCount) * SIM_DT)} / {formatClock(replay.match.ticks * SIM_DT)}
          </span>
        </div>
      )}
      {replay?.finished(world) && (!replay.matchesSaved(world) || !world.victory) && (
        <div role="status" className="shrink-0 border-b border-amber-500/40 bg-slate-900 px-3 py-1.5 text-xs text-amber-100 z-30">
          {!replay.matchesSaved(world)
            ? 'This replay ended differently from the saved match, because the game has changed since it was played. The saved result is the correct one.'
            : replay.match.aborted
              ? `The match stopped here with no result. ${replay.match.aborted}`
              : 'The match ended here without a winner.'}
        </div>
      )}

      {/* FULL-RESOLUTION 100% EDGE-TO-EDGE ISOMETRIC GAME VIEWPORT */}
      <div className="relative flex-1 w-full h-full overflow-hidden">
        <BattlefieldCanvas
          worldRef={worldRef}
          simClock={simClock}
          fogPerspective={fogPerspective}
          onFogPerspectiveChange={setFogPerspective}
          autoDirector={autoDirector}
          onToggleAutoDirector={() => setAutoDirector((d) => !d)}
          focusRequest={focusRequest}
          drawerOpen={drawerOpen}
          drawerWide={drawerWide}
        />

        {/* Classic AoE II Floating Top-Right 3-Empire Live Scoreboard Overlay */}
        <div
          className={`absolute top-3 z-20 flex flex-col gap-1.5 w-[295px] transition-all duration-300 ${
            drawerOpen ? (drawerWide ? 'right-[698px] max-xl:left-3 max-xl:right-auto' : 'right-[442px]') : 'right-3'
          }`}
        >
          {rankedPlayers.map((p, rankIdx) => {
            const civ = CIVILIZATIONS[p.resolvedCiv];
            const vils = world.units.filter((u) => u.ownerId === p.id && u.type === 'villager').length;
            const mil = world.units.filter(
              (u) => u.ownerId === p.id && UNIT_DEFS[u.type].unitClass !== 'civilian'
            ).length;
            const recentlyDecided = world.timeSec - p.lastDecisionAt < 0.7;

            return (
              <div
                key={p.id}
                onClick={() => handleFocusPlayer(p)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') handleFocusPlayer(p);
                }}
                title="Click to jump camera to this empire"
                className={`bg-slate-950/82 hover:bg-slate-900/90 backdrop-blur-md border border-amber-500/25 rounded-lg px-2.5 py-1.5 shadow-xl cursor-pointer transition ${
                  !p.alive ? 'opacity-50 grayscale' : ''
                }`}
                style={{ borderLeft: `4px solid ${p.config.teamColor}` }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <ProviderLogo provider={p.model.provider} size={14} />
                    <span className="font-bold text-xs text-slate-100 truncate">
                      {p.model.shortName}
                    </span>
                    <span className="text-[9px] px-1 rounded bg-slate-800 text-amber-200 border border-slate-700 font-mono-num shrink-0">
                      {AGE_ROMAN[p.age]}
                    </span>
                    {!p.alive && <Skull className="w-3 h-3 text-rose-400 shrink-0" />}
                  </div>
                  <div className="flex items-center gap-1 shrink-0 font-mono-num">
                    {rankIdx === 0 && p.alive && <Crown className="w-3 h-3 text-amber-400" />}
                    <span className="text-xs font-bold text-amber-100">
                      {p.score.toLocaleString()}
                    </span>
                  </div>
                </div>

                {/* Advancing Age progress bar */}
                {p.advancingToAge !== null && (
                  <div className="mt-1 flex items-center gap-1.5 text-[9px] text-amber-300">
                    <span>→ {AGE_NAMES[p.advancingToAge].replace(' Age', '')}</span>
                    <div className="flex-1 h-1 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-amber-400"
                        style={{
                          width: `${Math.min(100, (p.ageAdvanceProgress / Math.max(1, p.ageAdvanceTotal)) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Compact AoE Resource & Telemetry Ticker */}
                <div className="mt-1 flex items-center justify-between text-[10px] font-mono-num">
                  <div className="flex items-center gap-1.5">
                    <span className="text-rose-300">F:{Math.floor(p.resources.food)}</span>
                    <span className="text-lime-300">W:{Math.floor(p.resources.wood)}</span>
                    <span className="text-amber-300">G:{Math.floor(p.resources.gold)}</span>
                    <span className="text-slate-300">S:{Math.floor(p.resources.stone)}</span>
                  </div>
                  <span className="text-slate-300 flex items-center gap-0.5">
                    <Users className="w-2.5 h-2.5 text-sky-400" />
                    {vils}/{mil}
                  </span>
                </div>

                <div className="mt-0.5 flex items-center justify-between text-[9px] text-slate-400">
                  <span className="truncate">
                    {civ.emblem} {civ.name} •{' '}
                    <span className={`font-semibold ${STANCE_BADGE[p.stance] ?? 'text-slate-300'}`}>
                      {p.command ? p.command.orders.stance.toUpperCase() : p.stance.replace('_', ' ')}
                    </span>
                  </span>
                  <span className="font-mono-num flex items-center gap-1 shrink-0">
                    <Activity
                      className={`w-2.5 h-2.5 ${recentlyDecided ? 'text-emerald-400' : 'text-slate-600'}`}
                    />
                    {p.telemetry.currentEapm}apm • {p.lastDecisionDurationMs}ms
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Cinematic Bottom-Center Medieval Announcement Banner */}
        {latestBanner && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
            <div className="bg-slate-950/88 backdrop-blur-md border border-amber-500/50 rounded-full px-4 py-1.5 shadow-2xl flex items-center gap-2 text-xs">
              <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="font-display font-bold text-amber-100 tracking-wide">
                {latestBanner.title}
              </span>
            </div>
          </div>
        )}

        {/* Collapsible Right-Side Real-Time Telemetry & CoT Chains Glass Drawer */}
        <div
          className={`absolute top-2 bottom-2 right-2 ${
            drawerWide ? 'w-[648px]' : 'w-[392px]'
          } max-w-[94vw] z-25 transition-all duration-300 ${
            drawerOpen ? 'translate-x-0' : 'translate-x-[calc(100%+24px)] pointer-events-none'
          }`}
        >
          <div className="relative h-full shadow-2xl">
            <button
              onClick={() => setDrawerOpen(false)}
              title="Hide Drawer (T)"
              className="absolute -left-8 top-2 p-1.5 rounded-l-lg bg-slate-950/90 border border-r-0 border-amber-500/35 text-amber-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <TelemetryDock
              world={world}
              buildState={buildState}
              isReplay={replay !== null}
              replayMatch={replay?.match ?? null}
              currentTick={seekTick ?? world.tickCount}
              fogPerspective={fogPerspective}
              onFogPerspectiveChange={setFogPerspective}
              onSeekTick={handleSeek}
              onOpenFullPageChains={replay ? handleOpenChainsFromReplay : undefined}
              drawerWide={drawerWide}
              onToggleWide={() => setDrawerWide((w) => !w)}
              activeTab={drawerTab}
              onTabChange={setDrawerTab}
              onJumpToCoords={(x, y) => handleJumpToCoords(x, y, 1.35)}
              onTriggerProposal={handleTriggerProposal}
              onResolveProposalNow={handleResolveProposalNow}
              onShipNextBuild={() => handleShipNextBuild(true)}
            />
          </div>
        </div>
      </div>

      {/* Post-Match Victory & Benchmark Attribution Modal */}
      {showVictoryModal && world.victory && (
        <VictoryModal
          world={world}
          buildState={buildState}
          onWatchAgain={replay ? () => startReplay(replay) : undefined}
          onTriggerProposal={handleTriggerProposal}
          onResolveProposalNow={handleResolveProposalNow}
          onShipNextBuildAndPlay={() => handleShipNextBuild(true)}
          onRematchSameSeed={handleRematchSameSeed}
          onRematchNewSeed={handleRematchNewSeed}
          onBackToSetup={() => {
            setShowVictoryModal(false);
            setView('setup');
          }}
          onInspectMap={() => setShowVictoryModal(false)}
          onInspectChains={
            replay
              ? () => {
                  setShowVictoryModal(false);
                  setDrawerTab('chains');
                  setDrawerWide(true);
                  setDrawerOpen(true);
                }
              : undefined
          }
          onExportJson={handleExportJson}
        />
      )}
    </div>
  );
};

export default App;
