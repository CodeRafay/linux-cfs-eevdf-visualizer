// The kernel's fixed-point "delta * weight / load" (docs/SCHEDULERS.md §1.2).
// Ported from kernel/sched/fair.c @ v6.5 so results round exactly like the kernel.
// delta * fact can exceed 2^53, so the arithmetic is done in BigInt.
import type { Ns } from './types';
import { NICE_0_WEIGHT, SCHED_PRIO_TO_WMULT } from './weights';

export const WMULT_CONST = 0xffffffff; // ~0U, fair.c:291
const WMULT_SHIFT = 32;

// Position of the highest set bit, 1-based (fls()).
const fls = (x: bigint): number => x.toString(2).length;

// __calc_delta (fair.c:323): (delta * weight * invWeight) >> 32, shifting fact down
// whenever it would not fit in 32 bits. weight is already scale_load_down()'ed.
export function calcDelta(delta: Ns, weight: number, invWeight: number): Ns {
  let fact = BigInt(weight);
  let shift = WMULT_SHIFT;
  for (let step = 0; step < 2; step++) {
    const hi = fact >> 32n;
    if (hi) {
      const fs = fls(hi);
      shift -= fs;
      fact >>= BigInt(fs);
    }
    if (step === 0) fact *= BigInt(invWeight); // mul_u32_u32(fact, lw->inv_weight)
  }
  return Number((BigInt(delta) * fact) >> BigInt(shift));
}

// __update_inv_weight (fair.c:294) for a run-queue load: WMULT_CONST / W.
export function invWeight(load: number): number {
  if (load >= WMULT_CONST) return 1;
  if (load === 0) return WMULT_CONST;
  return Math.floor(WMULT_CONST / load);
}

// calc_delta_fair (fair.c:709): real time -> virtual time for a task, delta * 1024 / w.
// A task's inverse weight comes from sched_prio_to_wmult, not from WMULT_CONST / w.
export function calcDeltaFair(delta: Ns, nice: number): Ns {
  if (nice === 0) return delta;
  return calcDelta(delta, NICE_0_WEIGHT, SCHED_PRIO_TO_WMULT[nice + 20]!);
}

// get_update_sysctl_factor (fair.c:253), SCHED_TUNABLESCALING_LOG: 1 + ilog2(min(cpus, 8)).
export function sysctlFactor(ncpus: number): number {
  return 1 + Math.floor(Math.log2(Math.min(ncpus, 8)));
}
