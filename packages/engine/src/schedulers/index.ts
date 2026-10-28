import type { Scheduler } from '../types';
import { RoundRobin } from './rr';

// Adding a scheduler: implement Scheduler in one file, then add one line here.
export const SCHEDULERS: Record<string, () => Scheduler> = {
  rr: () => new RoundRobin(),
};

export { RoundRobin, RR_TIMESLICE } from './rr';
