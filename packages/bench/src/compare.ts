// Simulator vs real kernel: reads results/validation/*.csv written by validate.sh, simulates the
// same workers with the tunables recorded in each file's header, and writes summary.json.
// `pnpm --filter @cfs-viz/bench compare`. docs/VALIDATION.md §4 explains the method.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Cfs, Eevdf, niceToWeight, simulate, tickNsec, type Ns, type Scheduler, type TaskSpec } from '@cfs-viz/engine';

export const VALIDATION_DIR = new URL('../../../results/validation/', import.meta.url);
const SEC = 1_000_000_000;

export interface Row {
  config: string;
  rep: number;
  task: number;
  nice: number;
  cpuNs: Ns;
  windowNs: Ns;
}

export interface ValidationFile {
  file: string;
  meta: Record<string, string>;
  rows: Row[];
}

export interface Stats {
  mean: number;
  sd: number; // sample sd over repeats
  min: number;
  max: number;
}

export interface TaskResult {
  task: number;
  nice: number;
  theory: number; // w_i / sum w
  simulated: number; // simulator share over the same window
  measured: Stats; // kernel share over repeats
  errorPp: number; // (measured mean - simulated) in percentage points
}

export interface ConfigResult {
  name: string;
  repeats: number;
  tasks: TaskResult[];
  meanAbsErrorPp: number;
  maxAbsErrorPp: number;
  utilisation: { mean: number; min: number }; // workers' CPU time / window: interference from other processes
}

export interface FileResult {
  file: string;
  env: string;
  uname: string;
  scheduler: 'CFS' | 'EEVDF';
  hz: number;
  date: string;
  tunables: Record<string, number>;
  warmupS: number;
  windowS: number;
  configs: ConfigResult[];
}

export interface CompareSummary {
  command: string;
  files: FileResult[];
}

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function stats(xs: number[]): Stats {
  const m = mean(xs);
  const sd = xs.length > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1)) : 0;
  return { mean: r6(m), sd: r6(sd), min: r6(Math.min(...xs)), max: r6(Math.max(...xs)) };
}

export function parseValidationCsv(text: string, file: string): ValidationFile {
  const meta: Record<string, string> = {};
  const rows: Row[] = [];
  let header: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.startsWith('#')) {
      const kv = /^#\s*([^=]+)=(.*)$/.exec(line);
      if (kv) meta[kv[1]!.trim()] = kv[2]!.trim();
    } else if (!header) {
      header = line;
      if (header !== 'config,rep,task,nice,cpu_ns,window_ns') throw new Error(`${file}: unexpected header "${header}"`);
    } else {
      const [config, ...nums] = line.split(',');
      const [rep, task, nice, cpuNs, windowNs] = nums.map(Number);
      if (!config || [rep, task, nice, cpuNs, windowNs].some((x) => !Number.isSafeInteger(x))) throw new Error(`${file}: bad row "${line}"`);
      rows.push({ config, rep: rep!, task: task!, nice: nice!, cpuNs: cpuNs!, windowNs: windowNs! });
    }
  }
  if (!rows.length) throw new Error(`${file}: no data rows`);
  return { file, meta, rows };
}

const num = (meta: Record<string, string>, key: string): number => {
  const v = Number(meta[key]);
  if (!Number.isSafeInteger(v) || v <= 0) throw new Error(`header is missing a positive integer ${key} (got "${meta[key]}")`);
  return v;
};

// The simulator matching the kernel in the header, with that kernel's own tunables.
export function simulatorFor(meta: Record<string, string>): { make: () => Scheduler; hz: number; tunables: Record<string, number> } {
  const uname = meta.uname_r ?? '';
  const [major, minor] = (/^(\d+)\.(\d+)/.exec(uname) ?? []).slice(1).map(Number);
  const hz = num(meta, 'config_hz');
  if (meta.scheduler === 'CFS') {
    // capIdealRuntime differs between v6.5 and 5.15 (docs/SCHEDULERS.md §2.3); only 5.15 is validated.
    if (major !== 5 || minor !== 15) throw new Error(`CFS kernel ${uname} is not supported: only 5.15 was checked against the v6.5 model`);
    const tunables = { latency_ns: num(meta, 'latency_ns'), min_granularity_ns: num(meta, 'min_granularity_ns'), wakeup_granularity_ns: num(meta, 'wakeup_granularity_ns') };
    const cfg = { latency: tunables.latency_ns, minGranularity: tunables.min_granularity_ns, wakeupGranularity: tunables.wakeup_granularity_ns, nrLatency: 8, capIdealRuntime: false };
    return { make: () => new Cfs(cfg), hz, tunables };
  }
  if (meta.scheduler === 'EEVDF') {
    const tunables = { base_slice_ns: num(meta, 'base_slice_ns') };
    // v6.12+ keeps the half-slice first deadline for new tasks (docs/SCHEDULERS.md §3.4)
    const cfg = { baseSlice: tunables.base_slice_ns, tickNsec: tickNsec(hz), newTaskHalfSlice: major! > 6 || (major === 6 && minor! >= 12) };
    return { make: () => new Eevdf(cfg), hz, tunables };
  }
  throw new Error(`unknown scheduler "${meta.scheduler}"`);
}

