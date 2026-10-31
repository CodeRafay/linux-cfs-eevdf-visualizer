// Runs a simulation once and keeps the scheduler's view after every event, so the UI can
// scrub backwards and forwards by array lookup instead of re-running.
import { SCHEDULERS, Simulation, computeMetrics, type Metrics, type Ns, type SchedulerView, type SimResult, type TaskSpec } from '@linux-cfs-eevdf-visualizer/engine';

export interface Step {
  time: Ns;
  curr: number | null; // running task id after this step
  traceEnd: number; // result.trace.length after this step: the step's entries start at the previous step's traceEnd
  view: SchedulerView;
}

export interface Run {
  key: string; // SCHEDULERS key
  name: string;
  result: SimResult;
  metrics: Metrics;
  steps: Step[];
  truncated: boolean; // snapshots stop at the last step; trace and metrics still cover the whole run
}

// shortcut: snapshots cap at 300k steps per run to bound memory; raise or move to a worker if real workloads hit it.
export const STEP_CAP = 300_000;

export function record(tasks: TaskSpec[], key: string, hz: number, until: Ns, cap = STEP_CAP): Run {
  const scheduler = SCHEDULERS[key]!();
  const sim = new Simulation(tasks, scheduler, { hz, until });
  const steps: Step[] = [{ time: 0, curr: null, traceEnd: 0, view: scheduler.view() }];
  let truncated = false;
  while (sim.step()) {
    if (steps.length >= cap) {
      truncated = true;
      sim.run(); // finish the trace without snapshots
      break;
    }
    steps.push({ time: sim.now, curr: sim.current?.spec.id ?? null, traceEnd: sim.trace.length, view: scheduler.view() });
  }
  const result: SimResult = { tasks, trace: sim.trace, end: sim.now };
  return { key, name: scheduler.name, result, metrics: computeMetrics(result), steps, truncated };
}

// Index of the last step at or before t (steps at the same time collapse to the state after all of them).
export function stepIndexAt(run: Run, t: Ns): number {
  let lo = 0;
  let hi = run.steps.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (run.steps[mid]!.time <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export const snapshotAt = (run: Run, t: Ns): Step => run.steps[stepIndexAt(run, t)]!;

// Time of the first step after t, or undefined at the end.
export const nextStepTime = (run: Run, t: Ns): Ns | undefined => run.steps[stepIndexAt(run, t) + 1]?.time;

// Time of the last step before t, or 0. Times are integer ns, so "before t" is "at or before t - 1".
export const prevStepTime = (run: Run, t: Ns): Ns => run.steps[stepIndexAt(run, t - 1)]!.time;
