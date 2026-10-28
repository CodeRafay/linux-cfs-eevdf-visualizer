import { describe, expect, it } from 'vitest';
import { MS, PRESETS, expand, type WorkloadSpec } from './workload';

const spec: WorkloadSpec = {
  name: 't',
  description: '',
  duration: 1000 * MS,
  tasks: [
    { name: 'a', count: 3, nice: 5, arrival: { uniform: [0, 10 * MS] }, cycles: 4, cpu: { exp: 2 * MS }, io: { uniform: [1, 5 * MS] } },
    { name: 'b', nice: -3, arrival: { fixed: 7 }, cycles: 1, cpu: { fixed: 9 }, io: { fixed: 0 } },
  ],
};

describe('expand', () => {
  it('is deterministic for a seed and changes with the seed', () => {
    expect(expand(spec, 1)).toEqual(expand(spec, 1));
    expect(expand(spec, 1)).not.toEqual(expand(spec, 2));
  });

  it('numbers tasks, names copies and keeps fixed values', () => {
    const tasks = expand(spec, 1);
    expect(tasks.map((t) => [t.id, t.name, t.nice])).toEqual([
      [0, 'a-0', 5], [1, 'a-1', 5], [2, 'a-2', 5], [3, 'b', -3],
    ]);
    expect(tasks[3]).toMatchObject({ arrival: 7, bursts: [{ cpu: 9, io: 0 }] });
  });

  it('gives safe integers, cpu/io >= 1 and no io after the last burst', () => {
    const bad: string[] = [];
    for (const p of [spec, ...PRESETS]) {
      for (const t of expand(p, 42)) {
        if (!(Number.isSafeInteger(t.arrival) && t.arrival >= 0)) bad.push(`${p.name}/${t.name} arrival`);
        t.bursts.forEach((b, i) => {
          const last = i === t.bursts.length - 1;
          if (!(Number.isSafeInteger(b.cpu) && b.cpu >= 1 && Number.isSafeInteger(b.io) && b.io >= 1 === !last)) bad.push(`${p.name}/${t.name} burst ${i}`);
        });
      }
    }
    expect(bad).toEqual([]);
  });

  it('samples exponential bursts with roughly the requested mean', () => {
    const [t] = expand({ ...spec, tasks: [{ ...spec.tasks[0]!, count: 1, cycles: 20_000 }] }, 3);
    const mean = t!.bursts.reduce((s, b) => s + b.cpu, 0) / t!.bursts.length;
    expect(Math.abs(mean / (2 * MS) - 1)).toBeLessThan(0.03);
  });

  it('has the six presets with unique names', () => {
    expect(PRESETS.map((p) => p.name)).toEqual([
      'cpu-bound', 'io-bound', 'mixed', 'interactive-vs-batch', 'many-short-vs-few-long', 'nice-spread',
    ]);
  });
});
