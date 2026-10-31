import { PRESETS, SCHEDULERS } from '@cfs-viz/engine';
import { HZ_OPTIONS, MAX_SCHEDULERS, type Config } from '../config';

interface Props {
  config: Config;
  onChange: (c: Config) => void;
}

const field = 'rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:bg-slate-900';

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
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <label className="flex items-center gap-1">
        workload
        <select className={field} value={config.workload.name} onChange={(e) => set({ workload: PRESETS.find((p) => p.name === e.target.value) ?? config.workload })}>
          {!PRESETS.some((p) => p.name === config.workload.name) && <option value={config.workload.name}>{config.workload.name}</option>}
          {PRESETS.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-1">
        seed
        <input className={`${field} w-20`} type="number" min={0} value={config.seed} onChange={(e) => set({ seed: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
      </label>
      <label className="flex items-center gap-1" title="Kernel defaults: CFS 100 Hz (WSL 5.15), EEVDF 250 Hz (WSL 6.6). 0 = preempt at the exact slice end.">
        HZ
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
          </label>
        ))}
      </fieldset>
      <p className="w-full text-slate-500">{config.workload.description}</p>
    </div>
  );
}
