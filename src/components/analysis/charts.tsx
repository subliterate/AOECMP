import React, { useId, useState } from 'react';
import { shortName } from '../../analysis/insights';
import { Interval, mean, median, quantile } from '../../analysis/stats';
import { axisTicks, INK, Marker, niceMax, scale, Sized, TipRow, ticks, useIdentity, useTip, useTipApi } from './kit';

const TEXT = { fontSize: 11, fill: INK.secondary } as const;
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const XAxis: React.FC<{ values: number[]; x: (v: number) => number; y0: number; y1: number; format: (v: number) => string }> = ({ values, x, y0, y1, format }) => (
  <g>
    {values.map((v) => (
      <g key={v}>
        <line x1={x(v)} x2={x(v)} y1={y0} y2={y1} stroke={INK.grid} />
        <text x={x(v)} y={y1 + 15} textAnchor="middle" {...TEXT}>{format(v)}</text>
      </g>
    ))}
  </g>
);

const YAxis: React.FC<{ values: number[]; y: (v: number) => number; x0: number; x1: number; format: (v: number) => string }> = ({ values, y, x0, x1, format }) => (
  <g>
    {values.map((v) => (
      <g key={v}>
        <line x1={x0} x2={x1} y1={y(v)} y2={y(v)} stroke={v === 0 ? INK.axis : INK.grid} />
        <text x={x0 - 8} y={y(v) + 4} textAnchor="end" {...TEXT}>{format(v)}</text>
      </g>
    ))}
  </g>
);

/* ---------- Estimates with their uncertainty ---------- */

export interface IntervalRow {
  key: string;
  label: string;
  /** Model whose colour the row takes */
  name?: string;
  interval: Interval;
  tip: React.ReactNode;
}

export const IntervalChart: React.FC<{
  rows: IntervalRow[];
  domain: [number, number];
  format: (v: number) => string;
  reference?: { value: number; label: string };
}> = ({ rows, domain, format, reference }) => {
  const id = useIdentity();
  const tip = useTip();
  return (
    <Sized>
      {(w) => {
        const left = Math.min(150, w * 0.34);
        const right = w - 58;
        const top = reference ? 20 : 4;
        const h = top + rows.length * 36;
        const x = scale(domain[0], domain[1], left, right);
        const clamp = (v: number) => Math.max(left, Math.min(right, x(v)));
        return (
          <svg width={w} height={h + 22} role="img" aria-label="Estimates with 95% ranges">
            <XAxis values={axisTicks(domain[0], domain[1], w < 420 ? 3 : 5, format)} x={x} y0={top} y1={h} format={format} />
            {reference && (
              <g>
                <line x1={x(reference.value)} x2={x(reference.value)} y1={top - 4} y2={h} stroke={INK.secondary} strokeWidth={1.5} strokeDasharray="6 4" />
                <text x={x(reference.value)} y={11} textAnchor="middle" {...TEXT}>{reference.label}</text>
              </g>
            )}
            {rows.map((r, i) => {
              const y = top + i * 36 + 18;
              const color = r.name ? id.color(r.name) : '#8fa3c4';
              const { value, low, high } = r.interval;
              return (
                <g key={r.key} opacity={r.name ? id.fade(r.name) : 1} {...tip(r.tip)}>
                  <rect x={0} y={y - 17} width={w} height={34} fill="transparent" />
                  <text x={0} y={y + 4} fontSize={12} fill={INK.primary}>{cut(r.label, Math.floor(left / 6.8))}</text>
                  {Number.isFinite(low) && <line x1={clamp(low)} x2={clamp(high)} y1={y} y2={y} stroke={color} strokeWidth={6} strokeOpacity={0.35} strokeLinecap="round" />}
                  <Marker shape={r.name ? id.shape(r.name) : 'circle'} x={clamp(value)} y={y} r={6} fill={color} />
                  <text x={w} y={y + 4} textAnchor="end" fontSize={12} fontWeight={600} fill={INK.primary}>{format(value)}</text>
                </g>
              );
            })}
          </svg>
        );
      }}
    </Sized>
  );
};

/* ---------- Lines over time, with a band ---------- */

export interface LinePoint {
  x: number;
  y: number;
  low?: number;
  high?: number;
  n?: number;
}

