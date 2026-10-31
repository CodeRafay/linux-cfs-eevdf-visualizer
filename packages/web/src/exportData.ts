import type { Config } from './config';
import type { Run } from './record';

// Times stay in integer ns so the export is exact; NaN (e.g. no latency samples) becomes an empty cell.
const COLUMNS = [
  'scheduler', 'task_id', 'task', 'nice', 'cpu_ns', 'share', 'expected_share', 'wait_ns',
  'latency_n', 'latency_mean_ns', 'latency_median_ns', 'latency_p95_ns', 'latency_p99_ns',
  'max_starvation_ns', 'turnaround_ns', 'jain_index', 'context_switches', 'throughput_per_s', 'makespan_ns',
] as const;

function cell(v: number | string | null): string {
  if (v === null || (typeof v === 'number' && Number.isNaN(v))) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; // RFC 4180 quoting for task names
}

export function metricsCsv(runs: Run[]): string {
  const rows = runs.flatMap((run) =>
    run.metrics.perTask.map((m) => {
      const task = run.result.tasks[m.id]!;
      const { jainIndex, contextSwitches, throughput, makespan } = run.metrics;
      return [
        run.key, m.id, task.name, task.nice, m.cpuNs, m.share, m.expectedShare, m.waitNs,
        m.latency.n, m.latency.mean, m.latency.median, m.latency.p95, m.latency.p99,
        m.maxStarvationNs, m.turnaroundNs, jainIndex, contextSwitches, throughput, makespan,
      ].map(cell).join(',');
    }),
  );
  return [COLUMNS.join(','), ...rows].join('\n') + '\n';
}

export function runsJson(config: Config, runs: Run[]): string {
  return JSON.stringify(
    { config, runs: runs.map((r) => ({ scheduler: r.key, name: r.name, end: r.result.end, metrics: r.metrics })) },
    null,
    2,
  );
}

export function download(filename: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
