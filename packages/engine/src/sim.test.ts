import { describe, expect, it } from 'vitest';
import { RoundRobin } from './schedulers';
import { Simulation, simulate, tickNsec } from './sim';
import type { Burst, TaskSpec, TraceEntry } from './types';
import { MS, PRESETS, expand } from './workload';

const task = (id: number, arrival: number, ...bursts: Burst[]): TaskSpec => ({ id, name: `t${id}`, arrival, nice: 0, bursts });
const runs = (trace: TraceEntry[]) =>
  trace.flatMap((e) => (e.type === 'run' ? [[e.taskId, e.start / MS, e.end / MS]] : []));

describe('tickNsec', () => {
  it('matches the kernel TICK_NSEC for the HZ values we use', () => {
    expect([100, 250, 1000].map(tickNsec)).toEqual([10_000_000, 4_000_000, 1_000_000]);
  });
});

describe('Simulation with RR', () => {
  it('alternates two CPU hogs at the exact quantum (HZ=0)', () => {
    const r = simulate([task(0, 0, { cpu: 250 * MS, io: 0 }), task(1, 0, { cpu: 250 * MS, io: 0 })], new RoundRobin(100 * MS), { hz: 0, until: 1e12 });
    expect(runs(r.trace)).toEqual([[0, 0, 100], [1, 100, 200], [0, 200, 300], [1, 300, 400], [0, 400, 450], [1, 450, 500]]);
    expect(r.end).toBe(500 * MS);
    expect(r.trace.flatMap((e) => (e.type === 'exit' ? [e.time / MS] : []))).toEqual([450, 500]);
  });

  it('notices slice expiry only on the tick (HZ=250, 10 ms quantum)', () => {
    // 4 ms ticks: a 10 ms quantum is seen expired at 12 ms after each dispatch.
    const r = simulate([task(0, 0, { cpu: 30 * MS, io: 0 }), task(1, 0, { cpu: 30 * MS, io: 0 })], new RoundRobin(10 * MS), { hz: 250, until: 1e12 });
    expect(runs(r.trace)).toEqual([[0, 0, 12], [1, 12, 24], [0, 24, 36], [1, 36, 48], [0, 48, 54], [1, 54, 60]]);
  });

  it('blocks on I/O, wakes to the tail without preempting, and records it', () => {
    const r = simulate(
      [task(0, 0, { cpu: 10 * MS, io: 20 * MS }, { cpu: 10 * MS, io: 0 }), task(1, 0, { cpu: 100 * MS, io: 0 })],
      new RoundRobin(100 * MS),
      { hz: 0, until: 1e12 },
    );
    expect(runs(r.trace)).toEqual([[0, 0, 10], [1, 10, 110], [0, 110, 120]]);
    expect(r.trace).toContainEqual({ type: 'block', time: 10 * MS, taskId: 0 });
    expect(r.trace).toContainEqual({ type: 'ready', time: 30 * MS, taskId: 0, cause: 'wake' });
  });

  it('goes idle and records an idle decision, then dispatches on arrival', () => {
    const r = simulate([task(0, 0, { cpu: 5 * MS, io: 0 }), task(1, 50 * MS, { cpu: 10 * MS, io: 0 })], new RoundRobin(), { hz: 100, until: 1e12 });
    expect(runs(r.trace)).toEqual([[0, 0, 5], [1, 50, 60]]);
    expect(r.trace).toContainEqual({ type: 'decision', time: 5 * MS, picked: null, reason: 'exit' });
    expect(r.trace).toContainEqual({ type: 'decision', time: 50 * MS, picked: 1, reason: 'wake' });
  });

  it('cuts the last run at `until` and stops stepping', () => {
    const sim = new Simulation([task(0, 0, { cpu: 1000 * MS, io: 0 })], new RoundRobin(), { hz: 0, until: 250 * MS });
    const r = sim.run();
    expect(runs(r.trace)).toEqual([[0, 0, 100], [0, 100, 200], [0, 200, 250]]);
    expect(r.end).toBe(250 * MS);
    expect(sim.step()).toBe(false);
    expect(sim.tasks[0]!.burstLeft).toBe(750 * MS);
  });

  it('exposes the run queue through view()', () => {
    const rr = new RoundRobin();
    const sim = new Simulation([task(0, 0, { cpu: MS, io: 0 }), task(1, 0, { cpu: MS, io: 0 })], rr, { hz: 0, until: 1e12 });
    sim.step();
    sim.step();
    expect(sim.current?.spec.id).toBe(0);
    expect(rr.view()).toEqual({ runqueue: [1] });
  });

  it('is deterministic and keeps every time a safe integer', () => {
    for (const p of PRESETS) {
      const go = (seed: number) => simulate(expand(p, seed), new RoundRobin(), { hz: 250, until: 500 * MS });
      const a = go(1);
      expect(JSON.stringify(a)).toBe(JSON.stringify(go(1)));
      for (const e of a.trace) {
        for (const v of Object.values(e)) if (typeof v === 'number') expect(Number.isSafeInteger(v)).toBe(true);
      }
      // CPU time handed out never exceeds wall time, and runs never overlap.
      let last = 0;
      for (const e of a.trace) if (e.type === 'run') {
        expect(e.start).toBeGreaterThanOrEqual(last);
        last = e.end;
      }
    }
  });
});
