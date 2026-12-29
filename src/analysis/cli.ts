import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { metricStats, silentModels, summarize, tournamentDiagnostics } from './analyze';
import { findInsights, shortName } from './insights';
import { buildAllDossiers, compareModels, createAnalysisContext } from './modelProfile';
import { loadGamesFromDir } from './nodeStats';
import {
  formatComparisonMarkdown,
  formatComparisonText,
  formatFullReportJson,
  formatFullReportMarkdown,
  formatHtmlStatsReport,
  formatLeaderboardCsv,
  formatLeaderboardText,
  formatModelDossierMarkdown,
  formatModelDossierText,
} from './report';

const HELP = `Usage: npm run stats -- [options]

Comprehensive statistical analysis over saved AOECMP matches.

Options:
  --dir <path>           Folder containing saved match JSON files (default: bench-results)
  --model <name>         Print the full statistical dossier for one model (substring match)
  --compare <a,b>        Compare two models head-to-head and across all matches (comma-separated)
  --format <fmt>         Output format: text | markdown | json | csv | html (default: text)
  --out <file>           Write output to a file instead of stdout
  --min-matches <n>      Only show models with at least n matches in leaderboard/exports
  --seed <seed>          Filter matches to a specific map seed
  --effort <level>       Filter matches to a specific reasoning effort level
  --include-bots         Include matches containing scripted bot/baseline players
  --no-cache             Re-extract all matches without reading/writing disk cache
  --help                 Show this help message

Examples:
  npm run stats
  npm run stats -- --model muse-spark-open
  npm run stats -- --compare muse-spark-open,muse-ember-1.1
  npm run stats -- --format csv --out model-scorecard.csv
  npm run stats -- --format html --out stats-report.html
`;

export { loadGamesFromDir };

function resolveModel(query: string, names: string[]): string {
  const q = query.trim().toLowerCase();
  const exact = names.find((n) => n.toLowerCase() === q || shortName(n).toLowerCase() === q);
  if (exact) return exact;
  const matches = names.filter((n) => n.toLowerCase().includes(q));
  if (matches.length === 1) return matches[0];
  if (matches.length === 0) throw new Error(`No model matched "${query}". Available: ${names.join(', ')}`);
  throw new Error(`Ambiguous model "${query}". Matches: ${matches.join(', ')}`);
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      dir: { type: 'string', default: 'bench-results' },
      model: { type: 'string' },
      compare: { type: 'string' },
      format: { type: 'string', default: 'text' },
      out: { type: 'string' },
      'min-matches': { type: 'string', default: '1' },
      seed: { type: 'string' },
      effort: { type: 'string' },
      'include-bots': { type: 'boolean', default: false },
      'no-cache': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });

  if (values.help) {
    process.stdout.write(HELP);
    return;
  }

  const all = loadGamesFromDir(values.dir!, !values['no-cache']);
  const usable = all.filter((g) => g.replayOk && g.winnerSlot !== null);
  const filtered = usable.filter((g) => {
    if (!values['include-bots'] && !g.players.every((p) => p.kind === 'model')) return false;
    if (values.seed && g.seed !== values.seed) return false;
    if (values.effort && g.effort !== values.effort) return false;
    return true;
  });

  if (filtered.length === 0) {
    throw new Error(`No reproducible completed matches found in ${values.dir}.`);
  }

  const models = summarize(filtered);
  const silent = silentModels(filtered);
  const leaveOut = models.length - silent.size >= 2 ? silent : new Set<string>();
  const stats = metricStats(filtered, leaveOut);
  const insights = findInsights(filtered, models, stats);
  const diag = tournamentDiagnostics(filtered, models);
  const ctx = createAnalysisContext(filtered, models);
  const allDossiers = buildAllDossiers(filtered, models);
  const minMatches = Math.max(1, Number(values['min-matches']) || 1);
  const dossiers = allDossiers.filter((d) => d.summary.matches >= minMatches);
  const fmt = (values.format ?? 'text').toLowerCase();

  let output = '';
  if (values.compare) {
    const parts = values.compare.includes(',')
      ? values.compare.split(',').map((s) => s.trim()).filter(Boolean)
      : [values.compare.trim(), ...(positionals[0] ? [positionals[0].trim()] : [])];
    if (parts.length !== 2) {
      throw new Error('Use --compare <modelA>,<modelB> (two model names separated by a comma).');
    }
    const allNames = models.map((m) => m.name);
    const a = resolveModel(parts[0], allNames);
    const b = resolveModel(parts[1], allNames);
    const cmp = compareModels(filtered, a, b, ctx);
    output =
      fmt === 'json'
        ? JSON.stringify(cmp, null, 2)
        : fmt === 'markdown' || fmt === 'md'
          ? formatComparisonMarkdown(cmp)
          : formatComparisonText(cmp);
  } else if (values.model) {
    const target = resolveModel(values.model, models.map((m) => m.name));
    const dossier = allDossiers.find((d) => d.name === target)!;
    output =
      fmt === 'json'
        ? JSON.stringify(dossier, null, 2)
        : fmt === 'markdown' || fmt === 'md'
          ? formatModelDossierMarkdown(dossier)
          : fmt === 'csv'
            ? formatLeaderboardCsv([dossier])
            : formatModelDossierText(dossier);
  } else {
    if (fmt === 'json') output = formatFullReportJson(filtered, dossiers, diag, insights);
    else if (fmt === 'csv') output = formatLeaderboardCsv(dossiers);
    else if (fmt === 'markdown' || fmt === 'md') output = formatFullReportMarkdown(filtered, dossiers, diag, insights);
    else if (fmt === 'html') output = formatHtmlStatsReport(filtered, dossiers, diag, insights);
    else output = formatLeaderboardText(dossiers, diag, insights);
  }

  if (values.out) {
    writeFileSync(resolve(values.out), output, 'utf8');
    process.stderr.write(`Wrote ${fmt} report (${filtered.length} matches, ${dossiers.length} models) to ${values.out}\n`);
  } else {
    process.stdout.write(output + '\n');
  }
}

if (!process.env.VITEST) {
  process.stdout.on('error', (err) => {
    if ((err as NodeJS.ErrnoException).code === 'EPIPE') process.exit(0);
    throw err;
  });
  main().catch((err) => {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
