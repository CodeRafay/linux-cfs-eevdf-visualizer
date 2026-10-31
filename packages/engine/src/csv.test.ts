import { describe, expect, it } from 'vitest';
import { csvCell, metricRows, METRIC_COLUMNS, toCsv } from './csv';
import { computeMetrics } from './metrics';
import { RoundRobin } from './schedulers/rr';
import { simulate } from './sim';
import { MS } from './workload';

describe('csv', () => {
  it('formats cells: empty for null/NaN, RFC 4180 quoting', () => {
    expect([null, NaN, 0, 1.5, 'a'].map(csvCell)).toEqual(['', '', '0', '1.5', 'a']);
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell('x\ny')).toBe('"x\ny"');
  });

  it('writes one row per task in column order, ending with a newline', () => {
    const tasks = [0, 1].map((id) => ({ id, name: `t${id}`, arrival: 0, nice: 0, bursts: [{ cpu: 10 * MS, io: 0 }] }));
    const result = simulate(tasks, new RoundRobin(), { hz: 0, until: 1e12 });
    const rows = metricRows(result, computeMetrics(result));
    expect(rows).toHaveLength(2);
    expect(rows[1]!.slice(0, 4)).toEqual([1, 't1', 0, 10 * MS]);
    expect(rows[0]).toHaveLength(METRIC_COLUMNS.length);
    const csv = toCsv(['x', ...METRIC_COLUMNS], rows.map((r) => ['rr', ...r]));
    expect(csv.endsWith('\n')).toBe(true);
    expect(csv.split('\n')[0]).toBe(['x', ...METRIC_COLUMNS].join(','));
  });
});
