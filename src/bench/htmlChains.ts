import { AGE_NAMES } from '../engine/constants';
import { SIM_DT } from '../engine/simulation';
import type { ReasoningBlock } from './openrouter';
import type { ReplayMatch } from './replay';
import {
  DecisionChain,
  describeUnavailableReasoning,
  formatBagCompact,
  formatCountsCompact,
  formatOrderValue,
  formatSecPrecise,
  hasChainIssue,
  summarizeStandingOrders,
} from './decisionChain';

export interface HtmlReportOptions {
  file?: string;
  totalChains?: number;
  fullQuestion?: boolean;
  rawReply?: boolean;
  /** Link shown in the top-left of the standalone page back to the main page / index */
  backHref?: string;
  backLabel?: string;
  prevMatch?: { href: string; label: string } | null;
  nextMatch?: { href: string; label: string } | null;
}

export interface HtmlIndexEntry {
  href: string;
  file: string;
  savedAt: string;
  seed: string;
  players: string[];
  winner: string | null;
  aborted: string | null;
  durationSec: number;
  spentUsd: number;
  effort: string;
  totalChains: number;
  shownChains: number;
  cotCaptured: number;
  reasoningTokens: number;
  issueCount: number;
}

const TEAM_COLORS = ['#38bdf8', '#f43f5e', '#facc15'] as const;

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function outcomeMeta(c: DecisionChain): { label: string; cls: string } {
  if (c.problem || c.outcome === 'all_rejected') {
    return { label: c.outcome === 'unapplied' ? 'Unapplied' : 'Failed / Cut Off', cls: 'badge-rose' };
  }
  if (c.outcome === 'unapplied') return { label: 'Unapplied (Match Ended)', cls: 'badge-slate' };
  if (c.outcome === 'partial' || c.rejected.length > 0 || c.attempts.length > 1) {
    return {
      label: c.rejected.length > 0 ? `Partial (${c.rejected.length} rejected)` : 'Applied (Retried)',
      cls: 'badge-amber',
    };
  }
  return { label: c.outcome === 'scripted_order' ? 'Baseline Script' : 'Applied', cls: 'badge-emerald' };
}

