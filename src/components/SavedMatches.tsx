import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChartScatter, Film, FolderOpen, Play } from 'lucide-react';
import { parseSavedMatch, SavedMatch, SavedMatchSummary } from '../bench/replay';
import { formatClock } from './TelemetryDock';

interface SavedMatchesProps {
  onWatch: (match: SavedMatch) => void;
}

export const SavedMatches: React.FC<SavedMatchesProps> = ({ onWatch }) => {
  const [matches, setMatches] = useState<SavedMatchSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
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
              Matches played with <code className="text-amber-200">npm run bench</code>. Watching is free: no model is called.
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

        {matches.length === 0 && (
          <p className="mt-3 text-xs text-slate-400">No saved matches yet. They appear here when a benchmark match ends.</p>
        )}

        {matches.length > 0 && (
          <ul className="mt-3 space-y-1.5 max-h-64 overflow-y-auto">
            {matches.map((m) => (
              <li key={m.file}>
                <button
                  onClick={() => void openListed(m.file)}
                  className="w-full text-left px-3 py-2 rounded-lg bg-slate-900/65 hover:bg-slate-800/70 border border-slate-700/60 hover:border-amber-500/40 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs cursor-pointer transition"
                >
                  <Play className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="font-semibold text-slate-100">{m.players.join(' vs ')}</span>
                  <span className={m.winner ? 'text-amber-200' : 'text-slate-400'}>
                    {m.winner ? `Winner: ${m.winner}` : m.aborted ? 'Stopped early' : 'No winner'}
                  </span>
                  <span className="ml-auto font-mono-num text-slate-400">
                    {formatClock(m.seconds)} • ${m.spentUsd.toFixed(3)} • {new Date(m.savedAt).toLocaleString()}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};
