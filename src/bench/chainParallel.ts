import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  ChainCliOptions,
  HtmlPagesResult,
  inspectSavedMatchFiles,
  renderMatchChains,
  writeHtmlPagesOutput,
} from './chainCli';
import type { ChainWorkerRequest, ChainWorkerResponse } from './chainWorker';
import type { DecisionChain } from './decisionChain';
import { formatHtmlIndexPage, formatHtmlReport, HtmlIndexEntry } from './htmlChains';
import type { SavedMatch } from './replay';
import { compileWorkerCode, defaultParallelism } from './workerRuntime';

const CHAIN_WORKER_URL = new URL('./chainWorker.ts', import.meta.url);

async function runChainPool<Req extends Exclude<ChainWorkerRequest, { type: 'shutdown' }>>(
  requests: Req[],
  workerCount: number,
  onResponse: (msg: Exclude<ChainWorkerResponse, { type: 'error' }>) => void
): Promise<void> {
  const count = Math.max(1, Math.min(workerCount, requests.length));
  const code = await compileWorkerCode(CHAIN_WORKER_URL);
  const workers: Worker[] = [];
  let nextIdx = 0;
  let failed = false;

  try {
    await new Promise<void>((resolve, reject) => {
      let remaining = requests.length;
      let settled = false;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        failed = true;
        reject(err);
      };

      const dispatch = (worker: Worker) => {
        if (failed || nextIdx >= requests.length) return;
        worker.postMessage(requests[nextIdx++]);
      };

      for (let i = 0; i < count; i++) {
        const worker = new Worker(code, { eval: true });
        workers.push(worker);
        worker.on('message', (msg: ChainWorkerResponse) => {
          if (settled) return;
          if (msg.type === 'error') {
            fail(new Error(msg.message));
            return;
          }
          onResponse(msg);
          remaining--;
          if (remaining === 0) {
            settled = true;
            resolve();
            return;
          }
          dispatch(worker);
        });
        worker.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));
        worker.on('exit', (exitCode) => {
          if (!settled && exitCode !== 0) {
            fail(new Error(`Chain worker stopped unexpectedly (exit code ${exitCode})`));
          }
        });
        dispatch(worker);
      }
    });
  } finally {
    await Promise.allSettled(
      workers.map((w) => {
        try {
          w.postMessage({ type: 'shutdown' } satisfies ChainWorkerRequest);
        } catch {
          // Ignore if already terminated
        }
        return w.terminate();
      })
    );
  }
}

/**
 * Parallel multi-page HTML export: replays, reconstructs, and writes every match's full-page HTML
 * concurrently across worker threads, then builds the identical `index.html`.
 */
export async function writeHtmlPagesOutputParallel(
  files: string[],
  opts: ChainCliOptions,
  outDir = opts.outPath || join('bench-results', 'chains-html'),
  workers = defaultParallelism()
): Promise<HtmlPagesResult> {
  if (workers <= 1 || files.length <= 1) {
    return writeHtmlPagesOutput(files, opts, outDir);
  }
  mkdirSync(outDir, { recursive: true });
  const pageNames = files.map((path) => `${basename(path).replace(/\.json$/i, '')}.html`);
  const requests = files.map((path, idx) => ({
    type: 'html-page' as const,
    idx,
    path,
    pageName: pageNames[idx],
    outDir,
    prev: idx > 0 ? { href: pageNames[idx - 1], label: 'Previous Match' } : null,
    next: idx < files.length - 1 ? { href: pageNames[idx + 1], label: 'Next Match' } : null,
    opts,
  }));

  const pagePaths = new Array<string>(files.length);
  const entries = new Array<HtmlIndexEntry>(files.length);

  await runChainPool(requests, workers, (msg) => {
    if (msg.type !== 'html-page-result') return;
    pagePaths[msg.idx] = msg.pagePath;
    entries[msg.idx] = msg.entry;
  });

  const indexPath = join(outDir, 'index.html');
  writeFileSync(indexPath, formatHtmlIndexPage([...entries].reverse()), 'utf8');
  return { outDir, indexPath, pagePaths };
}

/**
 * Parallel multi-file chain inspection: replays and formats all saved matches across worker threads,
 * producing output byte-for-byte identical to `inspectSavedMatchFiles`.
 */