const SHARED_CSS = `
  :root {
    --bg: #07090e;
    --panel: #0e131f;
    --card: #121826;
    --code: #090d16;
    --border: #222c40;
    --text: #e2e8f0;
    --muted: #94a3b8;
    --amber: #fbbf24;
    --sky: #38bdf8;
    --emerald: #34d399;
    --rose: #fb7185;
  }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; }
  body {
    margin: 0;
    background: radial-gradient(circle at top, #111829 0%, var(--bg) 52%);
    color: var(--text);
    font-family: Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    line-height: 1.5;
  }
  code, pre, .mono {
    font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  a { color: var(--amber); text-decoration: none; }
  a:hover { text-decoration: underline; }
  .wrap { max-width: 1220px; margin: 0 auto; padding: 24px 20px 80px; }
  .topbar {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 12px; margin-bottom: 18px; padding-bottom: 14px; border-bottom: 1px solid var(--border);
  }
  .nav-link {
    display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px;
    border-radius: 8px; background: var(--panel); border: 1px solid var(--border);
    color: var(--text); font-size: 13px; font-weight: 600;
  }
  .nav-link:hover { border-color: rgba(251,191,36,.5); text-decoration: none; color: #fef3c7; }
  h1 { margin: 0 0 6px; font-size: 26px; letter-spacing: -0.01em; color: #fef3c7; }
  .meta { display: flex; flex-wrap: wrap; gap: 10px 18px; font-size: 13px; color: var(--muted); }
  .meta strong { color: var(--text); }
  .summary-grid {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 12px; margin: 18px 0;
  }
  .player-card {
    background: var(--panel); border: 1px solid var(--border); border-left-width: 4px;
    border-radius: 12px; padding: 12px 14px;
  }
  .player-card h3 { margin: 0 0 6px; font-size: 14px; color: #f8fafc; }
  .player-stats { display: flex; flex-wrap: wrap; gap: 6px 12px; font-size: 12px; color: var(--muted); }
  .player-stats b { color: var(--text); }
  .toolbar {
    position: sticky; top: 0; z-index: 20;
    background: rgba(7, 9, 14, 0.94); backdrop-filter: blur(8px);
    border: 1px solid var(--border); border-radius: 12px;
    padding: 10px 12px; margin: 16px 0 22px;
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  }
  .btn {
    padding: 6px 11px; border-radius: 8px; border: 1px solid var(--border);
    background: var(--panel); color: var(--text); font-size: 12px; font-weight: 600;
    cursor: pointer;
  }
  .btn:hover { border-color: rgba(251,191,36,.5); }
  .btn.active { background: rgba(251,191,36,.18); border-color: rgba(251,191,36,.65); color: #fef3c7; }
  .btn.issue-active { background: rgba(251,113,133,.2); border-color: rgba(251,113,133,.65); color: #ffe4e6; }
  .search {
    flex: 1 1 200px; min-width: 180px; padding: 6px 10px; border-radius: 8px;
    border: 1px solid var(--border); background: var(--code); color: var(--text); font-size: 12px;
  }
  .count-pill { margin-left: auto; font-size: 12px; color: var(--muted); }
  .toc {
    background: var(--panel); border: 1px solid var(--border); border-radius: 12px;
    padding: 10px 14px; margin-bottom: 20px; font-size: 12px;
  }
  .toc summary { cursor: pointer; font-weight: 700; color: #fef3c7; }
  .toc-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .toc-chip {
    display: inline-flex; align-items: center; gap: 5px; padding: 4px 8px;
    border-radius: 6px; background: var(--code); border: 1px solid var(--border);
    color: var(--text); font-size: 11px;
  }
  .toc-chip.has-issue { border-color: rgba(251,113,133,.5); color: #fecdd3; }
  .chain-card {
    background: var(--panel); border: 1px solid var(--border); border-left-width: 4px;
    border-radius: 14px; margin-bottom: 22px; overflow: hidden;
  }
  .chain-head {
    padding: 12px 16px; background: rgba(18, 24, 38, 0.9); border-bottom: 1px solid var(--border);
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
  }
  .chain-title { font-size: 15px; font-weight: 700; color: #f8fafc; }
  .chain-sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
  .badge {
    display: inline-block; padding: 3px 9px; border-radius: 999px;
    font-size: 11px; font-weight: 700; border: 1px solid transparent;
  }
  .badge-emerald { background: rgba(52,211,153,.16); color: #a7f3d0; border-color: rgba(52,211,153,.45); }
  .badge-amber { background: rgba(251,191,36,.16); color: #fde68a; border-color: rgba(251,191,36,.45); }
  .badge-rose { background: rgba(251,113,133,.18); color: #fecdd3; border-color: rgba(251,113,133,.5); }
  .badge-slate { background: rgba(148,163,184,.15); color: #cbd5e1; border-color: rgba(148,163,184,.4); }
  .chain-body { padding: 14px 16px; display: flex; flex-direction: column; gap: 14px; }
  .stage { border-radius: 10px; border: 1px solid var(--border); overflow: hidden; background: var(--card); }
  .stage-q { border-color: rgba(56,189,248,.35); }
  .stage-r { border-color: rgba(251,191,36,.45); }
  .stage-d { border-color: rgba(52,211,153,.35); }
  .stage-head {
    padding: 8px 12px; font-size: 12px; font-weight: 700; letter-spacing: .04em;
    text-transform: uppercase; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
  }
  .stage-q .stage-head { background: rgba(56,189,248,.12); color: #bae6fd; border-bottom: 1px solid rgba(56,189,248,.22); }
  .stage-r .stage-head { background: rgba(251,191,36,.13); color: #fde68a; border-bottom: 1px solid rgba(251,191,36,.25); }
  .stage-d .stage-head { background: rgba(52,211,153,.11); color: #a7f3d0; border-bottom: 1px solid rgba(52,211,153,.22); }
  .stage-content { padding: 12px 14px; font-size: 13px; }
  .kv-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 8px; margin-bottom: 10px; }
  .kv { background: var(--code); border: 1px solid var(--border); border-radius: 8px; padding: 7px 10px; }
  .kv .k { font-size: 10px; text-transform: uppercase; color: var(--muted); letter-spacing: .04em; }
  .kv .v { font-size: 12px; font-weight: 600; color: var(--text); margin-top: 2px; }
  .obs-lines { margin: 0; padding-left: 18px; font-size: 12.5px; color: #cbd5e1; }
  .obs-lines li { margin: 3px 0; }
  .cot-block {
    background: var(--code); border: 1px solid rgba(251,191,36,.25); border-radius: 8px;
    padding: 12px 14px; margin-bottom: 10px; white-space: pre-wrap; word-break: break-word;
    font-size: 13.5px; line-height: 1.6; color: #f1f5f9;
  }
  .cot-label { font-size: 10px; font-weight: 700; text-transform: uppercase; color: var(--amber); margin-bottom: 6px; letter-spacing: .06em; }
  .note-box {
    background: rgba(251,191,36,.08); border: 1px solid rgba(251,191,36,.32);
    border-radius: 8px; padding: 8px 12px; font-size: 13px; color: #fef3c7;
  }
  .alert-rose {
    background: rgba(251,113,133,.14); border: 1px solid rgba(251,113,133,.45);
    border-radius: 8px; padding: 8px 12px; margin-bottom: 10px; color: #ffe4e6; font-size: 12.5px;
  }
  .alert-amber {
    background: rgba(251,191,36,.1); border: 1px solid rgba(251,191,36,.35);
    border-radius: 8px; padding: 8px 12px; margin-top: 8px; color: #fef3c7; font-size: 12.5px;
  }
  .diff-list {
    background: var(--code); border: 1px solid var(--border); border-radius: 8px;
    overflow: hidden; margin-bottom: 10px;
  }
  .diff-row {
    padding: 7px 11px; border-top: 1px solid rgba(34,44,64,.7);
    font-size: 12px; display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline;
  }
  .diff-row:first-child { border-top: none; }
  .diff-key { color: var(--amber); font-weight: 700; min-width: 88px; }
  .diff-old { color: var(--muted); text-decoration: line-through; }
  .diff-arrow { color: var(--emerald); font-weight: 700; }
  .diff-new { color: #a7f3d0; font-weight: 600; }
  .active-orders {
    background: var(--code); border: 1px solid var(--border); border-radius: 8px;
    padding: 8px 11px; font-size: 12px; color: #cbd5e1; word-break: break-word;
  }
  details.raw-json { margin-top: 8px; }
  details.raw-json summary { cursor: pointer; font-size: 12px; font-weight: 600; color: var(--sky); }
  details.raw-json pre {
    margin: 8px 0 0; padding: 10px 12px; border-radius: 8px; background: var(--code);
    border: 1px solid var(--border); overflow-x: auto; font-size: 11.5px; color: #cbd5e1;
    white-space: pre-wrap; word-break: break-word;
  }
  .match-list { display: grid; gap: 12px; margin-top: 18px; }
  .match-item {
    display: block; background: var(--panel); border: 1px solid var(--border);
    border-radius: 12px; padding: 14px 16px; color: var(--text); transition: border-color .15s;
  }
  .match-item:hover { border-color: rgba(251,191,36,.6); text-decoration: none; }
  .match-item-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
  .match-item-title { font-size: 15px; font-weight: 700; color: #fef3c7; }
  .match-item-meta { display: flex; flex-wrap: wrap; gap: 8px 16px; margin-top: 6px; font-size: 12.5px; color: var(--muted); }
  .match-item-meta b { color: var(--text); }
  .hidden { display: none !important; }
  @media print {
    .toolbar, .toc { display: none; }
    body { background: #fff; color: #111; }
  }
`;

