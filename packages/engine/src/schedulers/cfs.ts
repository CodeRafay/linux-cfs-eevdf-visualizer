// CFS, modelled on kernel/sched/fair.c @ v6.5 (docs/SCHEDULERS.md §2). Line numbers are v6.5.
import { calcDelta, calcDeltaFair, invWeight, sysctlFactor } from '../calcDelta';
import { RBTree, type RBNode } from '../rbtree';
import type { Ns, Scheduler, SchedulerView, Task } from '../types';
import { MS } from '../workload';

export interface CfsConfig {
  latency: Ns; // sysctl_sched_latency
  minGranularity: Ns; // sysctl_sched_min_granularity
  wakeupGranularity: Ns; // sysctl_sched_wakeup_granularity
  nrLatency: number; // sched_nr_latency
  capIdealRuntime: boolean; // check_preempt_tick caps ideal at latency: v6.5 yes, 5.15 no (§2.3)
}

// Base values (fair.c:72, 93, 124, 107) scaled for an 8-vCPU machine, matching the
// WSL 5.15 validation kernel (factor 4: 24 / 3 / 4 ms, docs/SCHEDULERS.md §1.3).
const FACTOR = sysctlFactor(8);
export const CFS_DEFAULTS: CfsConfig = {
  latency: 6 * MS * FACTOR,
  minGranularity: 750_000 * FACTOR,
  wakeupGranularity: 1 * MS * FACTOR,
  nrLatency: 8,
  capIdealRuntime: true,
};

interface Entity {
  task: Task;
  vruntime: Ns;
  sumExec: Ns; // sum_exec_runtime
  prevSumExec: Ns; // sum_exec_runtime when last picked (set_next_entity)
  onRq: boolean; // runnable, including while running
  node: RBNode<Entity> | null; // in the tree only while runnable and not running
}

export interface CfsView extends SchedulerView {
  minVruntime: Ns;
  curr: number | null;
  vruntime: Record<number, Ns>;
}

export class Cfs implements Scheduler {
  readonly name = 'CFS';
  // Keyed by vruntime; equal keys keep FIFO order like rb_add_cached (fair.c:598, 645).
  readonly tree = new RBTree<Entity>((a, b) => a.vruntime < b.vruntime);
  // The kernel starts at -(1 << 20) to exercise u64 wraparound (init_cfs_rq); we have none.
  minVruntime: Ns = 0;
  private readonly ents = new Map<Task, Entity>();
  private curr: Entity | null = null;
  private nrRunning = 0; // includes curr
  private load = 0; // sum of runnable weights, includes curr

  constructor(readonly cfg: CfsConfig = CFS_DEFAULTS) {}

  enqueue(t: Task, _now: Ns, { wakeup, initial }: { wakeup: boolean; initial: boolean }): void {
    let se = this.ents.get(t);
    if (!se) {
      // task_fork_fair (12165) starts from the parent's vruntime. Parents are not modelled,
      // so start at min_vruntime; place_entity then adds the START_DEBIT vslice.
      se = { task: t, vruntime: this.minVruntime, sumExec: 0, prevSumExec: 0, onRq: false, node: null };
      this.ents.set(t, se);
    }
    if (initial) this.placeEntity(se, true); // before the load is added: se is not on_rq yet
    this.nrRunning++;
    this.load += t.weight;
    se.onRq = true;
    if (wakeup) this.placeEntity(se, false); // enqueue_entity (4861) places after account_entity_enqueue
    se.node = this.tree.insert(se);
  }

  dequeue(t: Task, _now: Ns, sleep: boolean): void {
    const se = this.ents.get(t)!;
    if (se.node) this.tree.remove(se.node);
    se.node = null;
    se.onRq = false;
    this.nrRunning--;
    this.load -= t.weight;
    if (this.curr === se) this.curr = null;
    this.updateMinVruntime(); // vruntime stays absolute across sleep (DEQUEUE_SLEEP)
    if (!sleep) this.ents.delete(t);
  }

