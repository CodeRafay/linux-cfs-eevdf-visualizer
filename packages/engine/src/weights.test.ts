import { describe, expect, it } from 'vitest';
import { NICE_0_WEIGHT, SCHED_PRIO_TO_WEIGHT, niceToWeight } from './weights';

describe('niceToWeight', () => {
  it('matches the kernel table at known points', () => {
    expect(SCHED_PRIO_TO_WEIGHT).toHaveLength(40);
    expect(niceToWeight(-20)).toBe(88761);
    expect(niceToWeight(0)).toBe(NICE_0_WEIGHT);
    expect(niceToWeight(5)).toBe(335);
    expect(niceToWeight(19)).toBe(15);
  });

  it('decreases strictly with nice, about 1.25x per step', () => {
    for (let n = -20; n < 19; n++) {
      const ratio = niceToWeight(n) / niceToWeight(n + 1);
      expect(ratio).toBeGreaterThanOrEqual(1.2); // nice 18 -> 19 is 18/15 = 1.2 exactly
      expect(ratio).toBeLessThan(1.3);
    }
  });

  it('rejects out-of-range and fractional nice', () => {
    expect(() => niceToWeight(-21)).toThrow(RangeError);
    expect(() => niceToWeight(20)).toThrow(RangeError);
    expect(() => niceToWeight(0.5)).toThrow(RangeError);
  });
});
