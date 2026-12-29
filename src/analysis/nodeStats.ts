import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { metricStats, silentModels, summarize, tournamentDiagnostics } from './analyze';
import { EXTRACT_VERSION, extractGame, FullMatch, GameRecord } from './extract';
import { findInsights } from './insights';
import { buildAllDossiers } from './modelProfile';
import { formatHtmlStatsReport } from './report';

interface DiskCache {
  version: number;
  entries: Record<string, { stamp: string; game: GameRecord }>;
}

const CACHE_PATH = resolve('node_modules/.cache/aoecmp-stats-cache.json');

function loadCache(): DiskCache {
  try {
    const raw = JSON.parse(readFileSync(CACHE_PATH, 'utf8')) as DiskCache;
    if (raw.version === EXTRACT_VERSION && raw.entries && typeof raw.entries === 'object') return raw;
  } catch {
    // Missing or invalid cache — start fresh
  }
  return { version: EXTRACT_VERSION, entries: {} };
}

function saveCache(cache: DiskCache): void {
  try {
    mkdirSync(dirname(CACHE_PATH), { recursive: true });
    writeFileSync(CACHE_PATH, JSON.stringify(cache));
  } catch {
    // Non-fatal if cache cannot be written
  }
}

export function dirSignature(dir = 'bench-results'): string {
  const absDir = resolve(dir);
  if (!existsSync(absDir)) return 'empty';
  return readdirSync(absDir)
    .filter((f) => f.endsWith('.json') && f !== 'index.json')
    .sort()
    .map((f) => {
      const st = statSync(join(absDir, f));
      return `${f}:${st.size}:${Math.trunc(st.mtimeMs)}`;
    })
    .join('|');
}

export function loadGamesFromDir(dir = 'bench-results', useCache = true): GameRecord[] {
  const absDir = resolve(dir);
  if (!existsSync(absDir)) return [];
  const files = readdirSync(absDir)
    .filter((f) => f.endsWith('.json') && f !== 'index.json')
    .sort();
  const cache = useCache ? loadCache() : { version: EXTRACT_VERSION, entries: {} };
  let dirty = false;
  const games: GameRecord[] = [];
  for (const file of files) {
    const fullPath = join(absDir, file);
    const st = statSync(fullPath);
    const stamp = `${st.size}:${Math.trunc(st.mtimeMs)}`;
    const key = `${absDir}/${file}`;
    const hit = cache.entries[key];
    if (useCache && hit && hit.stamp === stamp) {
      games.push(hit.game);
      continue;
    }
    try {
      const parsed = JSON.parse(readFileSync(fullPath, 'utf8')) as FullMatch;
      if (!Array.isArray(parsed.players) || !Array.isArray(parsed.orderLog)) continue;
      const rec = extractGame(file, parsed);
      games.push(rec);
      if (useCache) {
        cache.entries[key] = { stamp, game: rec };
        dirty = true;
      }
    } catch {
      // Skip non-match JSON files
    }
  }
  if (useCache && dirty) saveCache(cache);
  return games;
}

let cachedHtml: { key: string; html: string; matches: number; models: number } | null = null;

/** Generate (and memoize by directory file signature) the full standalone HTML stats report. */
export function getCachedStatsReportHtml(
  dir = 'bench-results',
  includeBots = false
): { html: string; matches: number; models: number } {
  const sig = `${EXTRACT_VERSION}|${resolve(dir)}|${includeBots}|${dirSignature(dir)}`;
  if (cachedHtml && cachedHtml.key === sig) {
    return { html: cachedHtml.html, matches: cachedHtml.matches, models: cachedHtml.models };
  }
  const all = loadGamesFromDir(dir, true);
  const usable = all.filter((g) => g.replayOk && g.winnerSlot !== null);
  const realOnly = usable.filter((g) => g.players.every((p) => p.kind === 'model'));
  const filtered = includeBots || realOnly.length === 0 ? usable : realOnly;

  if (filtered.length === 0) {
    const emptyHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>AOECMP Statistical Report</title><style>body{background:#0b0f19;color:#94a3b8;font-family:system-ui,sans-serif;padding:32px;text-align:center;}</style></head><body><p>No completed benchmark matches in <code>bench-results/</code> yet. Run <code>npm run bench</code> to populate statistical analysis.</p></body></html>`;
    cachedHtml = { key: sig, html: emptyHtml, matches: 0, models: 0 };
    return { html: emptyHtml, matches: 0, models: 0 };
  }

  const models = summarize(filtered);
  const silent = silentModels(filtered);
  const leaveOut = models.length - silent.size >= 2 ? silent : new Set<string>();
  const stats = metricStats(filtered, leaveOut);
  const insights = findInsights(filtered, models, stats);
  const diag = tournamentDiagnostics(filtered, models);
  const dossiers = buildAllDossiers(filtered, models);
  const html = formatHtmlStatsReport(filtered, dossiers, diag, insights);
  cachedHtml = { key: sig, html, matches: filtered.length, models: dossiers.length };
  return { html, matches: filtered.length, models: dossiers.length };
}
