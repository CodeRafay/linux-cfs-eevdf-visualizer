import { MS, PRESETS } from '@linux-cfs-eevdf-visualizer/engine';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, type Config } from './config';
import { LIMITS, decodeState, encodeState, validate } from './share';

const ok = (c: Checked) => (c.ok ? c.config : expect.fail(c.error));
type Checked = ReturnType<typeof validate>;

// a valid base config to break one field at a time
const base = (): Config => structuredClone({ ...DEFAULT_CONFIG, workload: PRESETS.find((p) => p.name === 'mixed')! });
const breakWith = (f: (c: any) => void) => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const c = base();
  f(c);
  return validate(c);
};

describe('share', () => {
  it('round-trips every preset through the URL encoding', () => {
    for (const p of PRESETS) {
      const c: Config = { workload: p, seed: 42, hz: 100, schedulers: ['rr', 'mlfq'] };
      expect(ok(decodeState(encodeState(c)))).toEqual(c);
    }
  });

  it('round-trips non-ASCII names and uses URL-safe characters only', () => {
    const c = base();
    c.workload.tasks[0]!.name = 'tâche-✓';
    const s = encodeState(c);
    expect(s).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(ok(decodeState(s)).workload.tasks[0]!.name).toBe('tâche-✓');
  });

  it('drops unknown fields', () => {
    const c = { ...base(), extra: 1, workload: { ...base().workload, evil: true } };
    const got = ok(validate(c));
    expect('extra' in got).toBe(false);
    expect('evil' in got.workload).toBe(false);
  });

  const cases: [string, (c: any) => void][] = [ // eslint-disable-line @typescript-eslint/no-explicit-any
    ['nice', (c) => (c.workload.tasks[0].nice = 20)],
    ['nice', (c) => (c.workload.tasks[0].nice = 1.5)],
    ['count', (c) => (c.workload.tasks[0].count = 0)],
    ['tasks', (c) => (c.workload.tasks[0].count = LIMITS.tasks)], // plus the other templates: over the total
    ['cycles', (c) => (c.workload.tasks[0].cycles = LIMITS.cycles + 1)],
    ['cpu', (c) => (c.workload.tasks[0].cpu = { fixed: 0 })],
    ['cpu', (c) => (c.workload.tasks[0].cpu = { fixed: LIMITS.time + 1 })],
    ['arrival', (c) => (c.workload.tasks[0].arrival = { uniform: [5 * MS, 1 * MS] })],
    ['io', (c) => (c.workload.tasks[0].io = { fixed: 1, exp: 1 })],
    ['io', (c) => (c.workload.tasks[0].io = { exp: -1 })],
    ['name', (c) => (c.workload.tasks[0].name = '')],
    ['name', (c) => (c.workload.tasks[0].name = 'x'.repeat(LIMITS.name + 1))],
    ['duration', (c) => (c.workload.duration = LIMITS.duration + 1)],
    ['duration', (c) => (c.workload.duration = '1000')],
    ['HZ', (c) => (c.hz = 300)],
    ['seed', (c) => (c.seed = -1)],
    ['schedulers', (c) => (c.schedulers = [])],
    ['schedulers', (c) => (c.schedulers = ['cfs', 'cfs'])],
    ['schedulers', (c) => (c.schedulers = ['toString'])],
    ['schedulers', (c) => (c.schedulers = ['rr', 'cfs', 'eevdf', 'mlfq', 'rr'])],
    ['task list', (c) => (c.workload.tasks = null)],
  ];
  it.each(cases)('rejects a bad %s', (what, f) => {
    const r = breakWith(f);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(what);
  });

  it('reports damaged links instead of throwing', () => {
    for (const s of ['', '!!!', 'bm90IGpzb24', encodeState(base()).slice(0, -5), btoa('null'), btoa('[1,2]')]) {
      const r = decodeState(s);
      expect(r.ok).toBe(false);
    }
  });
});
