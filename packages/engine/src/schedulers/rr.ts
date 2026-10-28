import type { Ns, Scheduler, SchedulerView, Task } from '../types';
import { MS } from '../workload';

// Linux SCHED_RR default: RR_TIMESLICE = (100 * HZ / 1000) jiffies = 100 ms
// (include/linux/sched/rt.h:57 @ v6.6). Used here only as the baseline's default quantum.
export const RR_TIMESLICE: Ns = 100 * MS;

// Textbook Round Robin baseline: FIFO queue, fixed quantum, preempted and woken
// tasks go to the tail, no wakeup preemption.
export class RoundRobin implements Scheduler {
  readonly name = 'RR';
  private queue: Task[] = [];

  constructor(private readonly quantum: Ns = RR_TIMESLICE) {}

  enqueue(t: Task): void {
    this.queue.push(t);
  }

  dequeue(t: Task): void {
    const i = this.queue.indexOf(t);
    if (i >= 0) this.queue.splice(i, 1);
  }

  pickNext(): Task | null {
    return this.queue.shift() ?? null;
  }

  putPrev(t: Task): void {
    this.queue.push(t);
  }

  account(): void {}

  sliceEnd(_curr: Task, now: Ns): Ns {
    return now + this.quantum;
  }

  checkPreemptWakeup(): boolean {
    return false;
  }

  view(): SchedulerView {
    return { runqueue: this.queue.map((t) => t.spec.id) };
  }
}
