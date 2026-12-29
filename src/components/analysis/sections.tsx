import React, { useMemo, useState } from 'react';
import {
  attackTargets,
  entriesOf,
  headToHead,
  LeadKey,
  leadCurve,
  metricValues,
  MetricStats,
  ModelSummary,
  pairTests,
  positionStats,
  predictWinner,
  styleMap,
  survivalTest,
} from '../../analysis/analyze';
import { EXTRACT_VERSION, GameRecord, PlayerRecord, PlayerSeries, SAMPLE_SEC } from '../../analysis/extract';
import { Insight, pText, shortName } from '../../analysis/insights';
import { ARMY_CLASSES, classShare, clock, EARLY_SEC, metricByKey, METRICS } from '../../analysis/metrics';
import { bootstrap, correlation, kaplanMeier, mean, median, quantile, ranks, sd, sum } from '../../analysis/stats';
import { AreaShares, BarList, Dot, Empty, HeatGrid, IntervalChart, LineChart, LinkChart, ScatterChart, ShareBar, StripChart } from './charts';
import { Card, CATEGORY, compact, diverging, Key, Segmented, Select, sequential, Swatch, TipRow, useIdentity } from './kit';

export interface SectionProps {
  games: GameRecord[];
  names: string[];
  models: ModelSummary[];
  stats: MetricStats[];
  /** Models left out of the "why" statistics because they never gave orders */
  leaveOut: Set<string>;
  metric: string;
  setMetric: (key: string) => void;
  onWatch: (file: string) => void;
  onInspectModel?: (name: string) => void;
}

export const pct = (v: number) => `${Math.round(v * 100)}%`;
const REASONS: Record<string, string> = {
  conquest: 'Conquest', wonder: 'Wonder', relics: 'Relics', time_limit: 'Score at time limit', score_target: 'Score target',
  imperial_race: 'Race to age 4', resource_target: 'Resource target', kills_target: 'Kill target',
};
const matchTitle = (g: GameRecord) => `Map ${g.seed}, ${new Date(g.savedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`;

const matchTip = (g: GameRecord, p: PlayerRecord, lines: [string, string][]) => (
  <>
    <TipRow name={p.name} value={p.won ? 'Won' : `Place ${p.place}`} />
    {lines.map(([k, v]) => <TipRow key={k} label={k} value={v} />)}
    <div className="text-[11px] text-slate-400 mt-1">{matchTitle(g)}. Click to watch.</div>
  </>
);

export const Heading: React.FC<{ id: string; title: string; children: React.ReactNode }> = ({ id, title, children }) => (
  <div id={id} className="pt-6 scroll-mt-16">
    <h2 className="text-xl font-semibold text-slate-50">{title}</h2>
    <p className="text-sm text-slate-400 mt-1 max-w-[75ch]">{children}</p>
  </div>
);

/* ---------- Findings ---------- */

const EVIDENCE = {
  strong: { label: 'Strong evidence', dots: 3 },
  moderate: { label: 'Moderate evidence', dots: 2 },
  weak: { label: 'Weak evidence', dots: 1 },
};

export const Findings: React.FC<{ insights: Insight[]; onExplore: (metric: string) => void }> = ({ insights, onExplore }) => (
  <ol className="grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-4">
    {insights.map((i) => (
      <li key={i.title} className="border-t border-slate-700/60 pt-3">
        <h3 className="text-[15px] font-semibold text-slate-50 leading-snug">{i.title}</h3>
        <p className="text-[13px] text-slate-300 mt-1 leading-relaxed max-w-[68ch]">{i.detail}</p>
        <div className="flex items-center gap-3 mt-1.5 text-xs text-slate-400">
          <span className="flex items-center gap-1.5">
            <span className="flex gap-0.5" aria-hidden="true">
              {[1, 2, 3].map((d) => <span key={d} className={`w-1.5 h-1.5 rounded-full ${d <= EVIDENCE[i.evidence].dots ? 'bg-slate-200' : 'bg-slate-700'}`} />)}
            </span>
            {EVIDENCE[i.evidence].label}
          </span>
          {i.metric && <button onClick={() => onExplore(i.metric!)} className="text-sky-300 hover:text-sky-200 underline underline-offset-2 cursor-pointer">See the matches behind this</button>}
        </div>
      </li>
    ))}
  </ol>
);

/* ---------- Who wins ---------- */

