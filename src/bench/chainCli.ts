import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import {
  buildDecisionChains,
  ChainFilter,
  ChainFormat,
  DecisionChain,
  filterDecisionChains,
  formatDecisionChains,
  hasChainIssue,
} from './decisionChain';
import { formatHtmlIndexPage, formatHtmlReport, HtmlIndexEntry } from './htmlChains';
import { parseSavedMatch, SavedMatch, SavedMatchSummary } from './replay';

export interface ChainCliOptions extends ChainFilter {
  enabled: boolean;
  format: ChainFormat;
  fullQuestion: boolean;
  rawReply: boolean;
  outPath?: string;
}

/**
 * Resolves `--inspect <target>` to one or more saved match JSON files.
 * Supports:
 * - "latest" / "last" (default): newest saved match in `resultsDir`
 * - "all": every saved match in `resultsDir`
 * - direct path to a `.json` file
 * - exact filename or case-insensitive substring in `resultsDir` (e.g. "game3" or "2026-12-26")
 */
export function resolveInspectFiles(target = 'latest', resultsDir = 'bench-results'): string[] {
  const trimmed = target.trim() || 'latest';
  if (existsSync(trimmed) && statSync(trimmed).isFile()) {
    return [trimmed];
  }

  if (!existsSync(resultsDir)) {
    throw new Error(`Could not find "${trimmed}", and folder "${resultsDir}/" does not exist yet.`);
  }

  const files = readdirSync(resultsDir)
    .filter((f) => f.endsWith('.json') && f !== 'index.json')
    .sort();

  if (files.length === 0) {
    throw new Error(`No saved matches found in "${resultsDir}/". Play one first with "npm run bench".`);
  }

  const lower = trimmed.toLowerCase();
  if (lower === 'latest' || lower === 'last') {
    return [join(resultsDir, files[files.length - 1])];
  }
  if (lower === 'all') {
    return files.map((f) => join(resultsDir, f));
  }

  const exact = files.find((f) => f === trimmed || f === `${trimmed}.json`);
  if (exact) return [join(resultsDir, exact)];

  const matched = files.filter((f) => f.toLowerCase().includes(lower));
  if (matched.length > 0) {
    return matched.map((f) => join(resultsDir, f));
  }

  const recent = files.slice(-5).reverse().join(', ');
  throw new Error(`No saved match matched "${trimmed}". Recent files in ${resultsDir}/: ${recent}`);
}

export function renderMatchChains(
  match: SavedMatch,
  opts: ChainCliOptions,
  file?: string
): { rendered: string; allChains: DecisionChain[]; shownChains: DecisionChain[] } {
  const allChains = buildDecisionChains(match, { reconstruct: true });
  const shownChains = filterDecisionChains(allChains, opts);
  const rendered = formatDecisionChains(match, shownChains, {
    format: opts.format,
    file,
    fullQuestion: opts.fullQuestion,
    rawReply: opts.rawReply,
    totalChains: allChains.length,
  });
  return { rendered, allChains, shownChains };
}

export function shouldWriteHtmlDirectory(opts: ChainCliOptions): boolean {
  if (opts.format === 'html-pages') return true;
  if (opts.format !== 'html' || !opts.outPath) return false;
  if (opts.outPath.endsWith('/') || opts.outPath.endsWith('\\')) return true;
  if (existsSync(opts.outPath) && statSync(opts.outPath).isDirectory()) return true;
  return extname(opts.outPath).toLowerCase() === '';
}

export interface HtmlPagesResult {
  outDir: string;
  indexPath: string;
  pagePaths: string[];
}

/**
 * Exports a dedicated main index page (`index.html`) plus one separate full-page HTML report
 * per match (`<match>.html`), keeping each match's full CoT on its own page.
 */