export const LineChart: React.FC<{
  series: { name: string; points: LinePoint[] }[];
  xFormat: (v: number) => string;
  yFormat: (v: number) => string;
  yMax?: number;
  step?: boolean;
  height?: number;
  xLabel: string;
  reference?: { value: number; label: string };
  /** Series that are not models get this colour */
  color?: string;
}> = ({ series, xFormat, yFormat, yMax, step = false, height = 260, xLabel, reference, color }) => {
  const id = useIdentity();
  const { show, hide } = useTipApi();
  const [at, setAt] = useState<number | null>(null);
  const all = series.flatMap((s) => s.points);
  if (all.length === 0) return <Empty />;
  const x0 = Math.min(...all.map((p) => p.x));
  const x1 = Math.max(...all.map((p) => p.x));
  const top = yMax ?? niceMax(Math.max(...all.map((p) => p.high ?? p.y)));
  const paint = (n: string) => color ?? id.color(n);
  const near = (points: LinePoint[], v: number) =>
    step
      ? points.reduce((a, p) => (p.x <= v + 1e-9 ? p : a), points[0])
      : points.reduce((a, p) => (Math.abs(p.x - v) < Math.abs(a.x - v) ? p : a), points[0]);
  const grid = [...new Set(all.map((p) => p.x))].sort((a, b) => a - b);

  return (
    <Sized>
      {(w) => {
        const L = 46;
        const R = w - 12;
        const B = height - 34;
        const x = scale(x0, x1, L, R);
        const y = scale(0, top, B, 8);
        const path = (p: LinePoint[], get: (q: LinePoint) => number) =>
          p.map((q, i) => (i === 0 ? `M${x(q.x)},${y(get(q))}` : step ? `H${x(q.x)}V${y(get(q))}` : `L${x(q.x)},${y(get(q))}`)).join('');
        const move = (v: number, cx: number, cy: number) => {
          const snapped = step ? v : grid.reduce((a, g) => (Math.abs(g - v) < Math.abs(a - v) ? g : a), grid[0]);
          setAt(snapped);
          show(
            cx,
            cy,
            <>
              <div className="text-slate-400 mb-1">{xLabel}: {xFormat(snapped)}</div>
              {series
                .filter((s) => s.points.length > 0)
                .map((s) => {
                  const p = near(s.points, snapped);
                  return (
                    <div key={s.name}>
                      <TipRow name={color ? undefined : s.name} label={color ? s.name : undefined} value={yFormat(p.y)} />
                      {p.low !== undefined && <div className="text-[11px] text-slate-400 text-right">{yFormat(p.low)} to {yFormat(p.high!)}{p.n !== undefined && `, ${p.n} matches`}</div>}
                    </div>
                  );
                })}
            </>
          );
        };
        return (
          <svg
            width={w}
            height={height}
            tabIndex={0}
            role="img"
            aria-label="Line chart. Use the left and right arrow keys to read values."
            onPointerMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              move(Math.max(x0, Math.min(x1, x0 + ((e.clientX - r.left - L) / (R - L)) * (x1 - x0))), e.clientX, e.clientY);
            }}
            onPointerLeave={() => { setAt(null); hide(); }}
            onBlur={() => { setAt(null); hide(); }}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
              e.preventDefault();
              const i = at === null ? 0 : grid.reduce((a, g, k) => (Math.abs(g - at) < Math.abs(grid[a] - at) ? k : a), 0) + (e.key === 'ArrowRight' ? 1 : -1);
              const v = grid[Math.max(0, Math.min(grid.length - 1, i))];
              const r = e.currentTarget.getBoundingClientRect();
              move(v, r.left + x(v), r.top + 40);
            }}
          >
            <YAxis values={ticks(0, top, 4)} y={y} x0={L} x1={R} format={yFormat} />
            {axisTicks(x0, x1, Math.max(3, Math.floor(w / 110)), xFormat).map((v) => (
              <text key={v} x={x(v)} y={B + 16} textAnchor="middle" {...TEXT}>{xFormat(v)}</text>
            ))}
            <text x={R} y={height - 3} textAnchor="end" {...TEXT}>{xLabel}</text>
            {series.map((s) =>
              s.points[0]?.low === undefined ? null : (
                <path
                  key={s.name}
                  d={`${path(s.points, (p) => p.low!)}${[...s.points].reverse().map((p) => `L${x(p.x)},${y(p.high!)}`).join('')}Z`}
                  fill={paint(s.name)}
                  opacity={0.12 * (color ? 1 : id.fade(s.name))}
                />
              )
            )}
            {reference && (
              <g>
                <line x1={L} x2={R} y1={y(reference.value)} y2={y(reference.value)} stroke={INK.secondary} strokeWidth={1.5} strokeDasharray="6 4" />
                <text x={R} y={y(reference.value) - 6} textAnchor="end" {...TEXT}>{reference.label}</text>
              </g>
            )}
            {series.map((s) => (
              <path key={s.name} d={path(s.points, (p) => p.y)} fill="none" stroke={paint(s.name)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" opacity={color ? 1 : id.fade(s.name)} />
            ))}
            {at !== null && (
              <g pointerEvents="none">
                <line x1={x(at)} x2={x(at)} y1={8} y2={B} stroke={INK.secondary} />
                {series.filter((s) => s.points.length > 0).map((s) => {
                  const p = near(s.points, at);
                  return <Marker key={s.name} shape={color ? 'circle' : id.shape(s.name)} x={step ? x(at) : x(p.x)} y={y(p.y)} r={4.5} fill={paint(s.name)} />;
                })}
              </g>
            )}
          </svg>
        );
      }}
    </Sized>
  );
};

