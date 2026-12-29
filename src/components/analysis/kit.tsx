import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Table2 } from 'lucide-react';
import { clock } from '../../analysis/metrics';
import { shortName } from '../../analysis/insights';

export const INK = { primary: '#e8ebf1', secondary: '#9ba4b5', grid: '#222938', axis: '#3d4659', surface: '#10141e' };
/** Validated for colour blindness on this surface; extended to 20 distinct hues so large rosters never collapse to grey */
const SERIES = [
  '#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263',
  '#22d3ee', '#f59e0b', '#a855f7', '#84cc16', '#f43f5e', '#14b8a6', '#60a5fa', '#fb923c',
  '#c084fc', '#4ade80', '#f472b6', '#38bdf8',
];
/** For categories that are not models, so they are not mistaken for one */
export const CATEGORY = ['#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
const SCRIPTED: Record<string, string> = { baseline: '#a7afbd', bot: '#6d778a' };
const SHAPES = ['circle', 'square', 'triangle', 'diamond'] as const;

const mix = (a: string, b: string, t: number) =>
  '#' +
  [1, 3, 5]
    .map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0'))
    .join('');
/** -1 red, 0 neutral grey, 1 blue */
export const diverging = (v: number) => mix('#2b303c', v < 0 ? '#c9484a' : '#2f7fd8', Math.min(1, Math.abs(v)));
export const sequential = (v: number) => mix('#171d2a', '#338ced', Math.max(0, Math.min(1, v)));

/* ---------- Who is who ---------- */

interface Identity {
  color: (name: string) => string;
  shape: (name: string) => (typeof SHAPES)[number];
  /** Highlighted model, or null */
  focus: string | null;
  setFocus: (name: string | null) => void;
  /** Opacity for a mark belonging to this model */
  fade: (name: string) => number;
}
const IdentityContext = createContext<Identity>(null!);
export const useIdentity = () => useContext(IdentityContext);

/** `names` in order of first appearance, so adding matches or filtering never repaints a model */
export const IdentityProvider: React.FC<{ names: string[]; children: React.ReactNode }> = ({ names, children }) => {
  const [focus, setFocus] = useState<string | null>(null);
  const value = useMemo((): Identity => {
    const real = names.filter((n) => !(n in SCRIPTED));
    return {
      color: (n) => {
        if (n in SCRIPTED) return SCRIPTED[n];
        const idx = real.indexOf(n);
        return idx >= 0 ? SERIES[idx % SERIES.length] : '#59637a';
      },
      shape: (n) => (n in SCRIPTED ? 'circle' : SHAPES[Math.max(0, real.indexOf(n)) % SHAPES.length]),
      focus,
      setFocus,
      fade: (n) => (focus === null || focus === n ? 1 : 0.16),
    };
  }, [names, focus]);
  return <IdentityContext.Provider value={value}>{children}</IdentityContext.Provider>;
};

export const Marker: React.FC<{ shape: string; x: number; y: number; r?: number; fill: string; stroke?: string; strokeWidth?: number }> = ({
  shape, x, y, r = 5, fill, stroke = INK.surface, strokeWidth = 2,
}) => {
  const common = { fill, stroke, strokeWidth };
  if (shape === 'square') return <rect x={x - r * 0.9} y={y - r * 0.9} width={r * 1.8} height={r * 1.8} rx={1} {...common} />;
  if (shape === 'triangle') return <path d={`M${x},${y - r * 1.15}L${x + r * 1.1},${y + r * 0.85}L${x - r * 1.1},${y + r * 0.85}Z`} {...common} />;
  if (shape === 'diamond') return <path d={`M${x},${y - r * 1.25}L${x + r * 1.25},${y}L${x},${y + r * 1.25}L${x - r * 1.25},${y}Z`} {...common} />;
  return <circle cx={x} cy={y} r={r} {...common} />;
};

export const Swatch: React.FC<{ name: string }> = ({ name }) => {
  const id = useIdentity();
  return (
    <svg width={14} height={14} className="shrink-0" aria-hidden="true">
      <Marker shape={id.shape(name)} x={7} y={7} r={5} fill={id.color(name)} strokeWidth={0} />
    </svg>
  );
};

/** Click a model to highlight it in every chart */
export const ModelLegend: React.FC<{ names: string[]; maxVisible?: number }> = ({ names, maxVisible = 8 }) => {
  const id = useIdentity();
  const [expanded, setExpanded] = useState(false);
  const shown = expanded || names.length <= maxVisible ? names : names.slice(0, maxVisible);
  const hiddenCount = names.length - shown.length;
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Highlight a model in every chart">
      {shown.map((n) => (
        <button
          key={n}
          aria-pressed={id.focus === n}
          onClick={() => id.setFocus(id.focus === n ? null : n)}
          className={`px-2 py-1 rounded-md border text-xs flex items-center gap-1.5 cursor-pointer transition ${
            id.focus === n ? 'bg-slate-700/70 border-slate-400 text-white' : 'bg-slate-900/70 border-slate-700/70 text-slate-200 hover:border-slate-500'
          }`}
        >
          <Swatch name={n} />
          {shortName(n)}
        </button>
      ))}
      {hiddenCount > 0 && (
        <button
          onClick={() => setExpanded(true)}
          className="px-2 py-1 rounded-md border border-slate-700/70 bg-slate-900/70 text-xs text-slate-300 hover:text-white cursor-pointer"
        >
          +{hiddenCount} more
        </button>
      )}
      {expanded && names.length > maxVisible && (
        <button
          onClick={() => setExpanded(false)}
          className="px-2 py-1 rounded-md border border-slate-700/70 bg-slate-900/70 text-xs text-slate-400 hover:text-white cursor-pointer"
        >
          Collapse
        </button>
      )}
      {id.focus && (
        <button
          onClick={() => id.setFocus(null)}
          className="px-2 py-1 rounded-md text-xs text-amber-300 hover:text-amber-200 cursor-pointer"
        >
          Clear highlight
        </button>
      )}
    </div>
  );
};

