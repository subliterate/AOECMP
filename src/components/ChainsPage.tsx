import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Brain,
  ChartScatter,
  Check,
  Clock,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FolderOpen,
  HelpCircle,
  Play,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { copyToClipboard } from '../bench/clipboard';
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
import { parseSavedMatch, SavedMatch, SavedMatchSummary } from '../bench/replay';
import { canDeleteSavedMatches, deleteSavedMatch } from '../bench/savedMatchApi';
import { AGE_NAMES } from '../engine/constants';
import { formatClock } from './TelemetryDock';

interface ChainsPageProps {
  /** Pre-loaded match (e.g. opened directly from Match-Replay or a local file) */
  initialMatch?: SavedMatch | null;
  initialFile?: string | null;
  /** When opened from an active Match-Replay, lets the user return to the replay immediately */
  onReturnToReplay?: () => void;
  /** Launch Match-Replay for the currently displayed match (optionally seeking directly to a tick) */
  onWatch: (match: SavedMatch, seekTick?: number) => void;
}

const TEAM_COLORS = ['#38bdf8', '#f43f5e', '#facc15'] as const;

function outcomeBadge(c: DecisionChain): { label: string; cls: string } {
  if (c.problem || c.outcome === 'all_rejected') {
    return {
      label: c.outcome === 'unapplied' ? 'Unapplied' : 'Failed / Cut Off',
      cls: 'bg-rose-500/20 text-rose-200 border-rose-400/50',
    };
  }
  if (c.outcome === 'unapplied') {
    return { label: 'Unapplied (Match Ended)', cls: 'bg-slate-800 text-slate-300 border-slate-600' };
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

export const ChainsPage: React.FC<ChainsPageProps> = ({
  initialMatch = null,
  initialFile = null,
  onReturnToReplay,
  onWatch,
}) => {
  const [matchList, setMatchList] = useState<SavedMatchSummary[]>([]);
  const [selectedFile, setSelectedFile] = useState<string>(initialFile ?? '');
  const [match, setMatch] = useState<SavedMatch | null>(initialMatch);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chains, setChains] = useState<DecisionChain[]>([]);
  const [reconstructing, setReconstructing] = useState(false);

  const [playerFilter, setPlayerFilter] = useState<'all' | 0 | 1 | 2>('all');
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [showAllPromptJson, setShowAllPromptJson] = useState(false);
  const [showSystemRules, setShowSystemRules] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const pickerRef = useRef<HTMLInputElement>(null);

  const loadFromFile = useCallback(async (file: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`/bench-results/${encodeURIComponent(file)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`Could not open ${file}`);
      const parsed = parseSavedMatch(await res.text());
      setMatch(parsed);
      setSelectedFile(file);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  // Load saved match list from /bench-results/index.json and open the requested hash file (or newest match)
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/bench-results/index.json', { cache: 'no-store' });
        const list = res.ok ? await res.json() : [];
        if (cancelled) return;
        const safeList: SavedMatchSummary[] = Array.isArray(list) ? list : [];
        setMatchList(safeList);
        if (!initialMatch) {
          const target = initialFile || safeList[0]?.file;
          if (target) await loadFromFile(target);
        }
      } catch {
        if (!cancelled) setMatchList([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialMatch, initialFile, loadFromFile]);

  // Build chains immediately and progressively reconstruct any missing legacy observations
  useEffect(() => {
    if (!match) {
      setChains([]);
      setReconstructing(false);
      return;
    }
    const working = buildDecisionChains(match, { reconstruct: false });
    setChains(working);
    const reconstructor = createChainReconstructor(match, working);
    if (reconstructor.done) {
      setReconstructing(false);
      return;
    }
    setReconstructing(true);
    let rafId = 0;
    let cancelled = false;
    const step = () => {
      if (cancelled) return;
      const done = reconstructor.step(20);
      setChains([...working]);
      if (!done) rafId = requestAnimationFrame(step);
      else setReconstructing(false);
    };
    rafId = requestAnimationFrame(step);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [match]);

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

  const downloadFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyText = async (text: string, id: string) => {
    if (await copyToClipboard(text)) {
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
    }
  };

  const handleSelectSaved = (file: string) => {
    setConfirmDelete(false);
    setPlayerFilter('all');
    setProblemsOnly(false);
    setSearch('');
    window.history.replaceState(null, '', `#chains/${encodeURIComponent(file)}`);
    void loadFromFile(file);
  };

  const handleDeleteCurrent = async () => {
    if (!selectedFile || !matchList.some((m) => m.file === selectedFile)) return;
    setError(null);
    setDeleting(true);
    try {
      await deleteSavedMatch(selectedFile);
      const nextList = matchList.filter((m) => m.file !== selectedFile);
      setMatchList(nextList);
      setConfirmDelete(false);
      if (nextList.length > 0) {
        const nextFile = nextList[0].file;
        window.history.replaceState(null, '', `#chains/${encodeURIComponent(nextFile)}`);
        await loadFromFile(nextFile);
      } else {
        setSelectedFile('');
        setMatch(null);
        window.history.replaceState(null, '', '#chains');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDeleting(false);
    }
  };

  const handleUpload = async (file: File) => {
    setError(null);
    try {
      const parsed = parseSavedMatch(await file.text());
      setMatch(parsed);
      setSelectedFile(file.name);
      setPlayerFilter('all');
      setProblemsOnly(false);
      setSearch('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const orderPlayers = ([0, 1, 2] as const).filter((pid) => chains.some((c) => c.playerId === pid));
  const durationSec = match ? Math.round(match.ticks * match.simDt) : 0;

  return (
    <div className="min-h-screen text-slate-100">
      <div className="max-w-[1260px] mx-auto px-4 sm:px-6 pb-20">
        {/* Separate Full-Page Header */}
        <header className="pt-6 pb-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <a
                href="#"
                className="text-slate-400 hover:text-amber-200 inline-flex items-center gap-1.5 font-medium"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Main Page
              </a>
              {onReturnToReplay && (
                <button
                  onClick={onReturnToReplay}
                  className="text-amber-300 hover:text-amber-200 inline-flex items-center gap-1.5 font-semibold cursor-pointer"
                >
                  <Play className="w-3 h-3" />
                  Return to Match Replay
                </button>
              )}
              <a
                href="#analysis"
                className="text-slate-400 hover:text-slate-200 inline-flex items-center gap-1.5"
              >
                <ChartScatter className="w-3.5 h-3.5 text-amber-400" />
                Analyze all matches
              </a>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-amber-50 mt-2">
              Full Chain-of-Thought &amp; Decision Chains
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              Dedicated full-page reader for every turn&apos;s <span className="text-sky-300 font-semibold">1. Question</span> →{' '}
              <span className="text-amber-300 font-semibold">2. Reasoning (Full CoT)</span> →{' '}
              <span className="text-emerald-300 font-semibold">3. Decision</span>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {match && (
              <button
                onClick={() => onWatch(match)}
                className="px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-slate-950" />
                Watch in Replay
              </button>
            )}
            <button
              onClick={() => pickerRef.current?.click()}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
              Open a file
            </button>
            <input
              ref={pickerRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void handleUpload(f);
              }}
            />
          </div>
        </header>

        {/* Saved Match Selector */}
        {matchList.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
            <label htmlFor="chains-match-select" className="text-slate-400 font-semibold">
              Saved match:
            </label>
            <select
              id="chains-match-select"
              value={selectedFile}
              onChange={(e) => handleSelectSaved(e.target.value)}
              className="flex-1 min-w-[260px] max-w-2xl bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-amber-500/60"
            >
              {!matchList.some((m) => m.file === selectedFile) && selectedFile && (
                <option value={selectedFile}>{selectedFile} (loaded file)</option>
              )}
              {matchList.map((m) => (
                <option key={m.file} value={m.file}>
                  {m.players.join(' vs ')} — {m.winner ? `Winner: ${m.winner}` : m.aborted ? 'Stopped early' : 'No winner'} ({formatClock(m.seconds)} • ${m.spentUsd.toFixed(3)} • {new Date(m.savedAt).toLocaleString()})
                </option>
              ))}
            </select>
            {canDeleteSavedMatches && selectedFile && matchList.some((m) => m.file === selectedFile) &&
              (confirmDelete ? (
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => void handleDeleteCurrent()}
                    disabled={deleting}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-bold cursor-pointer"
                  >
                    {deleting ? 'Deleting…' : 'Confirm Delete'}
                  </button>
                  <button
                    onClick={() => setConfirmDelete(false)}
                    disabled={deleting}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmDelete(true)}
                  title={`Delete ${selectedFile} from bench-results/`}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-rose-500/20 border border-slate-700 hover:border-rose-400/60 text-slate-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete match</span>
                </button>
              ))}
          </div>
        )}

        {error && (
          <p role="alert" className="mt-4 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/35 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        {loading && (
          <p className="py-16 text-center text-sm text-slate-300">Loading saved match...</p>
        )}

        {!loading && !match && (
          <div className="py-20 text-center text-sm text-slate-300">
            <p>No saved match selected.</p>
            <p className="mt-2 text-xs text-slate-400">
              Play a match with <code className="text-amber-200">npm run bench</code> or click <strong>Open a file</strong> to inspect any <code className="text-amber-200">bench-results/*.json</code> file.
            </p>
          </div>
        )}

        {!loading && match && (
          <>
            {/* Match Metadata & Per-Player Reasoning Summary Cards */}
            <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-xs font-mono-num text-slate-400">
              {selectedFile && (
                <span>
                  File: <strong className="text-slate-200">{selectedFile}</strong>
                </span>
              )}
              <span>
                Seed: <strong className="text-slate-200">{match.config.seed}</strong>
              </span>
              <span>
                Duration: <strong className="text-slate-200">{formatSecPrecise(durationSec)}</strong>
              </span>
              <span>
                Effort: <strong className="text-slate-200">{match.settings?.effort ?? 'n/a'}</strong>
              </span>
              <span>
                Max tokens: <strong className="text-slate-200">{match.settings?.maxTokens ?? 'n/a'}</strong>
              </span>
              <span>
                Spent: <strong className="text-slate-200">${match.spentUsd.toFixed(4)}</strong>
              </span>
              <span>
                Result:{' '}
                <strong className="text-amber-200">
                  {match.aborted
                    ? `Aborted (${match.aborted})`
                    : match.winner
                      ? `Winner: ${match.winner}${match.victory?.reason ? ` (${match.victory.reason})` : ''}`
                      : 'No winner'}
                </strong>
              </span>
            </div>

            <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-3">
              {orderPlayers.map((pid) => {
                const mine = chains.filter((c) => c.playerId === pid);
                const cotCaptured = mine.filter((c) => c.reasoningSource === 'captured').length;
                const thinkTok = mine.reduce((s, c) => s + c.reasoningTokens, 0);
                const avgMs = Math.round(mine.reduce((s, c) => s + c.latencyMs, 0) / Math.max(1, mine.length));
                const issues = mine.filter(hasChainIssue).length;
                const cost = mine.reduce((s, c) => s + c.costUsd, 0);
                return (
                  <div
                    key={pid}
                    className="bg-slate-950/85 border border-slate-800 rounded-xl p-3"
                    style={{ borderLeft: `4px solid ${TEAM_COLORS[pid]}` }}
                  >
                    <div className="text-xs font-bold text-slate-100 truncate">
                      Slot {pid}: {match.players[pid]}
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono-num text-slate-400">
                      <span>Turns: <strong className="text-slate-200">{mine.length}</strong></span>
                      <span>
                        Full CoT:{' '}
                        <strong className={cotCaptured > 0 ? 'text-emerald-300' : 'text-slate-300'}>
                          {cotCaptured}/{mine.length}
                        </strong>
                      </span>
                      <span>Think tok: <strong className="text-amber-300">{thinkTok.toLocaleString()}</strong></span>
                      <span>Avg: <strong className="text-slate-200">{avgMs}ms</strong></span>
                      <span>Issues: <strong className={issues > 0 ? 'text-rose-300' : 'text-slate-200'}>{issues}</strong></span>
                      <span>Cost: <strong className="text-slate-200">${cost.toFixed(4)}</strong></span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Sticky Filter & Export Bar */}
            <div className="sticky top-0 z-30 mt-5 -mx-4 sm:-mx-6 px-4 sm:px-6 py-2.5 bg-[#080a0f]/95 backdrop-blur border-y border-slate-800 flex flex-wrap items-center gap-2 text-xs">
              <button
                onClick={() => setPlayerFilter('all')}
                className={`px-2.5 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                  playerFilter === 'all'
                    ? 'bg-amber-500/20 text-amber-100 border-amber-400/60'
                    : 'bg-slate-900 text-slate-400 hover:text-slate-200 border-slate-800'
                }`}
              >
                All ({chains.length})
              </button>
              {orderPlayers.map((pid) => {
                const count = chains.filter((c) => c.playerId === pid).length;
                const active = playerFilter === pid;
                return (
                  <button
                    key={pid}
                    onClick={() => setPlayerFilter(active ? 'all' : pid)}
                    className={`px-2.5 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                      active
                        ? 'bg-slate-800 text-white border-amber-400/65'
                        : 'bg-slate-900 text-slate-300 hover:text-white border-slate-800'
                    }`}
                    style={{ borderLeft: `3px solid ${TEAM_COLORS[pid]}` }}
                  >
                    Slot {pid}: {match.players[pid].split('/').pop()} ({count})
                  </button>
                );
              })}

              <button
                onClick={() => setProblemsOnly((p) => !p)}
                className={`px-2.5 py-1.5 rounded-lg font-semibold border flex items-center gap-1 cursor-pointer ${
                  problemsOnly
                    ? 'bg-rose-500/25 text-rose-100 border-rose-400/60'
                    : issueCount > 0
                      ? 'bg-slate-900 text-rose-300 border-slate-800 hover:border-rose-400/40'
                      : 'bg-slate-900 text-slate-500 border-slate-800'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                Issues ({issueCount})
              </button>

              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search all CoT, notes, orders, errors..."
                  className="w-full bg-slate-900 border border-slate-800 focus:border-amber-500/60 rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none"
                />
              </div>

              <button
                onClick={() => setShowAllPromptJson((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                  showAllPromptJson
                    ? 'bg-sky-500/20 text-sky-100 border-sky-400/60'
                    : 'bg-slate-900 text-slate-300 border-slate-800 hover:text-white'
                }`}
              >
                {showAllPromptJson ? 'Hide Prompt JSON' : 'Show Prompt JSON'}
              </button>

              <button
                onClick={() => setShowSystemRules((v) => !v)}
                className="px-2.5 py-1.5 rounded-lg font-semibold border bg-slate-900 text-slate-300 border-slate-800 hover:text-white cursor-pointer"
              >
                {showSystemRules ? 'Hide Rules' : 'System Rules'}
              </button>

              <div className="flex items-center gap-1 ml-auto">
                <button
                  onClick={() => {
                    const html = formatDecisionChains(match, filtered, {
                      format: 'html',
                      file: selectedFile || undefined,
                      totalChains: chains.length,
                      fullQuestion: showAllPromptJson,
                    });
                    const stem = (selectedFile || match.config.seed).replace(/\.json$/i, '');
                    downloadFile(html, `${stem}-chains.html`, 'text/html;charset=utf-8');
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-100 font-semibold flex items-center gap-1 cursor-pointer"
                  title="Export this separate full-page report as standalone HTML"
                >
                  <FileCode2 className="w-3.5 h-3.5 text-amber-300" />
                  HTML
                </button>
                <button
                  onClick={() =>
                    void copyText(
                      formatDecisionChains(match, filtered, {
                        format: 'markdown',
                        file: selectedFile || undefined,
                        totalChains: chains.length,
                        fullQuestion: showAllPromptJson,
                      }),
                      'md-all'
                    )
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold flex items-center gap-1 cursor-pointer"
                >
                  {copiedId === 'md-all' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-amber-400" />}
                  {copiedId === 'md-all' ? 'Copied' : 'MD'}
                </button>
                <button
                  onClick={() => {
                    const jsonl = formatDecisionChains(match, filtered, {
                      format: 'jsonl',
                      file: selectedFile || undefined,
                      totalChains: chains.length,
                    });
                    const stem = (selectedFile || match.config.seed).replace(/\.json$/i, '');
                    downloadFile(`${jsonl}\n`, `${stem}-chains.jsonl`, 'application/x-ndjson');
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-amber-400" />
                  JSONL
                </button>
              </div>
            </div>

            {reconstructing && (
              <div className="mt-3 text-xs text-amber-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 animate-spin" />
                Reconstructing fog-of-war game-state observations from replay ticks...
              </div>
            )}

            {showSystemRules && (
              <pre className="mt-4 bg-slate-950 border border-slate-800 rounded-xl p-4 text-xs font-mono-num text-slate-300 whitespace-pre-wrap leading-relaxed">
                {SYSTEM_PROMPT}
              </pre>
            )}

            {/* Quick Turn Jump Index */}
            {filtered.length > 0 && (
              <details className="mt-4 bg-slate-950/80 border border-slate-800 rounded-xl px-4 py-2.5 text-xs">
                <summary className="cursor-pointer font-semibold text-amber-200">
                  Turn Jump Index — Showing {filtered.length} of {chains.length} turns
                </summary>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {filtered.map((c) => {
                    const iss = hasChainIssue(c);
                    return (
                      <a
                        key={c.index}
                        href={`#full-chain-${c.index}`}
                        className={`px-2 py-1 rounded-md font-mono-num text-[11px] border ${
                          iss
                            ? 'bg-rose-500/15 border-rose-500/45 text-rose-200'
                            : 'bg-slate-900 border-slate-800 text-slate-200 hover:border-amber-400/50'
                        }`}
                      >
                        #{c.index} {formatSecPrecise(c.askedSec)} S{c.playerId}T{c.playerTurn}
                        {iss ? ' !' : ''}
                      </a>
                    );
                  })}
                </div>
              </details>
            )}

            {/* All Chains — Full-Width Untruncated Question -> Reasoning (CoT) -> Decision */}
            <div className="mt-5 space-y-5">
              {filtered.length === 0 ? (
                <p className="py-12 text-center text-sm text-slate-400">
                  No decision chains match these filters.
                </p>
              ) : (
                filtered.map((c) => {
                  const badge = outcomeBadge(c);
                  const obs = c.question;
                  const nonNote = c.changes.filter((ch) => ch.field !== 'note');
                  return (
                    <article
                      key={c.index}
                      id={`full-chain-${c.index}`}
                      className="bg-slate-950/85 border border-slate-800 rounded-2xl overflow-hidden shadow-lg"
                      style={{ borderLeft: `4px solid ${TEAM_COLORS[c.playerId]}` }}
                    >
                      <header className="px-4 py-3 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-slate-100 flex flex-wrap items-center gap-2">
                            <span className="font-mono-num text-amber-300">Chain #{c.index}</span>
                            <span>
                              Slot {c.playerId}: {c.playerName}
                            </span>
                            <span className="text-xs font-mono-num px-2 py-0.5 rounded bg-slate-800 text-amber-200 border border-slate-700">
                              Turn {c.playerTurn} • {c.civ}
                            </span>
                          </div>
                          <div className="mt-1 text-xs font-mono-num text-slate-400">
                            Asked {formatSecPrecise(c.askedSec)} (tick {c.askedTick}) →{' '}
                            {c.appliedSec !== null
                              ? `Applied ${formatSecPrecise(c.appliedSec)} (tick ${c.appliedTick}, +${(c.latencyMs / 1000).toFixed(2)}s)`
                              : `Unapplied before match end (+${(c.latencyMs / 1000).toFixed(2)}s)`}{' '}
                            • Host: {c.provider ?? 'n/a'}
                            {c.servedModel ? ` (${c.servedModel})` : ''} • {c.inputTokens.toLocaleString()} in /{' '}
                            <strong className="text-amber-300">{c.reasoningTokens.toLocaleString()} reasoning</strong> /{' '}
                            {c.outputTokens.toLocaleString()} out • ${c.costUsd.toFixed(4)}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => onWatch(match, c.askedTick)}
                            className="px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            title="Watch the match replay starting right when this Question was asked"
                          >
                            <Clock className="w-3 h-3 text-sky-400" />
                            Watch Replay Here
                          </button>
                          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </div>
                      </header>

                      <div className="p-4 space-y-4">
                        {/* 1. QUESTION */}
                        <section className="rounded-xl border border-sky-500/35 bg-slate-900/50 overflow-hidden">
                          <div className="px-3.5 py-2 bg-sky-500/10 border-b border-sky-500/25 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-sky-200">
                            <span className="flex items-center gap-1.5">
                              <HelpCircle className="w-3.5 h-3.5 text-sky-400" />
                              1. Question — Game State Observed at {formatSecPrecise(c.askedSec)}
                            </span>
                            <span className="font-mono-num text-[11px] text-sky-300 font-medium">
                              tick {c.askedTick} • {c.questionSource}
                            </span>
                          </div>
                          <div className="p-3.5 space-y-2.5 text-xs">
                            {!obs ? (
                              <p className="text-slate-400 italic">Reconstructing observation...</p>
                            ) : (
                              <>
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-num">
                                  <div className="bg-slate-950/80 border border-slate-800 rounded-lg px-2.5 py-1.5">
                                    <div className="text-[10px] text-slate-400 font-sans uppercase">Age &amp; Civ</div>
                                    <div className="text-amber-200 font-semibold">
                                      {AGE_NAMES[obs.you.age].replace(' Age', '')} • {obs.you.civ}
                                      {obs.you.advancingToAge ? ` → Age ${obs.you.advancingToAge}` : ''}
                                    </div>
                                  </div>
                                  <div className="bg-slate-950/80 border border-slate-800 rounded-lg px-2.5 py-1.5">
                                    <div className="text-[10px] text-slate-400 font-sans uppercase">Score &amp; Vision</div>
                                    <div className="text-slate-100 font-semibold">
                                      {obs.you.score.toLocaleString()} pts • {obs.map.exploredPct}% map
                                    </div>
                                  </div>
                                  <div className="bg-slate-950/80 border border-slate-800 rounded-lg px-2.5 py-1.5">
                                    <div className="text-[10px] text-slate-400 font-sans uppercase">Population</div>
                                    <div className="text-sky-200 font-semibold">
                                      {obs.you.popUsed}/{obs.you.popCap} (max {obs.you.popCapLimit})
                                    </div>
                                  </div>
                                  <div className="bg-slate-950/80 border border-slate-800 rounded-lg px-2.5 py-1.5">
                                    <div className="text-[10px] text-slate-400 font-sans uppercase">Threats &amp; Relics</div>
                                    <div className={obs.you.enemiesNearBase > 0 ? 'text-rose-300 font-bold' : 'text-slate-200 font-semibold'}>
                                      {obs.you.enemiesNearBase} threats • {obs.you.relicsHeld} held ({obs.knownFreeRelics} free)
                                    </div>
                                  </div>
                                </div>

                                <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-3 space-y-1.5">
                                  <div className="flex flex-wrap gap-x-6 gap-y-1 font-mono-num">
                                    <span>
                                      <span className="text-slate-400 font-sans">Resources: </span>
                                      <span className="text-rose-300">F:{obs.you.resources.food}</span>{' '}
                                      <span className="text-lime-300">W:{obs.you.resources.wood}</span>{' '}
                                      <span className="text-amber-300">G:{obs.you.resources.gold}</span>{' '}
                                      <span className="text-slate-300">S:{obs.you.resources.stone}</span>
                                    </span>
                                    <span>
                                      <span className="text-slate-400 font-sans">Villagers ({obs.you.villagers.total}): </span>
                                      F:{obs.you.villagers.food} W:{obs.you.villagers.wood} G:{obs.you.villagers.gold} S:{obs.you.villagers.stone} • bld:{obs.you.villagers.building} • idle:{obs.you.villagers.idle}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-slate-400">Military: </span>
                                    <span className="font-mono-num text-slate-100">
                                      {formatCountsCompact(
                                        Object.fromEntries(Object.entries(obs.you.units).filter(([u]) => u !== 'villager'))
                                      )}
                                    </span>
                                    {Object.keys(obs.you.training).length > 0 && (
                                      <span className="font-mono-num text-amber-200"> • Training: {formatCountsCompact(obs.you.training)}</span>
                                    )}
                                  </div>
                                  <div>
                                    <span className="text-slate-400">Buildings: </span>
                                    <span className="font-mono-num text-slate-100">{formatCountsCompact(obs.you.buildings)}</span>
                                    {Object.keys(obs.you.unfinishedBuildings).length > 0 && (
                                      <span className="font-mono-num text-sky-300"> • Unfinished: {formatCountsCompact(obs.you.unfinishedBuildings)}</span>
                                    )}
                                    {obs.you.techs.length > 0 && (
                                      <span className="font-mono-num text-emerald-200"> • Techs: {obs.you.techs.join(', ')}</span>
                                    )}
                                  </div>
                                  {obs.rivals.map((r) => {
                                    const bldCounts = r.knownBuildings.reduce<Record<string, number>>((acc, b) => {
                                      acc[b.type] = (acc[b.type] ?? 0) + 1;
                                      return acc;
                                    }, {});
                                    return (
                                      <div key={r.playerId} className="text-slate-300">
                                        <span className="font-semibold text-slate-200">
                                          Rival Slot {r.playerId} ({match.players[r.playerId]}):
                                        </span>{' '}
                                        <span className={r.alive ? 'text-emerald-300 font-mono-num' : 'text-rose-400 font-mono-num'}>
                                          {r.alive ? `ALIVE (${r.score} pts)` : 'ELIMINATED'}
                                        </span>{' '}
                                        • Visible units: <span className="font-mono-num">{formatCountsCompact(r.visibleUnits)}</span> • Known buildings:{' '}
                                        <span className="font-mono-num">{formatCountsCompact(bldCounts)}</span>
                                      </div>
                                    );
                                  })}
                                  <div>
                                    <span className="text-slate-400">Incoming Memory (currentOrders.note): </span>
                                    <span className="italic text-slate-200">
                                      {obs.currentOrders.note ? `"${obs.currentOrders.note}"` : '(empty)'}
                                    </span>
                                  </div>
                                </div>

                                {obs.rejected.length > 0 && (
                                  <div className="bg-rose-500/12 border border-rose-500/35 rounded-lg px-3 py-2 text-rose-200">
                                    <strong>Rejected Last Turn (told to model):</strong>{' '}
                                    <span className="font-mono-num">{obs.rejected.join('; ')}</span>
                                  </div>
                                )}
                                {obs.blocked.length > 0 && (
                                  <div className="bg-amber-500/10 border border-amber-500/35 rounded-lg px-3 py-2 text-amber-200">
                                    <strong>Blocked Orders (told to model):</strong>{' '}
                                    <span className="font-mono-num">{obs.blocked.join('; ')}</span>
                                  </div>
                                )}

                                <details open={showAllPromptJson}>
                                  <summary className="cursor-pointer text-[11px] font-semibold text-sky-300 inline-flex items-center gap-1">
                                    <FileJson className="w-3.5 h-3.5" />
                                    Verbatim Observation Prompt JSON
                                  </summary>
                                  <pre className="mt-2 bg-slate-950 border border-slate-800 rounded-lg p-3 text-[11px] font-mono-num text-sky-100/90 overflow-x-auto leading-relaxed">
                                    {JSON.stringify(obs, null, 2)}
                                  </pre>
                                </details>
                              </>
                            )}
                          </div>
                        </section>

                        {/* 2. REASONING (100% UNTRUNCATED FULL COT) */}
                        <section className="rounded-xl border border-amber-500/40 bg-slate-900/50 overflow-hidden">
                          <div className="px-3.5 py-2 bg-amber-500/12 border-b border-amber-500/25 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-amber-200">
                            <span className="flex items-center gap-1.5">
                              <Brain className="w-3.5 h-3.5 text-amber-400" />
                              2. Reasoning — Full Chain of Thought
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="font-mono-num text-[11px] text-amber-200 font-medium">
                                {c.reasoningTokens.toLocaleString()} reasoning tok • {(c.latencyMs / 1000).toFixed(2)}s
                              </span>
                              {c.reasoning && (
                                <button
                                  onClick={() => void copyText(c.reasoning, `cot-${c.index}`)}
                                  className="px-2 py-0.5 rounded bg-slate-950/80 hover:bg-slate-800 border border-amber-500/35 text-[10px] font-semibold text-amber-200 flex items-center gap-1 cursor-pointer normal-case tracking-normal"
                                >
                                  {copiedId === `cot-${c.index}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                                  {copiedId === `cot-${c.index}` ? 'Copied' : 'Copy CoT'}
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="p-3.5 space-y-2.5 text-xs">
                            {c.problem && (
                              <div className="bg-rose-500/15 border border-rose-400/50 rounded-lg px-3 py-2 text-rose-100 flex items-start gap-2">
                                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                                <div>
                                  <div className="font-bold">Reply Problem: {c.problem}</div>
                                  <div className="text-[11px] text-rose-200/85 font-mono-num">
                                    finish_reason={c.finishReason ?? 'n/a'} • output={c.outputTokens.toLocaleString()} tok (reasoning={c.reasoningTokens.toLocaleString()} tok)
                                  </div>
                                </div>
                              </div>
                            )}

                            {c.reasoningSource === 'captured' ? (
                              c.reasoningBlocks.length > 1 ? (
                                <div className="space-y-2.5">
                                  {c.reasoningBlocks.map((b, idx) =>
                                    b.type === 'encrypted' ? (
                                      <div
                                        key={idx}
                                        className="bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-2 text-[11px] font-mono-num text-slate-400"
                                      >
                                        Encrypted provider reasoning block ({b.chars.toLocaleString()} chars{b.format ? `, ${b.format}` : ''})
                                      </div>
                                    ) : (
                                      <div key={idx} className="bg-[#090d16] border border-amber-500/25 rounded-lg p-3.5 space-y-1.5">
                                        <div className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
                                          {b.type === 'summary' ? 'Reasoning Summary' : 'Full Chain of Thought'}
                                        </div>
                                        <div className="text-[13.5px] text-slate-100 whitespace-pre-wrap break-words leading-relaxed">
                                          {b.text}
                                        </div>
                                      </div>
                                    )
                                  )}
                                </div>
                              ) : (
                                <div className="bg-[#090d16] border border-amber-500/25 rounded-lg p-3.5 text-[13.5px] text-slate-100 whitespace-pre-wrap break-words leading-relaxed">
                                  {c.reasoning}
                                </div>
                              )
                            ) : (
                              <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-3 text-slate-300 leading-relaxed">
                                {describeUnavailableReasoning(c)}
                              </div>
                            )}

                            <div className="bg-amber-500/8 border border-amber-500/30 rounded-lg px-3 py-2">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300 mb-0.5">
                                Scratchpad Note Saved for Next Turn
                              </div>
                              <div className="text-[13px] text-amber-50">
                                {c.note ? `"${c.note}"` : <span className="text-slate-400 italic">(No note written)</span>}
                              </div>
                            </div>
                          </div>
                        </section>

                        {/* 3. DECISION */}
                        <section className="rounded-xl border border-emerald-500/35 bg-slate-900/50 overflow-hidden">
                          <div className="px-3.5 py-2 bg-emerald-500/10 border-b border-emerald-500/25 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-emerald-200">
                            <span className="flex items-center gap-1.5">
                              <ArrowRight className="w-3.5 h-3.5 text-emerald-400" />
                              3. Decision —{' '}
                              {c.appliedSec !== null
                                ? `Applied at ${formatSecPrecise(c.appliedSec)}`
                                : 'Not Applied Before Match End'}
                            </span>
                            <span className="font-mono-num text-[11px] text-emerald-200 font-medium">
                              {nonNote.length} order change{nonNote.length === 1 ? '' : 's'}
                            </span>
                          </div>
                          <div className="p-3.5 space-y-2.5 text-xs">
                            {nonNote.length === 0 ? (
                              <div className="bg-slate-950/70 border border-slate-800 rounded-lg px-3 py-2 text-slate-400 italic">
                                {c.outcome === 'unapplied'
                                  ? 'Reply did not take effect before the match ended.'
                                  : c.outcome === 'all_rejected'
                                    ? 'No valid orders in reply — previous standing orders stayed in force.'
                                    : 'No gameplay order fields changed — previous standing orders kept.'}
                              </div>
                            ) : (
                              <div className="bg-slate-950/85 border border-slate-800 rounded-lg divide-y divide-slate-800/80 font-mono-num">
                                {nonNote.map((ch) => (
                                  <div key={ch.field} className="px-3 py-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                    <span className="font-bold text-amber-200 min-w-[90px]">{ch.field}:</span>
                                    <span className="text-slate-400 line-through decoration-slate-600">
                                      {formatOrderValue(ch.field, ch.before, match.players)}
                                    </span>
                                    <span className="text-emerald-400 font-bold">→</span>
                                    <span className="text-emerald-200 font-semibold">
                                      {formatOrderValue(ch.field, ch.after, match.players)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}

                            <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-3 font-mono-num text-[11.5px] text-slate-200 space-y-1">
                              <div>
                                <span className="text-slate-400 font-sans">Stance: </span>
                                <strong className="text-amber-200 uppercase">{c.ordersAfter.stance}</strong>
                                {c.ordersAfter.target !== null && (
                                  <span className="text-rose-300">
                                    {' '}→ Slot {c.ordersAfter.target} ({match.players[c.ordersAfter.target]})
                                  </span>
                                )}
                                <span className="text-slate-500"> • </span>
                                <span className="text-slate-400 font-sans">Villagers: </span>
                                {c.ordersAfter.villagers} • advanceAge={String(c.ordersAfter.advanceAge)} • relics={String(c.ordersAfter.collectRelics)}
                              </div>
                              <div>
                                <span className="text-slate-400 font-sans">Gather: </span>
                                {formatBagCompact(c.ordersAfter.gather)} •{' '}
                                <span className="text-slate-400 font-sans">Priority: </span>
                                <span className="text-sky-200">{c.ordersAfter.priority.join(' > ')}</span>
                              </div>
                              <div>
                                <span className="text-slate-400 font-sans">Build: </span>
                                {c.ordersAfter.build.length > 0 ? c.ordersAfter.build.join(' → ') : 'none'} •{' '}
                                <span className="text-slate-400 font-sans">Research: </span>
                                {c.ordersAfter.research.length > 0 ? c.ordersAfter.research.join(' → ') : 'none'} •{' '}
                                <span className="text-slate-400 font-sans">Army: </span>
                                {formatCountsCompact(c.ordersAfter.army)}
                              </div>
                            </div>

                            {c.rejected.length > 0 && (
                              <div className="bg-rose-500/12 border border-rose-400/45 rounded-lg px-3 py-2 text-rose-200">
                                <strong>Validation Rejected:</strong> <span className="font-mono-num">{c.rejected.join('; ')}</span>
                              </div>
                            )}
                            {c.blockedAfter.length > 0 && (
                              <div className="bg-amber-500/10 border border-amber-400/40 rounded-lg px-3 py-2 text-amber-200">
                                <strong>In-Game Execution Blocked After Apply:</strong>{' '}
                                <span className="font-mono-num">{c.blockedAfter.join('; ')}</span>
                              </div>
                            )}
                            {c.rawContent && (
                              <details open={Boolean(c.problem) || c.rejected.length > 0}>
                                <summary className="cursor-pointer text-[11px] font-semibold text-emerald-300 inline-flex items-center gap-1">
                                  <FileJson className="w-3.5 h-3.5" />
                                  Raw Model Reply JSON
                                </summary>
                                <pre className="mt-2 bg-slate-950 border border-slate-800 rounded-lg p-3 text-[11px] font-mono-num text-emerald-100/90 whitespace-pre-wrap break-all leading-relaxed">
                                  {c.rawContent}
                                </pre>
                              </details>
                            )}
                          </div>
                        </section>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default ChainsPage;
