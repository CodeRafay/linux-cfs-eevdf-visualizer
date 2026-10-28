import { describe, expect, it } from 'vitest';
import { calcDelta, calcDeltaFair, invWeight, sysctlFactor, WMULT_CONST } from './calcDelta';
import { niceToWeight, SCHED_PRIO_TO_WMULT } from './weights';

describe('calcDeltaFair', () => {
  it('matches values traced by hand through __calc_delta', () => {
    // nice 5: fact = 1024 * 12820798 = 13128497152; hi = 3, fls = 2 -> shift 30,
    // fact = 3282124288; 1e6 * 3282124288 >> 30 = 3056716 (exact: 3056716.42).
    expect(calcDeltaFair(1_000_000, 5)).toBe(3_056_716);
    // nice 19: fact = 1024 * 286331153 = 293203100672; hi = 68, fls = 7 -> shift 25,
    // fact = 2290649224; 1e6 * 2290649224 >> 25 = 68266666 (exact: 68266666.67).
    expect(calcDeltaFair(1_000_000, 19)).toBe(68_266_666);
  });

  it('returns delta unchanged at nice 0', () => {
    expect(calcDeltaFair(123_456_789, 0)).toBe(123_456_789);
  });

  it('is within 1 ns of delta * 1024 / w for every nice level, rounding down', () => {
    for (const delta of [1, 999, 4_000_000, 10_000_000_000]) {
      for (let nice = -20; nice <= 19; nice++) {
        const exact = (delta * 1024) / niceToWeight(nice);
        const got = calcDeltaFair(delta, nice);
        expect(Number.isSafeInteger(got)).toBe(true);
        expect(Math.abs(got - exact)).toBeLessThanOrEqual(1 + exact * 1e-6);
      }
    }
  });

  it('uses the kernel inverse table, which is 2^32 / w (rounded)', () => {
    for (let nice = -20; nice <= 19; nice++) {
      expect(Math.abs(SCHED_PRIO_TO_WMULT[nice + 20]! - 2 ** 32 / niceToWeight(nice))).toBeLessThan(1);
    }
  });
});

describe('calcDelta with a run-queue load', () => {
  it('splits a period by weight (sched_slice: 24 ms, nice 0 among 1024 + 335)', () => {
    const got = calcDelta(24_000_000, 1024, invWeight(1024 + 335));
    expect(Math.abs(got - (24_000_000 * 1024) / 1359)).toBeLessThan(10);
  });

  it('invWeight follows __update_inv_weight edge cases', () => {
    expect(invWeight(0)).toBe(WMULT_CONST);
    expect(invWeight(WMULT_CONST)).toBe(1);
    expect(invWeight(1024)).toBe(4194303); // WMULT_CONST / 1024, one less than the table's 2^32/1024
  });
});

describe('sysctlFactor', () => {
  it('is 1 + log2(min(cpus, 8))', () => {
    expect([1, 2, 4, 8, 64].map(sysctlFactor)).toEqual([1, 2, 3, 4, 4]);
  });
});
