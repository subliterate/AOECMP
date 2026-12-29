import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parentPort } from 'node:worker_threads';
import { ChainCliOptions, renderMatchChains } from './chainCli';
import { buildDecisionChains, DecisionChain, filterDecisionChains, hasChainIssue } from './decisionChain';
import { formatHtmlReport, HtmlIndexEntry } from './htmlChains';
import { parseSavedMatch, SavedMatch } from './replay';

export type ChainWorkerRequest =
  | {
      type: 'html-page';
      idx: number;
      path: string;
      pageName: string;
      outDir: string;
      prev: { href: string; label: string } | null;
      next: { href: string; label: string } | null;
      opts: ChainCliOptions;
    }
  | {
      type: 'inspect-html';
      idx: number;
      path: string;
      opts: ChainCliOptions;
      includeFirstPayload: boolean;
    }
  | {
      type: 'inspect-json';
      idx: number;
      path: string;
      opts: ChainCliOptions;
    }
  | {
      type: 'inspect-text';
      idx: number;
      path: string;
      opts: ChainCliOptions;
    }
  | {
      type: 'render-match';
      idx: number;
      match: SavedMatch;
      file?: string;
      opts: ChainCliOptions;
    }
  | { type: 'shutdown' };

export type ChainWorkerResponse =
  | { type: 'html-page-result'; idx: number; pagePath: string; entry: HtmlIndexEntry }
  | {
      type: 'inspect-html-result';
      idx: number;
      file: string;
      players: string[];
      allChainsCount: number;
      shownChainsCount: number;
      cards: string;
      firstMatch?: SavedMatch;
      firstShownChains?: DecisionChain[];
    }
  | { type: 'inspect-json-result'; idx: number; entry: Record<string, unknown> }
  | { type: 'inspect-text-result'; idx: number; rendered: string }
  | { type: 'render-match-result'; idx: number; rendered: string }
  | { type: 'error'; idx: number; message: string };

parentPort!.on('message', (msg: ChainWorkerRequest) => {
  if (msg.type === 'shutdown') {
    parentPort!.close();
    return;
  }
  try {
    if (msg.type === 'html-page') {
      const file = basename(msg.path);
      const match = parseSavedMatch(readFileSync(msg.path, 'utf8'));
      const allChains = buildDecisionChains(match, { reconstruct: true });
      const shownChains = filterDecisionChains(allChains, msg.opts);
      const html = formatHtmlReport(match, shownChains, {
        file,
        totalChains: allChains.length,
        fullQuestion: msg.opts.fullQuestion,
        rawReply: msg.opts.rawReply,
        backHref: 'index.html',
        backLabel: '← All Match Reports',
        prevMatch: msg.prev,
        nextMatch: msg.next,
      });
      const pagePath = join(msg.outDir, msg.pageName);
      writeFileSync(pagePath, html, 'utf8');
      const entry: HtmlIndexEntry = {
        href: msg.pageName,
        file,
        savedAt: match.savedAt,
        seed: match.config.seed,
        players: match.players,
        winner: match.winner,
        aborted: match.aborted,
        durationSec: Math.round(match.ticks * match.simDt),
        spentUsd: match.spentUsd,
        effort: match.settings?.effort ?? 'n/a',
        totalChains: allChains.length,
        shownChains: shownChains.length,
        cotCaptured: shownChains.filter((c) => c.reasoningSource === 'captured').length,
        reasoningTokens: shownChains.reduce((s, c) => s + c.reasoningTokens, 0),
        issueCount: shownChains.filter(hasChainIssue).length,
      };
      parentPort!.postMessage({
        type: 'html-page-result',
        idx: msg.idx,
        pagePath,
        entry,
      } satisfies ChainWorkerResponse);
    } else if (msg.type === 'inspect-html') {
      const file = basename(msg.path);
      const match = parseSavedMatch(readFileSync(msg.path, 'utf8'));
      const allChains = buildDecisionChains(match, { reconstruct: true });
      const shownChains = filterDecisionChains(allChains, msg.opts);
      const single = formatHtmlReport(match, shownChains, {
        file,
        totalChains: allChains.length,
        fullQuestion: msg.opts.fullQuestion,
        rawReply: msg.opts.rawReply,
      });
      const listMatch = single.match(/<section id="chains-list">([\s\S]*?)<\/section>\s*<\/main>/);
      const cards = listMatch ? listMatch[1] : '';
      parentPort!.postMessage({
        type: 'inspect-html-result',
        idx: msg.idx,
        file,
        players: match.players,
        allChainsCount: allChains.length,
        shownChainsCount: shownChains.length,
        cards,
        ...(msg.includeFirstPayload ? { firstMatch: match, firstShownChains: shownChains } : {}),
      } satisfies ChainWorkerResponse);
    } else if (msg.type === 'inspect-json') {
      const file = basename(msg.path);
      const match = parseSavedMatch(readFileSync(msg.path, 'utf8'));
      const allChains = buildDecisionChains(match, { reconstruct: true });
      const shownChains = filterDecisionChains(allChains, msg.opts);
      parentPort!.postMessage({
        type: 'inspect-json-result',
        idx: msg.idx,
        entry: {
          file,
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
        },
      } satisfies ChainWorkerResponse);
    } else if (msg.type === 'inspect-text') {
      const match = parseSavedMatch(readFileSync(msg.path, 'utf8'));
      const { rendered } = renderMatchChains(match, msg.opts, basename(msg.path));
      parentPort!.postMessage({
        type: 'inspect-text-result',
        idx: msg.idx,
        rendered,
      } satisfies ChainWorkerResponse);
    } else if (msg.type === 'render-match') {
      const { rendered } = renderMatchChains(msg.match, msg.opts, msg.file);
      parentPort!.postMessage({
        type: 'render-match-result',
        idx: msg.idx,
        rendered,
      } satisfies ChainWorkerResponse);
    }
  } catch (e) {
    parentPort!.postMessage({
      type: 'error',
      idx: msg.idx,
      message: e instanceof Error ? e.message : String(e),
    } satisfies ChainWorkerResponse);
  }
});
