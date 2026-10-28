// Metrics computed from a finished run. Pure function of the trace; definitions are
// in docs/SCHEDULERS.md §5.
import type { SimResult } from './sim';
import type { Ns } from './types';
import { niceToWeight } from './weights';

export interface Dist {
  n: number;
  mean: number;
  median: number;
  p95: number;
  p99: number;
}

export interface TaskMetrics {
  id: number;
  cpuNs: Ns;
  share: number; // cpu_i / sum of cpu
  expectedShare: number; // weighted-fair share over the time the task was runnable
  waitNs: Ns; // runnable but not running
  latency: Dist; // ready (arrive/wake) -> first run after it
  maxStarvationNs: Ns; // longest single runnable-but-not-running interval
  turnaroundNs: Ns | null; // exit - arrival, null if it did not finish
}

export interface Metrics {
  perTask: TaskMetrics[];
  jainIndex: number; // over share / expectedShare
  throughput: number; // finished tasks per simulated second
  contextSwitches: number; // changes of the CPU occupant, idle counted as an occupant
  busyNs: Ns;
  makespan: Ns;
}

// Nearest-rank percentile: the smallest value with at least p% of samples <= it.
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

export function dist(xs: number[]): Dist {
  const s = [...xs].sort((a, b) => a - b);
  const mean = s.length ? s.reduce((a, b) => a + b, 0) / s.length : NaN;
  return { n: s.length, mean, median: percentile(s, 50), p95: percentile(s, 95), p99: percentile(s, 99) };
}

// Jain's fairness index: (sum x)^2 / (n * sum x^2). 1 = perfectly fair, 1/n = one task gets everything.
export function jain(xs: number[]): number {
  if (xs.length === 0) return NaN;
  const sum = xs.reduce((a, b) => a + b, 0);
  const sq = xs.reduce((a, b) => a + b * b, 0);
  return sq === 0 ? NaN : (sum * sum) / (xs.length * sq);
}

// Per-task timeline points. At equal times: a run ends, then the task blocks/exits,
// then becomes ready, then starts running (the order the simulation produces them).
type Point = { time: Ns; kind: 'runEnd' | 'off' | 'ready' | 'runStart' };
const ORDER = { runEnd: 0, off: 1, ready: 2, runStart: 3 } as const;

export function computeMetrics({ tasks, trace, end }: SimResult): Metrics {
  const points = new Map<number, Point[]>(tasks.map((t) => [t.id, []]));
  const cpu = new Map<number, Ns>(tasks.map((t) => [t.id, 0]));
  const exitAt = new Map<number, Ns>();
  const runs: { taskId: number; start: Ns; end: Ns }[] = [];
  // Changes of total runnable weight, for the expected share.
  const weightSteps: { time: Ns; id: number; on: boolean }[] = [];

  for (const e of trace) {
    if (e.type === 'run') {
      runs.push(e);
      cpu.set(e.taskId, cpu.get(e.taskId)! + e.end - e.start);
      points.get(e.taskId)!.push({ time: e.start, kind: 'runStart' }, { time: e.end, kind: 'runEnd' });
    } else if (e.type === 'ready') {
      points.get(e.taskId)!.push({ time: e.time, kind: 'ready' });
      weightSteps.push({ time: e.time, id: e.taskId, on: true });
    } else if (e.type === 'block' || e.type === 'exit') {
      points.get(e.taskId)!.push({ time: e.time, kind: 'off' });
      weightSteps.push({ time: e.time, id: e.taskId, on: false });
      if (e.type === 'exit') exitAt.set(e.taskId, e.time);
    }
  }

  // Expected share: integrate w_i / W(t) over time while the runnable set is non-empty.
  const weightOf = new Map(tasks.map((t) => [t.id, niceToWeight(t.nice)]));
  const runnable = new Set<number>();
  const fairNs = new Map<number, number>(tasks.map((t) => [t.id, 0]));
  let busyByRunnable = 0;
  let prev = 0;
  const integrate = (to: Ns) => {
    const dt = to - prev;
    if (dt > 0 && runnable.size) {
      let W = 0;
      for (const id of runnable) W += weightOf.get(id)!;
      for (const id of runnable) fairNs.set(id, fairNs.get(id)! + (dt * weightOf.get(id)!) / W);
      busyByRunnable += dt;
    }
    prev = to;
  };
  for (const s of weightSteps) {
    integrate(s.time);
    if (s.on) runnable.add(s.id);
    else runnable.delete(s.id);
  }
  integrate(end);

  const busyNs = runs.reduce((a, r) => a + r.end - r.start, 0);
  const perTask: TaskMetrics[] = tasks.map((t) => {
    const pts = points.get(t.id)!.sort((a, b) => a.time - b.time || ORDER[a.kind] - ORDER[b.kind]);
    const latencies: Ns[] = [];
    let waitNs = 0;
    let maxStarvationNs = 0;
    let waitingSince: Ns | null = null; // runnable and not running since
    let readyAt: Ns | null = null; // pending latency sample
    const closeWait = (to: Ns) => {
      if (waitingSince === null) return;
      waitNs += to - waitingSince;
      maxStarvationNs = Math.max(maxStarvationNs, to - waitingSince);
      waitingSince = null;
    };
    for (const p of pts) {
      if (p.kind === 'ready') waitingSince = readyAt = p.time;
      else if (p.kind === 'runStart') {
        closeWait(p.time);
        if (readyAt !== null) latencies.push(p.time - readyAt);
        readyAt = null;
      } else if (p.kind === 'runEnd') waitingSince = p.time;
      else {
        waitingSince = null;
        readyAt = null;
      }
    }
    closeWait(end); // still waiting when the run stopped; a pending latency is censored and dropped
    const c = cpu.get(t.id)!;
    const exit = exitAt.get(t.id);
    return {
      id: t.id,
      cpuNs: c,
      share: busyNs ? c / busyNs : 0,
      expectedShare: busyByRunnable ? fairNs.get(t.id)! / busyByRunnable : 0,
      waitNs,
      latency: dist(latencies),
      maxStarvationNs,
      turnaroundNs: exit === undefined ? null : exit - t.arrival,
    };
  });

  // CPU occupant sequence over [0, end), idle included; count the changes.
  const occ: (number | 'idle')[] = [];
  let cursor = 0;
  for (const r of runs) {
    if (r.start > cursor) occ.push('idle');
    occ.push(r.taskId);
    cursor = r.end;
  }
  if (cursor < end) occ.push('idle');
  const contextSwitches = occ.filter((o, i) => i > 0 && o !== occ[i - 1]).length;

  return {
    perTask,
    jainIndex: jain(perTask.filter((m) => m.expectedShare > 0).map((m) => m.share / m.expectedShare)),
    throughput: end ? exitAt.size / (end / 1e9) : 0,
    contextSwitches,
    busyNs,
    makespan: end,
  };
}
