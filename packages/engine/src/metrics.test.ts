import { describe, expect, it } from 'vitest';
import { computeMetrics, dist, jain, percentile } from './metrics';
import { RoundRobin } from './schedulers';
import { simulate } from './sim';
import type { Burst, TaskSpec } from './types';
import { MS } from './workload';

const task = (id: number, arrival: number, nice: number, ...bursts: Burst[]): TaskSpec => ({ id, name: `t${id}`, arrival, nice, bursts });
const hog = (id: number, nice = 0, cpu = 250 * MS) => task(id, 0, nice, { cpu, io: 0 });
const rr = (tasks: TaskSpec[], until = 1e12) => computeMetrics(simulate(tasks, new RoundRobin(100 * MS), { hz: 0, until }));

describe('helpers', () => {
  it('percentile uses nearest rank', () => {
    const s = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect([50, 95, 99, 100].map((p) => percentile(s, p))).toEqual([5, 10, 10, 10]);
    expect(percentile([7], 50)).toBe(7);
    expect(percentile([], 50)).toBeNaN();
  });

  it('dist summarises samples and handles none', () => {
    expect(dist([3, 1, 2])).toEqual({ n: 3, mean: 2, median: 2, p95: 3, p99: 3 });
    expect(dist([]).n).toBe(0);
    expect(dist([]).mean).toBeNaN();
  });

  it('jain is 1 for equal values and 1/n when one value takes everything', () => {
    expect(jain([2, 2, 2, 2])).toBe(1);
    expect(jain([1, 0, 0, 0])).toBe(0.25);
    expect(jain([])).toBeNaN();
    expect(jain([0, 0])).toBeNaN();
  });
});

describe('computeMetrics', () => {
  it('two RR hogs (hand-traced: A0-100 B-200 A-300 B-400 A-450 B-500)', () => {
    const m = rr([hog(0), hog(1)]);
    const [a, b] = m.perTask;
    expect(a).toMatchObject({ cpuNs: 250 * MS, share: 0.5, waitNs: 200 * MS, maxStarvationNs: 100 * MS, turnaroundNs: 450 * MS });
    expect(b).toMatchObject({ cpuNs: 250 * MS, share: 0.5, waitNs: 250 * MS, maxStarvationNs: 100 * MS, turnaroundNs: 500 * MS });
    expect(a!.latency).toMatchObject({ n: 1, mean: 0 });
    expect(b!.latency).toMatchObject({ n: 1, mean: 100 * MS });
    // Both runnable for 450 ms (225 ms fair each), then B alone for 50 ms.
    expect(a!.expectedShare).toBeCloseTo(225 / 500, 12);
    expect(b!.expectedShare).toBeCloseTo(275 / 500, 12);
    expect(m.jainIndex).toBeCloseTo(jain([0.5 / 0.45, 0.5 / 0.55]), 12);
    expect(m).toMatchObject({ contextSwitches: 5, busyNs: 500 * MS, makespan: 500 * MS, throughput: 4 });
  });

  it('expected share of always-runnable tasks is w_i / sum w (nice 0 vs nice 5 -> 1024:335)', () => {
    const m = rr([hog(0, 0, 10_000 * MS), hog(1, 5, 10_000 * MS)], 1000 * MS);
    expect(m.perTask[0]!.expectedShare).toBeCloseTo(1024 / 1359, 12);
    expect(m.perTask[1]!.expectedShare).toBeCloseTo(335 / 1359, 12);
    // RR ignores weights, so it gets an equal split: Jain over share/expected < 1.
    expect(m.perTask[0]!.share).toBe(0.5);
    expect(m.jainIndex).toBeLessThan(0.9);
    expect(m.throughput).toBe(0);
  });

  it('counts a latency sample per wakeup and only waiting time as wait', () => {
    // A runs 0-10, sleeps until 30, waits for B (10-110), runs 110-120.
    const m = rr([task(0, 0, 0, { cpu: 10 * MS, io: 20 * MS }, { cpu: 10 * MS, io: 0 }), task(1, 0, 0, { cpu: 100 * MS, io: 0 })]);
    const [a, b] = m.perTask;
    expect(a!.latency).toMatchObject({ n: 2, mean: 40 * MS, median: 0, p99: 80 * MS });
    expect(a!.waitNs).toBe(80 * MS);
    expect(b!.waitNs).toBe(10 * MS);
    expect(m.contextSwitches).toBe(2);
  });

  it('counts idle as a CPU occupant for context switches', () => {
    const m = rr([hog(0, 0, 5 * MS), task(1, 50 * MS, 0, { cpu: 10 * MS, io: 0 })]);
    expect(m.contextSwitches).toBe(2); // t0 -> idle -> t1
    expect(m.busyNs).toBe(15 * MS);
    // Fair share is integrated only while something is runnable, so it still sums to 1.
    expect(m.perTask[0]!.expectedShare + m.perTask[1]!.expectedShare).toBeCloseTo(1, 12);
  });

  it('closes waiting at the end of a cut-off run and drops the censored latency', () => {
    const m = rr([hog(0, 0, 1000 * MS), hog(1, 0, 1000 * MS)], 150 * MS); // A 0-100, B 100-150
    const [a, b] = m.perTask;
    expect(a).toMatchObject({ waitNs: 50 * MS, maxStarvationNs: 50 * MS, turnaroundNs: null });
    expect(a!.latency.n).toBe(1);
    expect(b).toMatchObject({ waitNs: 100 * MS, cpuNs: 50 * MS });
  });

  it('handles an empty run', () => {
    const m = computeMetrics({ tasks: [], trace: [], end: 0 });
    expect(m).toMatchObject({ perTask: [], busyNs: 0, contextSwitches: 0, throughput: 0 });
  });
});