function renderQuestionHtml(c: DecisionChain, players: string[], fullQuestion: boolean): string {
  const obs = c.question;
  if (!obs) {
    return `<p class="meta">Observation snapshot unavailable.</p>`;
  }
  const y = obs.you;
  const ageLabel = AGE_NAMES[y.age] ?? `Age ${y.age}`;
  const advancing = y.advancingToAge ? ` → ${AGE_NAMES[y.advancingToAge] ?? `Age ${y.advancingToAge}`}` : '';
  const milCounts = Object.fromEntries(Object.entries(y.units).filter(([u]) => u !== 'villager'));
  const rivalItems = obs.rivals
    .map((r) => {
      const label = players[r.playerId] ? `Slot ${r.playerId} (${players[r.playerId]})` : `Slot ${r.playerId}`;
      const bldCounts = r.knownBuildings.reduce<Record<string, number>>((acc, b) => {
        acc[b.type] = (acc[b.type] ?? 0) + 1;
        return acc;
      }, {});
      return `<li><strong>Rival ${escapeHtml(label)}:</strong> ${r.alive ? `ALIVE, ${r.score} pts` : 'ELIMINATED'} • Visible units: <code class="mono">${escapeHtml(formatCountsCompact(r.visibleUnits))}</code> • Known buildings: <code class="mono">${escapeHtml(formatCountsCompact(bldCounts))}</code></li>`;
    })
    .join('');

  const rejectedHtml =
    obs.rejected.length > 0
      ? `<div class="alert-rose"><strong>Rejected from previous turn (told to model):</strong> <code class="mono">${escapeHtml(obs.rejected.join('; '))}</code></div>`
      : '';
  const blockedHtml =
    obs.blocked.length > 0
      ? `<div class="alert-amber"><strong>Currently blocked orders (told to model):</strong> <code class="mono">${escapeHtml(obs.blocked.join('; '))}</code></div>`
      : '';

  return `
    <div class="kv-grid">
      <div class="kv"><div class="k">Age &amp; Civ</div><div class="v">${escapeHtml(ageLabel + advancing)} • ${escapeHtml(y.civ)}</div></div>
      <div class="kv"><div class="k">Score &amp; Map Vision</div><div class="v mono">${y.score.toLocaleString('en-US')} pts • ${obs.map.exploredPct}% explored</div></div>
      <div class="kv"><div class="k">Population</div><div class="v mono">${y.popUsed}/${y.popCap} (max ${y.popCapLimit})</div></div>
      <div class="kv"><div class="k">Threats &amp; Relics</div><div class="v mono">${y.enemiesNearBase} threats • ${y.relicsHeld} held (${obs.knownFreeRelics} free)</div></div>
    </div>
    <ul class="obs-lines">
      <li><strong>Resources:</strong> <code class="mono">${escapeHtml(formatBagCompact(y.resources))}</code></li>
      <li><strong>Villagers (${y.villagers.total}):</strong> <code class="mono">F:${y.villagers.food} W:${y.villagers.wood} G:${y.villagers.gold} S:${y.villagers.stone}, building:${y.villagers.building}, idle:${y.villagers.idle}</code></li>
      <li><strong>Military:</strong> <code class="mono">${escapeHtml(formatCountsCompact(milCounts))}</code>${Object.keys(y.training).length > 0 ? ` • <strong>Training:</strong> <code class="mono">${escapeHtml(formatCountsCompact(y.training))}</code>` : ''}</li>
      <li><strong>Buildings:</strong> <code class="mono">${escapeHtml(formatCountsCompact(y.buildings))}</code>${Object.keys(y.unfinishedBuildings).length > 0 ? ` • <strong>Unfinished:</strong> <code class="mono">${escapeHtml(formatCountsCompact(y.unfinishedBuildings))}</code>` : ''}</li>
      <li><strong>Techs:</strong> <code class="mono">${escapeHtml(y.techs.length > 0 ? y.techs.join(', ') : 'none')}</code></li>
      ${rivalItems}
      <li><strong>Incoming Memory (currentOrders.note):</strong> <em>${obs.currentOrders.note ? `"${escapeHtml(obs.currentOrders.note)}"` : '(empty)'}</em></li>
    </ul>
    ${rejectedHtml}
    ${blockedHtml}
    <details class="raw-json"${fullQuestion ? ' open' : ''}>
      <summary>Verbatim Observation Prompt JSON</summary>
      <pre>${escapeHtml(JSON.stringify(obs, null, 2))}</pre>
    </details>
  `;
}

