// Seeded PRNG. Used only when a WorkloadSpec is expanded into concrete bursts;
// the simulation itself never draws random numbers, so a seed fixes the whole trace.

export type Rng = () => number;

// mulberry32, transcribed from the reference in
// https://github.com/bryc/code/blob/master/jshash/PRNGs.md (section "Mulberry32").
// Returns floats in [0, 1) built from 32 random bits.
export function mulberry32(seed: number): Rng {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Uniform integer in [lo, hi] (both inclusive).
export function randInt(rng: Rng, lo: number, hi: number): number {
  return lo + Math.floor(rng() * (hi - lo + 1));
}
