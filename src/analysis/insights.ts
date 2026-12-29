import { attackTargets, entriesOf, headToHead, LeadKey, leadCurve, MetricStats, ModelSummary, pairTests, positionStats, predictWinner, silentModels, tournamentDiagnostics } from './analyze';
import { GameRecord } from './extract';
import { METRICS } from './metrics';
import { Interval, matchesNeeded, median, spearman, sum } from './stats';

export type Evidence = 'strong' | 'moderate' | 'weak';

export interface Insight {
  title: string;
  detail: string;
  evidence: Evidence;
  /** Metric to open in the explorer */
  metric?: string;
}

export function evidenceOf(p: number): Evidence {
  return p < 0.01 ? 'strong' : p < 0.05 ? 'moderate' : 'weak';
}

/** Model name without its lab */
export const shortName = (name: string) => name.split('/').pop()!;
const pct = (v: number) => `${Math.round(v * 100)}%`;
export const pText = (p: number) => (p < 0.001 ? 'p < 0.001' : `p = ${p.toFixed(3)}`);

const clarity = (d: Interval) => Math.abs(d.value) / Math.max(1e-9, d.high - d.low);

/** Plain statements of what the numbers show, most useful first. Nothing is stated without its evidence. */
export function findInsights(games: GameRecord[], models: ModelSummary[], stats: MetricStats[]): Insight[] {
  const out: Insight[] = [];
  const best = models[0];
  if (!best || games.length === 0) return out;
  const entries = entriesOf(games);
  const diag = tournamentDiagnostics(games, models);

  out.push({
    title: `${shortName(best.name)} is ahead, winning ${best.wins} of ${best.matches} matches (rating ${Math.round(best.rating.value)})`,
    detail: `An even three-way contest would give each player 33%. The likely range for its true win rate is ${pct(best.winRate.low)} to ${pct(best.winRate.high)} (${pText(best.pVersusChance)}), with a Plackett-Luce rating range of ${Number.isFinite(best.rating.low) ? `${Math.round(best.rating.low)}–${Math.round(best.rating.high)}` : 'single-match'}.`,
    evidence: evidenceOf(best.pVersusChance),
  });

  // Multi-model tournament structure & connectivity
  if (models.length >= 4) {
    out.push({
      title: diag.isConnected
        ? `All ${models.length} models form one connected rating graph${diag.anchorModel ? ` (anchored by ${shortName(diag.anchorModel.name)} in ${diag.anchorModel.matches} matches)` : ''}`
        : `The ${models.length} models sit in ${diag.connectedComponents} disconnected groups`,
      detail: diag.isConnected
        ? `Because every model connects through shared opponents, Plackett-Luce can estimate transitive strength across all ${models.length} models (Brier score ${diag.plackettLuceBrier.toFixed(3)} vs 0.222 for uniform guessing).`
        : 'Models in separate groups have never shared an opponent, so ratings across disconnected groups cannot be compared reliably until bridging matches are played.',
      evidence: diag.isConnected && games.length >= 12 ? 'strong' : 'moderate',
    });
  }

  // Models that fail to answer lose for a reason that has nothing to do with strategy
  const silent = silentModels(games);
  for (const m of models) {
    const replies = entries.filter((e) => e.player.name === m.name).flatMap((e) => e.player.replies.filter((r) => r.outcome !== 'service'));
    const bad = replies.filter((r) => r.outcome === 'unusable');
    if (replies.length < 5 || bad.length / replies.length < 0.1) continue;
    const cut = bad.filter((r) => /tokens/.test(r.problem ?? '')).length;
    out.push({
      title: `${shortName(m.name)} gave no usable answer in ${pct(bad.length / replies.length)} of its replies`,
      detail:
        (cut > bad.length / 2 ? `${cut} of ${bad.length} were cut off by the output token limit, mostly while still reasoning. ` : '') +
        (silent.has(m.name)
          ? 'Without orders its empire barely develops, so its results say nothing about how well it can play. Raise --max-tokens or lower --effort before judging it.'
          : 'Its previous orders stayed in force each time.'),
      evidence: 'strong',
      metric: 'unusable',
    });
  }

  // How the leader differs from its closest rival that actually plays
  const rival = models.find((m) => m !== best && !silent.has(m.name));
  if (rival) {
    const middle = (metric: (typeof METRICS)[number], name: string) =>
      metric.format(median(entries.filter((e) => e.player.name === name).flatMap((e) => metric.get(e.player, e.game) ?? [])));
    const names = [best.name, rival.name];
    const differences = METRICS.filter((m) => m.group !== 'Thinking')
      .flatMap((metric) => pairTests(games, metric, names).map((t) => ({ metric, t })))
      .filter(({ metric, t }) => t.n >= 5 && t.p < 0.05 && middle(metric, best.name) !== middle(metric, rival.name))
      // Largest gap relative to its own uncertainty first
      .sort((a, b) => clarity(b.t.difference) - clarity(a.t.difference));
    const say = (list: typeof differences) =>
      list.map(({ metric }) => `${metric.label.toLowerCase()} (${middle(metric, best.name)} against ${middle(metric, rival.name)})`).join(', ');
    const opening = differences.filter((d) => d.metric.early || d.metric.style).slice(0, 3);
    const rest = differences.filter((d) => !opening.includes(d) && !d.metric.early && !d.metric.style).slice(0, 3);
    if (opening.length > 0) {
      out.push({
        title: `${shortName(best.name)} and ${shortName(rival.name)} play differently`,
        detail: `Typical values: ${say(opening)}. These are choices, so they can help explain the results.`,
        evidence: evidenceOf(Math.max(...opening.map((d) => d.t.p))),
        metric: opening[0].metric.key,
      });
    }
    if (rest.length > 0) {
      out.push({
        title: `The clearest gap to ${shortName(rival.name)}: ${rest[0].metric.label.toLowerCase()}`,
        detail: `Typical values: ${say(rest)}. Winning also improves these numbers, so read them as signs of strength, not proof of its cause.`,
        evidence: evidenceOf(Math.max(...rest.map((d) => d.t.p))),
        metric: rest[0].metric.key,
      });
    }
    const h = headToHead(games).find((x) => names.includes(x.a) && names.includes(x.b));
    if (h) {
      const ahead = h.a === best.name ? h.ahead : h.matches - h.ahead;
      const need = matchesNeeded(best.winRate.value, rival.winRate.value);
      out.push({
        title: `${shortName(best.name)} finished ahead of ${shortName(rival.name)} in ${ahead} of ${h.matches} matches`,
        detail:
          h.p < 0.05
            ? `That is unlikely to be luck (${pText(h.p)}).`
            : `That could still be luck (${pText(h.p)}).${Number.isFinite(need) ? ` If the current win rates are right, about ${need} matches would settle it.` : ''}`,
        evidence: evidenceOf(h.p),
      });
    }
  }

  // Latency vs rating trade-off across models (when enough models exist)
  const latencyModels = models.filter((m) => m.medianLatencyMs !== null && !silent.has(m.name));
  if (latencyModels.length >= 5) {
    const rho = spearman(
      latencyModels.map((m) => m.medianLatencyMs!),
      latencyModels.map((m) => m.rating.value)
    );
    if (Math.abs(rho) >= 0.35) {
      out.push({
        title: rho < 0 ? `Faster-thinking models tend to rate higher (Spearman r = ${rho.toFixed(2)})` : `Slower, deeper-thinking models tend to rate higher (Spearman r = ${rho.toFixed(2)})`,
        detail:
          rho < 0
            ? `Across ${latencyModels.length} models, lower median reply latency aligns with higher Plackett-Luce ratings — consistent with wall-clock reply time costing real in-game command tempo.`
            : `Across ${latencyModels.length} models, longer thinking time aligns with higher Plackett-Luce ratings, suggesting decision quality outweighs the latency tax.`,
        evidence: latencyModels.length >= 10 && Math.abs(rho) >= 0.5 ? 'moderate' : 'weak',
        metric: 'latency',
      });
    }
  }

  // A challenger whose wins all come via a non-default route has found a specialist path past the leader
  const reasonCounts = new Map<string, number>();
  for (const g of games) {
    if (g.reason) reasonCounts.set(g.reason, (reasonCounts.get(g.reason) ?? 0) + 1);
  }
  const topReason = [...reasonCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  const dominantReason = topReason && topReason[1] / games.length >= 0.75 ? topReason[0] : null;
  for (const m of models) {
    if (m === best || m.wins < 2) continue;
    const reasons = new Set(games.filter((g) => g.players.some((p) => p.won && p.name === m.name)).map((g) => g.reason));
    const only = [...reasons][0];
    if (reasons.size !== 1 || !only || only === dominantReason) continue;
    const route = { wonder: 'holding a Wonder', relics: 'holding all relics', conquest: 'eliminating both rivals', time_limit: 'having the best score at the time limit' }[only as string];
    if (!route) continue;
    out.push({
      title: `${m.wins === 2 ? 'Both' : `All ${m.wins}`} wins of ${shortName(m.name)} came from ${route}`,
      detail: `No other route has worked for it in ${m.matches} matches, so its chances depend on reaching that one goal before it is overrun.`,
      evidence: m.wins >= 5 ? 'moderate' : 'weak',
    });
  }

  // Finishing behind a player that never gave an order needs explaining
  for (const h of headToHead(games)) {
    const quiet = silent.has(h.a) ? h.a : silent.has(h.b) ? h.b : null;
    const active = quiet === h.a ? h.b : h.a;
    if (!quiet || silent.has(active)) continue;
    const behind = quiet === h.a ? h.ahead : h.matches - h.ahead;
    if (behind / h.matches < 0.5) continue;
    const attacker = [...attackTargets(games)]
      .filter(([name]) => name !== active)
      .map(([name, to]) => ({ name, share: (to.get(active) ?? 0) / sum([...to.values()]) }))
      .sort((a, b) => b.share - a.share)[0];
    out.push({
      title: `${shortName(active)} finished behind ${shortName(quiet)} in ${behind} of ${h.matches} matches, although ${shortName(quiet)} never gave an order`,
      detail:
        attacker && attacker.share > 0.6
          ? `${shortName(attacker.name)} spent ${pct(attacker.share)} of its attacking time on ${shortName(active)}, so the idle empire was mostly left alone and outlasted it. Its higher place reflects being ignored, not better play.`
          : 'An idle empire can outlast an active one that gets attacked. Its place does not reflect better play.',
      evidence: evidenceOf(h.p),
    });
  }

  // What separates a model's good matches from its bad ones: free of differences between models
  const own = stats.filter((s) => s.ownLink !== null && s.metric.group !== 'Thinking').sort((a, b) => Math.abs(b.ownLink!) - Math.abs(a.ownLink!))[0];
  if (own && Math.abs(own.ownLink!) > 0.3) {
    out.push({
      title: `Models place better in matches with a ${own.ownLink! > 0 ? 'higher' : 'lower'} "${own.metric.label.toLowerCase()}"`,
      detail: `This compares each model only with itself (correlation ${own.ownLink!.toFixed(2)}, ${pText(own.ownQ)} after correcting for ${stats.length} measures), so it is not just the stronger model being different.`,
      evidence: evidenceOf(own.ownQ),
      metric: own.metric.key,
    });
  }

  const early = METRICS.filter((m) => m.early);
  const prediction = predictWinner(games, early);
  if (prediction && prediction.matches >= 6) {
    const right = Math.round(prediction.accuracy * prediction.matches);
    out.push({
      title: `The first two minutes predict the winner in ${right} of ${prediction.matches} matches`,
      detail: `Guessing would get a third right, and always naming the favourite ${pct(prediction.favourite)}. The prediction uses only early economy, army, and spending at 2:00, not which model is playing.`,
      evidence: prediction.accuracy > prediction.favourite && right >= 6 ? 'moderate' : 'weak',
    });
  }

  const decided = (['score', 'army', 'gathered'] as LeadKey[])
    .flatMap((key) => {
      const curve = leadCurve(games, key);
      const from = curve.findIndex((_, i) => curve.slice(i).every((c) => c.rate.value >= 0.8));
      return from >= 0 && from < curve.length - 1 ? [{ key, stage: curve[from].stage, n: curve[from].n }] : [];
    })
    .sort((a, b) => a.stage - b.stage)[0];
  if (decided && games.length >= 5) {
    const what = { score: 'score', army: 'army value', gathered: 'resources gathered', villagers: 'workers' }[decided.key];
    out.push({
      title: `Matches are mostly decided ${pct(decided.stage)} of the way through`,
      detail: `From then on, whoever leads on ${what} wins at least 80% of the time.`,
      evidence: decided.n >= 15 ? 'moderate' : 'weak',
    });
  }

  const position = positionStats(games);
  const top = [...position.slots].sort((a, b) => b.wins - a.wins)[0];
  out.push(
    position.p < 0.05
      ? {
          title: `Starting position ${top.slot + 1} wins more than its share`,
          detail: `It won ${top.wins} of ${top.matches} matches (${pText(position.p)}). Give each model every position equally often, with --games in multiples of 3.`,
          evidence: evidenceOf(position.p),
        }
      : {
          title: 'No sign that starting position decides matches',
          detail: `Wins by position are ${position.slots.map((s) => s.wins).join(', ')} (${pText(position.p)}). A small advantage could still go unnoticed with ${games.length} matches.`,
          evidence: 'weak',
        }
  );

  // Pareto-efficient cost leaders
  const paretoCostModels = models.filter((m) => m.paretoCost && m.wins > 0);
  const paid = models.filter((m) => m.cost > 0 && m.wins > 0).sort((a, b) => a.cost / a.wins - b.cost / b.wins);
  if (paid.length > 0) {
    const m = paid[0];
    const frontierList = paretoCostModels.map((x) => shortName(x.name)).join(', ');
    out.push({
      title: `${shortName(m.name)} costs least per win: $${(m.cost / m.wins).toFixed(3)}`,
      detail: `All paid players together cost $${(sum(models.map((x) => x.cost)) / games.length).toFixed(3)} per match on average.${paretoCostModels.length > 1 ? ` Cost-vs-rating Pareto frontier: ${frontierList}.` : ''}`,
      evidence: m.wins >= 5 ? 'moderate' : 'weak',
      metric: 'cost',
    });
  }
  return out;
}
