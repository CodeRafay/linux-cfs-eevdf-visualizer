import { describe, expect, it } from 'vitest';
import { mulberry32, randInt } from './prng';

describe('mulberry32', () => {
  it('gives the same sequence for the same seed', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 1000; i++) expect(a()).toBe(b());
  });

  it('gives different sequences for different seeds', () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    const same = Array.from({ length: 10 }, () => a() === b()).filter(Boolean).length;
    expect(same).toBeLessThan(10);
  });

  it('stays in [0, 1) with mean close to 0.5', () => {
    const r = mulberry32(7);
    let sum = 0;
    let outOfRange = 0;
    const n = 100_000;
    for (let i = 0; i < n; i++) {
      const x = r();
      if (x < 0 || x >= 1) outOfRange++;
      sum += x;
    }
    expect(outOfRange).toBe(0);
    expect(Math.abs(sum / n - 0.5)).toBeLessThan(0.01);
  });
});

describe('randInt', () => {
  it('hits both inclusive bounds and nothing outside', () => {
    const r = mulberry32(3);
    const seen = new Set<number>();
    for (let i = 0; i < 1000; i++) seen.add(randInt(r, 2, 5));
    expect([...seen].sort()).toEqual([2, 3, 4, 5]);
  });
});
