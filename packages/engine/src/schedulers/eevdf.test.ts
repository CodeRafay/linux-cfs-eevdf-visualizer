import { describe, expect, it } from 'vitest';
import { calcDeltaFair } from '../calcDelta';
import { computeMetrics } from '../metrics';
import { mulberry32, randInt } from '../prng';
import { Simulation, simulate } from '../sim';
import type { Task, TaskSpec } from '../types';
import { MS, PRESETS, expand } from '../workload';
import { niceToWeight } from '../weights';
import { Eevdf, EEVDF_DEFAULTS, floorDiv } from './eevdf';
import { RoundRobin } from './rr';

const hog = (id: number, nice = 0, arrival = 0, cpu = 60_000 * MS): TaskSpec => ({ id, name: `t${id}`, arrival, nice, bursts: [{ cpu, io: 0 }] });
const fakeTask = (id: number, nice = 0): Task => ({ spec: hog(id, nice), weight: niceToWeight(nice), state: 'new', burstIdx: 0, burstLeft: 1 });
const runs = (trace: Simulation['trace']) => trace.flatMap((e) => (e.type === 'run' ? [e] : []));
const NEW = { wakeup: false, initial: true };
const WAKE = { wakeup: true, initial: false };
const SLICE = EEVDF_DEFAULTS.baseSlice; // 3 ms

describe('EEVDF defaults', () => {
  it('are the WSL 6.6 values: 0.75 ms x4 base slice, HZ 250 tick, v6.6 new-task placement', () => {
    expect(EEVDF_DEFAULTS).toEqual({ baseSlice: 3 * MS, tickNsec: 4 * MS, newTaskHalfSlice: false });
  });
});

describe('virtual time V', () => {
  it('floorDiv rounds towards -infinity', () => {
    expect([floorDiv(7n, 2n), floorDiv(-7n, 2n), floorDiv(-8n, 2n), floorDiv(0n, 5n)]).toEqual([3n, -4n, -4n, 0n]);
  });

  it('equals the kernel relative form (v0 = min_vruntime, s64 sums, sign-corrected division)', () => {
    const rng = mulberry32(5);
    for (let k = 0; k < 1000; k++) {
      const n = randInt(rng, 1, 8);
      const es = Array.from({ length: n }, () => ({ v: randInt(rng, 0, 1e9), w: niceToWeight(randInt(rng, -20, 19)) }));
      const v0 = randInt(rng, 0, 1e9); // any reference point, also above some v_i
      // avg_vruntime (671-691): avg = sum (v_i - v0) w_i; if (avg < 0) avg -= load - 1; v0 + avg / load (truncating)
      let avg = es.reduce((s, e) => s + BigInt(e.v - v0) * BigInt(e.w), 0n);
      const load = BigInt(es.reduce((s, e) => s + e.w, 0));
      if (avg < 0n) avg -= load - 1n;
      const kernel = BigInt(v0) + avg / load;
      const ours = floorDiv(es.reduce((s, e) => s + BigInt(e.v) * BigInt(e.w), 0n), load);
      expect(ours).toBe(kernel);
    }
  });
});

describe('placement and lag', () => {
  it('places a new task at V with a full-slice deadline (v6.6), or half with newTaskHalfSlice (v6.12+)', () => {
    for (const half of [false, true]) {
      const ev = new Eevdf({ ...EEVDF_DEFAULTS, newTaskHalfSlice: half });
      const a = fakeTask(0);
      ev.enqueue(a, 0, NEW);
      ev.pickNext();
      ev.account(a, 1 * MS);
      const V = ev.avgVruntime();
      const b = fakeTask(1, 5);
      ev.enqueue(b, 0, NEW);
      const vb = ev.view().tasks.find((t) => t.id === 1)!;
      const vslice = calcDeltaFair(SLICE, 5);
      expect(vb.vruntime).toBe(V);
      expect(vb.deadline).toBe(V + (half ? Math.floor(vslice / 2) : vslice));
    }
  });

  it('clamps the saved lag to calc_delta_fair(max(2 x slice, tick))', () => {
    const ev = new Eevdf();
    const [a, b] = [fakeTask(0), fakeTask(1)];
    ev.enqueue(a, 0, NEW);
    ev.enqueue(b, 0, NEW);
    const curr = ev.pickNext()!;
    ev.account(curr, 1000 * MS); // runs far ahead: lag ~ -500 ms
    ev.dequeue(curr, 0, true);
    expect(ev.vlagOf(curr)).toBe(-6 * MS); // max(6 ms, 4 ms), nice 0
  });

  it('preserves lag across sleep: the inflated placement gives back the same lag', () => {
    const ev = new Eevdf();
    const ts = [fakeTask(0), fakeTask(1, 3), fakeTask(2, -2)];
    ts.forEach((t) => ev.enqueue(t, 0, NEW));
    const curr = ev.pickNext()!;
    ev.account(curr, 2 * MS);
    const sleeper = ts.find((t) => t !== curr)!;
    ev.dequeue(sleeper, 0, true);
    const saved = ev.vlagOf(sleeper)!;
    expect(saved).toBeGreaterThan(0); // it was waiting, so it was owed service
    ev.enqueue(sleeper, 0, WAKE);
    const lagAfter = ev.view().tasks.find((t) => t.id === sleeper.spec.id)!.lag;
    expect(Math.abs(lagAfter - saved)).toBeLessThanOrEqual(1);
  });

  it('renews the deadline once vruntime reaches it, and asks to reschedule only if others wait', () => {
    const ev = new Eevdf();
    const a = fakeTask(0);
    ev.enqueue(a, 0, NEW);
    ev.pickNext();
    ev.account(a, SLICE - 1);
    expect(ev.view().tasks[0]!.deadline).toBe(SLICE);
    ev.account(a, 1);
    expect(ev.view().tasks[0]!.deadline).toBe(2 * SLICE);
    expect(ev.tick()).toBe(false); // alone: no reschedule
    ev.enqueue(fakeTask(1), 0, NEW);
    ev.account(a, SLICE);
    expect(ev.tick()).toBe(true);
    expect(ev.tick()).toBe(false); // consumed
  });
});