export function writeHtmlPagesOutput(
  files: string[],
  opts: ChainCliOptions,
  outDir = opts.outPath || join('bench-results', 'chains-html')
): HtmlPagesResult {
  mkdirSync(outDir, { recursive: true });
  const loaded = files.map((path) => {
    const file = basename(path);
    const stem = file.replace(/\.json$/i, '');
    const pageName = `${stem}.html`;
    const match = parseSavedMatch(readFileSync(path, 'utf8'));
    const allChains = buildDecisionChains(match, { reconstruct: true });
    const shownChains = filterDecisionChains(allChains, opts);
    return { path, file, pageName, match, allChains, shownChains };
  });

  const pagePaths: string[] = [];
  const entries: HtmlIndexEntry[] = [];

  loaded.forEach((item, idx) => {
    const prev = idx > 0 ? { href: loaded[idx - 1].pageName, label: 'Previous Match' } : null;
    const next = idx < loaded.length - 1 ? { href: loaded[idx + 1].pageName, label: 'Next Match' } : null;
    const html = formatHtmlReport(item.match, item.shownChains, {
      file: item.file,
      totalChains: item.allChains.length,
      fullQuestion: opts.fullQuestion,
      rawReply: opts.rawReply,
      backHref: 'index.html',
      backLabel: '← All Match Reports',
      prevMatch: prev,
      nextMatch: next,
    });
    const pagePath = join(outDir, item.pageName);
    writeFileSync(pagePath, html, 'utf8');
    pagePaths.push(pagePath);

    entries.push({
      href: item.pageName,
      file: item.file,
      savedAt: item.match.savedAt,
      seed: item.match.config.seed,
      players: item.match.players,
      winner: item.match.winner,
      aborted: item.match.aborted,
      durationSec: Math.round(item.match.ticks * item.match.simDt),
      spentUsd: item.match.spentUsd,
      effort: item.match.settings?.effort ?? 'n/a',
      totalChains: item.allChains.length,
      shownChains: item.shownChains.length,
      cotCaptured: item.shownChains.filter((c) => c.reasoningSource === 'captured').length,
      reasoningTokens: item.shownChains.reduce((s, c) => s + c.reasoningTokens, 0),
      issueCount: item.shownChains.filter(hasChainIssue).length,
    });
  });

  // Newest match first on the index page
  const indexPath = join(outDir, 'index.html');
  writeFileSync(indexPath, formatHtmlIndexPage([...entries].reverse()), 'utf8');
  return { outDir, indexPath, pagePaths };
}

export function inspectSavedMatchFiles(files: string[], opts: ChainCliOptions): string {
  if (opts.format === 'html' && files.length > 1) {
    // Combine multiple matches into one valid HTML document with a match table-of-contents
    const sections = files.map((path, idx) => {
      const match = parseSavedMatch(readFileSync(path, 'utf8'));
      const allChains = buildDecisionChains(match, { reconstruct: true });
      const shownChains = filterDecisionChains(allChains, opts);
      return { idx, file: basename(path), match, allChains, shownChains };
    });
    const base = formatHtmlReport(sections[0].match, sections[0].shownChains, {
      file: `${sections.length} matches`,
      totalChains: sections.reduce((s, x) => s + x.allChains.length, 0),
      fullQuestion: opts.fullQuestion,
      rawReply: opts.rawReply,
    });
    // Stitch each match's cards cleanly into one valid page
    const navLinks = sections
      .map((s) => `<a class="toc-chip mono" href="#match-${s.idx + 1}">Match #${s.idx + 1}: ${s.file} (${s.shownChains.length})</a>`)
      .join('');
    const bodyBlocks = sections
      .map((s) => {
        const single = formatHtmlReport(s.match, s.shownChains, {
          file: s.file,
          totalChains: s.allChains.length,
          fullQuestion: opts.fullQuestion,
          rawReply: opts.rawReply,
        });
        const listMatch = single.match(/<section id="chains-list">([\s\S]*?)<\/section>\s*<\/main>/);
        const cards = listMatch ? listMatch[1] : '';
        return `<div id="match-${s.idx + 1}" style="margin:26px 0 12px;padding-top:12px;border-top:2px solid var(--border);"><h2 style="margin:0 0 6px;color:#fef3c7;font-size:18px;">Match #${s.idx + 1}: ${s.file} — ${s.match.players.join(' vs ')}</h2></div>${cards}`;
      })
      .join('');
    return base.replace(
      /<section id="chains-list">[\s\S]*?<\/section>\s*<\/main>/,
      `<div class="toc" style="margin-bottom:16px;"><strong style="color:#fef3c7;">Matches in this report (${sections.length}):</strong><div class="toc-list">${navLinks}</div></div><section id="chains-list">${bodyBlocks}</section></main>`
    );
  }

  if (opts.format === 'json' && files.length > 1) {
    const matches = files.map((path) => {
      const match = parseSavedMatch(readFileSync(path, 'utf8'));
      const allChains = buildDecisionChains(match, { reconstruct: true });
      const shownChains = filterDecisionChains(allChains, opts);
      return {
        file: basename(path),
        savedAt: match.savedAt,
        seed: match.config.seed,
        settings: match.settings ?? null,
        players: match.players,
        winner: match.winner,
        aborted: match.aborted,
        spentUsd: match.spentUsd,
        totalChains: allChains.length,
        shownChains: shownChains.length,
        chains: shownChains,
      };
    });
    return JSON.stringify({ matches }, null, 2);
  }

  const parts: string[] = [];
  for (const path of files) {
    const match = parseSavedMatch(readFileSync(path, 'utf8'));
    const { rendered } = renderMatchChains(match, opts, basename(path));
    if (opts.format === 'jsonl') {
      if (rendered) parts.push(rendered);
    } else {
      parts.push(rendered);
    }
  }
  return parts.join(opts.format === 'jsonl' ? '\n' : '\n\n');
}