function renderReasoningHtml(c: DecisionChain): string {
  const problemHtml = c.problem
    ? `<div class="alert-rose"><strong>Reply Problem:</strong> ${escapeHtml(c.problem)} <span class="mono">(finish_reason=${escapeHtml(c.finishReason ?? 'n/a')}, output=${c.outputTokens.toLocaleString('en-US')} tok, reasoning=${c.reasoningTokens.toLocaleString('en-US')} tok)</span></div>`
    : '';

  let bodyHtml = '';
  if (c.reasoningSource === 'captured') {
    if (c.reasoningBlocks.length > 1) {
      bodyHtml = c.reasoningBlocks
        .map((b: ReasoningBlock) => {
          if (b.type === 'encrypted') {
            return `<div class="active-orders mono" style="margin-bottom:8px;">Encrypted reasoning block (${b.chars.toLocaleString('en-US')} chars${b.format ? `, ${escapeHtml(b.format)}` : ''})</div>`;
          }
          const lbl = b.type === 'summary' ? 'Reasoning Summary' : 'Full Chain of Thought';
          return `<div class="cot-block"><div class="cot-label">${lbl}</div>${escapeHtml(b.text)}</div>`;
        })
        .join('');
    } else {
      bodyHtml = `<div class="cot-block">${escapeHtml(c.reasoning)}</div>`;
    }
  } else {
    bodyHtml = `<div class="active-orders" style="margin-bottom:10px;">${escapeHtml(describeUnavailableReasoning(c))}</div>`;
  }

  const noteHtml = `<div class="note-box"><strong>Scratchpad Note Saved for Next Turn:</strong> ${c.note ? `"${escapeHtml(c.note)}"` : '<span style="color:var(--muted);font-style:italic;">(none)</span>'}</div>`;
  return `${problemHtml}${bodyHtml}${noteHtml}`;
}