export const Results: React.FC<SectionProps> = ({ games, names, models }) => {
  const [view, setView] = useState<'wins' | 'rating'>('wins');
  const pairs = useMemo(() => headToHead(games), [games]);
  const position = useMemo(() => positionStats(games), [games]);
  const reasons = [...new Set(games.map((g) => g.reason).filter((r): r is NonNullable<typeof r> => r !== null))];
  const ratingLow = Math.min(...models.map((m) => (Number.isFinite(m.rating.low) ? m.rating.low : m.rating.value)));
  const ratingHigh = Math.max(...models.map((m) => (Number.isFinite(m.rating.high) ? m.rating.high : m.rating.value)));
  const winners = models.filter((m) => m.wins > 0);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <Card
        title={view === 'wins' ? 'Win rate' : 'Rating'}
        note={view === 'wins' ? 'The marker is the observed rate; the bar is the range the true rate is likely to lie in (95% Wilson interval).' : 'Uses full finishing orders, not only wins (Plackett-Luce model on an Elo-like scale, 95% bootstrap range). A place behind an idle player counts too.'}
        controls={<Segmented label="Measure" value={view} onChange={setView} options={[{ id: 'wins', label: 'Win rate' }, { id: 'rating', label: 'Rating' }]} />}
        table={{ head: ['Player', 'Matches', 'Wins', 'Win rate', '95% range', 'p against chance', 'Rating', 'Rating range', 'Average place'], rows: models.map((m) => [shortName(m.name), m.matches, m.wins, pct(m.winRate.value), `${pct(m.winRate.low)} to ${pct(m.winRate.high)}`, m.pVersusChance.toFixed(4), Math.round(m.rating.value), Number.isFinite(m.rating.low) ? `${Math.round(m.rating.low)} to ${Math.round(m.rating.high)}` : '–', m.meanPlace.toFixed(2)]) }}
      >
        <IntervalChart
          rows={models.map((m) => ({
            key: m.name, label: shortName(m.name), name: m.name, interval: view === 'wins' ? m.winRate : m.rating,
            tip: <><TipRow name={m.name} value={`${m.wins} of ${m.matches} won`} /><TipRow label="Likely win rate" value={`${pct(m.winRate.low)} to ${pct(m.winRate.high)}`} /><TipRow label="Against chance" value={pText(m.pVersusChance)} /><TipRow label="Average place" value={m.meanPlace.toFixed(2)} /></>,
          }))}
          domain={view === 'wins' ? [0, 1] : [Math.floor((ratingLow - 30) / 100) * 100, Math.ceil((ratingHigh + 30) / 100) * 100]}
          format={view === 'wins' ? pct : (v) => String(Math.round(v))}
          reference={view === 'wins' ? { value: 1 / 3, label: 'Even contest 33%' } : { value: 1500, label: 'Average 1500' }}
        />
      </Card>

      <Card
        title="Head to head"
        note="How often the player in the row finished ahead of the player in the column. Blue means usually ahead, red usually behind."
        table={{ head: ['Pair', 'First ahead', 'Matches', 'p (Holm)'], rows: pairs.map((h) => [`${shortName(h.a)} / ${shortName(h.b)}`, h.ahead, h.matches, h.p.toFixed(4)]) }}
      >
        <HeatGrid
          corner="Finished ahead of"
          columns={models.map((m) => ({ key: m.name, label: shortName(m.name) }))}
          rows={models.map((a) => ({
            key: a.name, label: shortName(a.name),
            cells: models.map((b) => {
              const h = pairs.find((x) => (x.a === a.name && x.b === b.name) || (x.b === a.name && x.a === b.name));
              if (!h) return null;
              const ahead = h.a === a.name ? h.ahead : h.matches - h.ahead;
              return {
                text: `${ahead} of ${h.matches}`, color: diverging((ahead / h.matches - 0.5) * 2),
                tip: <><div>{shortName(a.name)} finished ahead of {shortName(b.name)} in {ahead} of {h.matches} matches.</div><div className="text-slate-400 mt-1">{h.p < 0.05 ? 'Unlikely to be luck' : 'Could be luck'} ({pText(h.p)}, sign test corrected for all pairs)</div></>,
              };
            }),
          }))}
        />
      </Card>

      <Card
        title="How each player wins"
        note="Every win, by the rule that ended the match."
        table={{ head: ['Player', ...reasons.map((r) => REASONS[r])], rows: winners.map((m) => [shortName(m.name), ...reasons.map((r) => games.filter((g) => g.reason === r && g.players.some((p) => p.won && p.name === m.name)).length)]) }}
      >
        <Key items={reasons.map((r, i) => ({ label: REASONS[r], color: CATEGORY[i % CATEGORY.length] }))} />
        {winners.map((m) => (
          <div key={m.name} className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs text-slate-200"><Swatch name={m.name} />{shortName(m.name)}, {m.wins} {m.wins === 1 ? 'win' : 'wins'}</div>
            <ShareBar
              format={(_, v) => String(v)}
              parts={reasons.map((r, i) => {
                const won = games.filter((g) => g.reason === r && g.players.some((p) => p.won && p.name === m.name));
                return { label: REASONS[r], value: won.length, color: CATEGORY[i % CATEGORY.length], tip: <><TipRow color={CATEGORY[i % CATEGORY.length]} label={REASONS[r]} value={`${won.length} of ${m.wins}`} />{won.length > 0 && <TipRow label="Typical length" value={clock(median(won.map((g) => g.durationSec)))} />}</> };
              })}
            />
          </div>
        ))}
      </Card>

      <Card
        title="Does the starting position matter?"
        note={`Win rate from each corner, whoever plays it. ${position.p < 0.05 ? 'The difference is larger than luck explains' : 'The differences are within what luck explains'} (${pText(position.p)}, permutation test).`}
        table={{ head: ['Position', 'Wins', 'Matches', 'Rate', '95% range'], rows: position.slots.map((s) => [s.slot + 1, s.wins, s.matches, pct(s.rate.value), `${pct(s.rate.low)} to ${pct(s.rate.high)}`]) }}
      >
        <IntervalChart
          domain={[0, 1]}
          format={pct}
          reference={{ value: 1 / 3, label: 'Fair share 33%' }}
          rows={position.slots.map((s) => ({
            key: String(s.slot), label: `Position ${s.slot + 1}`, interval: s.rate,
            tip: <><TipRow label={`Position ${s.slot + 1}`} value={`${s.wins} of ${s.matches} won`} />{names.map((n) => { const mine = entriesOf(games).filter((e) => e.player.slot === s.slot && e.player.name === n); return mine.length ? <TipRow key={n} name={n} value={`${mine.filter((e) => e.player.won).length} of ${mine.length}`} /> : null; })}</>,
          }))}
        />
      </Card>
    </div>
  );
};

/* ---------- How matches unfold ---------- */

type SeriesKey = keyof Pick<PlayerSeries, 'score' | 'army' | 'villagers' | 'gathered' | 'kills' | 'age'>;
const SERIES_LABEL: Record<SeriesKey, string> = { score: 'Score', army: 'Army value', villagers: 'Villagers', gathered: 'Resources gathered', kills: 'Kills', age: 'Age' };

