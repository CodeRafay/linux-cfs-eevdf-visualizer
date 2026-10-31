import { scaleLinear } from 'd3-scale';
import { fmtMs, taskColor, type Config } from '../config';
import { download, metricsCsv, runsJson } from '../exportData';
import type { Run } from '../record';
import { useWidth } from '../useWidth';
import { Explain } from './Explain';

const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '–');
const ms = (x: number | null) => (x === null || !Number.isFinite(x) ? '–' : fmtMs(x, 2));
const th = 'whitespace-nowrap px-2 py-1 text-left font-semibold';
const td = 'whitespace-nowrap px-2 py-1 tabular-nums';
const btn = 'rounded border border-slate-300 px-2 py-1 text-sm hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800';

// Whole-run metrics (docs/SCHEDULERS.md §5), side by side for every scheduler.
export function Metrics({ runs, config }: { runs: Run[]; config: Config }) {
  const tasks = runs[0]!.result.tasks;
  const file = `linux-cfs-eevdf-visualizer-${config.workload.name}-seed${config.seed}-hz${config.hz}`;
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded border border-slate-300 p-3 dark:border-slate-700">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-semibold">Metrics for the whole run</h2>
        <button className={btn} onClick={() => download(`${file}.csv`, metricsCsv(runs), 'text/csv')}>Export CSV</button>
        <button className={btn} onClick={() => download(`${file}.json`, runsJson(config, runs), 'application/json')}>Export JSON</button>
      </div>
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead>
            <tr className="border-b border-slate-300 dark:border-slate-700">
              <th className={th}>Scheduler</th>
              <th className={th}>Jain<Explain term="jain" /></th>
              <th className={th}>Context switches<Explain term="contextSwitch" /></th>
              <th className={th}>Finished / s<Explain term="throughput" /></th>
              <th className={th}>Busy</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.key}>
                <td className={td}>{r.name}</td>
                <td className={td}>{r.metrics.jainIndex.toFixed(4)}</td>
                <td className={td}>{r.metrics.contextSwitches}</td>
                <td className={td}>{r.metrics.throughput.toFixed(2)}</td>
                <td className={td}>{fmtMs(r.metrics.busyNs, 0)} of {fmtMs(r.metrics.makespan, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ShareChart runs={runs} />
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead>
            <tr>
              <th className={th} rowSpan={2}>Task</th>
              <th className={th} rowSpan={2}>nice</th>
              {runs.map((r) => <th key={r.key} className={`${th} border-l border-slate-300 dark:border-slate-700`} colSpan={5}>{r.name}</th>)}
            </tr>
            <tr className="border-b border-slate-300 text-xs dark:border-slate-700">
              {runs.flatMap((r) => [
                <th key={`${r.key}s`} className={`${th} border-l border-slate-300 dark:border-slate-700`}>share<Explain term="share" />/ expected<Explain term="expectedShare" /></th>,
                <th key={`${r.key}w`} className={th}>wait<Explain term="wait" /></th>,
                <th key={`${r.key}5`} className={th}>latency p95<Explain term="latency" /></th>,
                <th key={`${r.key}9`} className={th}>p99</th>,
                <th key={`${r.key}m`} className={th}>max starvation<Explain term="starvation" /></th>,
              ])}
            </tr>
          </thead>
          <tbody>
            {tasks.map((task) => (
              <tr key={task.id}>
                <td className={td}><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: taskColor(task.id) }} />{task.name}</td>
                <td className={td}>{task.nice}</td>
                {runs.flatMap((r) => {
                  const m = r.metrics.perTask[task.id]!;
                  return [
                    <td key={`${r.key}s`} className={`${td} border-l border-slate-300 dark:border-slate-700`}>{pct(m.share)} / {pct(m.expectedShare)}</td>,
                    <td key={`${r.key}w`} className={td}>{ms(m.waitNs)}</td>,
                    <td key={`${r.key}5`} className={td}>{ms(m.latency.p95)}</td>,
                    <td key={`${r.key}9`} className={td}>{ms(m.latency.p99)}</td>,
                    <td key={`${r.key}m`} className={td}>{ms(m.maxStarvationNs)}</td>,
                  ];
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const BAR = 12;
const LABEL = 110;

// CPU share per task and scheduler; the black tick is the weighted-fair expected share.
function ShareChart({ runs }: { runs: Run[] }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const tasks = runs[0]!.result.tasks;
  const max = Math.max(...runs.flatMap((r) => r.metrics.perTask.flatMap((m) => [m.share, m.expectedShare])));
  const x = scaleLinear().domain([0, max || 1]).range([LABEL, W - (W < 500 ? 70 : 90)]);
  const group = runs.length * BAR + 8;
  return (
    <div ref={ref} className="min-w-0">
      <h3 className="text-sm font-semibold">CPU share vs expected<Explain term="expectedShare" /></h3>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Bars top to bottom: {runs.map((r) => r.name).join(', ')}. Tick = expected share by weight over the time the task was runnable.
      </p>
      <svg width={W} height={tasks.length * group + 4} role="img" aria-label="CPU share per task">
        {tasks.map((task, i) => (
          <g key={task.id} transform={`translate(0, ${i * group})`}>
            <text x={LABEL - 6} y={group / 2 + 2} textAnchor="end" className="fill-current text-xs">{task.name}</text>
            {runs.map((r, j) => {
              const m = r.metrics.perTask[task.id]!;
              const y = j * BAR + 4;
              return (
                <g key={r.key}>
                  <rect x={LABEL} y={y} width={Math.max(0, x(m.share) - LABEL)} height={BAR - 2} fill={taskColor(task.id)} opacity={1 - j * 0.2} />
                  <line x1={x(m.expectedShare)} x2={x(m.expectedShare)} y1={y - 1} y2={y + BAR - 1} className="stroke-current" strokeWidth={2} />
                  <text x={x(Math.max(m.share, m.expectedShare)) + 4} y={y + BAR - 3} className="fill-slate-500 dark:fill-slate-400 text-[9px]">{r.name} {pct(m.share)}</text>
                </g>
              );
            })}
          </g>
        ))}
      </svg>
    </div>
  );
}