describe('EEVDF scheduling', () => {
  it('converges to weighted shares: nice 0 vs nice 5 -> 1024:335', () => {
    const m = computeMetrics(simulate([hog(0, 0), hog(1, 5)], new Eevdf(), { hz: 250, until: 10_000 * MS }));
    for (const t of m.perTask) expect(Math.abs(t.share / t.expectedShare - 1)).toBeLessThan(0.01);
    expect(m.jainIndex).toBeGreaterThan(0.999);
  });

  it('is fair by weight on the nice-spread preset, at HZ 250 and HZ 0', () => {
    const p = PRESETS.find((x) => x.name === 'nice-spread')!;
    for (const hz of [250, 0]) {
      const m = computeMetrics(simulate(expand(p, 1), new Eevdf(), { hz, until: p.duration }));
      for (const t of m.perTask) expect(Math.abs(t.share - t.expectedShare)).toBeLessThan(0.003);
    }
  });

  it('three nice-0 hogs: 3 ms requests run 4 ms at HZ 250 (noticed on the tick), exactly 3 ms at HZ 0', () => {
    const lens = (hz: number) => new Set(runs(simulate([hog(0), hog(1), hog(2)], new Eevdf(), { hz, until: 600 * MS }).trace).slice(0, -1).map((r) => r.end - r.start));
    expect(lens(250)).toEqual(new Set([4 * MS]));
    expect(lens(0)).toEqual(new Set([3 * MS]));
  });

  it('is deterministic for a seed', () => {
    const p = PRESETS.find((x) => x.name === 'mixed')!;
    const go = () => JSON.stringify(simulate(expand(p, 3), new Eevdf(), { hz: 250, until: 1000 * MS }));
    expect(go()).toBe(go());
  });
});