export const Key: React.FC<{ items: { label: string; color: string }[] }> = ({ items }) => (
  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-300">
    {items.map((i) => (
      <span key={i.label} className="flex items-center gap-1.5">
        <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: i.color }} />
        {i.label}
      </span>
    ))}
  </div>
);

/* ---------- Tooltips ---------- */

type TipHandlers = Pick<React.SVGAttributes<SVGElement>, 'onPointerMove' | 'onPointerLeave' | 'onFocus' | 'onBlur' | 'tabIndex'>;
const TipContext = createContext<{ show: (x: number, y: number, body: React.ReactNode, focused?: Element) => void; hide: () => void }>(null!);

const middle = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

export const TipProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [tip, setTip] = useState<{ x: number; y: number; body: React.ReactNode; focused?: Element } | null>(null);
  const api = useMemo(
    () => ({ show: (x: number, y: number, body: React.ReactNode, focused?: Element) => setTip({ x, y, body, focused }), hide: () => setTip(null) }),
    []
  );
  useEffect(() => {
    // Focusing a mark can scroll the page to it, so its tooltip follows; one under the pointer closes
    const onScroll = () => setTip((t) => t && (t.focused ? { ...t, ...middle(t.focused) } : null));
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const flipX = tip !== null && tip.x > window.innerWidth - 300;
  const flipY = tip !== null && tip.y > window.innerHeight - 200;
  return (
    <TipContext.Provider value={api}>
      {children}
      {tip && (
        <div
          role="tooltip"
          className="fixed z-50 pointer-events-none max-w-[280px] rounded-lg bg-[#1b2130] border border-slate-600/70 shadow-2xl px-3 py-2 text-xs text-slate-100 leading-relaxed"
          style={{
            left: flipX ? undefined : tip.x + 14,
            right: flipX ? window.innerWidth - tip.x + 14 : undefined,
            top: flipY ? undefined : tip.y + 14,
            bottom: flipY ? window.innerHeight - tip.y + 14 : undefined,
          }}
        >
          {tip.body}
        </div>
      )}
    </TipContext.Provider>
  );
};

export const useTipApi = () => useContext(TipContext);

/** Spread onto a mark: the same details appear on hover and on keyboard focus */
export function useTip(): (body: React.ReactNode) => TipHandlers {
  const { show, hide } = useTipApi();
  return useCallback(
    (body) => ({
      tabIndex: 0,
      onPointerMove: (e) => show(e.clientX, e.clientY, body),
      onPointerLeave: hide,
      onFocus: (e) => {
        const { x, y } = middle(e.currentTarget);
        show(x, y, body, e.currentTarget);
      },
      onBlur: hide,
    }),
    [show, hide]
  );
}

export const TipRow: React.FC<{ name?: string; color?: string; label?: string; value: React.ReactNode }> = ({ name, color, label, value }) => (
  <div className="flex items-center gap-2">
    {name ? <Swatch name={name} /> : color ? <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: color }} /> : null}
    <span className="text-slate-300">{label ?? (name && shortName(name))}</span>
    <span className="ml-auto pl-3 font-semibold tabular-nums">{value}</span>
  </div>
);

