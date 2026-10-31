import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compareFile, compareJson, parseValidationCsv, runCompare, simulatorFor, THRESHOLD_PP, VALIDATION_DIR } from './compare';

// Header as validate.sh writes it (kernel-check.sh output prefixed with '# '); numbers made up for the test.
const header = (uname: string, sched: string, extra: string[]) =>
  [`# uname_r=${uname}`, '# nproc=8', '# config_hz=250', ...extra, `# scheduler=${sched}`, '# env=test', '# warmup_s=2', '# window_s=10', '# repeats=2', 'config,rep,task,nice,cpu_ns,window_ns'];
const EEVDF = header('6.6.87.2-microsoft-standard-WSL2', 'EEVDF', ['# base_slice_ns=3000000', '# latency_ns=absent']);
const rows = [
  'pair,1,0,0,7500000000,10000000000',
  'pair,1,1,5,2500000000,10000000000',
  'pair,2,0,0,7600000000,10000000000',
  'pair,2,1,5,2400000000,10000000000',
];
const csv = (lines: string[]) => lines.join('\n') + '\n';

describe('compare', () => {
  it('parses the header into key=value metadata and the rows', () => {
    const vf = parseValidationCsv(csv([...EEVDF, ...rows]), 'f.csv');
    expect(vf.meta).toMatchObject({ uname_r: '6.6.87.2-microsoft-standard-WSL2', scheduler: 'EEVDF', base_slice_ns: '3000000', warmup_s: '2' });
    expect(vf.rows).toHaveLength(4);
    expect(vf.rows[1]).toEqual({ config: 'pair', rep: 1, task: 1, nice: 5, cpuNs: 2_500_000_000, windowNs: 10_000_000_000 });
  });

  it('computes measured share stats, theory, simulator share and error', () => {
    const r = compareFile(parseValidationCsv(csv([...EEVDF, ...rows]), 'f.csv'));
    expect(r).toMatchObject({ scheduler: 'EEVDF', hz: 250, tunables: { base_slice_ns: 3_000_000 }, warmupS: 2, windowS: 10 });
    const [c] = r.configs;
    const [t0] = c!.tasks;
    expect(t0!.measured).toEqual({ mean: 0.755, sd: 0.007071, min: 0.75, max: 0.76 }); // 0.75 and 0.76; sample sd = 0.01/sqrt(2)
    expect(t0!.theory).toBeCloseTo(1024 / 1359, 6);
    expect(Math.abs(t0!.simulated - 1024 / 1359)).toBeLessThan(0.005);
    expect(t0!.errorPp).toBeCloseTo((0.755 - t0!.simulated) * 100, 4);
    expect(c!.utilisation).toEqual({ mean: 1, min: 1 });
    expect(c!.pass).toBe(true);
    expect(c!.maxAbsErrorPp).toBeCloseTo(Math.abs(t0!.errorPp), 4); // two tasks: errors are equal and opposite
  });

  it('simulates CFS 5.15 with its own tunables', () => {
    const cfs = header('5.15.167.4-microsoft-standard-WSL2+', 'CFS', ['# latency_ns=24000000', '# min_granularity_ns=3000000', '# wakeup_granularity_ns=4000000']);
    const r = compareFile(parseValidationCsv(csv([...cfs.map((l) => l.replace('config_hz=250', 'config_hz=100')), ...rows]), 'c.csv'));
    expect(r).toMatchObject({ scheduler: 'CFS', hz: 100, tunables: { latency_ns: 24_000_000 } });
    expect(Math.abs(r.configs[0]!.tasks[0]!.simulated - 1024 / 1359)).toBeLessThan(0.005);
  });

  it('refuses kernels and headers it cannot model', () => {
    const meta = (m: Record<string, string>) => () => simulatorFor({ config_hz: '250', ...m });
    expect(meta({ uname_r: '6.1.0', scheduler: 'CFS', latency_ns: '1', min_granularity_ns: '1', wakeup_granularity_ns: '1' })).toThrow('only 5.15');
    expect(meta({ uname_r: '6.6.0', scheduler: 'unknown' })).toThrow('unknown scheduler');
    expect(meta({ uname_r: '6.6.0', scheduler: 'EEVDF', base_slice_ns: 'absent' })).toThrow('base_slice_ns');
    expect(() => parseValidationCsv('a,b\n1,2\n', 'x.csv')).toThrow('unexpected header');
    expect(() => parseValidationCsv(csv([...EEVDF, 'pair,1,0,zero,1,1']), 'x.csv')).toThrow('bad row');
  });

  it('fails a config when a worker is further than THRESHOLD_PP from the simulator', () => {
    const off = rows.map((r) => r.replace(',7500000000,', ',9000000000,').replace(',2500000000,', ',1000000000,'));
    const c = compareFile(parseValidationCsv(csv([...EEVDF, ...off]), 'f.csv')).configs[0]!;
    expect(c.maxAbsErrorPp).toBeGreaterThan(THRESHOLD_PP);
    expect(c.pass).toBe(false);
  });

  it('uses the v6.12+ new-task placement only on 6.12 and later', () => {
    const half = (uname: string) => (simulatorFor({ uname_r: uname, scheduler: 'EEVDF', config_hz: '1000', base_slice_ns: '1400000' }).make() as unknown as { cfg: { newTaskHalfSlice: boolean } }).cfg.newTaskHalfSlice;
    expect([half('6.6.87'), half('6.11.0'), half('6.12.0'), half('6.17.0-1022-azure')]).toEqual([false, false, true, true]);
  });

  it('committed results/validation/summary.json matches the committed CSVs (regenerate with `pnpm --filter @linux-cfs-eevdf-visualizer/bench compare`)', () => {
    expect(readFileSync(new URL('summary.json', VALIDATION_DIR), 'utf8')).toBe(compareJson(runCompare()));
  });
});
