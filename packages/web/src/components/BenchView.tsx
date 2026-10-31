import type { BenchSummary } from '@linux-cfs-eevdf-visualizer/bench/types';
import { scaleLinear } from 'd3-scale';
import { useState } from 'react';
import benchData from '../../../../results/bench/summary.json';
import { fmtMs, schedulerColor } from '../config';
import { useWidth } from '../useWidth';
import { Explain } from './Explain';

const bench = benchData as BenchSummary;
const th = 'whitespace-nowrap px-2 py-1 text-left font-semibold';
const td = 'whitespace-nowrap px-2 py-1 tabular-nums';
const field = 'rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:bg-slate-900';
const ms = (ns: number | null) => (ns === null ? '–' : fmtMs(ns, 2));
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

// Committed benchmark results (results/bench/summary.json): every preset x scheduler, several seeds.
export function BenchView() {
  const [name, setName] = useState('interactive-vs-batch');
  const preset = bench.presets.find((p) => p.name === name) ?? bench.presets[0]!;
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <p className="text-sm text-slate-600 dark:text-slate-400">
        Every preset run under every scheduler with seeds {bench.seeds.join(', ')} at HZ {bench.hz}. Values are means over the seeds (and over the tasks
        of each group). These numbers are committed in <code>results/bench/</code> and regenerated with <code>{bench.command}</code>; a test fails if
        they go stale.
      </p>
      <label className="flex items-center gap-2 text-sm">
        workload<Explain term="workload" />
        <select className={field} value={preset.name} onChange={(e) => setName(e.target.value)}>
          {bench.presets.map((p) => <option key={p.name}>{p.name}</option>)}
        </select>
      </label>
      <p className="text-sm text-slate-500 dark:text-slate-400">{preset.description}</p>
      <Legend keys={preset.schedulers.map((s) => [s.key, s.name])} />
      <LatencyChart preset={preset} />
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead>
            <tr className="border-b border-slate-300 dark:border-slate-700">
              <th className={th}>Scheduler</th>
              <th className={th}>Jain (mean ± sd)<Explain term="jain" /></th>
              <th className={th}>Context switches<Explain term="contextSwitch" /></th>
            </tr>
          </thead>
          <tbody>
            {preset.schedulers.map((s) => (
              <tr key={s.key}>
                <td className={td}><Swatch k={s.key} />{s.name}</td>
                <td className={td}>{s.jain.mean.toFixed(4)} ± {s.jain.sd.toFixed(4)}</td>
                <td className={td}>{s.contextSwitches.mean.toFixed(1)} ± {s.contextSwitches.sd.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead>
            <tr className="border-b border-slate-300 dark:border-slate-700">
              <th className={th}>Task group</th>
              <th className={th}>Scheduler</th>
              <th className={th}>share / expected<Explain term="expectedShare" /></th>
              <th className={th}>wait<Explain term="wait" /></th>
              <th className={th}>latency p95<Explain term="latency" /></th>
              <th className={th}>p99</th>
              <th className={th}>max starvation<Explain term="starvation" /></th>
            </tr>
          </thead>
          <tbody>
            {preset.schedulers[0]!.templates.flatMap((tpl, i) =>
              preset.schedulers.map((s, j) => {
                const t = s.templates[i]!;
                return (
                  <tr key={`${tpl.name}-${s.key}`} className={j === 0 ? 'border-t border-slate-200 dark:border-slate-800' : ''}>
                    <td className={td}>{j === 0 ? `${tpl.name}${tpl.tasks > 1 ? ` (×${tpl.tasks})` : ''}` : ''}</td>
                    <td className={td}><Swatch k={s.key} />{s.name}</td>
                    <td className={td}>{pct(t.share)} / {pct(t.expectedShare)}</td>
                    <td className={td}>{ms(t.waitNs)}</td>
                    <td className={td}>{ms(t.latencyP95Ns)}</td>
                    <td className={td}>{ms(t.latencyP99Ns)}</td>
                    <td className={td}>{ms(t.maxStarvationNs)}</td>
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export const Swatch = ({ k }: { k: string }) => <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-baseline" style={{ background: schedulerColor(k) }} />;

export function Legend({ keys }: { keys: [string, string][] }) {
  return (
    <div className="flex flex-wrap gap-3 text-sm" aria-label="Legend">
      {keys.map(([k, n]) => <span key={k}><Swatch k={k} />{n}</span>)}
    </div>
  );
}

const LABEL = 120;
const BAR = 12;
const GAP = 2;

// p95 latency per task group: one bar per scheduler, with a tick at p99.
function LatencyChart({ preset }: { preset: BenchSummary['presets'][number] }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const groups = preset.schedulers[0]!.templates.map((t, i) => ({ name: t.name, bars: preset.schedulers.map((s) => ({ s, t: s.templates[i]! })) }));
  const max = Math.max(1, ...groups.flatMap((g) => g.bars.flatMap(({ t }) => [t.latencyP95Ns ?? 0, t.latencyP99Ns ?? 0])));
  const narrow = W < 500;
  const label = narrow ? 80 : LABEL;
  const x = scaleLinear().domain([0, max]).range([label, W - (narrow ? 120 : 150)]).nice();
  const groupH = preset.schedulers.length * (BAR + GAP) + 14;
  return (
    <div ref={ref} className="min-w-0">
      <h2 className="text-sm font-semibold">Scheduling latency by task group<Explain term="latency" /></h2>
      <p className="text-xs text-slate-500 dark:text-slate-400">Bar = p95, tick = p99 (mean over seeds and tasks of each task&apos;s percentile). Shorter is snappier.</p>
      <svg width={W} height={groups.length * groupH + 20} role="img" aria-label={`Latency p95 and p99 per task group for ${preset.name}`}>
        {x.ticks(narrow ? 3 : 5).map((v) => (
          <g key={v}>
            <line x1={x(v)} x2={x(v)} y1={0} y2={groups.length * groupH} className="stroke-slate-200 dark:stroke-slate-800" />
            <text x={x(v)} y={groups.length * groupH + 14} textAnchor="middle" className="fill-slate-500 dark:fill-slate-400 text-[10px]">{fmtMs(v, 0)}</text>
          </g>
        ))}
        {groups.map((g, gi) => (
          <g key={g.name} transform={`translate(0, ${gi * groupH + 6})`}>
            <text x={label - 8} y={(preset.schedulers.length * (BAR + GAP)) / 2 + 4} textAnchor="end" className="fill-current text-xs">{g.name}</text>
            {g.bars.map(({ s, t }, j) => {
              const y = j * (BAR + GAP);
              const p95 = t.latencyP95Ns ?? 0;
              const p99 = t.latencyP99Ns ?? 0;
              return (
                <g key={s.key}>
                  <title>{`${s.name} · ${g.name}: p95 ${ms(t.latencyP95Ns)}, p99 ${ms(t.latencyP99Ns)}`}</title>
                  <rect x={label} y={y} width={Math.max(1, x(p95) - label)} height={BAR} rx={2} fill={schedulerColor(s.key)} />
                  <line x1={x(p99)} x2={x(p99)} y1={y - 1} y2={y + BAR + 1} className="stroke-current" strokeWidth={2} />
                  <text x={Math.max(x(p95), x(p99)) + 6} y={y + BAR - 2} className="fill-slate-600 text-[10px] dark:fill-slate-400">
                    {s.name} {ms(t.latencyP95Ns)} / {ms(t.latencyP99Ns)}
                  </text>
                </g>
              );
            })}
          </g>
        ))}
      </svg>
    </div>
  );
}
