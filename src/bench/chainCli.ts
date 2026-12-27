import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  buildDecisionChains,
  ChainFilter,
  ChainFormat,
  DecisionChain,
  filterDecisionChains,
  formatDecisionChains,
} from './decisionChain';
import { parseSavedMatch, SavedMatch } from './replay';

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

export function inspectSavedMatchFiles(files: string[], opts: ChainCliOptions): string {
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
