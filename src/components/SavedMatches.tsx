import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Brain, ChartScatter, Film, FolderOpen, Play, Trash2 } from 'lucide-react';
import { parseSavedMatch, SavedMatch, SavedMatchSummary } from '../bench/replay';
import { canDeleteSavedMatches, deleteSavedMatch } from '../bench/savedMatchApi';
import { formatClock } from './TelemetryDock';

interface SavedMatchesProps {
  onWatch: (match: SavedMatch) => void;
  onReadChains?: (file: string) => void;
  onChanged?: () => void;
}

export const SavedMatches: React.FC<SavedMatchesProps> = ({ onWatch, onReadChains, onChanged }) => {
  const [matches, setMatches] = useState<SavedMatchSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<string | null>(null);
  const [deletingFile, setDeletingFile] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      // Written by the benchmark and served by the dev server straight from the project folder
      const list = await (await fetch('/bench-results/index.json', { cache: 'no-store' })).json();
      setMatches(Array.isArray(list) ? list : []);
    } catch {
      // No match saved yet, or a static build, where only the file picker works
      setMatches([]);
    }
  }, []);

  useEffect(() => {
    void refresh();
    // Coming back from the terminal should show the match that just finished
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  const open = async (read: () => Promise<string>) => {
    setError(null);
    try {
      onWatch(parseSavedMatch(await read()));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const openListed = (file: string) =>
    open(async () => {
      const res = await fetch(`/bench-results/${encodeURIComponent(file)}`);
      if (!res.ok) throw new Error(`Could not open ${file}`);
      return res.text();
    });

  const handleDelete = async (file: string) => {
    setError(null);
    setDeletingFile(file);
    try {
      await deleteSavedMatch(file);
      setConfirmDeleteFile(null);
      setMatches((prev) => (prev ? prev.filter((m) => m.file !== file) : prev));
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDeletingFile(null);
    }
  };

  return (
    <section className="max-w-[1480px] mx-auto px-4 sm:px-6 pt-6">
      <div className="imperial-panel rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-amber-50 flex items-center gap-2">
              <Film className="w-4 h-4 text-amber-400" />
              Watch a saved match
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Matches played with <code className="text-amber-200">npm run bench</code>. Replay alongside every turn&apos;s full Question → Reasoning (CoT) → Decision chain, or open the dedicated full-page CoT reader.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
          <a
            href="#analysis"
            className="px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 flex items-center gap-1.5"
          >
            <ChartScatter className="w-3.5 h-3.5" />
            Analyze all matches
          </a>
          <a
            href="#chains"
            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/50 text-amber-100 flex items-center gap-1.5"
          >
            <Brain className="w-3.5 h-3.5 text-amber-300" />
            Read CoT chains
          </a>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
            Open a file
          </button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void open(() => file.text());
            }}
          />
        </div>

        {error && (
          <p role="alert" className="mt-3 text-xs text-rose-300">
            {error}
          </p>
        )}

        {matches === null && (
          <p className="mt-3 text-xs text-slate-400">Loading saved matches...</p>
        )}

        {matches !== null && matches.length === 0 && (
          <p className="mt-3 text-xs text-slate-400">No saved matches yet. They appear here when a benchmark match ends.</p>
        )}

        {matches !== null && matches.length > 0 && (
          <ul className="mt-3 space-y-1.5 max-h-72 overflow-y-auto">
            {matches.map((m) => (
              <li key={m.file} className="flex items-stretch gap-1.5">
                <button
                  onClick={() => void openListed(m.file)}
                  className="flex-1 text-left px-3 py-2 rounded-lg bg-slate-900/65 hover:bg-slate-800/70 border border-slate-700/60 hover:border-amber-500/40 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs cursor-pointer transition"
                >
                  <Play className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="font-semibold text-slate-100">{m.players.join(' vs ')}</span>
                  <span className={m.winner ? 'text-amber-200' : 'text-slate-400'}>
                    {m.winner ? `Winner: ${m.winner}` : m.aborted ? 'Stopped early' : 'No winner'}
                  </span>
                  {typeof m.cotTurns === 'number' && m.cotTurns > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-[10px] font-semibold">
                      Full CoT ({m.cotTurns})
                    </span>
                  )}
                  <span className="ml-auto font-mono-num text-slate-400">
                    {formatClock(m.seconds)} • ${m.spentUsd.toFixed(3)} • {new Date(m.savedAt).toLocaleString()}
                  </span>
                </button>
                <a
                  href={`#chains/${encodeURIComponent(m.file)}`}
                  onClick={(e) => {
                    if (onReadChains) {
                      e.preventDefault();
                      onReadChains(m.file);
                    }
                  }}
                  title="Open this match's full Question -> Reasoning (CoT) -> Decision chains on a separate full page"
                  className="px-2.5 py-2 rounded-lg bg-slate-900/80 hover:bg-amber-500/20 border border-slate-700/70 hover:border-amber-400/60 text-[11px] font-semibold text-amber-200 flex items-center gap-1 shrink-0 transition"
                >
                  <Brain className="w-3.5 h-3.5 text-amber-400" />
                  <span className="hidden sm:inline">Read CoT</span>
                </a>
                {canDeleteSavedMatches &&
                  (confirmDeleteFile === m.file ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => void handleDelete(m.file)}
                        disabled={deletingFile === m.file}
                        className="px-2.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer transition"
                      >
                        {deletingFile === m.file ? 'Deleting…' : 'Confirm'}
                      </button>
                      <button
                        onClick={() => setConfirmDeleteFile(null)}
                        disabled={deletingFile === m.file}
                        className="px-2 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[11px] cursor-pointer transition"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmDeleteFile(m.file)}
                      title={`Delete ${m.file} from bench-results/`}
                      aria-label={`Delete ${m.file}`}
                      className="px-2 py-2 rounded-lg bg-slate-900/80 hover:bg-rose-500/20 border border-slate-700/70 hover:border-rose-400/60 text-slate-400 hover:text-rose-200 flex items-center shrink-0 cursor-pointer transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  ))}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};
