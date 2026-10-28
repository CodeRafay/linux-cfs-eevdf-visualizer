import { describe, expect, it } from 'vitest';
import { Simulation, simulate } from '../sim';
import type { Burst, Task, TaskSpec } from '../types';
import { MS, PRESETS, expand } from '../workload';
import { niceToWeight } from '../weights';
import { Mlfq, MLFQ_DEFAULTS } from './mlfq';

const task = (id: number, arrival: number, ...bursts: Burst[]): TaskSpec => ({ id, name: `t${id}`, arrival, nice: 0, bursts });
const hog = (id: number, arrival = 0) => task(id, arrival, { cpu: 60_000 * MS, io: 0 });
const fakeTask = (id: number): Task => ({ spec: hog(id), weight: niceToWeight(0), state: 'new', burstIdx: 0, burstLeft: 1 });
const runs = (trace: Simulation['trace']) => trace.flatMap((e) => (e.type === 'run' ? [[e.taskId, e.start / MS, e.end / MS]] : []));
const repeat = (n: number, b: Burst): Burst[] => Array.from({ length: n }, (_, i) => (i === n - 1 ? { cpu: b.cpu, io: 0 } : b));

describe('MLFQ', () => {
  it('defaults: 3 levels, 10/20/40 ms, boost every 1 s', () => {
    expect(MLFQ_DEFAULTS).toEqual({ quanta: [10 * MS, 20 * MS, 40 * MS], boostPeriod: 1000 * MS });
  });

  it('demotes a CPU hog one level per used allotment and keeps it at the bottom (Rule 4)', () => {
    const m = new Mlfq();
    const t = fakeTask(0);
    m.enqueue(t, 0);
    m.pickNext(0);
    expect(m.levelOf(t)).toBe(0); // Rule 3
    m.account(t, 10 * MS, 10 * MS);
    expect(m.levelOf(t)).toBe(1);
    m.account(t, 20 * MS, 30 * MS);
    expect(m.levelOf(t)).toBe(2);
    m.account(t, 40 * MS, 70 * MS);
    expect(m.levelOf(t)).toBe(2);
  });

  it('round-robins within a level and doubles the quantum per level (hand-traced, HZ 0)', () => {
    const r = simulate([hog(0), hog(1)], new Mlfq(), { hz: 0, until: 140 * MS });
    expect(runs(r.trace)).toEqual([[0, 0, 10], [1, 10, 20], [0, 20, 40], [1, 40, 60], [0, 60, 100], [1, 100, 140]]);
  });

  it('keeps a short-burst I/O task at the top while its total use stays under the allotment', () => {
    const io = task(1, 0, ...repeat(5, { cpu: 1 * MS, io: 20 * MS }));
    const m = new Mlfq();
    const sim = new Simulation([hog(0), io], m, { hz: 0, until: 200 * MS });
    sim.run();
    expect(m.levelOf(sim.tasks[0]!)).toBe(2);
    expect(sim.tasks[1]!.state).toBe('done'); // 5 ms used in total, never demoted
    expect(r95(sim)).toBe(0); // and every wakeup ran at once, preempting the hog (Rule 1)
  });

  it('demotes a task that games the scheduler by sleeping just before its allotment ends', () => {
    const gamer = task(1, 0, ...repeat(50, { cpu: 9 * MS, io: 1 * MS }));
    const m = new Mlfq();
    const sim = new Simulation([hog(0), gamer], m, { hz: 0, until: 200 * MS });
    sim.run();
    expect(m.levelOf(sim.tasks[1]!)).toBe(2);
  });

  it('boosts every job to the top after S, keeping queue order (Rule 5)', () => {
    const m = new Mlfq();
    const [a, b] = [fakeTask(0), fakeTask(1)];
    m.enqueue(a, 0);
    m.enqueue(b, 0);
    m.pickNext(0);
    m.account(a, 10 * MS, 10 * MS);
    m.account(a, 20 * MS, 30 * MS); // a: level 2
    m.putPrev(a, 30 * MS);
    expect(m.view().levels).toEqual([[1], [], [0]]);
    m.pickNext(999 * MS); // b, before the boost
    expect(m.view().levels).toEqual([[], [], [0]]);
    m.putPrev(b, 1000 * MS); // boost happens here, then b goes to the tail
    expect(m.view().levels).toEqual([[0, 1], [], []]);
    expect(m.levelOf(a)).toBe(0);
  });

  it('lets a starved bottom-level job run soon after the boost', () => {
    // New 9 ms jobs arrive every 9 ms: they never use a full 10 ms allotment, so they stay
    // at the top and keep it 100 % busy. The hog, demoted after its first 10 ms, starves.
    const shorts = Array.from({ length: 125 }, (_, i) => task(i + 1, i * 9 * MS, { cpu: 9 * MS, io: 0 }));
    const r = simulate([hog(0), ...shorts], new Mlfq(), { hz: 0, until: 1100 * MS });
    const hogRuns = runs(r.trace).filter(([id]) => id === 0);
    expect(hogRuns.some(([, start]) => start! >= 20 && start! < 1000)).toBe(false); // starved...
    expect(hogRuns.some(([, start]) => start! >= 1000 && start! < 1030)).toBe(true); // ...until the boost
  });

  it('is deterministic on every preset', () => {
    for (const p of PRESETS) {
      const go = () => JSON.stringify(simulate(expand(p, 2), new Mlfq(), { hz: 250, until: 1500 * MS }));
      expect(go()).toBe(go());
    }
  });
});

function r95(sim: Simulation): number {
  const lat: number[] = [];
  let ready = -1;
  for (const e of sim.trace) {
    if (e.type === 'ready' && e.taskId === 1 && e.cause === 'wake') ready = e.time;
    if (e.type === 'run' && e.taskId === 1 && ready >= 0) {
      lat.push(e.start - ready);
      ready = -1;
    }
  }
  return Math.max(...lat);
}
