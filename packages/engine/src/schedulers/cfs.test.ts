import { describe, expect, it } from 'vitest';
import { calcDeltaFair } from '../calcDelta';
import { computeMetrics } from '../metrics';
import { Simulation, simulate } from '../sim';
import type { Task, TaskSpec } from '../types';
import { MS, PRESETS, expand } from '../workload';
import { niceToWeight } from '../weights';
import { Cfs, CFS_DEFAULTS, wakeupPreemptEntity, type CfsView } from './cfs';
import { RoundRobin } from './rr';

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
    // Task 0 starts alone and pays a 24 ms START_DEBIT; task 1 arrives at the same instant
    // with a 12 ms debit, is 12 ms behind (> 4 ms gran) and preempts at once. It runs two
    // turns until its vruntime passes task 0's, then they alternate in two-task slices.
    expect(new Set(lens)).toEqual(new Set([11_999_994]));
    expect(runs(sim).slice(0, 6).map((r) => r.taskId)).toEqual([1, 1, 0, 1, 0, 1]);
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
      type Shape = NonNullable<CfsView['tree']>;
      const inorder = (n: Shape | null): number[] => (n ? [...inorder(n.left), n.value.id, ...inorder(n.right)] : []);
      while (sim.step()) {
        cfs.tree.checkInvariants();
        const view = cfs.view();
        expect(inorder(view.tree)).toEqual(view.runqueue);
        if (view.curr !== null) expect(view.runqueue).not.toContain(view.curr);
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

describe('wakeup placement (place_entity, GENTLE_FAIR_SLEEPERS)', () => {
  // a: vruntime 23999994 (START_DEBIT, alone); b: 11999994 (debit with 2 tasks). b runs, a sleeps.
  const setup = () => {
    const cfs = new Cfs();
    const a = fakeTask(0);
    const b = fakeTask(1);
    cfs.enqueue(a, 0, { wakeup: false, initial: true });
    cfs.enqueue(b, 0, { wakeup: false, initial: true });
    expect(cfs.pickNext()).toBe(b);
    cfs.dequeue(a, 0, true);
    expect(cfs.vruntimeOf(a)).toBe(23_999_994);
    return { cfs, a, b };
  };

  it('clamps a long sleeper to min_vruntime - latency/2', () => {
    const { cfs, a, b } = setup();
    cfs.account(b, 100 * MS); // min_vruntime = 11999994 + 100 ms
    cfs.enqueue(a, 0, { wakeup: true, initial: false });
    expect(cfs.vruntimeOf(a)).toBe(111_999_994 - 12 * MS);
  });

  it('lets a short sleeper keep its own vruntime', () => {
    const { cfs, a, b } = setup();
    cfs.account(b, 5 * MS); // min_vruntime - 12 ms = 4999994 < 23999994
    cfs.enqueue(a, 0, { wakeup: true, initial: false });
    expect(cfs.vruntimeOf(a)).toBe(23_999_994);
  });
});

describe('wakeup preemption', () => {
  it('preempts only when the woken task is behind by more than wakeup_gran', () => {
    const gran = 4 * MS;
    expect(wakeupPreemptEntity(100, 100, 0, gran)).toBe(-1);
    expect(wakeupPreemptEntity(gran, 0, 0, gran)).toBe(0);
    expect(wakeupPreemptEntity(gran + 1, 0, 0, gran)).toBe(1);
  });

  it('gives a lighter woken task a larger granularity (wakeup_gran uses its weight)', () => {
    expect(calcDeltaFair(4 * MS, 5)).toBe(12_226_865); // 4e6 * 3282124288 >> 30
    expect(wakeupPreemptEntity(10 * MS, 0, 0, 4 * MS)).toBe(1);
    expect(wakeupPreemptEntity(10 * MS, 0, 5, 4 * MS)).toBe(0);
  });

  it('a long sleeper preempts a CPU hog as soon as it wakes', () => {
    const sleeper: TaskSpec = { id: 1, name: 's', arrival: 0, nice: 0, bursts: [{ cpu: MS, io: 200 * MS }, { cpu: MS, io: 0 }] };
    const r = simulate([hog(0), sleeper], new Cfs(), { hz: 100, until: 400 * MS });
    const wake = r.trace.find((e) => e.type === 'ready' && e.cause === 'wake')!;
    expect(r.trace).toContainEqual({ type: 'decision', time: (wake as { time: number }).time, picked: 1, reason: 'wake' });
  });
});

describe('buddies', () => {
  // A runs far ahead; L waits at vruntime 11999994; W arrives with START_DEBIT and preempts A.
  const scenario = (wNice: number) => {
    const cfs = new Cfs();
    const [a, l, w] = [fakeTask(0), fakeTask(1), fakeTask(2, wNice)];
    cfs.enqueue(a, 0, { wakeup: false, initial: true });
    cfs.pickNext();
    cfs.enqueue(l, 0, { wakeup: false, initial: true });
    cfs.account(a, 100 * MS);
    cfs.enqueue(w, 0, { wakeup: false, initial: true });
    expect(cfs.checkPreemptWakeup(a, w)).toBe(true);
    expect(cfs.view()).toMatchObject({ next: 2, last: null }); // last buddy needs >= 8 runnable
    cfs.putPrev(a);
    const gap = cfs.vruntimeOf(w)! - cfs.vruntimeOf(l)!;
    return { cfs, picked: cfs.pickNext()!.spec.id, gap, gran: calcDeltaFair(CFS_DEFAULTS.wakeupGranularity, wNice) };
  };

  it('picks the next buddy over the leftmost when it is within wakeup_gran', () => {
    const { cfs, picked, gap, gran } = scenario(5); // vslice ~10.3 ms < gran ~12.2 ms
    expect(gap).toBeLessThanOrEqual(gran);
    expect(picked).toBe(2);
    expect(cfs.view().next).toBeNull(); // cleared by set_next_entity
  });

  it('falls back to the leftmost when the next buddy is too far right', () => {
    const { cfs, picked, gap, gran } = scenario(0); // vslice 8 ms > gran 4 ms
    expect(gap).toBeGreaterThan(gran);
    expect(picked).toBe(1);
    expect(cfs.view().next).toBe(2);
  });

  it('marks the preempted task as last buddy once nr_running >= 8', () => {
    const cfs = new Cfs();
    const tasks = Array.from({ length: 8 }, (_, i) => fakeTask(i));
    tasks.forEach((t) => cfs.enqueue(t, 0, { wakeup: false, initial: true }));
    const curr = cfs.pickNext()!;
    cfs.account(curr, 500 * MS);
    const w = fakeTask(8);
    cfs.enqueue(w, 0, { wakeup: false, initial: true });
    expect(cfs.checkPreemptWakeup(curr, w)).toBe(true);
    expect(cfs.view()).toMatchObject({ next: 8, last: curr.spec.id });
  });
});

describe('CFS vs RR (direction only)', () => {
  it('gives the interactive task a lower p95 wakeup latency than RR', () => {
    const p = PRESETS.find((x) => x.name === 'interactive-vs-batch')!;
    const p95 = (s: Cfs | RoundRobin) => computeMetrics(simulate(expand(p, 1), s, { hz: 100, until: p.duration })).perTask[0]!.latency.p95;
    expect(p95(new Cfs())).toBeLessThan(p95(new RoundRobin()));
  });
});