// CPU share of each always-runnable worker over [from, to), from a simulation starting at 0.
export function simulatedShares(nices: number[], make: () => Scheduler, hz: number, from: Ns, to: Ns): number[] {
  const tasks: TaskSpec[] = nices.map((nice, id) => ({ id, name: `w${id}`, arrival: 0, nice, bursts: [{ cpu: 2 * to, io: 0 }] }));
  const cpu = nices.map(() => 0);
  for (const e of simulate(tasks, make(), { hz, until: to }).trace) {
    if (e.type === 'run') cpu[e.taskId]! += Math.max(0, Math.min(e.end, to) - Math.max(e.start, from));
  }
  const total = cpu.reduce((a, b) => a + b, 0);
  return cpu.map((c) => c / total);
}

export function compareFile(vf: ValidationFile): FileResult {
  const { make, hz, tunables } = simulatorFor(vf.meta);
  const warmupS = num(vf.meta, 'warmup_s');
  const windowS = num(vf.meta, 'window_s');
  const names = [...new Set(vf.rows.map((r) => r.config))];
  const configs = names.map((name) => {
    const rows = vf.rows.filter((r) => r.config === name);
    const reps = [...new Set(rows.map((r) => r.rep))];
    const nices = rows.filter((r) => r.rep === reps[0]).sort((a, b) => a.task - b.task).map((r) => r.nice);
    const W = nices.reduce((a, n) => a + niceToWeight(n), 0);
    const sim = simulatedShares(nices, make, hz, warmupS * SEC, (warmupS + windowS) * SEC);
    const perRep = reps.map((rep) => {
      const rs = rows.filter((r) => r.rep === rep).sort((a, b) => a.task - b.task);
      const total = rs.reduce((a, r) => a + r.cpuNs, 0);
      return { shares: rs.map((r) => r.cpuNs / total), util: total / rs[0]!.windowNs };
    });
    const tasks = nices.map((nice, i) => {
      const measured = stats(perRep.map((p) => p.shares[i]!));
      return { task: i, nice, theory: r6(niceToWeight(nice) / W), simulated: r6(sim[i]!), measured, errorPp: r6((measured.mean - sim[i]!) * 100) };
    });
    const abs = tasks.map((t) => Math.abs(t.errorPp));
    const util = perRep.map((p) => p.util);
    return {
      name,
      repeats: reps.length,
      tasks,
      meanAbsErrorPp: r6(mean(abs)),
      maxAbsErrorPp: r6(Math.max(...abs)),
      utilisation: { mean: r6(mean(util)), min: r6(Math.min(...util)) },
    };
  });
  return {
    file: vf.file,
    env: vf.meta.env ?? '',
    uname: vf.meta.uname_r ?? '',
    scheduler: vf.meta.scheduler as 'CFS' | 'EEVDF',
    hz,
    date: vf.meta.date_utc ?? '',
    tunables,
    warmupS,
    windowS,
    configs,
  };
}

export function runCompare(dir: URL = VALIDATION_DIR): CompareSummary {
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((f) => f.endsWith('.csv')).sort();
  } catch {
    // no runs yet
  }
  const files = names.map((f) => compareFile(parseValidationCsv(readFileSync(new URL(f, dir), 'utf8'), f)));
  return { command: 'pnpm --filter @cfs-viz/bench compare', files };
}

export const compareJson = (s: CompareSummary) => JSON.stringify(s, null, 2) + '\n';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const summary = runCompare();
  mkdirSync(VALIDATION_DIR, { recursive: true });
  writeFileSync(new URL('summary.json', VALIDATION_DIR), compareJson(summary));
  for (const f of summary.files) {
    console.log(`\n${f.file}: ${f.scheduler} ${f.uname}, HZ ${f.hz}`);
    for (const c of f.configs) {
      console.log(`  ${c.name}: mean |error| ${c.meanAbsErrorPp.toFixed(3)} pp, max ${c.maxAbsErrorPp.toFixed(3)} pp, utilisation ${(c.utilisation.mean * 100).toFixed(1)}%`);
      for (const t of c.tasks)
        console.log(`    nice ${String(t.nice).padStart(3)}: theory ${(t.theory * 100).toFixed(2)}%  sim ${(t.simulated * 100).toFixed(2)}%  kernel ${(t.measured.mean * 100).toFixed(2)}% ± ${(t.measured.sd * 100).toFixed(2)}  error ${t.errorPp.toFixed(3)} pp`);
    }
  }
  console.log(`\nwrote ${summary.files.length} file(s) to results/validation/summary.json`);
}