  // pick_next_entity (5084) + set_next_entity (5036): take the leftmost task out of the tree.
  pickNext(): Task | null {
    const left = this.tree.min();
    if (!left) return null;
    const se = left.value;
    this.tree.remove(left);
    se.node = null;
    se.prevSumExec = se.sumExec;
    this.curr = se;
    return se.task;
  }

  // put_prev_entity (5134): the preempted task goes back into the tree.
  putPrev(t: Task): void {
    const se = this.ents.get(t)!;
    se.node = this.tree.insert(se);
    this.curr = null;
  }

  // update_curr (897).
  account(t: Task, ran: Ns): void {
    const se = this.ents.get(t)!;
    se.sumExec += ran;
    se.vruntime += calcDeltaFair(ran, t.spec.nice);
    this.updateMinVruntime();
  }

  // entity_tick (5189) -> check_preempt_tick (4993).
  tick(t: Task): boolean {
    if (this.nrRunning <= 1) return false;
    const se = this.ents.get(t)!;
    const ideal = this.idealRuntime(se);
    const ran = se.sumExec - se.prevSumExec;
    if (ran > ideal) return true;
    if (ran < this.cfg.minGranularity) return false;
    const left = this.tree.min();
    if (!left) return false;
    const delta = se.vruntime - left.value.vruntime;
    return delta > ideal; // the kernel compares a vruntime gap with a wall-clock slice
  }

  // Only used with HZ = 0 (no ticks): preempt exactly when the ideal slice is used up.
  // The slice is fixed at dispatch time; with ticks it is re-evaluated on every tick.
  sliceEnd(t: Task, now: Ns): Ns {
    return now + this.idealRuntime(this.ents.get(t)!);
  }

  checkPreemptWakeup(): boolean {
    return false;
  }

  // sched_slice (741): this task's weighted part of the period, at least min_granularity.
  sliceOf(t: Task): Ns {
    const se = this.ents.get(t);
    const onRq = se?.onRq ?? false;
    const nr = this.nrRunning + (onRq ? 0 : 1);
    const load = this.load + (onRq ? 0 : t.weight);
    // __sched_period (725)
    const period = nr > this.cfg.nrLatency ? nr * this.cfg.minGranularity : this.cfg.latency;
    return Math.max(calcDelta(period, t.weight, invWeight(load)), this.cfg.minGranularity);
  }

  vruntimeOf(t: Task): Ns | undefined {
    return this.ents.get(t)?.vruntime;
  }

  view(): CfsView {
    const vruntime: Record<number, Ns> = {};
    for (const se of this.ents.values()) vruntime[se.task.spec.id] = se.vruntime;
    return {
      runqueue: [...this.tree].map((se) => se.task.spec.id),
      minVruntime: this.minVruntime,
      curr: this.curr ? this.curr.task.spec.id : null,
      vruntime,
    };
  }

  private idealRuntime(se: Entity): Ns {
    const slice = this.sliceOf(se.task);
    return this.cfg.capIdealRuntime ? Math.min(slice, this.cfg.latency) : slice;
  }

  // place_entity (4732).
  private placeEntity(se: Entity, initial: boolean): void {
    let vruntime = this.minVruntime;
    if (initial) vruntime += calcDeltaFair(this.sliceOf(se.task), se.task.spec.nice); // START_DEBIT: + sched_vslice
    else vruntime -= Math.floor(this.cfg.latency / 2); // GENTLE_FAIR_SLEEPERS (thresh >>= 1): at most half a latency of credit
    se.vruntime = Math.max(se.vruntime, vruntime);
  }

  // update_min_vruntime (607): min of curr and leftmost, never moving backwards.
  private updateMinVruntime(): void {
    let v = this.minVruntime;
    const curr = this.curr?.onRq ? this.curr : null;
    if (curr) v = curr.vruntime;
    const left = this.tree.min();
    if (left) v = curr ? Math.min(v, left.value.vruntime) : left.value.vruntime;
    this.minVruntime = Math.max(this.minVruntime, v);
  }
}
