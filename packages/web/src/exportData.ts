import { METRIC_COLUMNS, metricRows, toCsv } from '@linux-cfs-eevdf-visualizer/engine';
import type { Config } from './config';
import type { Run } from './record';

export const metricsCsv = (runs: Run[]): string =>
  toCsv(['scheduler', ...METRIC_COLUMNS], runs.flatMap((run) => metricRows(run.result, run.metrics).map((row) => [run.key, ...row])));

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
