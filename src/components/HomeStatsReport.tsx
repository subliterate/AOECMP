import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BarChart3, ChartScatter, Download, ExternalLink, Maximize2, Minimize2, RefreshCw } from 'lucide-react';
import { metricStats, silentModels, summarize, tournamentDiagnostics } from '../analysis/analyze';
import { findInsights } from '../analysis/insights';
import { listSavedMatches, loadGames } from '../analysis/load';
import { buildAllDossiers } from '../analysis/modelProfile';
import { formatHtmlStatsReport } from '../analysis/report';

interface HomeStatsReportProps {
  /** Increment when matches are added or deleted so the attached HTML report refreshes automatically */
  refreshKey?: number;
}

export const HomeStatsReport: React.FC<HomeStatsReportProps> = ({ refreshKey = 0 }) => {
  const [html, setHtml] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ matches: number; models: number; source: 'server' | 'browser' } | null>(null);
  const [loading, setLoading] = useState(true);
  const [progressText, setProgressText] = useState('Building live statistical HTML report…');
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [frameHeight, setFrameHeight] = useState(640);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const syncFrameHeight = useCallback(() => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc?.body) return;
    const h = Math.max(360, doc.documentElement.scrollHeight, doc.body.scrollHeight);
    setFrameHeight(expanded ? h + 20 : Math.min(760, h + 20));
  }, [expanded]);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/stats-report.html', { cache: 'no-store' });
      const contentType = res.headers.get('content-type') ?? '';
      if (res.ok && contentType.includes('text/html') && res.headers.has('x-stats-matches')) {
        const text = await res.text();
        setHtml(text);
        setMeta({
          matches: Number(res.headers.get('x-stats-matches') ?? 0),
          models: Number(res.headers.get('x-stats-models') ?? 0),
          source: 'server',
        });
        setLoading(false);
        return;
      }
    } catch {
      // Static build or offline — fall through to in-browser worker computation
    }

    try {
      const files = await listSavedMatches();
      if (files.length === 0) {
        setHtml(null);
        setMeta({ matches: 0, models: 0, source: 'browser' });
        setLoading(false);
        return;
      }
      await new Promise<void>((resolve) => {
        loadGames(files, (p) => {
          setProgressText(`Measuring matches in browser: ${p.done} of ${p.total}…`);
          if (p.done < p.total) return;
          const usable = p.games.filter((g) => g.replayOk && g.winnerSlot !== null);
          const real = usable.filter((g) => g.players.every((pl) => pl.kind === 'model'));
          const games = real.length > 0 ? real : usable;
          if (games.length === 0) {
            setHtml(null);
            setMeta({ matches: 0, models: 0, source: 'browser' });
          } else {
            const models = summarize(games);
            const silent = silentModels(games);
            const leaveOut = models.length - silent.size >= 2 ? silent : new Set<string>();
            const stats = metricStats(games, leaveOut);
            const insights = findInsights(games, models, stats);
            const diag = tournamentDiagnostics(games, models);
            const dossiers = buildAllDossiers(games, models);
            setHtml(formatHtmlStatsReport(games, dossiers, diag, insights));
            setMeta({ matches: games.length, models: dossiers.length, source: 'browser' });
          }
          resolve();
        });
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport, refreshKey]);

  useEffect(() => {
    const onFocus = () => void loadReport();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loadReport]);

  useEffect(() => {
    syncFrameHeight();
  }, [expanded, html, syncFrameHeight]);

  const handleIframeLoad = () => {
    syncFrameHeight();
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    // Re-sync height when the user clicks <details> model dossiers open/closed inside the HTML report
    doc.addEventListener('toggle', syncFrameHeight, true);
  };

  const handleDownload = () => {
    if (!html) return;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aoecmp-stats-report.html';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section id="stats-report" className="max-w-[1480px] mx-auto px-4 sm:px-6 pt-5">
      <div className="imperial-panel rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-amber-50 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-amber-400" />
              Live Statistical HTML Report
              {meta && meta.matches > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-200 text-[11px] font-sans font-semibold tabular-nums">
                  {meta.matches} matches · {meta.models} models
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Automatically generated from <code className="text-amber-200">bench-results/</code> (same HTML output as <code className="text-amber-200">npm run stats -- --format html</code>). Click any model row below to expand its full dossier.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void loadReport()}
              disabled={loading}
              title="Refresh statistical HTML report"
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {html && (
              <>
                <button
                  onClick={() => setExpanded((v) => !v)}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer"
                >
                  {expanded ? <Minimize2 className="w-3.5 h-3.5 text-sky-400" /> : <Maximize2 className="w-3.5 h-3.5 text-sky-400" />}
                  {expanded ? 'Compact view' : 'Expand full height'}
                </button>
                {meta?.source === 'server' && (
                  <a
                    href="/api/stats-report.html"
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-amber-400" />
                    Open standalone HTML
                  </a>
                )}
                <button
                  onClick={handleDownload}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-400" />
                  Download HTML
                </button>
              </>
            )}
            <a
              href="#analysis"
              className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 flex items-center gap-1.5"
            >
              <ChartScatter className="w-3.5 h-3.5" />
              Interactive Charts &amp; Compare
            </a>
          </div>
        </div>

        {error && (
          <p role="alert" className="mt-3 text-xs text-rose-300">
            Could not generate statistical HTML report: {error}
          </p>
        )}

        {loading && !html && (
          <p className="mt-4 py-8 text-center text-xs text-slate-400">{progressText}</p>
        )}

        {!loading && meta && meta.matches === 0 && (
          <p className="mt-3 text-xs text-slate-400">
            No completed benchmark matches yet. Run <code className="text-amber-200">npm run bench</code> and this HTML report will populate automatically.
          </p>
        )}

        {html && meta && meta.matches > 0 && (
          <div className="mt-4 rounded-xl overflow-hidden border border-slate-700/70 bg-[#0b0f19]">
            <iframe
              ref={iframeRef}
              title="AOECMP Comprehensive Statistical HTML Report"
              srcDoc={html}
              onLoad={handleIframeLoad}
              className="w-full block border-0 bg-[#0b0f19]"
              style={{ height: frameHeight }}
            />
          </div>
        )}
      </div>
    </section>
  );
};