function renderDecisionHtml(c: DecisionChain, players: string[], rawReply: boolean): string {
  const nonNote = c.changes.filter((ch) => ch.field !== 'note');
  const diffHtml =
    nonNote.length > 0
      ? `<div class="diff-list">${nonNote
          .map(
            (ch) =>
              `<div class="diff-row mono"><span class="diff-key">${escapeHtml(ch.field)}:</span><span class="diff-old">${escapeHtml(formatOrderValue(ch.field, ch.before, players))}</span><span class="diff-arrow">→</span><span class="diff-new">${escapeHtml(formatOrderValue(ch.field, ch.after, players))}</span></div>`
          )
          .join('')}</div>`
      : `<div class="active-orders" style="margin-bottom:10px;font-style:italic;color:var(--muted);">${
          c.outcome === 'unapplied'
            ? 'Reply did not take effect before the match ended.'
            : c.outcome === 'all_rejected'
              ? 'No valid orders in reply — previous standing orders remained in force.'
              : 'No gameplay order fields changed — previous standing orders kept.'
        }</div>`;

  const activeOrdersHtml = `<div class="active-orders mono"><strong>Active Standing Orders:</strong> ${escapeHtml(summarizeStandingOrders(c.ordersAfter, players))}</div>`;
  const rejectedHtml =
    c.rejected.length > 0
      ? `<div class="alert-rose" style="margin-top:8px;margin-bottom:0;"><strong>Validation Rejected:</strong> <code class="mono">${escapeHtml(c.rejected.join('; '))}</code></div>`
      : '';
  const blockedHtml =
    c.blockedAfter.length > 0
      ? `<div class="alert-amber"><strong>In-Game Execution Blocked After Apply:</strong> <code class="mono">${escapeHtml(c.blockedAfter.join('; '))}</code></div>`
      : '';
  const retriesHtml =
    c.attempts.length > 1
      ? `<div class="active-orders mono" style="margin-top:8px;"><strong>HTTP Attempts (${c.attempts.length}):</strong> ${escapeHtml(c.attempts.map((a) => `#${a.attempt} ${a.problem ?? 'OK'} (${a.latencyMs}ms)`).join(' → '))}</div>`
      : '';
  const rawHtml = c.rawContent
    ? `<details class="raw-json"${rawReply || c.problem || c.rejected.length > 0 ? ' open' : ''}><summary>Raw Model Reply JSON</summary><pre>${escapeHtml(c.rawContent)}</pre></details>`
    : '';

  return `${diffHtml}${activeOrdersHtml}${rejectedHtml}${blockedHtml}${retriesHtml}${rawHtml}`;
}

/**
 * Generates a complete, self-contained full-page HTML report for one match's
 * Question -> Reasoning (CoT) -> Decision chains, separate from the app's main page.
 */
