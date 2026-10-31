// Shapes of results/bench/summary.json and results/validation/summary.json.
// Kept free of Node imports so the web app can import them as types.

export interface Agg {
  mean: number;
  sd: number; // population sd over seeds
}

export interface TemplateSummary {
  name: string;
  tasks: number; // tasks per seed from this template
  // Means over seeds and tasks of the per-task metric (docs/SCHEDULERS.md §5.1); null if no samples
  share: number;
  expectedShare: number;
  waitNs: number;
  latencyP95Ns: number | null;
  latencyP99Ns: number | null;
  maxStarvationNs: number;
}

export interface SchedulerSummary {
  key: string;
  name: string;
  jain: Agg;
  contextSwitches: Agg;
  throughput: Agg;
  templates: TemplateSummary[];
}

export interface BenchSummary {
  command: string;
  seeds: number[];
  hz: number;
  presets: { name: string; description: string; durationNs: number; schedulers: SchedulerSummary[] }[];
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
  pass: boolean; // every worker within thresholdPp of the simulator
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
  thresholdPp: number;
  files: FileResult[];
}
