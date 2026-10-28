import { describe, expect, it } from 'vitest';
import { calcDeltaFair } from '../calcDelta';
import { computeMetrics } from '../metrics';
import { Simulation, simulate } from '../sim';
import type { Task, TaskSpec } from '../types';
import { MS, PRESETS, expand } from '../workload';
import { niceToWeight } from '../weights';
import { Cfs, CFS_DEFAULTS } from './cfs';

const hog = (id: number, nice = 0, arrival = 0, cpu = 60_000 * MS): TaskSpec => ({ id, name: `t${id}`, arrival, nice, bursts: [{ cpu, io: 0 }] });
const fakeTask = (id: number, nice = 0): Task => ({ spec: hog(id, nice), weight: niceToWeight(nice), state: 'new', burstIdx: 0, burstLeft: 1 });
const runs = (sim: { trace: Simulation['trace'] }) => sim.trace.flatMap((e) => (e.type === 'run' ? [e] : []));

describe('CFS defaults', () => {
  it('are the v6.5 base tunables scaled x4 for 8 vCPUs (WSL 5.15 values)', () => {
    expect(CFS_DEFAULTS).toEqual({ latency: 24 * MS, minGranularity: 3 * MS, wakeupGranularity: 4 * MS, nrLatency: 8, capIdealRuntime: true });
  });
});

describe('sched_slice', () => {
  const withTasks = (nices: number[]) => {
    const cfs = new Cfs();
    const tasks = nices.map((n, i) => fakeTask(i, n));
    tasks.forEach((t) => cfs.enqueue(t, 0, { wakeup: false, initial: true }));
    return { cfs, tasks };
  };

  // The kernel's inverse is WMULT_CONST / W with WMULT_CONST = 2^32 - 1, so slices come out
  // a few ns short: 2 tasks: inv = 2097151, fact = 1024 * 2097151 = 2147482624,
  // 24e6 * 2147482624 >> 32 = 11999994 (not 12000000).
  it('splits the latency equally between equal tasks, with the kernel rounding', () => {
    const two = withTasks([0, 0]);
    expect(two.cfs.sliceOf(two.tasks[0]!)).toBe(11_999_994);
    const three = withTasks([0, 0, 0]);
    expect(three.cfs.sliceOf(three.tasks[0]!)).toBe(7_999_998);
  });

  it('splits by weight: nice 0 vs nice 5 get 24 ms x 1024/1359 and x 335/1359', () => {
    const { cfs, tasks } = withTasks([0, 5]);
    expect(Math.abs(cfs.sliceOf(tasks[0]!) - (24 * MS * 1024) / 1359)).toBeLessThan(10);
    expect(Math.abs(cfs.sliceOf(tasks[1]!) - (24 * MS * 335) / 1359)).toBeLessThan(10);
  });

  it('stretches the period to nr x min_gran beyond 8 tasks and never goes below min_gran', () => {
    const ten = withTasks(Array(10).fill(0));
    expect(Math.abs(ten.cfs.sliceOf(ten.tasks[0]!) - 3 * MS)).toBeLessThanOrEqual(1); // 10 x 3 ms / 10
    const skewed = withTasks([-10, ...Array(9).fill(10)]);
    expect(skewed.cfs.sliceOf(skewed.tasks[1]!)).toBe(3 * MS); // tiny weight share, clamped up
  });

  it('counts a not-yet-queued task in nr and load (nr + !on_rq)', () => {
    const { cfs } = withTasks([0]);
    expect(cfs.sliceOf(fakeTask(9))).toBe(11_999_994);
  });
});

describe('CFS scheduling', () => {
  it('converges to weighted shares: nice 0 vs nice 5 -> 1024:335', () => {
    const m = computeMetrics(simulate([hog(0, 0), hog(1, 5)], new Cfs(), { hz: 100, until: 10_000 * MS }));
    for (const t of m.perTask) expect(Math.abs(t.share / t.expectedShare - 1)).toBeLessThan(0.01);
    expect(m.jainIndex).toBeGreaterThan(0.999);
  });

  it('is fair by weight on the nice-spread preset, at HZ 100 and HZ 0', () => {
    // Absolute tolerance: the nice-10 task's whole fair share over 5 s is ~39 ms, so one
    // 10 ms tick is a big *relative* error but a small absolute one.
    const p = PRESETS.find((x) => x.name === 'nice-spread')!;
    for (const hz of [100, 0]) {
      const m = computeMetrics(simulate(expand(p, 1), new Cfs(), { hz, until: p.duration }));
      for (const t of m.perTask) expect(Math.abs(t.share - t.expectedShare)).toBeLessThan(0.003);
    }
  });

  it('three nice-0 hogs at HZ 100 run in 10 ms turns (8 ms ideal slice, noticed on the tick)', () => {
    const sim = new Simulation([hog(0), hog(1), hog(2)], new Cfs(), { hz: 100, until: 600 * MS });
    sim.run();
    const lens = runs(sim).slice(0, -1).map((r) => (r.end - r.start) / MS);
    expect(new Set(lens)).toEqual(new Set([10]));
  });

  it('with HZ 0 preempts exactly at the ideal slice fixed at dispatch', () => {
    const sim = new Simulation([hog(0), hog(1)], new Cfs(), { hz: 0, until: 200 * MS });
    sim.run();
    const lens = runs(sim).slice(0, -1).map((r) => r.end - r.start);
    // Task 0 was dispatched while alone (slice = whole latency); after that every turn is
    // the two-task slice. Task 1 then runs several turns in a row: it arrived with a smaller
    // START_DEBIT (12 ms vs 24 ms), so its vruntime starts behind.
    expect(lens[0]).toBe(23_999_994);
    expect(new Set(lens.slice(1))).toEqual(new Set([11_999_994]));
    expect(runs(sim).slice(1, 5).map((r) => r.taskId)).toEqual([1, 1, 1, 1]);
  });

  it('places a new task at min_vruntime + its virtual slice (START_DEBIT)', () => {
    const cfs = new Cfs();
    const sim = new Simulation([hog(0), hog(1, 5, 50 * MS)], cfs, { hz: 100, until: 1e12 });
    while (sim.now < 50 * MS) sim.step();
    while (sim.tasks[1]!.state === 'new') sim.step();
    const minBefore = cfs.minVruntime; // only task 0 ran so far; its vruntime is min_vruntime
    const slice = cfs.sliceOf(sim.tasks[1]!); // now on_rq: nr = 2, load = 1024 + 335
    expect(cfs.vruntimeOf(sim.tasks[1]!)).toBe(minBefore + calcDeltaFair(slice, 5));
  });

  it('keeps min_vruntime monotonic, the tree valid and vruntimes safe integers', () => {
    for (const p of PRESETS) {
      const cfs = new Cfs();
      const sim = new Simulation(expand(p, 7), cfs, { hz: 250, until: 400 * MS });
      let prev = 0;
      while (sim.step()) {
        cfs.tree.checkInvariants();
        expect(cfs.minVruntime).toBeGreaterThanOrEqual(prev);
        prev = cfs.minVruntime;
      }
      const v = cfs.view();
      for (const x of Object.values(v.vruntime)) expect(Number.isSafeInteger(x)).toBe(true);
      expect(v.runqueue.length).toBeLessThanOrEqual(sim.tasks.length);
    }
  });

  it('is deterministic for a seed', () => {
    const p = PRESETS.find((x) => x.name === 'mixed')!;
    const go = () => JSON.stringify(simulate(expand(p, 3), new Cfs(), { hz: 100, until: 1000 * MS }));
    expect(go()).toBe(go());
  });
});