export function formatHtmlReport(
  match: ReplayMatch,
  chains: DecisionChain[],
  opts: HtmlReportOptions = {}
): string {
  const simDt = match.simDt ?? SIM_DT;
  const players = match.players ?? match.config.slots.map((s) => s.displayName ?? s.modelId);
  const total = opts.totalChains ?? chains.length;
  const durationSec = Math.round(match.ticks * simDt);
  const spentUsd = match.spentUsd ?? 0;
  const titleFile = opts.file ?? `${match.config.seed}`;
  const backHref = opts.backHref ?? '/';
  const backLabel = opts.backLabel ?? '← Main Page';

  const playerCards = ([0, 1, 2] as const)
    .map((pid) => {
      const mine = chains.filter((c) => c.playerId === pid);
      if (mine.length === 0) return '';
      const cotCount = mine.filter((c) => c.reasoningSource === 'captured').length;
      const thinkTok = mine.reduce((s, c) => s + c.reasoningTokens, 0);
      const avgMs = Math.round(mine.reduce((s, c) => s + c.latencyMs, 0) / mine.length);
      const issues = mine.filter(hasChainIssue).length;
      const cost = mine.reduce((s, c) => s + c.costUsd, 0);
      return `
        <div class="player-card" style="border-left-color:${TEAM_COLORS[pid]}">
          <h3>Slot ${pid}: ${escapeHtml(players[pid])}</h3>
          <div class="player-stats mono">
            <span>Turns: <b>${mine.length}</b></span>
            <span>Full CoT: <b>${cotCount}/${mine.length}</b></span>
            <span>Reasoning tok: <b>${thinkTok.toLocaleString('en-US')}</b></span>
            <span>Avg latency: <b>${avgMs}ms</b></span>
            <span>Issues: <b>${issues}</b></span>
            <span>Cost: <b>$${cost.toFixed(4)}</b></span>
          </div>
        </div>
      `;
    })
    .filter(Boolean)
    .join('');

  const playerButtons = ([0, 1, 2] as const)
    .filter((pid) => chains.some((c) => c.playerId === pid))
    .map((pid) => {
      const count = chains.filter((c) => c.playerId === pid).length;
      return `<button class="btn" data-player="${pid}" style="border-left:3px solid ${TEAM_COLORS[pid]}">Slot ${pid}: ${escapeHtml(players[pid])} (${count})</button>`;
    })
    .join('');

  const issueTotal = chains.filter(hasChainIssue).length;

  const tocChips = chains
    .map((c) => {
      const hasIss = hasChainIssue(c);
      return `<a class="toc-chip mono${hasIss ? ' has-issue' : ''}" href="#chain-${c.index}" data-toc-player="${c.playerId}" data-toc-issue="${hasIss ? '1' : '0'}">#${c.index} ${formatSecPrecise(c.askedSec)} S${c.playerId}T${c.playerTurn}${hasIss ? ' !' : ''}</a>`;
    })
    .join('');

  const cardsHtml = chains
    .map((c) => {
      const badge = outcomeMeta(c);
      const hasIss = hasChainIssue(c);
      const timing =
        c.appliedSec !== null
          ? `Asked ${formatSecPrecise(c.askedSec)} (tick ${c.askedTick}) → Applied ${formatSecPrecise(c.appliedSec)} (tick ${c.appliedTick}, +${(c.latencyMs / 1000).toFixed(2)}s)`
          : `Asked ${formatSecPrecise(c.askedSec)} (tick ${c.askedTick}) → Unapplied before match end (+${(c.latencyMs / 1000).toFixed(2)}s)`;

      return `
        <article class="chain-card" id="chain-${c.index}" data-player="${c.playerId}" data-issue="${hasIss ? '1' : '0'}" style="border-left-color:${TEAM_COLORS[c.playerId]}">
          <header class="chain-head">
            <div>
              <div class="chain-title">Chain #${c.index} • Slot ${c.playerId}: ${escapeHtml(c.playerName)} <span class="mono" style="color:var(--amber);font-size:12px;">(Turn ${c.playerTurn}, ${escapeHtml(c.civ)})</span></div>
              <div class="chain-sub mono">${escapeHtml(timing)} • Host: ${escapeHtml(c.provider ?? 'n/a')}${c.servedModel ? ` (${escapeHtml(c.servedModel)})` : ''} • ${c.inputTokens.toLocaleString('en-US')} in / <b style="color:var(--amber)">${c.reasoningTokens.toLocaleString('en-US')} reasoning</b> / ${c.outputTokens.toLocaleString('en-US')} out • $${c.costUsd.toFixed(4)}</div>
            </div>
            <span class="badge ${badge.cls}">${escapeHtml(badge.label)}</span>
          </header>
          <div class="chain-body">
            <section class="stage stage-q">
              <div class="stage-head">
                <span>1. Question — Game State Observed at ${formatSecPrecise(c.askedSec)}</span>
                <span class="mono" style="font-weight:500;">tick ${c.askedTick} • ${escapeHtml(c.questionSource)}</span>
              </div>
              <div class="stage-content">${renderQuestionHtml(c, players, Boolean(opts.fullQuestion))}</div>
            </section>
            <section class="stage stage-r">
              <div class="stage-head">
                <span>2. Reasoning — Full Chain of Thought</span>
                <span class="mono" style="font-weight:500;">${c.reasoningTokens.toLocaleString('en-US')} reasoning tok • ${(c.latencyMs / 1000).toFixed(2)}s</span>
              </div>
              <div class="stage-content">${renderReasoningHtml(c)}</div>
            </section>
            <section class="stage stage-d">
              <div class="stage-head">
                <span>3. Decision — ${c.appliedSec !== null ? `Applied at ${formatSecPrecise(c.appliedSec)}` : 'Not Applied Before Match End'}</span>
                <span class="mono" style="font-weight:500;">${c.changes.filter((ch) => ch.field !== 'note').length} order changes</span>
              </div>
              <div class="stage-content">${renderDecisionHtml(c, players, Boolean(opts.rawReply))}</div>
            </section>
          </div>
        </article>
      `;
    })
    .join('');

  const pagerHtml =
    opts.prevMatch || opts.nextMatch
      ? `<div style="display:flex;gap:8px;">${
          opts.prevMatch ? `<a class="nav-link" href="${escapeHtml(opts.prevMatch.href)}">← ${escapeHtml(opts.prevMatch.label)}</a>` : ''
        }${
          opts.nextMatch ? `<a class="nav-link" href="${escapeHtml(opts.nextMatch.href)}">${escapeHtml(opts.nextMatch.label)} →</a>` : ''
        }</div>`
      : '';

  const resultText = match.aborted
    ? `Aborted (${match.aborted})`
    : match.winner
      ? `Winner: ${match.winner}${match.victory?.reason ? ` (${match.victory.reason})` : ''}`
      : 'No winner';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>AOECMP CoT Chains — ${escapeHtml(titleFile)}</title>
  <style>${SHARED_CSS}</style>
</head>
<body>
  <main class="wrap">
    <nav class="topbar">
      <a class="nav-link" href="${escapeHtml(backHref)}">${escapeHtml(backLabel)}</a>
      ${pagerHtml}
    </nav>
    <h1>Question → Reasoning (CoT) → Decision Chains</h1>
    <div class="meta mono">
      ${opts.file ? `<span>File: <strong>${escapeHtml(opts.file)}</strong></span>` : ''}
      <span>Seed: <strong>${escapeHtml(match.config.seed)}</strong></span>
      <span>Duration: <strong>${formatSecPrecise(durationSec)}</strong></span>
      <span>Effort: <strong>${escapeHtml(match.settings?.effort ?? 'n/a')}</strong></span>
      <span>Max tokens: <strong>${match.settings?.maxTokens ?? 'n/a'}</strong></span>
      <span>Spent: <strong>$${spentUsd.toFixed(4)}</strong></span>
      <span>Result: <strong>${escapeHtml(resultText)}</strong></span>
    </div>

    <section class="summary-grid">${playerCards}</section>

    <section class="toolbar" role="region" aria-label="Filter chains">
      <button class="btn active" data-player="all">All (${chains.length})</button>
      ${playerButtons}
      <button class="btn" id="btn-issues">Issues Only (${issueTotal})</button>
      <input class="search" id="search-box" type="search" placeholder="Filter by CoT, note, order, error..." aria-label="Search decision chains" />
      <button class="btn" id="btn-toggle-json">Toggle Prompt JSON</button>
      <span class="count-pill mono" id="shown-count">Showing ${chains.length} of ${total}</span>
    </section>

    <details class="toc">
      <summary>Turn Jump Index (${chains.length} turns)</summary>
      <div class="toc-list">${tocChips}</div>
    </details>

    <section id="chains-list">
      ${cardsHtml || '<p class="meta">No decision chains matched the active filters.</p>'}
    </section>
  </main>
  <script>
    (() => {
      let player = 'all';
      let issuesOnly = false;
      let query = '';
      const cards = [...document.querySelectorAll('.chain-card')];
      const toc = [...document.querySelectorAll('.toc-chip')];
      const countEl = document.getElementById('shown-count');
      const playerBtns = [...document.querySelectorAll('[data-player]')];
      const issueBtn = document.getElementById('btn-issues');
      const searchBox = document.getElementById('search-box');
      const jsonBtn = document.getElementById('btn-toggle-json');

      function apply() {
        let shown = 0;
        for (const card of cards) {
          const okPlayer = player === 'all' || card.dataset.player === player;
          const okIssue = !issuesOnly || card.dataset.issue === '1';
          const okSearch = !query || card.textContent.toLowerCase().includes(query);
          const visible = okPlayer && okIssue && okSearch;
          card.classList.toggle('hidden', !visible);
          if (visible) shown++;
        }
        for (const chip of toc) {
          const okPlayer = player === 'all' || chip.dataset.tocPlayer === player;
          const okIssue = !issuesOnly || chip.dataset.tocIssue === '1';
          chip.classList.toggle('hidden', !(okPlayer && okIssue));
        }
        if (countEl) countEl.textContent = 'Showing ' + shown + ' of ${total}';
      }

      playerBtns.forEach((b) => {
        b.addEventListener('click', () => {
          player = b.dataset.player;
          playerBtns.forEach((x) => x.classList.toggle('active', x === b));
          apply();
        });
      });
      if (issueBtn) {
        issueBtn.addEventListener('click', () => {
          issuesOnly = !issuesOnly;
          issueBtn.classList.toggle('issue-active', issuesOnly);
          apply();
        });
      }
      if (searchBox) {
        searchBox.addEventListener('input', () => {
          query = searchBox.value.trim().toLowerCase();
          apply();
        });
      }
      if (jsonBtn) {
        let allOpen = ${opts.fullQuestion ? 'true' : 'false'};
        jsonBtn.addEventListener('click', () => {
          allOpen = !allOpen;
          document.querySelectorAll('details.raw-json').forEach((d) => { d.open = allOpen; });
        });
      }
    })();
  </script>
</body>
</html>`;
}

/**
 * Generates a dedicated HTML main index page linking to each match's separate full-page CoT report.
 */
export function formatHtmlIndexPage(
  entries: HtmlIndexEntry[],
  { mainPageHref = '/' }: { mainPageHref?: string } = {}
): string {
  const totalChains = entries.reduce((s, e) => s + e.shownChains, 0);
  const totalCot = entries.reduce((s, e) => s + e.cotCaptured, 0);
  const totalTok = entries.reduce((s, e) => s + e.reasoningTokens, 0);
  const totalCost = entries.reduce((s, e) => s + e.spentUsd, 0);

  const itemsHtml = entries
    .map((e) => {
      const res = e.aborted ? `Aborted` : e.winner ? `Winner: ${e.winner}` : 'No winner';
      const cotBadge =
        e.cotCaptured > 0
          ? `<span class="badge badge-emerald">Full CoT: ${e.cotCaptured}/${e.shownChains}</span>`
          : `<span class="badge badge-slate">Legacy (${e.reasoningTokens.toLocaleString('en-US')} think tok)</span>`;
      return `
        <a class="match-item" href="${escapeHtml(e.href)}">
          <div class="match-item-top">
            <span class="match-item-title">${escapeHtml(e.players.join(' vs '))}</span>
            <div style="display:flex;gap:6px;align-items:center;">
              ${cotBadge}
              ${e.issueCount > 0 ? `<span class="badge badge-rose">${e.issueCount} issues</span>` : ''}
            </div>
          </div>
          <div class="match-item-meta mono">
            <span>File: <b>${escapeHtml(e.file)}</b></span>
            <span>Seed: <b>${escapeHtml(e.seed)}</b></span>
            <span>${escapeHtml(res)}</span>
            <span>Turns: <b>${e.shownChains}/${e.totalChains}</b></span>
            <span>Effort: <b>${escapeHtml(e.effort)}</b></span>
            <span>Duration: <b>${formatSecPrecise(e.durationSec)}</b></span>
            <span>Cost: <b>$${e.spentUsd.toFixed(4)}</b></span>
          </div>
        </a>
      `;
    })
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>AOECMP — Chain-of-Thought Match Reports Index</title>
  <style>${SHARED_CSS}</style>
</head>
<body>
  <main class="wrap">
    <nav class="topbar">
      <a class="nav-link" href="${escapeHtml(mainPageHref)}">← AOECMP Main Page</a>
      <span class="meta mono">${entries.length} match page${entries.length === 1 ? '' : 's'} exported</span>
    </nav>
    <h1>AOECMP Reasoning &amp; Decision Chain Reports</h1>
    <div class="meta mono">
      <span>Matches: <strong>${entries.length}</strong></span>
      <span>Decision chains: <strong>${totalChains.toLocaleString('en-US')}</strong></span>
      <span>Full CoT turns: <strong>${totalCot.toLocaleString('en-US')}</strong></span>
      <span>Reasoning tokens: <strong>${totalTok.toLocaleString('en-US')}</strong></span>
      <span>Total spent: <strong>$${totalCost.toFixed(4)}</strong></span>
    </div>
    <p style="font-size:13px;color:var(--muted);margin-top:10px;">
      Select any match below to open its separate full-page Question → Reasoning (CoT) → Decision report.
    </p>
    <section class="match-list">${itemsHtml}</section>
  </main>
</body>
</html>`;
}