describe('EEVDF invariants at every step (all presets x 3 seeds x HZ 0/250)', () => {
  it('pick matches a linear-scan oracle; tree, lag sum, eligibility and safe integers hold', () => {
    for (const p of PRESETS) {
      for (const seed of [1, 2, 3]) {
        for (const hz of [0, 250]) {
          const ev = new Eevdf();
          const sim = new Simulation(expand(p, seed), ev, { hz, until: 1000 * MS });
          while (sim.step()) {
            ev.tree.checkInvariants();
            const v = ev.view();
            const W = v.tasks.reduce((s, t) => s + niceToWeight(sim.tasks[t.id]!.spec.nice), 0);
            // Sum of w_i * lag_i is zero up to V's floor rounding (lags are conserved).
            const lagSum = v.tasks.reduce((s, t) => s + niceToWeight(sim.tasks[t.id]!.spec.nice) * t.lag, 0);
            if (v.tasks.length) expect(Math.abs(lagSum)).toBeLessThan(W);
            for (const t of v.tasks) {
              expect(t.eligible).toBe(t.lag >= 0); // V is floored, so v <= V <=> eligible
              expect(Number.isSafeInteger(t.vruntime) && Number.isSafeInteger(t.deadline)).toBe(true);
            }
            // Oracle: earliest deadline among eligible queued tasks (curr excluded) ...
            const queued = v.tasks.filter((t) => t.id !== v.curr);
            expect(v.tree?.value.minDeadline ?? Infinity).toBe(Math.min(...queued.map((t) => t.deadline)));
            const eligibleQ = queued.filter((t) => t.eligible);
            const picked = ev.pickEevdf(false);
            if (eligibleQ.length) expect(v.tasks.find((t) => t.id === picked!.spec.id)!.deadline).toBe(Math.min(...eligibleQ.map((t) => t.deadline)));
            else {
              // V's left bias guarantees *some runnable* entity is eligible; if none of the
              // queued ones is, it must be curr, and the walk finds nothing in the tree.
              expect(picked).toBeNull();
              if (queued.length) expect(v.tasks.find((t) => t.id === v.curr)?.eligible).toBe(true);
            }
            // ... and with curr as a candidate: curr if it is eligible and running to parity.
            const currT = v.tasks.find((t) => t.id === v.curr);
            const withCurr = ev.pickEevdf(true);
            if (currT?.eligible && v.parity) expect(withCurr!.spec.id).toBe(v.curr);
            else {
              const cands = [...eligibleQ, ...(currT?.eligible ? [currT] : [])];
              if (cands.length) expect(v.tasks.find((t) => t.id === withCurr!.spec.id)!.deadline).toBe(Math.min(...cands.map((t) => t.deadline)));
            }
          }
        }
      }
    }
  }, 60_000);

  // EEVDF's steady-state bound is -r_max < lag < max(r_max, q) (fair.c:704-706, from the
  // paper). Here a request is one base slice and a slice overruns by up to one tick before
  // the tick notices, so |virtual lag| <= calc_delta_fair(slice + tick) per task.
  it('keeps virtual lag within one request plus one tick for CPU-bound sets', () => {
    for (const name of ['cpu-bound', 'nice-spread']) {
      const p = PRESETS.find((x) => x.name === name)!;
      const ev = new Eevdf();
      const sim = new Simulation(expand(p, 1), ev, { hz: 250, until: 2000 * MS });
      let worst = 0;
      while (sim.step()) {
        for (const t of ev.view().tasks) {
          const bound = calcDeltaFair(SLICE + EEVDF_DEFAULTS.tickNsec, sim.tasks[t.id]!.spec.nice);
          worst = Math.max(worst, Math.abs(t.lag) / bound);
        }
      }
      expect(worst).toBeLessThanOrEqual(1);
    }
  });
});

describe('wakeup preemption', () => {
  // P and Q are new nice-0 tasks (v = 0, deadline 3 ms); P runs. W is a heavy (nice -10) new
  // task: v = V = 0 and a short virtual request, so its deadline (~0.32 ms) is the earliest.
  const setup = () => {
    const ev = new Eevdf();
    ev.enqueue(fakeTask(0), 0, NEW);
    ev.enqueue(fakeTask(1), 0, NEW);
    const p = ev.pickNext()!;
    const w = fakeTask(2, -10);
    return { ev, p, w };
  };

  it('RUN_TO_PARITY: an earlier-deadline wakee does not preempt an eligible curr mid-slice', () => {
    const { ev, p, w } = setup();
    ev.enqueue(w, 0, NEW);
    expect(ev.view()).toMatchObject({ parity: true });
    expect(ev.checkPreemptWakeup(p, w)).toBe(false);
  });

  it('preempts once curr has run ahead of V (ineligible), even before its deadline', () => {
    const { ev, p, w } = setup();
    ev.enqueue(w, 0, NEW);
    ev.account(p, 100_000); // 0.1 ms: v = 0.1 ms > V, deadline (3 ms) not reached
    expect(ev.view().tasks.find((t) => t.id === p.spec.id)!.eligible).toBe(false);
    expect(ev.checkPreemptWakeup(p, w)).toBe(true);
  });

  it('does not preempt when the wakee would not be picked', () => {
    const { ev, p } = setup();
    ev.account(p, 100_000);
    const late = fakeTask(3, 10); // light: long virtual request, late deadline
    ev.enqueue(late, 0, NEW);
    expect(ev.checkPreemptWakeup(p, late)).toBe(false);
  });

  it('preempts at once when a reschedule is already pending', () => {
    const { ev, p, w } = setup();
    ev.account(p, SLICE); // deadline reached with another task waiting
    ev.enqueue(w, 0, NEW);
    expect(ev.checkPreemptWakeup(p, w)).toBe(true);
  });

  it('gives the interactive task a lower p95 wakeup latency than RR (direction only)', () => {
    const p = PRESETS.find((x) => x.name === 'interactive-vs-batch')!;
    const p95 = (s: Eevdf | RoundRobin) => computeMetrics(simulate(expand(p, 1), s, { hz: 250, until: p.duration })).perTask[0]!.latency.p95;
    expect(p95(new Eevdf())).toBeLessThan(p95(new RoundRobin()));
  });
});
