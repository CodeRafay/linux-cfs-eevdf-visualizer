import type { CompareSummary, ConfigResult, FileResult } from '@linux-cfs-eevdf-visualizer/bench/types';
import { scaleLinear } from 'd3-scale';
import validationData from '../../../../results/validation/summary.json';
import { schedulerColor } from '../config';
import { useWidth } from '../useWidth';
import { Explain } from './Explain';

const validation = validationData as CompareSummary;
const th = 'whitespace-nowrap px-2 py-1 text-left font-semibold';
const td = 'whitespace-nowrap px-2 py-1 tabular-nums';
const pct = (x: number, d = 2) => `${(x * 100).toFixed(d)}%`;

const CONFIG_LABEL: Record<string, string> = {
  pair: 'Two workers, nice 0 and 5',
  spread: 'Five workers, nice −10 to 10',
  equal: 'Three workers, all nice 0',
};

// Simulator vs real Linux kernels (results/validation/summary.json, written by compare.ts).
export function ValidationView() {
  return (
    <section className="flex min-w-0 flex-col gap-4">
      <p className="text-sm text-slate-600 dark:text-slate-400">
        Does the simulator predict what a real kernel does? CPU-bound workers with different nice values<Explain term="nice" /> run pinned to one CPU of a
        real Linux kernel, and each one&apos;s CPU time is read from <code>/proc/&lt;pid&gt;/schedstat</code>. The simulator runs the same workers with
        that kernel&apos;s own tunables. Method and limitations: <code>docs/VALIDATION.md</code>.
      </p>
      {validation.files.length === 0 ? (
        <p className="rounded border border-dashed border-slate-400 p-4 text-sm text-slate-500 dark:text-slate-400">
          No real-kernel runs are committed yet. They are produced by <code>packages/bench/validate.sh</code> on each kernel and compared with{' '}
          <code>{validation.command}</code>.
        </p>
      ) : (
        validation.files.map((f) => <FileBlock key={f.file} f={f} />)
      )}
    </section>
  );
}

function FileBlock({ f }: { f: FileResult }) {
  const tunables = Object.entries(f.tunables).map(([k, v]) => `${k} ${(v / 1e6).toFixed(2)} ms`).join(', ');
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded border border-slate-300 p-3 dark:border-slate-700">
      <h2 className="font-semibold">
        {f.env}: {f.scheduler}<Explain term={f.scheduler === 'CFS' ? 'cfs' : 'eevdf'} /> on <code className="font-normal">{f.uname}</code>
      </h2>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        HZ {f.hz} · {tunables} · warm-up {f.warmupS} s, window {f.windowS} s · {f.date} · <code>{f.file}</code>
      </p>
      {f.configs.map((c) => <ConfigBlock key={c.name} c={c} scheduler={f.scheduler} />)}
    </article>
  );
}

function ConfigBlock({ c, scheduler }: { c: ConfigResult; scheduler: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
        {CONFIG_LABEL[c.name] ?? c.name}
        <span className={`rounded px-2 py-0.5 text-xs font-normal ${c.pass ? 'bg-emerald-100 text-emerald-900' : 'bg-red-100 text-red-900'}`}>
          {c.pass ? `✓ pass: every worker within ${validation.thresholdPp} pp of the simulator` : `✗ fail: a worker is more than ${validation.thresholdPp} pp off`}
        </span>
      </h3>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        {c.repeats} repeats · mean |error| {c.meanAbsErrorPp.toFixed(3)} pp, max {c.maxAbsErrorPp.toFixed(3)} pp · workers used {pct(c.utilisation.mean, 1)} of
        the CPU (lowest {pct(c.utilisation.min, 1)}; the rest went to other processes)
      </p>
      <ShareChart c={c} color={schedulerColor(scheduler.toLowerCase())} />
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead>
            <tr className="border-b border-slate-300 dark:border-slate-700">
              <th className={th}>Worker</th>
              <th className={th}>nice</th>
              <th className={th}>theory (weights)<Explain term="weight" /></th>
              <th className={th}>simulator</th>
              <th className={th}>kernel mean ± sd</th>
              <th className={th}>kernel min – max</th>
              <th className={th}>error (pp)</th>
            </tr>
          </thead>
          <tbody>
            {c.tasks.map((t) => (
              <tr key={t.task}>
                <td className={td}>{t.task}</td>
                <td className={td}>{t.nice}</td>
                <td className={td}>{pct(t.theory)}</td>
                <td className={td}>{pct(t.simulated)}</td>
                <td className={td}>{pct(t.measured.mean)} ± {pct(t.measured.sd)}</td>
                <td className={td}>{pct(t.measured.min)} – {pct(t.measured.max)}</td>
                <td className={td}>{t.errorPp >= 0 ? '+' : ''}{t.errorPp.toFixed(3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const LABEL = 90;
const BAR = 14;

// Kernel share per worker (bar = mean, whisker = min to max over repeats); tick = simulator.
function ShareChart({ c, color }: { c: ConfigResult; color: string }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const max = Math.max(...c.tasks.flatMap((t) => [t.measured.max, t.simulated]));
  const x = scaleLinear().domain([0, max]).range([LABEL, W - (W < 500 ? 130 : 170)]).nice();
  const row = BAR + 10;
  return (
    <div ref={ref} className="min-w-0">
      <p className="text-xs text-slate-500 dark:text-slate-400">Bar = kernel share (mean), whisker = min to max over repeats, tick = simulator.</p>
      <svg width={W} height={c.tasks.length * row + 4} role="img" aria-label="Kernel versus simulator CPU share per worker">
        {c.tasks.map((t, i) => {
          const y = i * row + 4;
          const mid = y + BAR / 2;
          return (
            <g key={t.task}>
              <title>{`nice ${t.nice}: kernel ${pct(t.measured.mean)} (min ${pct(t.measured.min)}, max ${pct(t.measured.max)}), simulator ${pct(t.simulated)}`}</title>
              <text x={LABEL - 8} y={mid + 4} textAnchor="end" className="fill-current text-xs">nice {t.nice}</text>
              <rect x={LABEL} y={y} width={Math.max(1, x(t.measured.mean) - LABEL)} height={BAR} rx={2} fill={color} />
              <line x1={x(t.measured.min)} x2={x(t.measured.max)} y1={mid} y2={mid} className="stroke-slate-500" strokeWidth={1.5} />
              <line x1={x(t.simulated)} x2={x(t.simulated)} y1={y - 2} y2={y + BAR + 2} className="stroke-current" strokeWidth={2} />
              <text x={Math.max(x(t.measured.max), x(t.simulated)) + 6} y={mid + 4} className="fill-slate-600 text-[10px] dark:fill-slate-400">
                kernel {pct(t.measured.mean)} · sim {pct(t.simulated)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
