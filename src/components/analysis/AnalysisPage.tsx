import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRightLeft, BarChart3, Download, FolderOpen, UserCheck } from 'lucide-react';
import { metricStats, modelNames, silentModels, summarize, tournamentDiagnostics } from '../../analysis/analyze';
import { GameRecord } from '../../analysis/extract';
import { findInsights, shortName } from '../../analysis/insights';
import { fromUpload, listSavedMatches, loadGames, LoadProgress, MatchFile } from '../../analysis/load';
import { buildAllDossiers, createAnalysisContext } from '../../analysis/modelProfile';
import { formatFullReportJson, formatFullReportMarkdown, formatHtmlStatsReport, formatLeaderboardCsv } from '../../analysis/report';
import { sum } from '../../analysis/stats';
import { parseSavedMatch, SavedMatch } from '../../bench/replay';
import { canDeleteSavedMatches, deleteSavedMatch } from '../../bench/savedMatchApi';
import { IdentityProvider, ModelLegend, Segmented, Select, TipProvider } from './kit';
import { LeaderboardSection } from './LeaderboardCard';
import { ModelCompareView } from './ModelCompareView';
import { ModelDossierView } from './ModelDossierView';
import { Findings, Heading, MatchTable, Methods, pct, Reasons, Results, SectionProps, Style, Thinking, Unfolding } from './sections';

interface AnalysisPageProps {
  onWatch: (match: SavedMatch) => void;
}

const lineup = (g: GameRecord) => g.players.map((p) => p.name).sort().join(' | ');
const SECTIONS = [
  ['leaderboard', 'Leaderboard'],
  ['findings', 'Findings'],
  ['results', 'Who wins'],
  ['unfolding', 'Match flow'],
  ['reasons', 'Why'],
  ['style', 'Playing style'],
  ['thinking', 'Thinking'],
  ['matches', 'Matches'],
] as const;

