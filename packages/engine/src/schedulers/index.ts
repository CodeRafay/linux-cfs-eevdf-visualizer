import type { Scheduler } from '../types';
import { Cfs } from './cfs';
import { Eevdf } from './eevdf';
import { Mlfq } from './mlfq';
import { RoundRobin } from './rr';

// Adding a scheduler: implement Scheduler in one file, then add one line here.
export const SCHEDULERS: Record<string, () => Scheduler> = {
  rr: () => new RoundRobin(),
  cfs: () => new Cfs(),
  eevdf: () => new Eevdf(),
  mlfq: () => new Mlfq(),
};

export { RoundRobin, RR_TIMESLICE } from './rr';
export { Cfs, CFS_DEFAULTS, wakeupPreemptEntity, type CfsConfig, type CfsView } from './cfs';
export { Eevdf, EEVDF_DEFAULTS, floorDiv, type EevdfConfig, type EevdfView } from './eevdf';
export { Mlfq, MLFQ_DEFAULTS, type MlfqConfig, type MlfqView } from './mlfq';
