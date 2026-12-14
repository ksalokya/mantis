import { useRef, useState } from 'react';
import type { CurvePoint } from '@mantis/core';
import { dutyAt } from '../curve';

const W = 640;
const H = 300;
const PAD = { l: 44, r: 16, t: 14, b: 34 };
const T0 = 20;
const T1 = 100;

const x = (t: number) => PAD.l + ((t - T0) / (T1 - T0)) * (W - PAD.l - PAD.r);
const y = (d: number) => PAD.t + (1 - d / 100) * (H - PAD.t - PAD.b);

/**
 * Drag points to move them, click empty space to add one, select a point to edit or remove it.
 * The shaded floor is the firmware minimum and the red band the full-speed failsafe — neither can be edited.
 */
export function CurveEditor({ points, onChange, selected, onSelect, minDuty, failsafeC, currentC, applied, disabled }: {
  points: CurvePoint[]; onChange: (p: CurvePoint[]) => void; selected?: number; onSelect: (i: number | undefined) => void;
  minDuty: number; failsafeC: number; currentC?: number; applied?: CurvePoint[]; disabled?: boolean;
}) {
  const svg = useRef<SVGSVGElement | null>(null);
  const [drag, setDrag] = useState<number>();

  const toData = (e: { clientX: number; clientY: number }): CurvePoint => {
    // The drawing keeps its shape inside the box, so ask the browser where the pointer lands on it.
    const { x: px, y: py } = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    const t = T0 + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (T1 - T0);
    const d = (1 - (py - PAD.t) / (H - PAD.t - PAD.b)) * 100;
    return [Math.max(T0, Math.min(T1, Math.round(t))), Math.max(minDuty, Math.min(100, Math.round(d)))];
  };

  const move = (e: { clientX: number; clientY: number }) => {
    if (drag === undefined || disabled) return;
    const [t, d] = toData(e);
    const next = points.map((p) => [...p] as CurvePoint);
    const lo = drag > 0 ? next[drag - 1][0] + 1 : T0;
    const hi = drag < next.length - 1 ? next[drag + 1][0] - 1 : T1;
    next[drag] = [Math.max(lo, Math.min(hi, t)), d];
    onChange(next);
  };

  const path = (pts: CurvePoint[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ');
  const line = points.length ? `M${x(T0)},${y(points[0][1])} L${path(points).slice(1)} L${x(T1)},${y(points[points.length - 1][1])}` : '';

  return (
    <svg ref={svg} className="curve-editor" viewBox={`0 0 ${W} ${H}`} width="100%" role="application" aria-label="Fan curve editor: temperature across, fan speed up"
      style={{ maxHeight: 360, touchAction: 'none', userSelect: 'none', cursor: disabled ? 'not-allowed' : 'crosshair', opacity: disabled ? 0.6 : 1 }}
      onPointerMove={move} onPointerUp={() => setDrag(undefined)} onPointerLeave={() => setDrag(undefined)}
      onClick={(e: { target: unknown; clientX: number; clientY: number }) => {
        if (disabled || e.target !== svg.current) return;
        const p = toData(e);
        const next = [...points, p].sort((a, b) => a[0] - b[0]);
        onChange(next);
        onSelect(next.findIndex((q) => q === p));
      }}>
      {[0, 20, 40, 60, 80, 100].map((d) => <g key={d}><line x1={PAD.l} x2={W - PAD.r} y1={y(d)} y2={y(d)} stroke="var(--line)" /><text x={PAD.l - 8} y={y(d) + 4} textAnchor="end" fontSize="10" fill="var(--muted)">{d}%</text></g>)}
      {[20, 30, 40, 50, 60, 70, 80, 90, 100].map((t) => <text key={t} x={x(t)} y={H - 12} textAnchor="middle" fontSize="10" fill="var(--muted)">{t}</text>)}
      <text x={(W + PAD.l) / 2} y={H - 1} textAnchor="middle" fontSize="10" fill="var(--muted)">Temperature (°C)</text>
      <rect x={PAD.l} y={y(minDuty)} width={W - PAD.l - PAD.r} height={y(0) - y(minDuty)} fill="var(--panel-2)" pointerEvents="none" />
      <text x={PAD.l + 6} y={y(minDuty) + 14} fontSize="10" fill="var(--red)" pointerEvents="none">Firmware minimum {minDuty}%</text>
      <rect x={x(failsafeC)} y={PAD.t} width={x(T1) - x(failsafeC)} height={y(0) - PAD.t} fill="var(--red-soft)" pointerEvents="none" />
      <text x={x(failsafeC) + 4} y={PAD.t + 12} fontSize="10" fill="var(--red)" pointerEvents="none">Failsafe 100%</text>
      {applied && <path d={path(applied)} fill="none" stroke="var(--muted)" strokeDasharray="5 4" pointerEvents="none" />}
      <path d={`${line} L${x(T1)},${y(0)} L${x(T0)},${y(0)} Z`} fill="var(--cyan-soft)" pointerEvents="none" />
      <path d={line} fill="none" stroke="var(--cyan)" strokeWidth="2.2" pointerEvents="none" />
      {currentC !== undefined && (
        <g pointerEvents="none">
          <line x1={x(currentC)} x2={x(currentC)} y1={PAD.t} y2={y(0)} stroke="var(--orange)" strokeDasharray="3 3" />
          <circle cx={x(currentC)} cy={y(dutyAt(points, currentC))} r="5" fill="var(--orange)" />
          <text x={x(currentC) + 8} y={y(dutyAt(points, currentC)) - 8} fontSize="11" fill="var(--orange)">now {currentC.toFixed(0)} °C → {dutyAt(points, currentC).toFixed(0)}%</text>
        </g>
      )}
      {points.map((p, i) => (
        <circle key={i} cx={x(p[0])} cy={y(p[1])} r={selected === i ? 9 : 7} fill={selected === i ? 'var(--panel)' : 'var(--cyan)'} stroke="var(--cyan)" strokeWidth="3"
          style={{ cursor: disabled ? 'not-allowed' : 'grab' }} tabIndex={0} aria-label={`Point ${i + 1}: ${p[0]} °C, ${p[1]}%`}
          onPointerDown={(e: { stopPropagation(): void; currentTarget: { setPointerCapture?: (id: number) => void }; pointerId: number }) => { e.stopPropagation(); if (!disabled) { setDrag(i); onSelect(i); } }}
          onClick={(e: { stopPropagation(): void }) => e.stopPropagation()} />
      ))}
    </svg>
  );
}