export const Unfolding: React.FC<SectionProps> = ({ games, names, models }) => {
  const id = useIdentity();
  const [key, setKey] = useState<SeriesKey>('army');
  const [lead, setLead] = useState<LeadKey>('score');
  const [cap, setCap] = useState<'top6' | 'top10' | 'all'>(names.length > 8 ? 'top6' : 'all');
  const rankedNames = useMemo(() => models.map((m) => m.name).filter((n) => names.includes(n)), [models, names]);
  const shownNames = useMemo(
    () => (cap === 'all' ? rankedNames : rankedNames.slice(0, cap === 'top6' ? 6 : 10)),
    [rankedNames, cap]
  );
  const lines = useMemo(() => {
    // Stop where fewer than half of the matches are still running: beyond it only unusual matches remain
    const end = quantile(games.map((g) => g.durationSec), 0.5);
    return shownNames.map((name) => ({
      name,
      points: Array.from({ length: Math.floor(end / SAMPLE_SEC) + 1 }, (_, i) => {
        const v = entriesOf(games).filter((e) => e.player.name === name).map((e) => e.player.series[key][i]).filter((x) => x !== undefined);
        return { x: i * SAMPLE_SEC, y: median(v), low: quantile(v, 0.25), high: quantile(v, 0.75), n: v.length };
      }).filter((p) => p.n > 0),
    }));
  }, [games, shownNames, key]);
  const survival = useMemo(
    () => shownNames.map((name) => {
      const mine = entriesOf(games).filter((e) => e.player.name === name);
      const curve = kaplanMeier(mine.map((e) => ({ time: e.player.eliminatedSec ?? e.game.durationSec, event: e.player.eliminatedSec !== null })));
      const last = Math.max(...mine.map((e) => e.player.eliminatedSec ?? e.game.durationSec));
      return { name, points: [...curve.map((c) => ({ x: c.time, y: c.survival })), { x: last, y: curve[curve.length - 1].survival }] };
    }),
    [games, shownNames]
  );
  const survivalP = useMemo(() => survivalTest(games), [games]);
  const curve = useMemo(() => leadCurve(games, lead).filter((c) => c.n > 0), [games, lead]);
  const what = { score: 'score', army: 'army value', villagers: 'villagers', gathered: 'resources gathered' }[lead];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <Card
        className="lg:col-span-2"
        title={`${SERIES_LABEL[key]} during the match`}
        note="Lines show the typical match (median). Shading covers the middle half of matches. Ends where half of the matches are already over."
        controls={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segmented label="Measure" value={key} onChange={setKey} options={(Object.keys(SERIES_LABEL) as SeriesKey[]).map((k) => ({ id: k, label: SERIES_LABEL[k] }))} />
            {names.length > 6 && (
              <Segmented
                label="Models shown"
                value={cap}
                onChange={setCap}
                options={[
                  { id: 'top6', label: 'Top 6 by Elo' },
                  ...(names.length > 10 ? [{ id: 'top10' as const, label: 'Top 10' }] : []),
                  { id: 'all', label: `All ${names.length}` },
                ]}
              />
            )}
          </div>
        }
        table={{ head: ['Game time', ...shownNames.map(shortName)], rows: (lines[0]?.points ?? []).filter((_, i) => i % 6 === 0).map((p, i) => [clock(p.x), ...lines.map((l) => (l.points[i * 6] ? compact(l.points[i * 6].y) : '–'))]) }}
      >
        <LineChart series={lines} xFormat={clock} yFormat={compact} xLabel="Game time" height={300} yMax={key === 'age' ? 4 : undefined} />
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">{shownNames.map((n) => <span key={n} className="flex items-center gap-1.5" style={{ opacity: id.fade(n) }}><Swatch name={n} />{shortName(n)}</span>)}</div>
      </Card>

      <Card
        title="Staying alive"
        note={`Share of matches in which each player had not been eliminated yet (Kaplan-Meier). ${survivalP < 0.05 ? 'The curves differ by more than luck explains' : 'The curves could differ by luck'} (${pText(survivalP)}).`}
        table={{ head: ['Player', 'Eliminated', 'Matches', 'Median time of elimination'], rows: names.map((n) => { const m = entriesOf(games).filter((e) => e.player.name === n); const out = m.flatMap((e) => e.player.eliminatedSec ?? []); return [shortName(n), out.length, m.length, out.length ? clock(median(out)) : '–']; }) }}
      >
        <LineChart series={survival} step xFormat={clock} yFormat={pct} yMax={1} xLabel="Game time" height={240} />
      </Card>

      <Card
        title="When is a match decided?"
        note={`How often the player leading on ${what} at each stage goes on to win. Shading is the 95% range.`}
        controls={<Segmented label="Leader by" value={lead} onChange={setLead} options={[{ id: 'score', label: 'Score' }, { id: 'army', label: 'Army' }, { id: 'gathered', label: 'Resources' }, { id: 'villagers', label: 'Villagers' }]} />}
        table={{ head: ['Stage of match', 'Leader wins', '95% range', 'Matches with a leader'], rows: curve.map((c) => [pct(c.stage), pct(c.rate.value), `${pct(c.rate.low)} to ${pct(c.rate.high)}`, c.n]) }}
      >
        <LineChart
          color="#9887ef"
          series={[{ name: 'Leader wins', points: curve.map((c) => ({ x: c.stage, y: c.rate.value, low: c.rate.low, high: c.rate.high, n: c.n })) }]}
          xFormat={pct} yFormat={pct} yMax={1} xLabel="Share of match played" height={208}
          reference={{ value: 1 / 3, label: 'Pure chance 33%' }}
        />
      </Card>
    </div>
  );
};

/* ---------- Why ---------- */