type AnalysisTab = 'overview' | 'dossier' | 'compare';

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const AnalysisPage: React.FC<AnalysisPageProps> = ({ onWatch }) => {
  const [files, setFiles] = useState<MatchFile[] | null>(null);
  const [progress, setProgress] = useState<LoadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const found = await listSavedMatches();
    setFiles((old) => {
      const uploads = (old ?? []).filter((f) => f.uploaded && !found.some((x) => x.name === f.name));
      const next = [...found, ...uploads];
      // Keep the same list when nothing changed, so returning to the tab does not restart the work
      return old && old.map((f) => f.name + f.stamp).join() === next.map((f) => f.name + f.stamp).join() ? old : next;
    });
  }, []);

  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);
  useEffect(() => (files ? loadGames(files, setProgress) : undefined), [files]);

  const watch = async (file: string) => {
    try {
      onWatch(parseSavedMatch(await files!.find((f) => f.name === file)!.read()));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const removeMatch = async (file: string) => {
    setError(null);
    const entry = files?.find((f) => f.name === file);
    if (!entry) return;
    try {
      if (!entry.uploaded) await deleteSavedMatch(file);
      setFiles((old) => (old ? old.filter((f) => f.name !== file) : old));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const ready = progress !== null && files !== null && progress.done === progress.total;
  return (
    <div className="min-h-screen text-slate-100">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 pb-16">
        <header className="pt-6 pb-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <a href="#" className="text-xs text-slate-400 hover:text-slate-200 inline-flex items-center gap-1.5"><ArrowLeft className="w-3.5 h-3.5" />Start page</a>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-amber-50 mt-2">Comprehensive Model Statistical Analysis</h1>
            <p className="text-sm text-slate-400 mt-1">Tournament ratings, full per-model dossiers, head-to-head inference, and CoT economics over every saved match.</p>
          </div>
          <button onClick={() => picker.current?.click()} className="px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer">
            <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
            Add match files
          </button>
          <input
            ref={picker}
            type="file"
            multiple
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const added = [...(e.target.files ?? [])].filter((f) => f.name !== 'index.json').map(fromUpload);
              e.target.value = '';
              setFiles((old) => [...(old ?? []).filter((f) => !added.some((a) => a.name === f.name)), ...added]);
            }}
          />
        </header>
        {error && <p role="alert" className="text-sm text-rose-300 mb-3">{error}</p>}
        {!ready ? (
          <div className="py-20 max-w-md mx-auto text-center">
            <p className="text-sm text-slate-200">{progress?.total ? `Replaying matches to measure them: ${progress.done} of ${progress.total}` : 'Looking for saved matches'}</p>
            <div className="h-1.5 rounded-full bg-slate-800 mt-3 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={progress?.total ?? 0} aria-valuenow={progress?.done ?? 0}>
              <div className="h-full bg-amber-500 transition-all" style={{ width: `${progress?.total ? (progress.done / progress.total) * 100 : 0}%` }} />
            </div>
            <p className="text-xs text-slate-400 mt-3">Needed once per match. Cached locally in your browser; no model is called.</p>
          </div>
        ) : (
          <Report
            progress={progress}
            onWatch={(f) => void watch(f)}
            onDelete={canDeleteSavedMatches ? (f) => void removeMatch(f) : undefined}
          />
        )}
      </div>
    </div>
  );
};

const Report: React.FC<{
  progress: LoadProgress;
  onWatch: (file: string) => void;
  onDelete?: (file: string) => void;
}> = ({ progress, onWatch, onDelete }) => {
  const usable = useMemo(() => progress.games.filter((g) => g.replayOk && g.winnerSlot !== null), [progress]);
  const stopped = progress.games.filter((g) => g.winnerSlot === null).length;
  const changed = progress.games.filter((g) => g.winnerSlot !== null && !g.replayOk).length;
  const allNames = useMemo(() => modelNames(progress.games), [progress]);
  const hasReal = usable.some((g) => g.players.every((p) => p.kind === 'model'));

  const [tab, setTab] = useState<AnalysisTab>('overview');
  const [who, setWho] = useState(hasReal ? 'real' : 'all');
  const [seed, setSeed] = useState('all');
  const [effort, setEffort] = useState('all');
  const [minMatches, setMinMatches] = useState('1');
  const [keepSilent, setKeepSilent] = useState(false);
  const [metric, setMetric] = useState('attacking');
  const [selectedModel, setSelectedModel] = useState('');
  const [compareA, setCompareA] = useState('');
  const [compareB, setCompareB] = useState('');

  const games = useMemo(
    () =>
      usable.filter(
        (g) =>
          (who === 'all' || (who === 'real' ? g.players.every((p) => p.kind === 'model') : lineup(g) === who)) &&
          (seed === 'all' || g.seed === seed) &&
          (effort === 'all' || g.effort === effort)
      ),
    [usable, who, seed, effort]
  );
  const names = useMemo(() => allNames.filter((n) => games.some((g) => g.players.some((p) => p.name === n))), [allNames, games]);
  const silent = useMemo(() => silentModels(games), [games]);
  const leaveOut = useMemo(() => (keepSilent || names.length - silent.size < 2 ? new Set<string>() : silent), [keepSilent, silent, names]);
  const models = useMemo(() => summarize(games), [games]);
  const stats = useMemo(() => metricStats(games, leaveOut), [games, leaveOut]);
  const insights = useMemo(() => findInsights(games, models, stats), [games, models, stats]);
  const diag = useMemo(() => tournamentDiagnostics(games, models), [games, models]);
  const ctx = useMemo(() => createAnalysisContext(games, models), [games, models]);
  const allDossiers = useMemo(() => buildAllDossiers(games, models), [games, models]);
  const minM = Number(minMatches) || 1;
  const dossiers = useMemo(() => allDossiers.filter((d) => d.summary.matches >= minM), [allDossiers, minM]);

  const activeModel = selectedModel && allDossiers.some((d) => d.name === selectedModel) ? selectedModel : (allDossiers[0]?.name ?? '');
  const activeCmpA = compareA && allDossiers.some((d) => d.name === compareA) ? compareA : (allDossiers[0]?.name ?? '');
  const activeCmpB = compareB && allDossiers.some((d) => d.name === compareB) && compareB !== activeCmpA
    ? compareB
    : (allDossiers.find((d) => d.name !== activeCmpA)?.name ?? activeCmpA);

  const openDossier = (name: string) => {
    setSelectedModel(name);
    setTab('dossier');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openCompare = (a: string, b: string) => {
    setCompareA(a);
    setCompareB(b);
    setTab('compare');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const explore = (key: string) => {
    setMetric(key);
    setTab('overview');
    setTimeout(() => document.getElementById('explorer')?.scrollIntoView({ behavior: 'smooth' }), 40);
  };

  if (progress.games.length === 0) {
    return (
      <div className="py-20 text-center text-sm text-slate-300">
        <p>No saved matches yet.</p>
        <p className="mt-2 text-slate-400">Play some with <code className="text-amber-200">npm run bench</code>, or use Add match files.</p>
        <Problems progress={progress} stopped={stopped} changed={changed} />
      </div>
    );
  }

  const props: SectionProps = { games, names, models, stats, leaveOut, metric, setMetric, onWatch, onInspectModel: openDossier };
  const replies = sum(games.map((g) => sum(g.players.map((p) => p.replies.length))));
  const cost = sum(models.map((m) => m.cost));
  const seeds = [...new Set(usable.map((g) => g.seed))].sort();
  const efforts = [...new Set(usable.map((g) => g.effort))].sort();
  const best = models[0];
  const maxPlayed = Math.max(1, ...allDossiers.map((d) => d.summary.matches));

  return (
    <IdentityProvider names={allNames}>
      {/* Inside, because tooltips show model colours too */}
      <TipProvider>
        {/* Filter bar + Export controls */}
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 py-3 border-y border-slate-800">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Select label="Players" value={who} onChange={setWho}>
              {hasReal && <option value="real">All matches between real models</option>}
              <option value="all">All matches, including scripted players</option>
              {[...new Set(usable.map(lineup))].map((l) => <option key={l} value={l}>{l.split(' | ').map(shortName).join(', ')}</option>)}
            </Select>
            {seeds.length > 1 && (
              <Select label="Map" value={seed} onChange={setSeed}>
                <option value="all">All maps</option>
                {seeds.map((s) => <option key={s}>{s}</option>)}
              </Select>
            )}
            {efforts.length > 1 && (
              <Select label="Effort" value={effort} onChange={setEffort}>
                <option value="all">All levels</option>
                {efforts.map((s) => <option key={s}>{s}</option>)}
              </Select>
            )}
            {maxPlayed >= 6 && (
              <Select label="Min matches" value={minMatches} onChange={setMinMatches}>
                <option value="1">All models ({allDossiers.length})</option>
                <option value="3">3+ matches ({allDossiers.filter((d) => d.summary.matches >= 3).length})</option>
                <option value="6">6+ matches ({allDossiers.filter((d) => d.summary.matches >= 6).length})</option>
                {maxPlayed >= 9 && <option value="9">9+ matches ({allDossiers.filter((d) => d.summary.matches >= 9).length})</option>}
              </Select>
            )}
            {silent.size > 0 && names.length - silent.size >= 2 && (
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input type="checkbox" checked={!keepSilent} onChange={(e) => setKeepSilent(!e.target.checked)} className="accent-amber-500" />
                Leave {[...silent].map(shortName).join(', ')} out of "why" stats
              </label>
            )}
          </div>

          {games.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-400 mr-1 inline-flex items-center gap-1"><Download className="w-3 h-3" />Export:</span>
              <button
                onClick={() => downloadFile('aoecmp-leaderboard.csv', formatLeaderboardCsv(dossiers), 'text/csv')}
                className="px-2 py-1 rounded-md text-[11px] bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
              >
                CSV
              </button>
              <button
                onClick={() => downloadFile('aoecmp-stats-report.md', formatFullReportMarkdown(games, dossiers, diag, insights), 'text/markdown')}
                className="px-2 py-1 rounded-md text-[11px] bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
              >
                Markdown
              </button>
              <button
                onClick={() => downloadFile('aoecmp-stats-report.html', formatHtmlStatsReport(games, dossiers, diag, insights), 'text/html')}
                className="px-2 py-1 rounded-md text-[11px] bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
              >
                HTML
              </button>
              <button
                onClick={() => downloadFile('aoecmp-stats-report.json', formatFullReportJson(games, dossiers, diag, insights), 'application/json')}
                className="px-2 py-1 rounded-md text-[11px] bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
              >
                JSON
              </button>
            </div>
          )}
        </div>

        {games.length === 0 ? (
          <p className="py-16 text-center text-sm text-slate-300">No matches fit these filters.</p>
        ) : (
          <>
            {/* Mode Switcher Tabs + Sticky Sub-Nav */}
            <nav aria-label="Analysis views" className="sticky top-0 z-30 -mx-4 sm:-mx-6 px-4 sm:px-6 py-2.5 bg-[#0a0d14]/95 backdrop-blur border-b border-slate-800 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
              <div className="flex flex-wrap items-center gap-4">
                <Segmented
                  label="Analysis mode"
                  value={tab}
                  onChange={setTab}
                  options={[
                    { id: 'overview', label: 'Field Overview' },
                    { id: 'dossier', label: `Model Dossier (${shortName(activeModel)})` },
                    ...(allDossiers.length >= 2 ? [{ id: 'compare' as const, label: 'Compare 2 Models' }] : []),
                  ]}
                />
                {tab === 'overview' && (
                  <div className="hidden xl:flex flex-wrap gap-x-3.5 gap-y-1">
                    {SECTIONS.map(([id, label]) => (
                      <button key={id} onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })} className="text-xs text-slate-400 hover:text-white cursor-pointer">{label}</button>
                    ))}
                  </div>
                )}
              </div>
              {tab === 'overview' && <ModelLegend names={models.map((m) => m.name)} maxVisible={7} />}
              {tab !== 'overview' && (
                <div className="flex items-center gap-3 text-xs text-slate-400">
                  <span className="inline-flex items-center gap-1"><BarChart3 className="w-3.5 h-3.5 text-amber-400" />{games.length} matches</span>
                  <span className="inline-flex items-center gap-1"><UserCheck className="w-3.5 h-3.5 text-sky-400" />{allDossiers.length} models</span>
                  {tab === 'dossier' && allDossiers.length >= 2 && (
                    <button onClick={() => openCompare(activeModel, activeCmpB === activeModel ? (allDossiers.find((d) => d.name !== activeModel)?.name ?? activeModel) : activeCmpB)} className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200 cursor-pointer">
                      <ArrowRightLeft className="w-3.5 h-3.5" />Compare
                    </button>
                  )}
                </div>
              )}
            </nav>

            {tab === 'dossier' && (
              <div className="pt-5">
                <ModelDossierView
                  dossiers={allDossiers}
                  selectedModel={activeModel}
                  onSelectModel={setSelectedModel}
                  onCompareWith={(other) => openCompare(activeModel, other)}
                  onExploreMetric={explore}
                  onWatch={onWatch}
                />
              </div>
            )}

            {tab === 'compare' && (
              <div className="pt-5">
                <ModelCompareView
                  games={games}
                  ctx={ctx}
                  dossiers={allDossiers}
                  modelA={activeCmpA}
                  modelB={activeCmpB}
                  onChangeA={setCompareA}
                  onChangeB={setCompareB}
                  onInspectModel={openDossier}
                  onWatch={onWatch}
                />
              </div>
            )}

            {tab === 'overview' && (
              <>
                <dl className="flex flex-wrap items-end gap-x-10 gap-y-4 pt-6">
                  <div>
                    <dt className="text-xs text-slate-400">Top rated: <button onClick={() => openDossier(best.name)} className="text-sky-300 hover:underline cursor-pointer">{shortName(best.name)}</button></dt>
                    <dd className="text-4xl sm:text-5xl font-semibold text-slate-50 mt-1 tabular-nums">
                      {Math.round(best.rating.value)}
                      <span className="text-base font-normal text-slate-400 ml-2">Elo · {pct(best.winRate.value)} wins ({best.wins}/{best.matches})</span>
                    </dd>
                  </div>
                  {[
                    ['Matches', String(games.length)],
                    ['Models', String(models.length)],
                    ['Model replies', replies.toLocaleString('en-US')],
                    ['Total cost', `$${cost.toFixed(2)}`],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-xs text-slate-400">{k}</dt>
                      <dd className="text-2xl font-semibold text-slate-100 mt-1 tabular-nums">{v}</dd>
                    </div>
                  ))}
                </dl>
                <Problems progress={progress} stopped={stopped} changed={changed} />

                <Heading id="leaderboard" title="Model leaderboard & Pareto frontiers">Sortable tournament standings, 6-axis capability summaries, and cost/speed efficiency frontiers. Click any model to open its full dossier.</Heading>
                <div className="mt-4">
                  <LeaderboardSection
                    dossiers={dossiers}
                    diag={diag}
                    onInspectModel={openDossier}
                    onCompareModels={openCompare}
                  />
                </div>

                <Heading id="findings" title="What the matches show">Written from the statistics below, each with how strong its evidence is.</Heading>
                <div className="mt-4"><Findings insights={insights} onExplore={explore} /></div>

                <Heading id="results" title="Who wins">Results with their uncertainty. With few matches the true strength of a model can be far from its record.</Heading>
                <div className="mt-4"><Results {...props} /></div>

                <Heading id="unfolding" title="How matches unfold">Where the players pull apart, and when it becomes too late to come back.</Heading>
                <div className="mt-4"><Unfolding {...props} /></div>

                <Heading id="reasons" title="Why they win or lose">Which behaviour goes with good results, and which models show it.</Heading>
                <div className="mt-4"><Reasons {...props} /></div>

                <Heading id="style" title="Playing style">What each model chooses to do, apart from whether it works.</Heading>
                <div className="mt-4"><Style {...props} /></div>

                <Heading id="thinking" title="Thinking time, tokens and cost">The game keeps running while a model thinks, so slow or failed replies cost it more than money.</Heading>
                <div className="mt-4"><Thinking {...props} /></div>

                <Heading id="matches" title="All matches">The matches behind these numbers. Watch any of them again.</Heading>
                <div className="mt-4"><MatchTable games={games} onWatch={onWatch} onDelete={onDelete} /></div>

                <Heading id="methods" title="How to read this">Methods and limits.</Heading>
                <div className="mt-4"><Methods matches={games.length} /></div>
              </>
            )}
          </>
        )}
      </TipProvider>
    </IdentityProvider>
  );
};

const Problems: React.FC<{ progress: LoadProgress; stopped: number; changed: number }> = ({ progress, stopped, changed }) => {
  const notes = [
    stopped > 0 && `${stopped} ${stopped === 1 ? 'match was' : 'matches were'} stopped early and left out, because there was no result.`,
    changed > 0 && `${changed} ${changed === 1 ? 'match was' : 'matches were'} left out, because the game has changed since and no longer replays ${changed === 1 ? 'it' : 'them'} exactly.`,
    ...progress.failed.map((f) => `${f.name} could not be read: ${f.error}`),
  ].filter(Boolean);
  return notes.length === 0 ? null : (
    <ul className="mt-4 text-xs text-amber-200 space-y-1">{notes.map((n) => <li key={String(n)}>{n}</li>)}</ul>
  );
};

export default AnalysisPage;
