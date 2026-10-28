import { EventQueue } from './eventQueue';
import type { DecisionReason, Ns, Scheduler, Task, TaskSpec, TraceEntry } from './types';
import { niceToWeight } from './weights';

export interface SimOptions {
  // Timer tick rate. 0 = preempt at the exact slice end (idealised). >0 = slice expiry is
  // only noticed on a tick, as in kernels with HRTICK off (docs/SCHEDULERS.md §1.4).
  hz: number;
  until: Ns; // the simulated window is [0, until)
}

export interface SimResult {
  tasks: TaskSpec[];
  trace: TraceEntry[];
  end: Ns; // until, or the time of the last event if everything finished earlier
}

// TICK_NSEC = (NSEC_PER_SEC + HZ/2) / HZ (include/vdso/jiffies.h:9 @ v6.6), integer division.
export const tickNsec = (hz: number): Ns => Math.floor((1_000_000_000 + Math.floor(hz / 2)) / hz);

// burstEnd/sliceEnd carry the dispatch they belong to; a stale one (the task was
// switched out in the meantime) is ignored instead of being deleted from the heap.
type Ev =
  | { kind: 'arrive' | 'wake'; task: Task }
  | { kind: 'burstEnd' | 'sliceEnd'; dispatch: number }
  | { kind: 'tick' };

export class Simulation {
  readonly tasks: Task[];
  readonly trace: TraceEntry[] = [];
  now: Ns = 0;
  done = false;

  private readonly q = new EventQueue<Ev>();
  private readonly tick: Ns;
  private curr: Task | null = null;
  private dispatch = 0;
  private runStart: Ns = 0;
  private lastAccount: Ns = 0;
  private sliceEndAt: Ns = Infinity;
  private tickPending = false;

  constructor(
    private readonly specs: TaskSpec[],
    readonly scheduler: Scheduler,
    private readonly opts: SimOptions,
  ) {
    this.tick = opts.hz > 0 ? tickNsec(opts.hz) : 0;
    this.tasks = specs.map((spec) => ({
      spec,
      weight: niceToWeight(spec.nice),
      state: 'new',
      burstIdx: 0,
      burstLeft: spec.bursts[0]?.cpu ?? 0,
    }));
    for (const task of this.tasks) this.q.push(task.spec.arrival, { kind: 'arrive', task });
  }

  get current(): Task | null {
    return this.curr;
  }

  // Handle one event. Returns false once the run is over.
  step(): boolean {
    if (this.done) return false;
    const t = this.q.peekTime();
    if (t === undefined || t >= this.opts.until) {
      this.finish(t === undefined ? this.now : this.opts.until);
      return false;
    }
    const { item: ev } = this.q.pop()!;
    this.now = t;
    switch (ev.kind) {
      case 'arrive':
      case 'wake':
        this.onReady(ev.task, ev.kind);
        break;
      case 'burstEnd':
        if (ev.dispatch === this.dispatch && this.curr) this.onBurstEnd();
        break;
      case 'sliceEnd':
        if (ev.dispatch === this.dispatch && this.curr) this.preempt('slice');
        break;
      case 'tick':
        this.onTick();
        break;
    }
    return true;
  }

  run(): SimResult {
    while (this.step());
    return { tasks: this.specs, trace: this.trace, end: this.now };
  }

  private onReady(t: Task, cause: 'arrive' | 'wake'): void {
    t.state = 'runnable';
    this.trace.push({ type: 'ready', time: this.now, taskId: t.spec.id, cause });
    this.charge(); // the kernel runs update_curr in enqueue_entity / task_fork_fair, before placing t
    this.scheduler.enqueue(t, this.now, { wakeup: cause === 'wake', initial: cause === 'arrive' });
    if (!this.curr) return this.schedule('wake');
    if (this.scheduler.checkPreemptWakeup(this.curr, t, this.now)) this.preempt('wake');
  }

  private onBurstEnd(): void {
    this.charge();
    this.closeRun();
    const t = this.curr!;
    this.curr = null;
    const burst = t.spec.bursts[t.burstIdx]!;
    t.burstIdx++;
    const nextBurst = t.spec.bursts[t.burstIdx];
    if (!nextBurst) {
      t.state = 'done';
      this.scheduler.dequeue(t, this.now, false);
      this.trace.push({ type: 'exit', time: this.now, taskId: t.spec.id });
      return this.schedule('exit');
    }
    t.state = 'sleeping';
    t.burstLeft = nextBurst.cpu;
    this.scheduler.dequeue(t, this.now, true);
    this.trace.push({ type: 'block', time: this.now, taskId: t.spec.id });
    this.q.push(this.now + burst.io, { kind: 'wake', task: t });
    this.schedule('block');
  }

  private onTick(): void {
    this.tickPending = false;
    if (!this.curr) return; // CPU idle: stop ticking until the next dispatch
    this.charge();
    const resched = this.scheduler.tick ? this.scheduler.tick(this.curr, this.now) : this.now >= this.sliceEndAt;
    if (resched) this.preempt('slice');
    else this.armTick();
  }

  private preempt(reason: DecisionReason): void {
    this.charge();
    this.closeRun();
    const t = this.curr!;
    this.curr = null;
    t.state = 'runnable';
    this.scheduler.putPrev(t, this.now);
    this.schedule(reason);
  }

  private schedule(reason: DecisionReason): void {
    const t = this.scheduler.pickNext(this.now);
    this.trace.push({ type: 'decision', time: this.now, picked: t ? t.spec.id : null, reason });
    if (!t) return;
    this.curr = t;
    t.state = 'running';
    this.runStart = this.lastAccount = this.now;
    this.dispatch++;
    const burstEnd = this.now + t.burstLeft;
    this.q.push(burstEnd, { kind: 'burstEnd', dispatch: this.dispatch });
    this.sliceEndAt = this.scheduler.sliceEnd(t, this.now);
    if (this.tick) this.armTick();
    else if (this.sliceEndAt < burstEnd) this.q.push(this.sliceEndAt, { kind: 'sliceEnd', dispatch: this.dispatch });
  }

  private armTick(): void {
    if (this.tickPending) return;
    this.tickPending = true;
    this.q.push((Math.floor(this.now / this.tick) + 1) * this.tick, { kind: 'tick' });
  }

  // Charge curr for the CPU time since the last charge (update_curr).
  private charge(): void {
    const ran = this.now - this.lastAccount;
    if (ran <= 0 || !this.curr) return;
    this.curr.burstLeft -= ran;
    this.scheduler.account(this.curr, ran, this.now);
    this.lastAccount = this.now;
  }

  private closeRun(): void {
    if (this.now > this.runStart) this.trace.push({ type: 'run', taskId: this.curr!.spec.id, start: this.runStart, end: this.now });
  }

  private finish(end: Ns): void {
    this.now = end;
    if (this.curr) {
      this.charge();
      this.closeRun();
    }
    this.done = true;
  }
}

export function simulate(tasks: TaskSpec[], scheduler: Scheduler, opts: SimOptions): SimResult {
  return new Simulation(tasks, scheduler, opts).run();
}