export function writeChainsOutput(outPath: string, content: string): void {
  const dir = dirname(outPath);
  if (dir && dir !== '.') mkdirSync(dir, { recursive: true });
  writeFileSync(outPath, content.endsWith('\n') ? content : `${content}\n`, 'utf8');
}

export function summarizeSavedMatch(file: string, m: SavedMatch): SavedMatchSummary {
  const { savedAt, players, winner, aborted, spentUsd } = m;
  const calls = m.calls ?? [];
  const cotTurns = calls.filter((c) => typeof c.reasoning === 'string' && c.reasoning.trim().length > 0).length;
  const reasoningTokens = calls.reduce((s, c) => s + (c.reasoningTokens ?? 0), 0);
  return {
    file,
    savedAt,
    players,
    winner,
    aborted,
    spentUsd,
    seconds: m.ticks * m.simDt,
    cotTurns,
    totalCalls: calls.length,
    reasoningTokens,
  };
}

/**
 * Rebuilds `bench-results/index.json` from the `.json` match files currently in `resultsDir`.
 * Deleted or unreadable files automatically drop out of the webpage list.
 */
export function rebuildBenchIndex(resultsDir = 'bench-results'): SavedMatchSummary[] {
  if (!existsSync(resultsDir)) return [];
  const list = readdirSync(resultsDir)
    .filter((f) => f.endsWith('.json') && f !== 'index.json')
    .sort()
    .reverse()
    .flatMap((file): SavedMatchSummary[] => {
      try {
        const m = parseSavedMatch(readFileSync(join(resultsDir, file), 'utf8'));
        return [summarizeSavedMatch(file, m)];
      } catch {
        return [];
      }
    });
  const indexPath = join(resultsDir, 'index.json');
  const tmpPath = `${indexPath}.tmp-${process.pid}`;
  writeFileSync(tmpPath, JSON.stringify(list, null, 1));
  renameSync(tmpPath, indexPath);
  return list;
}

/**
 * Incrementally synchronizes `bench-results/index.json` without re-reading and re-parsing every
 * existing saved match file on disk. Deleted files still drop out automatically, newly discovered
 * files are parsed, and freshly saved in-memory matches supplied via `known` require zero disk reads.
 * Keeps the main event loop fast when many parallel match workers finish concurrently.
 */
export function syncBenchIndex(
  resultsDir = 'bench-results',
  known?: ReadonlyMap<string, SavedMatchSummary>
): SavedMatchSummary[] {
  if (!existsSync(resultsDir)) return [];
  const files = readdirSync(resultsDir)
    .filter((f) => f.endsWith('.json') && f !== 'index.json')
    .sort()
    .reverse();

  const existing = new Map<string, SavedMatchSummary>();
  const indexPath = join(resultsDir, 'index.json');
  if (existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(readFileSync(indexPath, 'utf8'));
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (
            item &&
            typeof item === 'object' &&
            typeof item.file === 'string' &&
            typeof item.savedAt === 'string' &&
            Array.isArray(item.players) &&
            typeof item.cotTurns === 'number' &&
            typeof item.totalCalls === 'number' &&
            typeof item.reasoningTokens === 'number'
          ) {
            existing.set(item.file, item as SavedMatchSummary);
          }
        }
      }
    } catch {
      // Corrupt or unreadable index.json — rebuild from disk below
    }
  }

  const list: SavedMatchSummary[] = [];
  for (const file of files) {
    const provided = known?.get(file);
    if (provided) {
      list.push(provided);
      continue;
    }
    const cached = existing.get(file);
    if (cached) {
      list.push(cached);
      continue;
    }
    try {
      const m = parseSavedMatch(readFileSync(join(resultsDir, file), 'utf8'));
      list.push(summarizeSavedMatch(file, m));
    } catch {
      // Skip unreadable/non-match JSON files
    }
  }

  const tmpPath = `${indexPath}.tmp-${process.pid}`;
  writeFileSync(tmpPath, JSON.stringify(list, null, 1));
  renameSync(tmpPath, indexPath);
  return list;
}

