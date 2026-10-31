import { PRESETS, SCHEDULERS, type DistSpec, type TaskTemplate } from '@linux-cfs-eevdf-visualizer/engine';
import { useEffect, useState } from 'react';
import { HZ_OPTIONS, MAX_SCHEDULERS, type Config } from '../config';
import { toNs, validate } from '../share';
import { Explain } from './Explain';
import { EXPLAIN, type Term } from '../explain';

interface Props {
  config: Config;
  onChange: (c: Config) => void;
}

const field = 'rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:bg-slate-900';
const num = `${field} w-20`;
const btn = 'rounded border border-slate-300 px-2 py-1 hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800';

export function Editor({ config, onChange }: Props) {
  const set = (patch: Partial<Config>) => onChange({ ...config, ...patch });
  const toggle = (key: string) => {
    const on = config.schedulers.includes(key);
    if (on && config.schedulers.length === 1) return;
    if (!on && config.schedulers.length >= MAX_SCHEDULERS) return;
    // keep the registry order so the comparison layout is stable
    set({ schedulers: Object.keys(SCHEDULERS).filter((k) => (k === key ? !on : config.schedulers.includes(k))) });
  };

  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1">
          workload<Explain term="workload" />
          <select className={field} value={config.workload.name} onChange={(e) => set({ workload: PRESETS.find((p) => p.name === e.target.value) ?? config.workload })}>
            {!PRESETS.some((p) => p.name === config.workload.name) && <option value={config.workload.name}>{config.workload.name}</option>}
            {PRESETS.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1">
          seed<Explain term="seed" />
          <input className={num} type="number" min={0} value={config.seed} onChange={(e) => set({ seed: Math.min(2 ** 32 - 1, Math.max(0, Math.floor(Number(e.target.value) || 0))) })} />
        </label>
        <label className="flex items-center gap-1">
          HZ<Explain term="hz" />
          <select className={field} value={config.hz} onChange={(e) => set({ hz: Number(e.target.value) })}>
            {HZ_OPTIONS.map((hz) => <option key={hz} value={hz}>{hz === 0 ? '0 (exact)' : hz}</option>)}
          </select>
        </label>
        <fieldset className="flex items-center gap-2">
          <legend className="sr-only">Schedulers</legend>
          {Object.entries(SCHEDULERS).map(([key, make]) => (
            <label key={key} className="flex items-center gap-1">
              <input type="checkbox" checked={config.schedulers.includes(key)} onChange={() => toggle(key)} />
              {make().name}
              {key in EXPLAIN && <Explain term={key as Term} />}
            </label>
          ))}
        </fieldset>
      </div>
      <p className="text-slate-500 dark:text-slate-400">{config.workload.description}</p>
      <TaskEditor config={config} onChange={onChange} />
    </div>
  );
}

const blankTask = (): TaskTemplate => ({ name: 'task', count: 1, nice: 0, arrival: { fixed: 0 }, cycles: 100, cpu: { exp: toNs(2) }, io: { exp: toNs(10) } });

