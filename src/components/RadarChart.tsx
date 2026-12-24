import React from 'react';
import { DerivedRtsProfile } from '../engine/types';

interface RadarSeries {
  label: string;
  color: string;
  profile: DerivedRtsProfile;
}

interface RadarChartProps {
  series: RadarSeries[];
  size?: number;
}

const AXES: { key: keyof Pick<DerivedRtsProfile, 'macroIQ' | 'ecoDiscipline' | 'microSpeed' | 'tacticalAdapt' | 'mapVision'>; label: string }[] = [
  { key: 'macroIQ', label: 'Macro IQ' },
  { key: 'ecoDiscipline', label: 'Eco Exec' },
  { key: 'microSpeed', label: 'Micro APM' },
  { key: 'tacticalAdapt', label: 'Counter-Play' },
  { key: 'mapVision', label: 'Map Vision' },
];

export const RadarChart: React.FC<RadarChartProps> = ({ series, size = 210 }) => {
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.34;
  const levels = [0.25, 0.5, 0.75, 1.0];

  const pointFor = (axisIdx: number, pct: number) => {
    const angle = -Math.PI / 2 + (axisIdx * Math.PI * 2) / AXES.length;
    return {
      x: cx + Math.cos(angle) * radius * pct,
      y: cy + Math.sin(angle) * radius * pct,
    };
  };

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="overflow-visible select-none">
      {/* Concentric web rings */}
      {levels.map((lvl) => {
        const pts = AXES.map((_, idx) => {
          const p = pointFor(idx, lvl);
          return `${p.x},${p.y}`;
        }).join(' ');
        return (
          <polygon
            key={lvl}
            points={pts}
            fill="none"
            stroke="rgba(148,163,184,0.18)"
            strokeWidth={lvl === 1 ? 1.2 : 0.8}
          />
        );
      })}

      {/* Axis spokes & labels */}
      {AXES.map((axis, idx) => {
        const end = pointFor(idx, 1);
        const lbl = pointFor(idx, 1.24);
        return (
          <g key={axis.key}>
            <line
              x1={cx}
              y1={cy}
              x2={end.x}
              y2={end.y}
              stroke="rgba(148,163,184,0.2)"
              strokeWidth={0.9}
            />
            <text
              x={lbl.x}
              y={lbl.y}
              textAnchor="middle"
              dominantBaseline="middle"
              className="fill-slate-300 text-[10px] font-medium"
            >
              {axis.label}
            </text>
          </g>
        );
      })}

      {/* Model polygons */}
      {series.map((s) => {
        const pts = AXES.map((axis, idx) => {
          const val = Math.max(0.15, Math.min(1, s.profile[axis.key] / 100));
          const p = pointFor(idx, val);
          return `${p.x},${p.y}`;
        }).join(' ');
        return (
          <g key={s.label}>
            <polygon
              points={pts}
              fill={s.color}
              fillOpacity={0.18}
              stroke={s.color}
              strokeWidth={2}
              strokeLinejoin="round"
            />
            {AXES.map((axis, idx) => {
              const val = Math.max(0.15, Math.min(1, s.profile[axis.key] / 100));
              const p = pointFor(idx, val);
              return <circle key={axis.key} cx={p.x} cy={p.y} r={2.8} fill={s.color} />;
            })}
          </g>
        );
      })}
    </svg>
  );
};
