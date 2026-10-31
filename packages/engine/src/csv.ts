// Per-task metric rows as CSV, shared by the web export and the benchmark runner.
// Times stay in integer ns so the output is exact; NaN (e.g. no latency samples) becomes an empty cell.
import type { Metrics } from './metrics';
import type { SimResult } from './sim';

export type Cell = number | string | null;

export const METRIC_COLUMNS = [
  'task_id', 'task', 'nice', 'cpu_ns', 'share', 'expected_share', 'wait_ns',
  'latency_n', 'latency_mean_ns', 'latency_median_ns', 'latency_p95_ns', 'latency_p99_ns',
  'max_starvation_ns', 'turnaround_ns', 'jain_index', 'context_switches', 'throughput_per_s', 'makespan_ns',
] as const;

export function csvCell(v: Cell): string {
  if (v === null || (typeof v === 'number' && Number.isNaN(v))) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; // RFC 4180 quoting for task names
}

export const toCsv = (header: readonly string[], rows: Cell[][]): string =>
  [header.join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n') + '\n';

// One row per task, in METRIC_COLUMNS order; run-level values repeat on every row.
export function metricRows(result: SimResult, metrics: Metrics): Cell[][] {
  const { jainIndex, contextSwitches, throughput, makespan } = metrics;
  return metrics.perTask.map((m) => {
    const task = result.tasks[m.id]!;
    return [
      m.id, task.name, task.nice, m.cpuNs, m.share, m.expectedShare, m.waitNs,
      m.latency.n, m.latency.mean, m.latency.median, m.latency.p95, m.latency.p99,
      m.maxStarvationNs, m.turnaroundNs, jainIndex, contextSwitches, throughput, makespan,
    ];
  });
}
