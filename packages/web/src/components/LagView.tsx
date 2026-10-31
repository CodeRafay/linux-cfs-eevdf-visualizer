import type { EevdfView } from '@linux-cfs-eevdf-visualizer/engine';
import { scaleLinear } from 'd3-scale';
import { fmtMs, taskColor } from '../config';
import { useWidth } from '../useWidth';

const LABEL = 120;
const ROW = 22;
const AXIS = 36;

// EEVDF on a virtual-time axis: V, each runnable task's vruntime (filled dot = eligible),
// the request to its virtual deadline, and lag = V - v.
export function LagView({ view, name }: { view: EevdfView; name: (id: number) => string }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const LAG = W < 500 ? 110 : 150; // right column for the lag text
  const tasks = [...view.tasks].sort((a, b) => a.id - b.id);
  if (!tasks.length) return <div ref={ref} className="text-sm text-slate-500 dark:text-slate-400">No runnable tasks.</div>;

  const lo = Math.min(view.V, ...tasks.map((t) => t.vruntime));
  const hi = Math.max(view.V, ...tasks.map((t) => t.deadline));
  const pad = (hi - lo) * 0.05 || 1e6;
  const x = scaleLinear().domain([lo - pad, hi + pad]).range([LABEL, W - LAG]);
  const h = AXIS + tasks.length * ROW + 6;

  return (
    <div ref={ref} className="min-w-0">
      <svg width={W} height={h} role="img" aria-label="EEVDF virtual time, lag and deadlines">
        <rect x={LABEL} width={Math.max(0, x(view.V) - LABEL)} y={AXIS - 4} height={h - AXIS + 4} className="fill-emerald-500/10" />
        {x.ticks(5).map((v) => (
          <text key={v} x={x(v)} y={12} textAnchor="middle" className="fill-slate-500 dark:fill-slate-400 text-[10px]">{fmtMs(v, 1)}</text>
        ))}
        <line x1={x(view.V)} x2={x(view.V)} y1={AXIS - 6} y2={h} className="stroke-emerald-500" strokeWidth={2} />
        <text x={x(view.V) + 4} y={AXIS - 10} className="fill-emerald-600 text-[11px] font-semibold">V {fmtMs(view.V)}</text>
        {tasks.map((t, i) => {
          const y = AXIS + i * ROW + ROW / 2;
          const c = taskColor(t.id);
          const running = t.id === view.curr;
          return (
            <g key={t.id}>
              <text x={LABEL - 6} y={y + 4} textAnchor="end" className={`fill-current text-xs ${running ? 'font-bold' : ''}`}>{name(t.id)}{running ? ' (running)' : ''}</text>
              <line x1={x(t.vruntime)} x2={x(t.deadline)} y1={y} y2={y} stroke={c} strokeWidth={3} opacity={0.6} />
              <line x1={x(t.deadline)} x2={x(t.deadline)} y1={y - 6} y2={y + 6} stroke={c} strokeWidth={2} />
              <circle cx={x(t.vruntime)} cy={y} r={5} fill={t.eligible ? c : 'none'} stroke={c} strokeWidth={2} />
              <text x={W - LAG + 8} y={y + 4} className="fill-slate-500 dark:fill-slate-400 text-[11px]">lag {fmtMs(t.lag)} {t.eligible ? '' : '✗'}</text>
            </g>
          );
        })}
      </svg>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Shaded = eligible (v ≤ V, lag ≥ 0). Dot = vruntime (filled if eligible), bar = current request ending at the virtual deadline.
        Σ wᵢ·lagᵢ stays ≈ 0: lag is service owed (positive) or overdrawn (negative).
      </p>
    </div>
  );
}