/* ---------- Every value, by model ---------- */

export interface Dot {
  key: string;
  name: string;
  value: number;
  won: boolean;
  tip: React.ReactNode;
  onClick?: () => void;
}

/** One dot per match, over a box for the middle half and a line at the median */
export const StripChart: React.FC<{ names: string[]; dots: Dot[]; format: (v: number) => string }> = ({ names, dots, format }) => {
  const id = useIdentity();
  const tip = useTip();
  if (dots.length === 0) return <Empty />;
  const values = dots.map((d) => d.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = (hi - lo) * 0.05 || Math.abs(hi) * 0.1 || 1;
  // Do not show negative values for things that cannot be negative
  const from = lo >= 0 ? Math.max(0, lo - pad) : lo - pad;
  return (
    <Sized>
      {(w) => {
        const left = Math.min(130, w * 0.3);
        const rowH = 62;
        const h = names.length * rowH;
        const x = scale(from, hi + pad, left, w - 16);
        return (
          <svg width={w} height={h + 22} role="img" aria-label="Values per match for each model">
            <XAxis values={axisTicks(from, hi + pad, w < 480 ? 3 : 6, format)} x={x} y0={0} y1={h} format={format} />
            {names.map((n, i) => {
              const mine = dots.filter((d) => d.name === n);
              const v = mine.map((d) => d.value);
              const y = i * rowH + rowH / 2;
              return (
                <g key={n} opacity={id.fade(n)}>
                  <text x={0} y={y + 4} fontSize={12} fill={INK.primary}>{cut(shortName(n), Math.floor(left / 6.8))}</text>
                  {v.length === 0 ? (
                    <text x={left} y={y + 4} {...TEXT}>Does not apply</text>
                  ) : (
                    <>
                      <rect x={x(quantile(v, 0.25))} y={y - 15} width={Math.max(2, x(quantile(v, 0.75)) - x(quantile(v, 0.25)))} height={30} rx={4} fill={id.color(n)} opacity={0.18} />
                      <line x1={x(median(v))} x2={x(median(v))} y1={y - 19} y2={y + 19} stroke={INK.primary} strokeWidth={2} />
                    </>
                  )}
                  {mine.map((d, k) => (
                    <g key={d.key} {...tip(d.tip)} onClick={d.onClick} onKeyDown={(e) => e.key === 'Enter' && d.onClick?.()} className={d.onClick ? 'cursor-pointer' : ''}>
                      <circle cx={x(d.value)} cy={y + jitter(k) * 11} r={12} fill="transparent" />
                      <Marker shape={id.shape(n)} x={x(d.value)} y={y + jitter(k) * 11} r={4.5} fill={id.color(n)} stroke={d.won ? '#ffffff' : INK.surface} strokeWidth={d.won ? 1.75 : 1.5} />
                    </g>
                  ))}
                </g>
              );
            })}
          </svg>
        );
      }}
    </Sized>
  );
};
/** Even vertical spread for overlapping dots, the same on every render */
const jitter = (i: number) => ((i * 0.618034) % 1) * 2 - 1;

/* ---------- Two measures against each other ---------- */

export interface ScatterPoint extends Omit<Dot, 'value'> {
  x: number;
  y: number;
}

export const ScatterChart: React.FC<{
  points: ScatterPoint[];
  xLabel: string;
  yLabel: string;
  xFormat: (v: number) => string;
  yFormat: (v: number) => string;
  /** Arrows from the centre, for a playstyle map */
  arrows?: { label: string; x: number; y: number }[];
  hideTicks?: boolean;
  /** Draw the least-squares line */
  trend?: boolean;
  height?: number;
}> = ({ points, xLabel, yLabel, xFormat, yFormat, arrows, hideTicks, trend, height = 340 }) => {
  const id = useIdentity();
  const tip = useTip();
  const clip = useId();
  if (points.length === 0) return <Empty />;
  const range = (v: number[]): [number, number] => {
    const lo = Math.min(...v);
    const hi = Math.max(...v);
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.1 || 1;
    return [lo - pad, hi + pad];
  };
  const [ax, bx] = range(points.map((p) => p.x));
  const [ay, by] = range(points.map((p) => p.y));
  const mx = mean(points.map((p) => p.x));
  const my = mean(points.map((p) => p.y));
  const sxx = points.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  const slope = sxx > 0 ? points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / sxx : 0;
  return (
    <Sized>
      {(w) => {
        const L = hideTicks ? 22 : 58;
        const R = w - 10;
        const B = height - (hideTicks ? 22 : 38);
        const x = scale(ax, bx, L, R);
        const y = scale(ay, by, B, 10);
        const reach = Math.min(R - x(0), x(0) - L, B - y(0), y(0) - 10) * 0.92;
        const longest = Math.max(...(arrows ?? []).map((a) => Math.hypot(a.x, a.y)), 1e-9);
        // Keep arrow labels from landing on each other
        const placed: { x: number; y: number }[] = [];
        return (
          <svg width={w} height={height} role="img" aria-label={`${yLabel} against ${xLabel}`}>
            <clipPath id={clip}><rect x={L} y={10} width={R - L} height={B - 10} /></clipPath>
            {!hideTicks && <XAxis values={axisTicks(ax, bx, Math.max(3, Math.floor(w / 110)), xFormat)} x={x} y0={10} y1={B} format={xFormat} />}
            {!hideTicks && <YAxis values={axisTicks(ay, by, 5, yFormat)} y={y} x0={L} x1={R} format={yFormat} />}
            {hideTicks && <path d={`M${L},${y(0)}H${R}M${x(0)},10V${B}`} stroke={INK.grid} />}
            <text x={R} y={height - 4} textAnchor="end" {...TEXT}>{xLabel} →</text>
            <text transform={`translate(11,${hideTicks ? 14 : 12}) rotate(-90)`} textAnchor="end" {...TEXT}>{yLabel} →</text>
            {trend && <line clipPath={`url(#${clip})`} x1={x(ax)} x2={x(bx)} y1={y(my + slope * (ax - mx))} y2={y(my + slope * (bx - mx))} stroke={INK.secondary} strokeWidth={1.5} strokeDasharray="6 4" />}
            {arrows?.map((a) => {
              const tx = x(0) + (a.x / longest) * Math.max(40, reach);
              const ty = y(0) - (a.y / longest) * Math.max(40, reach);
              let ly = ty + (a.y >= 0 ? -6 : 13);
              while (placed.some((p) => Math.abs(p.y - ly) < 12 && Math.abs(p.x - tx) < 120)) ly += a.y >= 0 ? -12 : 12;
              placed.push({ x: tx, y: ly });
              return (
                <g key={a.label} pointerEvents="none">
                  <line x1={x(0)} y1={y(0)} x2={tx} y2={ty} stroke={INK.secondary} strokeOpacity={0.55} />
                  <circle cx={tx} cy={ty} r={2} fill={INK.secondary} />
                  <text x={tx} y={ly} textAnchor={tx > x(0) + 20 ? (tx > R - 60 ? 'end' : 'start') : tx < x(0) - 20 ? (tx < L + 60 ? 'start' : 'end') : 'middle'} {...TEXT}>{a.label}</text>
                </g>
              );
            })}
            {points.map((p) => (
              <g key={p.key} opacity={id.fade(p.name)} {...tip(p.tip)} onClick={p.onClick} onKeyDown={(e) => e.key === 'Enter' && p.onClick?.()} className={p.onClick ? 'cursor-pointer' : ''}>
                <circle cx={x(p.x)} cy={y(p.y)} r={12} fill="transparent" />
                <Marker shape={id.shape(p.name)} x={x(p.x)} y={y(p.y)} r={5.5} fill={id.color(p.name)} stroke={p.won ? '#ffffff' : INK.surface} strokeWidth={2} />
              </g>
            ))}
          </svg>
        );
      }}
    </Sized>
  );
};


/* ---------- What goes with finishing well ---------- */

export const LinkChart: React.FC<{
  rows: { key: string; label: string; link: number; own: number | null; clear: boolean; ownClear: boolean; tip: React.ReactNode }[];
  selected: string;
  onSelect: (key: string) => void;
}> = ({ rows, selected, onSelect }) => {
  const tip = useTip();
  return (
    <Sized>
      {(w) => {
        const left = Math.min(178, w * 0.42);
        const rowH = 23;
        const top = 18;
        const h = top + rows.length * rowH;
        const x = scale(-1, 1, left + 6, w - 10);
        return (
          <svg width={w} height={h + 20} role="img" aria-label="Links between each measure and finishing well">
            <text x={x(-1)} y={10} {...TEXT}>← goes with losing</text>
            <text x={x(1)} y={10} textAnchor="end" {...TEXT}>goes with winning →</text>
            <XAxis values={[-1, -0.5, 0, 0.5, 1]} x={x} y0={top} y1={h} format={String} />
            <line x1={x(0)} x2={x(0)} y1={top} y2={h} stroke={INK.secondary} />
            {rows.map((r, i) => {
              const y = top + i * rowH + rowH / 2;
              return (
                <g key={r.key} {...tip(r.tip)} role="button" aria-label={`Explore ${r.label}`} className="cursor-pointer" onClick={() => onSelect(r.key)} onKeyDown={(e) => e.key === 'Enter' && onSelect(r.key)}>
                  <rect x={0} y={y - rowH / 2} width={w} height={rowH} rx={4} fill={selected === r.key ? '#1e2636' : 'transparent'} />
                  <text x={4} y={y + 4} fontSize={11.5} fill={selected === r.key ? '#fff' : INK.primary}>{cut(r.label, Math.floor(left / 6.3))}</text>
                  <line x1={x(0)} x2={x(r.link)} y1={y} y2={y} stroke={r.link < 0 ? '#c9484a' : '#2f7fd8'} strokeOpacity={r.clear ? 0.9 : 0.35} strokeWidth={3} />
                  <circle cx={x(r.link)} cy={y} r={5} fill={r.clear ? (r.link < 0 ? '#e0595b' : '#338ced') : INK.surface} stroke={r.link < 0 ? '#e0595b' : '#338ced'} strokeWidth={1.75} />
                  {r.own !== null && <path d={`M${x(r.own)},${y - 5}l5,5l-5,5l-5,-5Z`} fill={r.ownClear ? '#f2f4f8' : INK.surface} stroke="#f2f4f8" strokeWidth={1.5} strokeOpacity={r.ownClear ? 1 : 0.6} />}
                </g>
              );
            })}
          </svg>
        );
      }}
    </Sized>
  );
};

/* ---------- Grids of coloured cells ---------- */

export interface Cell {
  text: string;
  color: string;
  tip: React.ReactNode;
}

export const HeatGrid: React.FC<{
  columns: { key: string; label: string }[];
  rows: { key: string; label: string; cells: (Cell | null)[]; onClick?: () => void; selected?: boolean }[];
  corner?: string;
  labelWidth?: number;
}> = ({ columns, rows, corner = '', labelWidth = 170 }) => {
  const tip = useTip();
  return (
    <div className="overflow-x-auto">
      <div className="grid gap-[2px] min-w-[340px]" style={{ gridTemplateColumns: `minmax(90px, ${labelWidth}px) repeat(${columns.length}, minmax(56px, 1fr))` }}>
        <div className="text-[11px] text-slate-400 self-end pb-1">{corner}</div>
        {columns.map((c) => (
          <div key={c.key} className="text-[11px] text-slate-300 text-center self-end pb-1 leading-tight break-words">{c.label}</div>
        ))}
        {rows.map((r) => (
          <React.Fragment key={r.key}>
            {r.onClick ? (
              <button onClick={r.onClick} className={`text-left text-xs py-1 pr-2 cursor-pointer hover:text-white ${r.selected ? 'text-white font-semibold' : 'text-slate-200'}`}>{r.label}</button>
            ) : (
              <div className="text-xs text-slate-200 py-1 pr-2 self-center">{r.label}</div>
            )}
            {r.cells.map((c, i) =>
              c ? (
                <div
                  key={columns[i].key}
                  {...(tip(c.tip) as React.HTMLAttributes<HTMLDivElement>)}
                  onClick={r.onClick}
                  className={`rounded-[3px] text-xs text-center py-1 tabular-nums text-white ${r.onClick ? 'cursor-pointer' : ''}`}
                  style={{ backgroundColor: c.color }}
                >
                  {c.text}
                </div>
              ) : (
                <div key={columns[i].key} className="rounded-[3px] text-xs text-center py-1 text-slate-600 bg-slate-900/40">–</div>
              )
            )}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
};

/* ---------- Shares of a whole ---------- */

export interface SharePart {
  label: string;
  value: number;
  color: string;
  tip: React.ReactNode;
}

export const ShareBar: React.FC<{ parts: SharePart[]; format: (share: number, value: number) => string }> = ({ parts, format }) => {
  const tip = useTip();
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <Sized>
      {(w) => (
        <div className="flex gap-[2px] h-7">
          {parts.filter((p) => p.value > 0).map((p) => {
            const width = (p.value / total) * w;
            const text = format(p.value / total, p.value);
            return (
              <div key={p.label} {...(tip(p.tip) as React.HTMLAttributes<HTMLDivElement>)} className="rounded text-[11px] font-medium text-white flex items-center px-1.5" style={{ width, backgroundColor: p.color, minWidth: 2, padding: width < 40 ? 0 : undefined }}>
                {width >= 40 ? text : ''}
              </div>
            );
          })}
        </div>
      )}
    </Sized>
  );
};

/** Shares over time as stacked areas; every column adds up to 100% */
export const AreaShares: React.FC<{ keys: { id: string; label: string; color: string }[]; columns: { x: number; shares: number[]; n: number }[]; xFormat: (v: number) => string; height?: number }> = ({ keys, columns, xFormat, height = 150 }) => {
  const { show, hide } = useTipApi();
  const [at, setAt] = useState<number | null>(null);
  if (columns.length < 2) return <Empty />;
  return (
    <Sized>
      {(w) => {
        const L = 34;
        const B = height - 20;
        const x = scale(columns[0].x, columns[columns.length - 1].x, L, w - 4);
        const y = scale(0, 1, B, 4);
        const below = columns.map(() => 0);
        const read = (i: number, cx: number, cy: number) => {
          const c = columns[i];
          setAt(i);
          show(cx, cy, <><div className="text-slate-400 mb-1">At {xFormat(c.x)}, {c.n} matches</div>{keys.map((k, j) => <TipRow key={k.id} color={k.color} label={k.label} value={`${Math.round(c.shares[j] * 100)}%`} />)}</>);
        };
        return (
          <svg
            width={w}
            height={height}
            tabIndex={0}
            role="img"
            aria-label="Shares over time. Use the left and right arrow keys to read values."
            onPointerMove={(e) => {
              const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
              read(columns.reduce((a, c, i) => (Math.abs(x(c.x) - px) < Math.abs(x(columns[a].x) - px) ? i : a), 0), e.clientX, e.clientY);
            }}
            onPointerLeave={() => { setAt(null); hide(); }}
            onBlur={() => { setAt(null); hide(); }}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
              e.preventDefault();
              const i = Math.max(0, Math.min(columns.length - 1, (at ?? -1) + (e.key === 'ArrowRight' ? 1 : -1)));
              const r = e.currentTarget.getBoundingClientRect();
              read(i, r.left + x(columns[i].x), r.top + 20);
            }}
          >
            {[0, 0.5, 1].map((v) => <text key={v} x={L - 6} y={y(v) + 4} textAnchor="end" {...TEXT}>{v * 100}%</text>)}
            {keys.map((k, j) => {
              const lower = [...below];
              columns.forEach((c, i) => (below[i] += c.shares[j]));
              const upper = [...below];
              return (
                <path
                  key={k.id}
                  d={`${columns.map((c, i) => `${i ? 'L' : 'M'}${x(c.x)},${y(upper[i])}`).join('')}${columns.map((_, i) => columns.length - 1 - i).map((i) => `L${x(columns[i].x)},${y(lower[i])}`).join('')}Z`}
                  fill={k.color}
                  fillOpacity={0.8}
                  stroke={INK.surface}
                  strokeWidth={1.5}
                />
              );
            })}
            {axisTicks(columns[0].x, columns[columns.length - 1].x, 6, xFormat).map((v) => <text key={v} x={x(v)} y={height - 5} textAnchor="middle" {...TEXT}>{xFormat(v)}</text>)}
            {at !== null && <line x1={x(columns[at].x)} x2={x(columns[at].x)} y1={4} y2={B} stroke="#fff" pointerEvents="none" />}
          </svg>
        );
      }}
    </Sized>
  );
};

/* ---------- Plain bars ---------- */

export const BarList: React.FC<{ rows: { key: string; label: string; value: number; text: string; tip: React.ReactNode; color?: string }[]; signed?: boolean; max?: number }> = ({ rows, signed = false, max }) => {
  const tip = useTip();
  const top = max ?? Math.max(...rows.map((r) => Math.abs(r.value)), 1e-9);
  return (
    <Sized>
      {(w) => {
        const left = Math.min(170, w * 0.4);
        const span = w - left - 48;
        const zero = signed ? left + span / 2 : left;
        const unit = (signed ? span / 2 : span) / top;
        return (
          <svg width={w} height={rows.length * 28} role="img" aria-label="Bars">
            {rows.map((r, i) => {
              const y = i * 28 + 14;
              const len = Math.max(1, Math.abs(r.value) * unit);
              const back = r.value < 0;
              const rad = Math.min(4, len);
              return (
                <g key={r.key} {...tip(r.tip)}>
                  <rect x={0} y={y - 14} width={w} height={28} fill="transparent" />
                  <text x={0} y={y + 4} fontSize={12} fill={INK.primary}>{cut(r.label, Math.floor(left / 6.6))}</text>
                  <path
                    d={back ? `M${zero},${y - 7}h${-(len - rad)}q${-rad},0 ${-rad},${rad}v${14 - 2 * rad}q0,${rad} ${rad},${rad}h${len - rad}Z` : `M${zero},${y - 7}h${len - rad}q${rad},0 ${rad},${rad}v${14 - 2 * rad}q0,${rad} ${-rad},${rad}h${-(len - rad)}Z`}
                    fill={r.color ?? (back ? '#c9484a' : '#338ced')}
                  />
                  <text x={back ? zero - len - 6 : zero + len + 6} y={y + 4} textAnchor={back ? 'end' : 'start'} fontSize={11} fill={INK.primary}>{r.text}</text>
                </g>
              );
            })}
            <line x1={zero} x2={zero} y1={0} y2={rows.length * 28} stroke={INK.axis} />
          </svg>
        );
      }}
    </Sized>
  );
};

export const Empty: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <p className="text-xs text-slate-400 py-6 text-center">{children ?? 'Not enough matches for this chart yet.'}</p>
);

/* ---------- 6-Axis Capability Radar ---------- */

export interface RadarSeries {
  name: string;
  color?: string;
  values: number[];
}

export const RadarChart: React.FC<{
  axes: { key: string; label: string }[];
  series: RadarSeries[];
  height?: number;
}> = ({ axes, series, height = 280 }) => {
  const id = useIdentity();
  const tip = useTip();
  if (axes.length < 3 || series.length === 0) return <Empty />;
  return (
    <Sized>
      {(w) => {
        const size = Math.min(w, height);
        const cx = w / 2;
        const cy = height / 2;
        const radius = Math.max(54, Math.min(w * 0.34, size * 0.37));
        const angle = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / axes.length;
        const pt = (i: number, pctVal: number): [number, number] => {
          const r = (Math.max(0, Math.min(100, pctVal)) / 100) * radius;
          return [cx + Math.cos(angle(i)) * r, cy + Math.sin(angle(i)) * r];
        };
        const poly = (vals: number[]) => vals.map((v, i) => pt(i, v).join(',')).join(' ');
        const rings = [25, 50, 75, 100];
        return (
          <svg width={w} height={height} role="img" aria-label="Capability radar chart">
            {rings.map((ring) => (
              <polygon
                key={ring}
                points={axes.map((_, i) => pt(i, ring).join(',')).join(' ')}
                fill="none"
                stroke={ring === 50 ? INK.axis : INK.grid}
                strokeDasharray={ring === 50 ? '4 3' : undefined}
                strokeWidth={ring === 50 ? 1.25 : 1}
              />
            ))}
            {axes.map((a, i) => {
              const [x2, y2] = pt(i, 100);
              const [lx, ly] = pt(i, 118);
              const anchor = Math.abs(lx - cx) < 12 ? 'middle' : lx > cx ? 'start' : 'end';
              return (
                <g key={a.key}>
                  <line x1={cx} y1={cy} x2={x2} y2={y2} stroke={INK.grid} />
                  <text x={lx} y={ly + 4} textAnchor={anchor} fontSize={11} fill={INK.secondary}>
                    {a.label}
                  </text>
                </g>
              );
            })}
            <text x={cx + 4} y={cy - radius * 0.5 + 3} fontSize={9.5} fill={INK.secondary}>50</text>
            <text x={cx + 4} y={cy - radius + 3} fontSize={9.5} fill={INK.secondary}>100</text>
            {series.map((s, si) => {
              const col = s.color ?? id.color(s.name);
              return (
                <g key={s.name}>
                  <polygon
                    points={poly(s.values)}
                    fill={col}
                    fillOpacity={si === 0 ? 0.24 : 0.14}
                    stroke={col}
                    strokeWidth={2}
                    strokeDasharray={si > 0 ? '5 3' : undefined}
                  />
                  {s.values.map((v, i) => {
                    const [px, py] = pt(i, v);
                    return (
                      <g
                        key={`${s.name}-${axes[i].key}`}
                        {...tip(
                          <>
                            <div className="font-semibold text-slate-100 mb-1">{axes[i].label}</div>
                            {series.map((sr) => (
                              <TipRow key={sr.name} name={sr.name} value={`${Math.round(sr.values[i])}/100`} />
                            ))}
                            <div className="text-[11px] text-slate-400 mt-1">Field median = 50</div>
                          </>
                        )}
                      >
                        <circle cx={px} cy={py} r={10} fill="transparent" />
                        <Marker shape={id.shape(s.name)} x={px} y={py} r={4} fill={col} />
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </svg>
        );
      }}
    </Sized>
  );
};

/* ---------- Pareto Efficiency Frontier Scatter ---------- */

export interface ParetoPoint {
  name: string;
  x: number;
  y: number;
  onFrontier: boolean;
  tip: React.ReactNode;
  onClick?: () => void;
}

export const ParetoChart: React.FC<{
  points: ParetoPoint[];
  xLabel: string;
  yLabel: string;
  xFormat: (v: number) => string;
  yFormat: (v: number) => string;
  height?: number;
}> = ({ points, xLabel, yLabel, xFormat, yFormat, height = 300 }) => {
  const id = useIdentity();
  const tip = useTip();
  if (points.length < 2) return <Empty />;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const xMin = Math.max(0, Math.min(...xs) - (Math.max(...xs) - Math.min(...xs)) * 0.08);
  const xMax = Math.max(...xs) + ((Math.max(...xs) - Math.min(...xs)) * 0.1 || 1);
  const yPad = (Math.max(...ys) - Math.min(...ys)) * 0.12 || 30;
  const yMin = Math.min(...ys) - yPad;
  const yMax = Math.max(...ys) + yPad;
  const frontier = [...points.filter((p) => p.onFrontier)].sort((a, b) => a.x - b.x);

  return (
    <Sized>
      {(w) => {
        const L = 54;
        const R = w - 16;
        const T = 14;
        const B = height - 38;
        const x = scale(xMin, xMax, L, R);
        const y = scale(yMin, yMax, B, T);
        const fPath = frontier.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.x)},${y(p.y)}`).join('');
        return (
          <svg width={w} height={height} role="img" aria-label={`${yLabel} vs ${xLabel} Pareto frontier`}>
            <XAxis values={ticks(xMin, xMax, Math.max(3, Math.floor(w / 110)))} x={x} y0={T} y1={B} format={xFormat} />
            <YAxis values={ticks(yMin, yMax, 5)} y={y} x0={L} x1={R} format={yFormat} />
            <text x={R} y={height - 4} textAnchor="end" {...TEXT}>{xLabel} (lower is better) →</text>
            <text transform="translate(12,14) rotate(-90)" textAnchor="end" {...TEXT}>{yLabel} →</text>
            {frontier.length >= 2 && (
              <path d={fPath} fill="none" stroke="#fbbf24" strokeWidth={1.75} strokeDasharray="5 3" strokeOpacity={0.85} />
            )}
            {points.map((p) => {
              const px = x(p.x);
              const py = y(p.y);
              return (
                <g
                  key={p.name}
                  opacity={id.fade(p.name)}
                  {...tip(p.tip)}
                  onClick={p.onClick}
                  onKeyDown={(e) => e.key === 'Enter' && p.onClick?.()}
                  className={p.onClick ? 'cursor-pointer' : ''}
                >
                  <circle cx={px} cy={py} r={12} fill="transparent" />
                  <Marker
                    shape={id.shape(p.name)}
                    x={px}
                    y={py}
                    r={p.onFrontier ? 6.5 : 5}
                    fill={id.color(p.name)}
                    stroke={p.onFrontier ? '#fbbf24' : INK.surface}
                    strokeWidth={p.onFrontier ? 2 : 1.5}
                  />
                  {p.onFrontier && (
                    <text
                      x={px + (px > R - 95 ? -9 : 9)}
                      y={py - 6}
                      textAnchor={px > R - 95 ? 'end' : 'start'}
                      fontSize={10.5}
                      fill="#fde68a"
                      pointerEvents="none"
                    >
                      {cut(shortName(p.name), 16)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        );
      }}
    </Sized>
  );
};