export async function inspectSavedMatchFilesParallel(
  files: string[],
  opts: ChainCliOptions,
  workers = defaultParallelism()
): Promise<string> {
  if (workers <= 1 || files.length <= 1) {
    return inspectSavedMatchFiles(files, opts);
  }

  if (opts.format === 'html') {
    const requests = files.map((path, idx) => ({
      type: 'inspect-html' as const,
      idx,
      path,
      opts,
      includeFirstPayload: idx === 0,
    }));
    const sections = new Array<{
      idx: number;
      file: string;
      players: string[];
      allChainsCount: number;
      shownChainsCount: number;
      cards: string;
    }>(files.length);
    let firstMatch: SavedMatch | undefined;
    let firstShownChains: DecisionChain[] | undefined;

    await runChainPool(requests, workers, (msg) => {
      if (msg.type !== 'inspect-html-result') return;
      sections[msg.idx] = {
        idx: msg.idx,
        file: msg.file,
        players: msg.players,
        allChainsCount: msg.allChainsCount,
        shownChainsCount: msg.shownChainsCount,
        cards: msg.cards,
      };
      if (msg.idx === 0) {
        firstMatch = msg.firstMatch;
        firstShownChains = msg.firstShownChains;
      }
    });

    const totalChains = sections.reduce((s, x) => s + x.allChainsCount, 0);
    const base = formatHtmlReport(firstMatch!, firstShownChains!, {
      file: `${sections.length} matches`,
      totalChains,
      fullQuestion: opts.fullQuestion,
      rawReply: opts.rawReply,
    });
    const navLinks = sections
      .map((s) => `<a class="toc-chip mono" href="#match-${s.idx + 1}">Match #${s.idx + 1}: ${s.file} (${s.shownChainsCount})</a>`)
      .join('');
    const bodyBlocks = sections
      .map(
        (s) =>
          `<div id="match-${s.idx + 1}" style="margin:26px 0 12px;padding-top:12px;border-top:2px solid var(--border);"><h2 style="margin:0 0 6px;color:#fef3c7;font-size:18px;">Match #${s.idx + 1}: ${s.file} — ${s.players.join(' vs ')}</h2></div>${s.cards}`
      )
      .join('');
    return base.replace(
      /<section id="chains-list">[\s\S]*?<\/section>\s*<\/main>/,
      `<div class="toc" style="margin-bottom:16px;"><strong style="color:#fef3c7;">Matches in this report (${sections.length}):</strong><div class="toc-list">${navLinks}</div></div><section id="chains-list">${bodyBlocks}</section></main>`
    );
  }

  if (opts.format === 'json') {
    const requests = files.map((path, idx) => ({
      type: 'inspect-json' as const,
      idx,
      path,
      opts,
    }));
    const matches = new Array<Record<string, unknown>>(files.length);
    await runChainPool(requests, workers, (msg) => {
      if (msg.type === 'inspect-json-result') matches[msg.idx] = msg.entry;
    });
    return JSON.stringify({ matches }, null, 2);
  }

  const requests = files.map((path, idx) => ({
    type: 'inspect-text' as const,
    idx,
    path,
    opts,
  }));
  const renderedParts = new Array<string>(files.length);
  await runChainPool(requests, workers, (msg) => {
    if (msg.type === 'inspect-text-result') renderedParts[msg.idx] = msg.rendered;
  });
  const filtered = opts.format === 'jsonl' ? renderedParts.filter(Boolean) : renderedParts;
  return filtered.join(opts.format === 'jsonl' ? '\n' : '\n\n');
}

/**
 * Renders one match's decision chains on a worker thread so live `--chains` printing never blocks
 * the parent event loop's shared spending-cap IPC during parallel matches.
 */
export async function renderMatchChainsAsync(
  match: SavedMatch,
  opts: ChainCliOptions,
  file?: string,
  offload = true
): Promise<string> {
  if (!offload) {
    return renderMatchChains(match, opts, file).rendered;
  }
  let output = '';
  await runChainPool([{ type: 'render-match', idx: 0, match, file, opts }], 1, (msg) => {
    if (msg.type === 'render-match-result') output = msg.rendered;
  });
  return output;
}
