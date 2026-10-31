import { MS, PRESETS, SCHEDULERS, expand, simulate } from '@linux-cfs-eevdf-visualizer/engine';
import { describe, expect, it } from 'vitest';
import { nextStepTime, prevStepTime, record, snapshotAt, stepIndexAt } from './record';

const UNTIL = 300 * MS;

describe('record', () => {
  it.each(Object.keys(SCHEDULERS))('%s: recorded trace equals simulate() on every preset, step times never decrease', (key) => {
    for (const p of PRESETS) {
      const tasks = expand(p, 1);
      const run = record(tasks, key, 250, UNTIL);
      expect(run.result).toEqual(simulate(tasks, SCHEDULERS[key]!(), { hz: 250, until: UNTIL }));
      expect(run.truncated).toBe(false);
      expect(run.steps[0]!.time).toBe(0);
      for (let i = 1; i < run.steps.length; i++) {
        expect(run.steps[i]!.time).toBeGreaterThanOrEqual(run.steps[i - 1]!.time);
        expect(run.steps[i]!.traceEnd).toBeGreaterThanOrEqual(run.steps[i - 1]!.traceEnd);
      }
      expect(run.steps.at(-1)!.traceEnd).toBeLessThanOrEqual(run.result.trace.length);
    }
  });

  it('stops snapshots at the cap but still finishes the trace', () => {
    const tasks = expand(PRESETS[0]!, 1);
    const run = record(tasks, 'cfs', 250, UNTIL, 10);
    expect(run.truncated).toBe(true);
    expect(run.steps).toHaveLength(10);
    expect(run.result).toEqual(simulate(tasks, SCHEDULERS.cfs!(), { hz: 250, until: UNTIL }));
  });

  it('looks up snapshots by time at the boundaries', () => {
    // Two hogs, RR 100 ms quantum at HZ 0: steps at 0 (arrive, arrive), 100 ms, 200 ms, ...
    const run = record(expand(PRESETS[0]!, 1).slice(0, 2), 'rr', 0, 350 * MS);
    const times = [...new Set(run.steps.map((s) => s.time))];
    expect(times.slice(0, 4)).toEqual([0, 100 * MS, 200 * MS, 300 * MS]);
    // At t, the state after every step at t.
    const last0 = run.steps.findLastIndex((s) => s.time === 0);
    expect(stepIndexAt(run, 0)).toBe(last0);
    expect(stepIndexAt(run, 100 * MS - 1)).toBe(last0);
    expect(snapshotAt(run, 0).curr).toBe(0);
    expect(snapshotAt(run, 100 * MS).curr).toBe(1);
    expect(stepIndexAt(run, 1e15)).toBe(run.steps.length - 1);
    expect(nextStepTime(run, 0)).toBe(100 * MS);
    expect(nextStepTime(run, 1e15)).toBeUndefined();
    expect(prevStepTime(run, 200 * MS)).toBe(100 * MS);
    expect(prevStepTime(run, 150 * MS)).toBe(100 * MS);
    expect(prevStepTime(run, 0)).toBe(0);
  });
});