/* ---------- Layout ---------- */

/** Draws children at the measured width, so chart text keeps its size on any screen */
export const Sized: React.FC<{ children: (width: number) => React.ReactNode }> = ({ children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="w-full min-w-0">
      {width > 0 && children(width)}
    </div>
  );
};

export interface TableData {
  head: string[];
  rows: (string | number)[][];
}

export const Card: React.FC<{
  title: string;
  /** What the chart shows and how to read it */
  note: React.ReactNode;
  table: TableData;
  controls?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}> = ({ title, note, table, controls, className = '', children }) => {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className={`rounded-xl border border-slate-700/50 bg-[#10141e] p-4 flex flex-col gap-3 min-w-0 ${className}`}>
      <header className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
          <p className="text-xs text-slate-400 mt-0.5 leading-relaxed max-w-[72ch]">{note}</p>
        </div>
        <button
          onClick={() => setAsTable((t) => !t)}
          aria-pressed={asTable}
          title={asTable ? 'Show the chart' : 'Show the numbers as a table'}
          aria-label={asTable ? `Show ${title} as a chart` : `Show ${title} as a table`}
          className={`p-1.5 rounded-md border cursor-pointer shrink-0 ${asTable ? 'bg-slate-700 border-slate-500 text-white' : 'border-slate-700 text-slate-400 hover:text-slate-200'}`}
        >
          <Table2 className="w-3.5 h-3.5" />
        </button>
      </header>
      {controls}
      {asTable ? <DataTable data={table} /> : children}
    </section>
  );
};

export const DataTable: React.FC<{ data: TableData }> = ({ data }) => (
  <div className="overflow-auto max-h-[460px]">
    <table className="w-full text-xs text-slate-200">
      <thead>
        <tr>
          {data.head.map((h, i) => (
            <th key={i} className={`sticky top-0 bg-[#10141e] py-1.5 px-2 font-medium text-slate-400 ${i ? 'text-right' : 'text-left'}`}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.rows.map((r, i) => (
          <tr key={i} className="border-t border-slate-800">
            {r.map((c, j) => (
              <td key={j} className={`py-1.5 px-2 tabular-nums ${j ? 'text-right' : 'text-left'}`}>{c}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export function Segmented<T extends string>({ options, value, onChange, label }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap bg-slate-900 border border-slate-700/70 rounded-lg p-0.5 self-start">
      {options.map((o) => (
        <button
          key={o.id}
          aria-pressed={o.id === value}
          onClick={() => onChange(o.id)}
          className={`px-2.5 py-1 rounded-md text-xs cursor-pointer transition ${o.id === value ? 'bg-slate-700 text-white font-medium' : 'text-slate-400 hover:text-slate-200'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const Select: React.FC<{ label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }> = ({ label, value, onChange, children }) => (
  <label className="flex items-center gap-2 text-xs text-slate-400">
    {label}
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="bg-slate-900 border border-slate-700 rounded-md px-2 py-1.5 text-slate-100 max-w-[260px] cursor-pointer"
    >
      {children}
    </select>
  </label>
);

/* ---------- Scales ---------- */

export const scale = (d0: number, d1: number, r0: number, r1: number) => (v: number) => (d1 === d0 ? (r0 + r1) / 2 : r0 + ((v - d0) / (d1 - d0)) * (r1 - r0));

/** Round tick values covering the range */
export function ticks(min: number, max: number, count = 5): number[] {
  if (!(max > min)) return [min];
  const rough = (max - min) / count;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough)!;
  const out: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  return out;
}

/** Ticks that land on whole minutes or half minutes when the axis shows game time */
export function axisTicks(min: number, max: number, count: number, format: (v: number) => string): number[] {
  if (format !== clock) return ticks(min, max, count);
  const step = [15, 30, 60, 120, 180, 300, 600].find((s) => (max - min) / s <= count) ?? 1200;
  return Array.from({ length: Math.floor(max / step) - Math.ceil(min / step) + 1 }, (_, i) => (Math.ceil(min / step) + i) * step);
}

export const niceMax = (v: number) => {
  const t = ticks(0, v || 1);
  const step = t.length > 1 ? t[1] - t[0] : 1;
  return Math.ceil((v || 1) / step - 1e-9) * step;
};

export const compact = (v: number) => (Math.abs(v) >= 10000 ? `${Math.round(v / 1000)}K` : Math.abs(v) >= 10 || Number.isInteger(v) ? Math.round(v).toLocaleString('en-US') : String(+v.toFixed(2)));
