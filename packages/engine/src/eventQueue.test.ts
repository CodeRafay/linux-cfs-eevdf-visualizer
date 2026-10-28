import { describe, expect, it } from 'vitest';
import { EventQueue } from './eventQueue';
import { mulberry32, randInt } from './prng';

describe('EventQueue', () => {
  it('pops in time order', () => {
    const q = new EventQueue<number>();
    const rng = mulberry32(1);
    const times = Array.from({ length: 500 }, () => randInt(rng, 0, 1000));
    times.forEach((t) => q.push(t, t));
    const out: number[] = [];
    while (q.size) out.push(q.pop()!.time);
    expect(out).toEqual([...times].sort((a, b) => a - b));
  });

  it('breaks ties by insertion order (FIFO)', () => {
    const q = new EventQueue<string>();
    q.push(5, 'a');
    q.push(1, 'x');
    q.push(5, 'b');
    q.push(5, 'c');
    expect(q.peekTime()).toBe(1);
    expect([q.pop(), q.pop(), q.pop(), q.pop()].map((e) => e!.item)).toEqual(['x', 'a', 'b', 'c']);
    expect(q.pop()).toBeUndefined();
    expect(q.peekTime()).toBeUndefined();
  });
});
