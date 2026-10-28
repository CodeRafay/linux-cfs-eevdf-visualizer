import type { Ns, Scheduler, SchedulerView, Task } from '../types';
import { MS } from '../workload';

// MLFQ baseline, following the rules in Arpaci-Dusseau, "Operating Systems: Three Easy
// Pieces", ch. 8 (v1.10), section 8.6:
//   1. higher priority runs;  2. equal priority runs round-robin with that queue's quantum;
//   3. new jobs start at the top;  4. a job that has used its allotment at a level moves
//   down one level, however many times it gave up the CPU;  5. every S, all jobs go to the top.
// Nice values are ignored: it is a baseline, like RR.

export interface MlfqConfig {
  quanta: Ns[]; // per level, top first; the allotment at a level is one quantum
  boostPeriod: Ns; // S
}

// 10/20/40 ms as in OSTEP Figure 8.6; boost every 1 s ("around every 1 second" for Solaris TS).
export const MLFQ_DEFAULTS: MlfqConfig = { quanta: [10 * MS, 20 * MS, 40 * MS], boostPeriod: 1000 * MS };

interface JobState {
  level: number; // 0 = top
  used: Ns; // CPU used at this level (kept across sleeps: Rule 4)
}

export interface MlfqView extends SchedulerView {
  levels: number[][]; // queued task ids per level, top first
}

export class Mlfq implements Scheduler {
  readonly name = 'MLFQ';
  private readonly queues: Task[][];
  private readonly jobs = new Map<Task, JobState>();
  private nextBoost: Ns;

  constructor(readonly cfg: MlfqConfig = MLFQ_DEFAULTS) {
    this.queues = cfg.quanta.map(() => []);
    this.nextBoost = cfg.boostPeriod;
  }

  enqueue(t: Task, now: Ns): void {
    this.boost(now);
    let job = this.jobs.get(t);
    if (!job) {
      job = { level: 0, used: 0 }; // Rule 3
      this.jobs.set(t, job);
    }
    this.queues[job.level]!.push(t);
  }

  dequeue(t: Task, now: Ns, sleep: boolean): void {
    this.boost(now);
    for (const q of this.queues) {
      const i = q.indexOf(t);
      if (i >= 0) q.splice(i, 1);
    }
    if (!sleep) this.jobs.delete(t);
  }

  pickNext(now: Ns): Task | null {
    this.boost(now);
    for (const q of this.queues) if (q.length) return q.shift()!; // Rules 1 and 2
    return null;
  }

  putPrev(t: Task, now: Ns): void {
    this.boost(now);
    this.queues[this.jobs.get(t)!.level]!.push(t);
  }

  account(t: Task, ran: Ns, now: Ns): void {
    const job = this.jobs.get(t)!;
    job.used += ran;
    if (job.used >= this.cfg.quanta[job.level]!) {
      if (job.level < this.queues.length - 1) job.level++; // Rule 4
      job.used = 0;
    }
    this.boost(now);
  }

  // The rest of the allotment at this level.
  sliceEnd(t: Task, now: Ns): Ns {
    const job = this.jobs.get(t)!;
    return now + this.cfg.quanta[job.level]! - job.used;
  }

  checkPreemptWakeup(curr: Task, woken: Task, now: Ns): boolean {
    this.boost(now);
    return this.jobs.get(woken)!.level < this.jobs.get(curr)!.level; // Rule 1
  }

  levelOf(t: Task): number | undefined {
    return this.jobs.get(t)?.level;
  }

  view(): MlfqView {
    const levels = this.queues.map((q) => q.map((t) => t.spec.id));
    return { runqueue: levels.flat(), levels };
  }

  // Rule 5, applied at the first scheduler call at or after each boost time: every job,
  // running, queued or asleep, goes to the top with a fresh allotment; queue order is kept.
  private boost(now: Ns): void {
    if (now < this.nextBoost) return;
    while (this.nextBoost <= now) this.nextBoost += this.cfg.boostPeriod;
    for (const job of this.jobs.values()) {
      job.level = 0;
      job.used = 0;
    }
    const all = this.queues.flat();
    this.queues.forEach((q) => (q.length = 0));
    this.queues[0]!.push(...all);
  }
}