// Edits a draft of the task templates; nothing re-runs until Apply passes validation.
function TaskEditor({ config, onChange }: Props) {
  const [tasks, setTasks] = useState(config.workload.tasks);
  const [durationMs, setDurationMs] = useState(config.workload.duration / 1e6);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setTasks(config.workload.tasks);
    setDurationMs(config.workload.duration / 1e6);
    setError(null);
  }, [config.workload]);

  const edit = (i: number, patch: Partial<TaskTemplate>) => setTasks(tasks.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const apply = () => {
    const r = validate({ ...config, workload: { name: 'custom', description: 'Custom workload (edited).', duration: toNs(durationMs), tasks } });
    if (r.ok) onChange(r.config);
    setError(r.ok ? null : r.error);
  };

  return (
    <details className="rounded border border-slate-300 p-2 dark:border-slate-700">
      <summary className="cursor-pointer font-semibold">Edit tasks</summary>
      <p className="my-1 text-xs text-slate-500 dark:text-slate-400">
        Times in ms. Each task runs a CPU burst, then sleeps for an I/O time, for the given number of cycles. Distributions are sampled with the seed:
        exp = exponential with that mean.
      </p>
      <div className="overflow-x-auto">
        <table>
          <thead>
            <tr className="text-left text-xs text-slate-500 dark:text-slate-400">
              {(['name', 'count', 'nice', 'arrival', 'cpu burst', 'io sleep', 'cycles', ''] as const).map((h) => (
                <th key={h} className="px-1 font-normal">{h}{h === 'nice' && <Explain term="nice" />}{h === 'cpu burst' && <Explain term="task" />}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tasks.map((t, i) => (
              <tr key={i}>
                <td className="px-1"><input className={`${field} w-28`} value={t.name} maxLength={40} onChange={(e) => edit(i, { name: e.target.value })} aria-label="name" /></td>
                <td className="px-1"><input className={`${field} w-16`} type="number" min={1} value={t.count ?? 1} onChange={(e) => edit(i, { count: Number(e.target.value) })} aria-label="count" /></td>
                <td className="px-1"><input className={`${field} w-16`} type="number" min={-20} max={19} value={t.nice} onChange={(e) => edit(i, { nice: Number(e.target.value) })} aria-label="nice" /></td>
                <td className="px-1"><DistInput value={t.arrival} onChange={(d) => edit(i, { arrival: d })} label="arrival" /></td>
                <td className="px-1"><DistInput value={t.cpu} onChange={(d) => edit(i, { cpu: d })} label="cpu burst" /></td>
                <td className="px-1"><DistInput value={t.io} onChange={(d) => edit(i, { io: d })} label="io sleep" /></td>
                <td className="px-1"><input className={`${field} w-20`} type="number" min={1} value={t.cycles} onChange={(e) => edit(i, { cycles: Number(e.target.value) })} aria-label="cycles" /></td>
                <td className="px-1"><button className={btn} onClick={() => setTasks(tasks.filter((_, j) => j !== i))} aria-label={`remove ${t.name}`}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className={btn} onClick={() => setTasks([...tasks, blankTask()])}>+ task</button>
        <label className="flex items-center gap-1">
          duration (ms)
          <input className={num} type="number" min={1} value={durationMs} onChange={(e) => setDurationMs(Number(e.target.value))} />
        </label>
        <button className={`${btn} font-semibold`} onClick={apply}>Apply</button>
        {error && <span role="alert" className="text-red-600">{error}</span>}
      </div>
    </details>
  );
}

const KINDS = ['fixed', 'uniform', 'exp'] as const;

function DistInput({ value, onChange, label }: { value: DistSpec; onChange: (d: DistSpec) => void; label: string }) {
  const kind = 'fixed' in value ? 'fixed' : 'uniform' in value ? 'uniform' : 'exp';
  const [a, b] = 'fixed' in value ? [value.fixed, value.fixed] : 'uniform' in value ? value.uniform : [value.exp, value.exp];
  const make = (k: (typeof KINDS)[number], lo: number, hi: number): DistSpec => (k === 'fixed' ? { fixed: lo } : k === 'exp' ? { exp: lo } : { uniform: [lo, hi] });
  const ms = (v: number, set: (ns: number) => void, part: string) => (
    <input className={`${field} w-20`} type="number" min={0} step="any" value={v / 1e6} onChange={(e) => set(toNs(Number(e.target.value)))} aria-label={`${label} ${part} (ms)`} />
  );
  return (
    <span className="flex items-center gap-1">
      <select className={field} value={kind} onChange={(e) => onChange(make(e.target.value as (typeof KINDS)[number], a, b))} aria-label={`${label} distribution`}>
        {KINDS.map((k) => <option key={k}>{k}</option>)}
      </select>
      {ms(a, (v) => onChange(make(kind, v, b)), kind === 'uniform' ? 'min' : kind === 'exp' ? 'mean' : 'value')}
      {kind === 'uniform' && ms(b, (v) => onChange(make(kind, a, v)), 'max')}
    </span>
  );
}
