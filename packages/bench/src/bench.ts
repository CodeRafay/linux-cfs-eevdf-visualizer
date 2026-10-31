// Benchmark: every preset x every scheduler x fixed seeds, at one HZ.
// `pnpm --filter @cfs-viz/bench bench` writes results/bench/{tasks.csv,summary.json};
// bench.test.ts fails if the committed files no longer match what this produces.
import { writeFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { METRIC_COLUMNS, PRESETS, SCHEDULERS, computeMetrics, expand, metricRows, simulate, toCsv, type Cell, type TaskMetrics } from '@cfs-viz/engine';

export const SEEDS = [1, 2, 3, 4, 5];
export const HZ = 250; // the UI's shared default
export const OUT_DIR = new URL('../../../results/bench/', import.meta.url);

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

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
// Fixed precision keeps the JSON small and identical on every machine.
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const agg = (xs: number[]): Agg => {
  const m = mean(xs);
  return { mean: r6(m), sd: r6(Math.sqrt(mean(xs.map((x) => (x - m) ** 2)))) };
};
const meanOrNull = (xs: number[]) => {
  const ok = xs.filter((x) => !Number.isNaN(x));
  return ok.length ? Math.round(mean(ok)) : null;
};

export function runBench(): { csv: string; summary: BenchSummary } {
  const rows: Cell[][] = [];
  const presets = PRESETS.map((p) => {
    // expand() numbers tasks template by template, so this maps task id -> template index
    const templateOf = p.tasks.flatMap((tpl, i) => Array<number>(tpl.count ?? 1).fill(i));
    const schedulers = Object.entries(SCHEDULERS).map(([key, make]) => {
      const runs = SEEDS.map((seed) => {
        const result = simulate(expand(p, seed), make(), { hz: HZ, until: p.duration });
        const metrics = computeMetrics(result);
        for (const row of metricRows(result, metrics)) rows.push([p.name, HZ, seed, key, ...row]);
        return metrics;
      });
      const per = (i: number, f: (m: TaskMetrics) => number) =>
        runs.flatMap((m) => m.perTask.filter((t) => templateOf[t.id] === i).map(f));
      return {
        key,
        name: make().name,
        jain: agg(runs.map((m) => m.jainIndex)),
        contextSwitches: agg(runs.map((m) => m.contextSwitches)),
        throughput: agg(runs.map((m) => m.throughput)),
        templates: p.tasks.map((tpl, i) => ({
          name: tpl.name,
          tasks: tpl.count ?? 1,
          share: r6(mean(per(i, (t) => t.share))),
          expectedShare: r6(mean(per(i, (t) => t.expectedShare))),
          waitNs: Math.round(mean(per(i, (t) => t.waitNs))),
          latencyP95Ns: meanOrNull(per(i, (t) => t.latency.p95)),
          latencyP99Ns: meanOrNull(per(i, (t) => t.latency.p99)),
          maxStarvationNs: Math.round(mean(per(i, (t) => t.maxStarvationNs))),
        })),
      };
    });
    return { name: p.name, description: p.description, durationNs: p.duration, schedulers };
  });
  return {
    csv: toCsv(['preset', 'hz', 'seed', 'scheduler', ...METRIC_COLUMNS], rows),
    summary: { command: 'pnpm --filter @cfs-viz/bench bench', seeds: SEEDS, hz: HZ, presets },
  };
}

export const summaryJson = (s: BenchSummary) => JSON.stringify(s, null, 2) + '\n';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { csv, summary } = runBench();
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(new URL('tasks.csv', OUT_DIR), csv);
  writeFileSync(new URL('summary.json', OUT_DIR), summaryJson(summary));
  console.log(`wrote ${new URL('.', OUT_DIR).pathname} (${summary.presets.length} presets x ${Object.keys(SCHEDULERS).length} schedulers x ${SEEDS.length} seeds)`);
}