/** Validates that `filename` is a direct `.json` match file inside `resultsDir` (no path traversal). */
export function assertSafeMatchFilename(filename: string, resultsDir = 'bench-results'): string {
  const trimmed = filename.trim();
  if (
    !trimmed ||
    trimmed === 'index.json' ||
    !trimmed.endsWith('.json') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..') ||
    basename(trimmed) !== trimmed
  ) {
    throw new Error(`Refusing to delete "${filename}": must be a saved match .json filename inside ${resultsDir}/`);
  }
  const absDir = resolve(resultsDir);
  const absFile = resolve(absDir, trimmed);
  if (dirname(absFile) !== absDir) {
    throw new Error(`Refusing to delete "${filename}": path escapes ${resultsDir}/`);
  }
  return absFile;
}

/**
 * Resolves `--delete <target>` strictly to saved match filenames inside `resultsDir`.
 * Supports: "latest", "all", "aborted", exact filename (or path inside `resultsDir`), or substring match.
 */
export function resolveDeleteTargets(target: string, resultsDir = 'bench-results'): string[] {
  const trimmed = target.trim();
  if (!trimmed) throw new Error('--delete requires a target (e.g. a filename, substring, "latest", "aborted", or "all")');
  if (!existsSync(resultsDir)) {
    throw new Error(`Folder "${resultsDir}/" does not exist.`);
  }

  const files = readdirSync(resultsDir)
    .filter((f) => f.endsWith('.json') && f !== 'index.json')
    .sort();
  if (files.length === 0) {
    throw new Error(`No saved matches found in "${resultsDir}/".`);
  }

  const lower = trimmed.toLowerCase();
  if (lower === 'latest' || lower === 'last') return [files[files.length - 1]];
  if (lower === 'all') return files;
  if (lower === 'aborted') {
    const abortedFiles = files.filter((f) => {
      try {
        return Boolean(parseSavedMatch(readFileSync(join(resultsDir, f), 'utf8')).aborted);
      } catch {
        return false;
      }
    });
    if (abortedFiles.length === 0) throw new Error(`No aborted matches found in "${resultsDir}/".`);
    return abortedFiles;
  }

  // Allow passing `bench-results/<file>.json` as long as it resolves inside `resultsDir`
  const absDir = resolve(resultsDir);
  const candidateAbs = resolve(trimmed);
  if (dirname(candidateAbs) === absDir && files.includes(basename(candidateAbs))) {
    return [basename(candidateAbs)];
  }

  const exact = files.find((f) => f === trimmed || f === `${trimmed}.json`);
  if (exact) return [exact];

  const matched = files.filter((f) => f.toLowerCase().includes(lower));
  if (matched.length > 0) return matched;

  const recent = files.slice(-5).reverse().join(', ');
  throw new Error(`No saved match matched "${trimmed}". Recent files in ${resultsDir}/: ${recent}`);
}

export function deleteSavedMatchFiles(
  filenames: string[],
  resultsDir = 'bench-results'
): { deleted: string[]; remaining: SavedMatchSummary[] } {
  const deleted: string[] = [];
  for (const name of filenames) {
    const absFile = assertSafeMatchFilename(name, resultsDir);
    if (!existsSync(absFile) || !statSync(absFile).isFile()) {
      throw new Error(`Saved match "${name}" does not exist in ${resultsDir}/`);
    }
    unlinkSync(absFile);
    deleted.push(name);
  }
  const remaining = rebuildBenchIndex(resultsDir);
  return { deleted, remaining };
}

export function deleteSavedMatchFile(
  filename: string,
  resultsDir = 'bench-results'
): { deleted: string; remaining: SavedMatchSummary[] } {
  const res = deleteSavedMatchFiles([filename], resultsDir);
  return { deleted: res.deleted[0], remaining: res.remaining };
}