export const Reasons: React.FC<SectionProps> = ({ games, names, stats, leaveOut, metric, setMetric, onWatch }) => {
  const current = metricByKey(metric);
  const [against, setAgainst] = useState('armyPeak');
  const [chosen, setChosen] = useState<string[]>(() => METRICS.filter((m) => m.early).map((m) => m.key));
  const compared = names.filter((n) => !leaveOut.has(n));
  const links = useMemo(() => [...stats].filter((s) => s.metric.group !== 'Thinking' || compared.length > 1).sort((a, b) => b.link - a.link), [stats, compared.length]);
  const data = useMemo(() => metricValues(games, current), [games, current]);
  const pairs = useMemo(() => pairTests(games, current, compared), [games, current, compared.join()]);
  const dots: Dot[] = data.map((d) => ({
    key: `${d.game.file}-${d.player.slot}`, name: d.player.name, value: d.value, won: d.player.won,
    tip: matchTip(d.game, d.player, [[current.label, current.format(d.value)]]), onClick: () => onWatch(d.game.file),
  }));

  const other = metricByKey(against);
  const points = data.flatMap((d) => {
    const y = other.get(d.player, d.game);
    return y === null ? [] : [{ key: `${d.game.file}-${d.player.slot}`, name: d.player.name, x: d.value, y, won: d.player.won, tip: matchTip(d.game, d.player, [[current.label, current.format(d.value)], [other.label, other.format(y)]]), onClick: () => onWatch(d.game.file) }];
  });
  const together = points.length > 2 ? correlation(ranks(points.map((p) => p.x)), ranks(points.map((p) => p.y))) : 0;
  const prediction = useMemo(() => (chosen.length ? predictWinner(games, chosen.map(metricByKey)) : null), [games, chosen]);

  // Each model's typical value, relative to the spread over all players and matches
  const profile = stats.map((s) => {
    const all = metricValues(games, s.metric).map((d) => d.value);
    return { s, m: mean(all), d: sd(all) };
  });
  const testText = pairs.map((t) => {
    const average = (n: string) => current.format(mean(data.filter((d) => d.player.name === n).map((d) => d.value)));
    return { t, text: `On average ${average(t.a)} for ${shortName(t.a)} and ${average(t.b)} for ${shortName(t.b)}` };
  });

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <Card
        className="lg:col-span-6"
        title="What goes with finishing well"
        note={<>Dots compare players within the same match. Diamonds compare each model only with itself, across its own matches, which removes the effect of one model simply being better. Filled marks are unlikely to be luck, after correcting for testing {stats.length} measures. Click a row to explore it.</>}
        table={{ head: ['Measure', 'Link', 'q', 'Same-model link', 'q', 'Kruskal-Wallis q'], rows: links.map((s) => [s.metric.label, s.link.toFixed(2), s.linkQ.toFixed(3), s.ownLink?.toFixed(2) ?? '–', s.ownLink === null ? '–' : s.ownQ.toFixed(3), s.kwQ.toFixed(3)]) }}
      >
        {links.length === 0 ? <Empty /> : (
          <LinkChart
            selected={metric}
            onSelect={setMetric}
            rows={links.map((s) => ({
              key: s.metric.key, label: s.metric.label, link: s.link, own: s.ownLink, clear: s.linkQ < 0.05, ownClear: s.ownQ < 0.05,
              tip: <><div className="font-semibold">{s.metric.label}</div><div className="text-slate-300 mb-1">{s.metric.help}</div><TipRow label="Within matches" value={`${s.link.toFixed(2)} (q ${s.linkQ.toFixed(3)})`} />{s.ownLink !== null && <TipRow label="Same model" value={`${s.ownLink.toFixed(2)} (q ${s.ownQ.toFixed(3)})`} />}</>,
            }))}
          />
        )}
      </Card>

      <div id="explorer" className="lg:col-span-6 flex flex-col gap-4 min-w-0 scroll-mt-16">
        <Card
          title={current.label}
          note={<>{current.help} One mark per match, outlined in white when that player won. Click a mark to watch the match.</>}
          controls={<Select label="Measure" value={metric} onChange={setMetric}><MetricOptions /></Select>}
          table={{ head: ['Match', 'Player', current.label, 'Place'], rows: data.map((d) => [matchTitle(d.game), shortName(d.player.name), current.format(d.value), d.player.place]) }}
        >
          <StripChart names={names} dots={dots} format={current.format} />
          <ul className="space-y-1 text-xs text-slate-300">
            {testText.map(({ t, text }) => (
              <li key={`${t.a}${t.b}`} className="border-t border-slate-800 pt-1.5">
                {text}.{' '}
                <span className="text-slate-400">{t.p < 0.05 ? 'Unlikely to be luck' : 'Could be luck'} ({pText(t.p)}, effect size {Math.abs(t.effect).toFixed(2)}, {t.n} matches)</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card
          title={`${current.label} and ${other.label.toLowerCase()}`}
          note={`Compare any two measures. Across all marks their rank correlation is ${together.toFixed(2)}. Differences between models can create a link that does not hold within one model.`}
          controls={<Select label="Compare with" value={against} onChange={setAgainst}><MetricOptions /></Select>}
          table={{ head: ['Player', current.label, other.label, 'Result'], rows: points.map((p) => [shortName(p.name), current.format(p.x), other.format(p.y), p.won ? 'Won' : 'Lost']) }}
        >
          <ScatterChart points={points} xLabel={current.label} yLabel={other.label} xFormat={current.format} yFormat={other.format} trend height={300} />
        </Card>
      </div>

      <Card
        className="lg:col-span-7"
        title="Profile of each model"
        note="Each cell shows a model's typical value. Blue is above the average of all players, red below, and stronger colour means further away. Neither is good or bad by itself. Click a row to explore it."
        table={{ head: ['Measure', ...names.map(shortName), 'q'], rows: stats.map((s) => [s.metric.label, ...names.map((n) => valueText(games, s.metric.key, n)), s.q.toFixed(3)]) }}
      >
        <HeatGrid
          corner="Typical value"
          columns={names.map((n) => ({ key: n, label: shortName(n) }))}
          rows={profile.map(({ s, m, d }) => ({
            key: s.metric.key, label: s.metric.label, onClick: () => setMetric(s.metric.key), selected: metric === s.metric.key,
            cells: names.map((n) => {
              const v = metricValues(games, s.metric).filter((e) => e.player.name === n).map((e) => e.value);
              if (v.length === 0) return null;
              const z = d > 0 ? (mean(v) - m) / d : 0;
              return { text: s.metric.format(median(v)), color: diverging(z / 1.3), tip: <><TipRow name={n} value={s.metric.format(median(v))} /><TipRow label="Lowest to highest" value={`${s.metric.format(Math.min(...v))} to ${s.metric.format(Math.max(...v))}`} /><div className="text-slate-400 mt-1">{s.metric.help}</div></> };
            }),
          }))}
        />
      </Card>

      <div className="lg:col-span-5 flex flex-col gap-4 min-w-0">
        <Card
          title="Can the winner be predicted?"
          note="Choose measures. A small model learns from all matches but one, then predicts that one, and repeats this for every match. It is not told who is playing."
          controls={
            <div className="flex flex-wrap gap-1" role="group" aria-label="Measures used for the prediction">
              {METRICS.filter((m) => m.early || ['feudal', 'attacking', 'goldFocus', 'foodFocus', 'villagersPeak', 'income', 'latency'].includes(m.key)).map((m) => (
                <button
                  key={m.key}
                  aria-pressed={chosen.includes(m.key)}
                  onClick={() => setChosen((c) => (c.includes(m.key) ? c.filter((k) => k !== m.key) : [...c, m.key]))}
                  className={`px-2 py-1 rounded-md border text-[11px] cursor-pointer ${chosen.includes(m.key) ? 'bg-slate-700 border-slate-500 text-white' : 'border-slate-700 text-slate-400 hover:text-slate-200'}`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          }
          table={{ head: ['Measure', 'Weight'], rows: prediction ? prediction.metrics.map((m, i) => [m.label, prediction.weights[i].toFixed(2)]) : [] }}
        >
          {!prediction ? <Empty>{chosen.length ? 'Needs at least 4 matches in which every player has these measures.' : 'Choose at least one measure.'}</Empty> : (
            <>
              <BarList
                max={1}
                rows={[
                  { key: 'm', label: 'These measures', value: prediction.accuracy, color: '#338ced' },
                  { key: 'f', label: 'Naming the favourite', value: prediction.favourite, color: '#5d687c' },
                  { key: 'c', label: 'Guessing', value: 1 / 3, color: '#5d687c' },
                ].map((r) => ({ ...r, text: pct(r.value), tip: <TipRow label={r.label} value={`${pct(r.value)} of ${prediction.matches} winners right`} /> }))}
              />
              <div className="text-xs text-slate-400 pt-1">Weight of each measure: right means more of it favours winning, given the others.</div>
              <BarList signed rows={prediction.metrics.map((m, i) => ({ key: m.key, label: m.label, value: prediction.weights[i], text: prediction.weights[i].toFixed(2), tip: <TipRow label={m.label} value={prediction.weights[i].toFixed(2)} /> }))} />
            </>
          )}
        </Card>

        <Card
          title="Model, map or position?"
          note="How much of the variation between matches goes with who played, which map it was, and the starting position (epsilon squared). The rest differs from match to match. High in the first column means behaviour is a stable trait of the model."
          table={{ head: ['Measure', 'Model', 'Map', 'Position'], rows: stats.map((s) => [s.metric.label, pct(s.byModel), pct(s.byMap), pct(s.bySlot)]) }}
        >
          <div className="max-h-[420px] overflow-y-auto pr-1">
            <HeatGrid
              labelWidth={150}
              columns={[{ key: 'm', label: 'Model' }, { key: 's', label: 'Map' }, { key: 'p', label: 'Position' }]}
              rows={[...stats].sort((a, b) => b.byModel - a.byModel).map((s) => ({
                key: s.metric.key, label: s.metric.label, onClick: () => setMetric(s.metric.key), selected: metric === s.metric.key,
                cells: [s.byModel, s.byMap, s.bySlot].map((v, i) => ({ text: pct(v), color: sequential(v * 0.8), tip: <TipRow label={`${s.metric.label}: explained by ${['model', 'map', 'position'][i]}`} value={pct(v)} /> })),
              }))}
            />
          </div>
        </Card>
      </div>
    </div>
  );
};

const valueText = (games: GameRecord[], key: string, name: string) => {
  const m = metricByKey(key);
  const v = metricValues(games, m).filter((e) => e.player.name === name).map((e) => e.value);
  return v.length ? m.format(median(v)) : '–';
};

const MetricOptions: React.FC = () => (
  <>
    {[...new Set(METRICS.map((m) => m.group))].map((g) => (
      <optgroup key={g} label={g}>
        {METRICS.filter((m) => m.group === g).map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
      </optgroup>
    ))}
  </>
);

/* ---------- Playing style ---------- */

const PLANS = {
  stance: { label: 'Stance', keys: [{ id: 'defend', label: 'Defend', color: CATEGORY[0] }, { id: 'rally', label: 'Hold forward', color: CATEGORY[1] }, { id: 'attack', label: 'Attack', color: CATEGORY[2] }] },
  gather: { label: 'Workers', keys: [{ id: 'food', label: 'Food', color: CATEGORY[0] }, { id: 'wood', label: 'Wood', color: CATEGORY[1] }, { id: 'gold', label: 'Gold', color: CATEGORY[2] }, { id: 'stone', label: 'Stone', color: CATEGORY[3] }] },
} as const;

export const Style: React.FC<SectionProps> = ({ games, names, onWatch }) => {
  const [plan, setPlan] = useState<keyof typeof PLANS>('stance');
  const map = useMemo(() => styleMap(games), [games]);
  const taking = names.filter((n) => n !== 'bot');
  const plans = useMemo(() => {
    const end = quantile(games.map((g) => g.durationSec), 0.5);
    return taking.map((name) => ({
      name,
      columns: Array.from({ length: Math.floor(end / 15) + 1 }, (_, k) => k * 15).flatMap((sec) => {
        const live = entriesOf(games).filter((e) => e.player.name === name && sec < (e.player.eliminatedSec ?? e.game.durationSec) && e.player.series.stance[sec / SAMPLE_SEC] !== undefined);
        if (live.length === 0) return [];
        const shares = PLANS[plan].keys.map((k) =>
          mean(live.map((e) => (plan === 'stance' ? Number(e.player.series.stance[sec / SAMPLE_SEC] === k.id) : e.player.series.gather[sec / SAMPLE_SEC][k.id as 'food'])))
        );
        return [{ x: sec, shares, n: live.length }];
      }),
    }));
  }, [games, taking.join(), plan]);
  const targets = useMemo(() => attackTargets(games), [games]);
  const attackers = names.filter((n) => targets.has(n));
  const armies = names.map((name) => {
    const shares = ARMY_CLASSES.map((c) => mean(entriesOf(games).filter((e) => e.player.name === name).flatMap((e) => classShare(e.player, c) ?? [])));
    return { name, shares };
  }).filter((a) => a.shares.some((v) => Number.isFinite(v)));
  const CLASS_LABEL = { infantry: 'Infantry', archer: 'Archers', cavalry: 'Cavalry', siege: 'Siege', monk: 'Monks' };
  const ages = [2, 3, 4] as const;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <Card
        title="Playstyle map"
        note={map ? `Each mark is one player in one match. Marks close together played alike. Arrows show which way each habit pulls. The two directions hold ${pct(map.explained[0] + map.explained[1])} of all variation (principal components).` : 'Each mark is one player in one match, placed by how it played.'}
        table={{ head: ['Habit', 'Horizontal', 'Vertical'], rows: map ? map.metrics.map((m, i) => [m.label, map.loadings[i][0].toFixed(2), map.loadings[i][1].toFixed(2)]) : [] }}
      >
        {!map ? <Empty /> : (
          <ScatterChart
            hideTicks
            height={420}
            points={map.points.map(([x, y], i) => {
              const { game, player } = map.entries[i];
              return { key: `${game.file}-${player.slot}`, name: player.name, x, y, won: player.won, onClick: () => onWatch(game.file), tip: matchTip(game, player, map.metrics.slice(0, 6).flatMap((m): [string, string][] => { const v = m.get(player, game); return v === null ? [] : [[m.label, m.format(v)]]; })) };
            })}
            arrows={map.metrics.map((m, i) => ({ label: m.label, x: map.loadings[i][0], y: map.loadings[i][1] }))}
            xLabel={`Main direction, ${pct(map.explained[0])}`}
            yLabel={`Second direction, ${pct(map.explained[1])}`}
            xFormat={String}
            yFormat={String}
          />
        )}
      </Card>

      <Card
        title={plan === 'stance' ? 'Standing orders during the match' : 'Where workers are sent'}
        note={plan === 'stance' ? 'Share of matches with each stance at that moment, among players still alive.' : 'Average split of workers each player ordered at that moment.'}
        controls={<Segmented label="Plan" value={plan} onChange={setPlan} options={[{ id: 'stance', label: 'Stance' }, { id: 'gather', label: 'Workers' }]} />}
        table={{ head: ['Player and time', ...PLANS[plan].keys.map((k) => k.label)], rows: plans.flatMap((p) => p.columns.filter((_, i) => i % 4 === 0).map((c) => [`${shortName(p.name)}, ${clock(c.x)}`, ...c.shares.map(pct)])) }}
      >
        <Key items={[...PLANS[plan].keys]} />
        {plans.map((p) => (
          <div key={p.name}>
            <div className="flex items-center gap-1.5 text-xs text-slate-200 mb-1"><Swatch name={p.name} />{shortName(p.name)}</div>
            <AreaShares keys={[...PLANS[plan].keys]} columns={p.columns} xFormat={clock} height={plans.length > 3 ? 90 : 108} />
          </div>
        ))}
      </Card>

      <Card
        title="Army make-up"
        note="Average mix of soldiers trained per match. Infantry includes militia and pikemen, cavalry includes scouts."
        table={{ head: ['Player', ...ARMY_CLASSES.map((c) => CLASS_LABEL[c])], rows: armies.map((a) => [shortName(a.name), ...a.shares.map(pct)]) }}
      >
        <Key items={ARMY_CLASSES.map((c, i) => ({ label: CLASS_LABEL[c], color: CATEGORY[i] }))} />
        {armies.length === 0 ? <Empty>No player trained soldiers.</Empty> : armies.map((a) => (
          <div key={a.name} className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs text-slate-200"><Swatch name={a.name} />{shortName(a.name)}</div>
            <ShareBar format={(s) => pct(s)} parts={ARMY_CLASSES.map((c, i) => ({ label: CLASS_LABEL[c], value: a.shares[i], color: CATEGORY[i], tip: <TipRow color={CATEGORY[i]} label={CLASS_LABEL[c]} value={pct(a.shares[i])} /> }))} />
          </div>
        ))}
      </Card>

      <Card
        title="Who attacks whom"
        note="Average minutes per match each player spent under orders to attack each rival. Being attacked first often decides who is eliminated first."
        table={{ head: ['Attacker', ...names.map(shortName)], rows: attackers.map((a) => [shortName(a), ...names.map((b) => ((targets.get(a)!.get(b) ?? 0) / 60 / games.length).toFixed(2))]) }}
      >
        {attackers.length === 0 ? <Empty>No player gave orders to attack.</Empty> : (
          <HeatGrid
            corner="Attacker, then target"
            columns={names.map((n) => ({ key: n, label: shortName(n) }))}
            rows={attackers.map((a) => {
              const row = targets.get(a)!;
              const total = sum([...row.values()]);
              return {
                key: a, label: shortName(a),
                cells: names.map((b) => {
                  if (a === b && !row.has(b)) return null;
                  const sec = row.get(b) ?? 0;
                  return { text: `${(sec / 60 / games.length).toFixed(1)} min`, color: sequential((sec / total) * 0.85), tip: <TipRow label={`${shortName(a)} on ${shortName(b)}`} value={`${pct(sec / total)} of its attack time`} /> };
                }),
              };
            })}
          />
        )}
      </Card>

      <Card
        className="lg:col-span-2"
        title="Speed of advancing"
        note="Typical time each age was reached, with the 95% range. Only matches where the player got there count, and the number of those is in the tooltip."
        table={{ head: ['Player', ...ages.flatMap((a) => [`Age ${a}`, 'Reached'])], rows: names.map((n) => [shortName(n), ...ages.flatMap((a) => { const m = entriesOf(games).filter((e) => e.player.name === n); const v = m.flatMap((e) => e.player.ages[a] ?? []); return [v.length ? clock(median(v)) : '–', `${v.length} of ${m.length}`]; })]) }}
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {ages.map((a) => {
            const rows = names.flatMap((n) => {
              const all = entriesOf(games).filter((e) => e.player.name === n);
              const v = all.flatMap((e) => e.player.ages[a] ?? []);
              return v.length ? [{ key: n, label: shortName(n), name: n, interval: bootstrap(v, median, 400), tip: <><TipRow name={n} value={clock(median(v))} /><TipRow label="Reached in" value={`${v.length} of ${all.length} matches`} /></> }] : [];
            });
            const top = Math.max(60, ...names.flatMap((n) => entriesOf(games).filter((e) => e.player.name === n).flatMap((e) => ages.flatMap((x) => e.player.ages[x] ?? []))));
            return (
              <div key={a}>
                <div className="text-xs text-slate-300 mb-1">Age {a}</div>
                {rows.length ? <IntervalChart rows={rows} domain={[0, Math.ceil(top / 60) * 60]} format={clock} /> : <Empty>Nobody reached it.</Empty>}
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
};

/* ---------- Thinking ---------- */

type ReplyKey = 'latencyMs' | 'outputTokens' | 'inputTokens';
const REPLY: Record<ReplyKey, { label: string; format: (v: number) => string }> = {
  latencyMs: { label: 'Reply time', format: (v) => `${+(v / 1000).toFixed(1)}s` },
  outputTokens: { label: 'Output tokens', format: compact },
  inputTokens: { label: 'Input tokens', format: compact },
};

export const Thinking: React.FC<SectionProps> = ({ games, names, models }) => {
  const [key, setKey] = useState<ReplyKey>('latencyMs');
  const replies = useMemo(
    () => names.map((name) => ({ name, list: entriesOf(games).filter((e) => e.player.name === name).flatMap((e) => e.player.replies.filter((r) => r.outcome !== 'service')) })).filter((r) => r.list.length > 0),
    [games, names]
  );
  if (replies.length === 0) return <Empty>No real models in the selected matches.</Empty>;
  const spread = replies.map(({ name, list }) => {
    const v = list.map((r) => r[key]).sort((a, b) => a - b);
    const step = Math.max(1, Math.floor(v.length / 120));
    return { name, points: [{ x: v[0], y: 0 }, ...v.flatMap((x, i) => (i % step === 0 || i === v.length - 1 ? [{ x, y: (i + 1) / v.length }] : []))] };
  });
  const overTime = replies.map(({ name, list }) => {
    const byMinute = new Map<number, number[]>();
    for (const r of list) byMinute.set(Math.floor(r.gameSec / 60), [...(byMinute.get(Math.floor(r.gameSec / 60)) ?? []), r[key]]);
    return { name, points: [...byMinute].filter(([, v]) => v.length >= 3).sort((a, b) => a[0] - b[0]).map(([m, v]) => ({ x: m, y: median(v), low: quantile(v, 0.25), high: quantile(v, 0.75) })) };
  });
  const hosts = replies.flatMap(({ name, list }) =>
    [...new Set(list.map((r) => r.host))].flatMap((host) => {
      const v = list.filter((r) => r.host === host).map((r) => r.latencyMs);
      return v.length < 5 ? [] : [{ name, host, n: v.length, interval: bootstrap(v, median, 400) }];
    })
  );
  const outcomes = [
    { id: 'ok', label: 'Usable', color: '#5d687c' },
    { id: 'cut', label: 'Cut off by the token limit', color: CATEGORY[0] },
    { id: 'other', label: 'Otherwise unusable', color: CATEGORY[4] },
  ];
  const outcomeOf = (r: PlayerRecord['replies'][number]) => (r.outcome === 'ok' ? 'ok' : /tokens/.test(r.problem ?? '') ? 'cut' : 'other');
  const paid = models.filter((m) => m.cost > 0);
  const pick = <Segmented label="Measure" value={key} onChange={setKey} options={(Object.keys(REPLY) as ReplyKey[]).map((k) => ({ id: k, label: REPLY[k].label }))} />;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <Card
        title={`Spread of ${REPLY[key].label.toLowerCase()}`}
        note="Read across at 50% for the typical reply. A steep line means consistent replies; a long flat top means occasional very large ones."
        controls={pick}
        table={{ head: ['Player', 'Replies', '10%', 'Median', '90%', 'Highest'], rows: replies.map(({ name, list }) => { const v = list.map((r) => r[key]); return [shortName(name), v.length, ...[0.1, 0.5, 0.9, 1].map((q) => REPLY[key].format(quantile(v, q)))]; }) }}
      >
        <LineChart series={spread} step xFormat={REPLY[key].format} yFormat={pct} yMax={1} xLabel={REPLY[key].label} height={240} />
      </Card>
      <Card
        title={`${REPLY[key].label} as the match goes on`}
        note="Median per game minute, with shading for the middle half of replies. Shows whether bigger, later situations take more thought."
        controls={pick}
        table={{ head: ['Player and minute', 'Median', 'Middle half'], rows: overTime.flatMap((s) => s.points.map((p) => [`${shortName(s.name)}, minute ${p.x + 1}`, REPLY[key].format(p.y), `${REPLY[key].format(p.low)} to ${REPLY[key].format(p.high)}`])) }}
      >
        <LineChart series={overTime.filter((s) => s.points.length > 0)} xFormat={(v) => String(Math.round(v) + 1)} yFormat={REPLY[key].format} xLabel="Game minute" height={240} />
      </Card>
      <Card
        title="Were the replies usable?"
        note="An unusable reply leaves the previous orders in force. Failures of OpenRouter or the network are left out."
        table={{ head: ['Player', ...outcomes.map((o) => o.label)], rows: replies.map(({ name, list }) => [shortName(name), ...outcomes.map((o) => list.filter((r) => outcomeOf(r) === o.id).length)]) }}
      >
        <Key items={outcomes} />
        {replies.map(({ name, list }) => (
          <div key={name} className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs text-slate-200"><Swatch name={name} />{shortName(name)}, {list.length} replies</div>
            <ShareBar format={(s) => (s > 0.995 && s < 1 ? 'Over 99%' : pct(s))} parts={outcomes.map((o) => { const n = list.filter((r) => outcomeOf(r) === o.id).length; return { label: o.label, color: o.color, value: n, tip: <TipRow color={o.color} label={o.label} value={`${n} of ${list.length}`} /> }; })} />
          </div>
        ))}
      </Card>
      <Card
        title="Reply time by host"
        note="OpenRouter can send the same model to different companies' servers. Slower hosts cost a model game time through no fault of its own. Medians with 95% ranges."
        table={{ head: ['Player and host', 'Replies', 'Median', '95% range'], rows: hosts.map((h) => [`${shortName(h.name)}, ${h.host}`, h.n, REPLY.latencyMs.format(h.interval.value), `${REPLY.latencyMs.format(h.interval.low)} to ${REPLY.latencyMs.format(h.interval.high)}`]) }}
      >
        <IntervalChart
          rows={hosts.map((h) => ({ key: h.name + h.host, label: replies.filter((r) => hosts.some((x) => x.name === r.name)).length > 1 ? `${h.host}` : h.host, name: h.name, interval: h.interval, tip: <><TipRow name={h.name} value={REPLY.latencyMs.format(h.interval.value)} /><TipRow label="Host" value={h.host} /><TipRow label="Replies" value={h.n} /></> }))}
          domain={[0, Math.max(1000, ...hosts.map((h) => h.interval.high)) * 1.05]}
          format={REPLY.latencyMs.format}
        />
      </Card>
      <Card
        className="lg:col-span-2"
        title="Value for money"
        note="Total cost of each player in the selected matches, and what each win cost."
        table={{ head: ['Player', 'Total', 'Per match', 'Per win'], rows: paid.map((m) => [shortName(m.name), `$${m.cost.toFixed(3)}`, `$${(m.cost / m.matches).toFixed(4)}`, m.wins ? `$${(m.cost / m.wins).toFixed(3)}` : 'No wins']) }}
      >
        <CostBars paid={paid} />
      </Card>
    </div>
  );
};

const CostBars: React.FC<{ paid: ModelSummary[] }> = ({ paid }) => {
  const id = useIdentity();
  const row = (value: (m: ModelSummary) => number, none: string) =>
    paid.map((m) => ({ key: m.name, label: shortName(m.name), value: value(m), color: id.color(m.name), text: Number.isFinite(value(m)) && value(m) > 0 ? `$${value(m).toFixed(3)}` : none, tip: <TipRow name={m.name} value={`$${m.cost.toFixed(3)} for ${m.wins} wins`} /> }));
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      <div><div className="text-xs text-slate-300 mb-1">Per match</div><BarList rows={row((m) => m.cost / m.matches, '$0')} /></div>
      <div><div className="text-xs text-slate-300 mb-1">Per win</div><BarList rows={row((m) => (m.wins ? m.cost / m.wins : 0), 'No wins')} /></div>
    </div>
  );
};

/* ---------- Matches ---------- */

export const MatchTable: React.FC<{
  games: GameRecord[];
  onWatch: (file: string) => void;
  onDelete?: (file: string) => void;
}> = ({ games, onWatch, onDelete }) => {
  const [confirmFile, setConfirmFile] = useState<string | null>(null);
  return (
    <div className="rounded-xl border border-slate-700/50 bg-[#10141e] overflow-auto max-h-[520px]">
      <table className="w-full text-xs text-slate-200">
        <thead>
          <tr>{['Played', 'Map', 'First', 'Second', 'Third', 'Won by', 'Length', 'Cost', ''].map((h) => <th key={h} className="sticky top-0 bg-[#10141e] text-left font-medium text-slate-400 py-2 px-3">{h}</th>)}</tr>
        </thead>
        <tbody>
          {[...games].reverse().map((g) => (
            <tr key={g.file} className="border-t border-slate-800 hover:bg-slate-800/40">
              <td className="py-1.5 px-3 whitespace-nowrap">{new Date(g.savedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</td>
              <td className="py-1.5 px-3">{g.seed}</td>
              {[...g.players].sort((a, b) => a.place - b.place).map((p) => <td key={p.slot} className="py-1.5 px-3"><span className="flex items-center gap-1.5 whitespace-nowrap"><Swatch name={p.name} />{shortName(p.name)}</span></td>)}
              <td className="py-1.5 px-3 whitespace-nowrap">{g.reason ? REASONS[g.reason] : 'Stopped early'}</td>
              <td className="py-1.5 px-3 tabular-nums">{clock(g.durationSec)}</td>
              <td className="py-1.5 px-3 tabular-nums">${sum(g.players.flatMap((p) => p.replies.map((r) => r.costUsd))).toFixed(3)}</td>
              <td className="py-1.5 px-3 whitespace-nowrap space-x-3">
                <button onClick={() => onWatch(g.file)} className="text-sky-300 hover:text-sky-200 underline underline-offset-2 cursor-pointer">Watch</button>
                <a href={`#chains/${encodeURIComponent(g.file)}`} className="text-amber-300 hover:text-amber-200 underline underline-offset-2">CoT</a>
                {onDelete &&
                  (confirmFile === g.file ? (
                    <>
                      <button
                        onClick={() => {
                          setConfirmFile(null);
                          onDelete(g.file);
                        }}
                        className="text-rose-300 hover:text-rose-200 font-bold underline underline-offset-2 cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        onClick={() => setConfirmFile(null)}
                        className="text-slate-400 hover:text-slate-200 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={() => setConfirmFile(g.file)}
                      className="text-rose-400/80 hover:text-rose-300 underline underline-offset-2 cursor-pointer"
                    >
                      Delete
                    </button>
                  ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export const Methods: React.FC<{ matches: number }> = ({ matches }) => (
  <div className="text-[13px] text-slate-300 leading-relaxed grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-3 max-w-[1100px]">
    <p><strong className="text-slate-100">Where the numbers come from.</strong> Every saved match is replayed in your browser from its recorded orders, and measured every {SAMPLE_SEC} game seconds. No model is called. Results are kept in this browser, so a match is only replayed once (measurement version {EXTRACT_VERSION}).</p>
    <p><strong className="text-slate-100">The match is the unit.</strong> Players of one match affect each other, so tests shuffle or compare within matches instead of treating {matches * 3} results as separate. Matches on the same map are still somewhat alike, which makes the evidence look slightly stronger than it is.</p>
    <p><strong className="text-slate-100">p and q values.</strong> p is the chance of a difference at least this large if there were no real one. Testing many measures finds some by luck, so q corrects for that (Benjamini-Hochberg); comparisons between pairs of models use the stricter Holm correction. Below 0.05 is called unlikely to be luck.</p>
    <p><strong className="text-slate-100">A link is not a cause.</strong> Winning also produces large armies and many kills. Measures from the first {EARLY_SEC / 60} minutes and standing orders are better candidates for a cause, but only changing one thing and replaying new matches can prove it.</p>
    <p><strong className="text-slate-100">Finishing order.</strong> First is the winner. Survivors follow by score, then eliminated players by how long they lasted. Being ignored by rivals therefore helps a player's place.</p>
    <p><strong className="text-slate-100">Model dossiers &amp; tournament ratings.</strong> Plackett-Luce estimates transitive strength across connected multi-model tournaments (giving Strength of Schedule, Expected Wins, Wins Above Expected, and implied 1v1 odds even for models that have not met directly). Single-model dossiers and two-model comparisons pair within-match sign-flip tests with unpaired Mann-Whitney U tests, Kruskal-Wallis omnibus tests, Cliff’s δ effect sizes, Pareto frontiers, and cosine style similarity. Run <code className="text-amber-200">npm run stats</code> for CLI and exportable CSV / Markdown / JSON / HTML reports.</p>
    <p><strong className="text-slate-100">Few matches.</strong> With fewer than about 20 matches only large differences show up. "Could be luck" means not shown yet, not shown to be equal.</p>
  </div>
);
