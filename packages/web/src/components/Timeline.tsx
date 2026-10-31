import type { Ns } from '@linux-cfs-eevdf-visualizer/engine';
import { scaleLinear } from 'd3-scale';
import { useMemo } from 'react';
import { taskColor } from '../config';
import { useWidth } from '../useWidth';
import { Explain } from './Explain';
import type { Run } from '../record';

const LABEL = 90;
const ROW = 18;
const AXIS = 20;

interface Props {
  run: Run;
  t: Ns;
  from: Ns;
  to: Ns;
  focused: boolean;
  onFocus: () => void;
  onSeek: (t: Ns) => void;
}

// Gantt chart of one run: a row per task, CPU time drawn up to the playhead only.
export function Timeline({ run, t, from, to, focused, onFocus, onSeek }: Props) {
  const [ref, W] = useWidth<HTMLElement>();
  const segs = useMemo(() => run.result.trace.flatMap((e) => (e.type === 'run' ? [e] : [])), [run]);
  const tasks = run.result.tasks;
  const x = scaleLinear().domain([from, to]).range([LABEL, W - 16]);
  const h = AXIS + tasks.length * ROW;

  const seek = (e: React.MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - box.left;
    if (px >= LABEL) onSeek(Math.round(x.invert(px)));
  };

  return (
    <section ref={ref} className={`min-w-0 overflow-hidden rounded border p-2 ${focused ? 'border-sky-500' : 'border-slate-300 dark:border-slate-700'}`}>
      <div className="mb-1 flex items-center">
      <button className="min-h-6 min-w-6 text-left font-semibold" onClick={onFocus} aria-pressed={focused}>
        {run.name} {focused && <span className="text-xs font-normal text-sky-700 dark:text-sky-400">(details below)</span>}
        {run.truncated && <span className="ml-2 text-xs font-normal text-amber-600">snapshots stop at step {run.steps.length}</span>}
      </button>
      <Explain term="timeline" />
      </div>
      <svg width={W} height={h} className="cursor-crosshair select-none" role="img" aria-label={`${run.name} timeline`} onClick={seek}>
        {x.ticks(W < 500 ? 4 : 6).map((v) => (
          <g key={v}>
            <line x1={x(v)} x2={x(v)} y1={AXIS - 4} y2={h} className="stroke-slate-200 dark:stroke-slate-700" />
            <text x={x(v)} y={AXIS - 7} textAnchor="middle" className="fill-slate-500 dark:fill-slate-400 text-[11px]">{(v / 1e6).toFixed(v % 1e6 ? 1 : 0)} ms</text>
          </g>
        ))}
        {tasks.map((task, i) => (
          <text key={task.id} x={LABEL - 6} y={AXIS + i * ROW + 13} textAnchor="end" className="fill-current text-xs">{task.name}</text>
        ))}
        {segs.map((s, i) => {
          const a = Math.max(s.start, from);
          const b = Math.min(s.end, to, t);
          if (b <= a) return null;
          // expand() numbers tasks 0..n-1, so the id is the row
          return <rect key={i} x={x(a)} width={Math.max(0.5, x(b) - x(a))} y={AXIS + s.taskId * ROW + 2} height={ROW - 4} fill={taskColor(s.taskId)} />;
        })}
        {t >= from && t <= to && <line x1={x(t)} x2={x(t)} y1={AXIS - 4} y2={h} className="stroke-red-500" strokeWidth={1.5} />}
      </svg>
    </section>
  );
}
