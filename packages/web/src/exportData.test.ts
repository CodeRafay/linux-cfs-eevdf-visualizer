import { PRESETS, expand } from '@linux-cfs-eevdf-visualizer/engine';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './config';
import { metricsCsv, runsJson } from './exportData';
import { record } from './record';

const p = PRESETS.find((x) => x.name === 'interactive-vs-batch')!;
const tasks = expand(p, 1);
const runs = ['cfs', 'eevdf'].map((k) => record(tasks, k, 250, 200e6));

describe('export', () => {
  it('CSV has a header and one row per scheduler x task, and numbers round-trip', () => {
    const lines = metricsCsv(runs).trimEnd().split('\n');
    const header = lines[0]!.split(',');
    expect(header.slice(0, 5)).toEqual(['scheduler', 'task_id', 'task', 'nice', 'cpu_ns']);
    expect(lines).toHaveLength(1 + runs.length * tasks.length);
    const rows = lines.slice(1).map((l) => Object.fromEntries(l.split(',').map((v, i) => [header[i]!, v])));
    runs.forEach((run, r) =>
      run.metrics.perTask.forEach((m, i) => {
        const row = rows[r * tasks.length + i]!;
        expect(row.scheduler).toBe(run.key);
        expect(Number(row.cpu_ns)).toBe(m.cpuNs);
        expect(Number(row.share)).toBe(m.share);
        expect(Number(row.jain_index)).toBe(run.metrics.jainIndex);
        expect(row.turnaround_ns).toBe(m.turnaroundNs === null ? '' : String(m.turnaroundNs));
      }),
    );
  });

  it('quotes task names that contain commas or quotes', () => {
    const named = record([{ ...tasks[0]!, name: 'a,"b"' }], 'rr', 250, 10e6);
    expect(metricsCsv([named]).split('\n')[1]).toContain(',"a,""b""",');
  });

  it('JSON carries the config (seed, HZ, workload) and per-run metrics', () => {
    const j = JSON.parse(runsJson(DEFAULT_CONFIG, runs));
    expect(j.config.seed).toBe(DEFAULT_CONFIG.seed);
    expect(j.config.hz).toBe(DEFAULT_CONFIG.hz);
    expect(j.config.workload.name).toBe(p.name);
    expect(j.runs.map((r: { scheduler: string }) => r.scheduler)).toEqual(['cfs', 'eevdf']);
    expect(j.runs[0].metrics.perTask[0].cpuNs).toBe(runs[0]!.metrics.perTask[0]!.cpuNs);
  });
});
