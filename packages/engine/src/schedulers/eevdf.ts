// EEVDF, modelled on kernel/sched/fair.c @ v6.6 (docs/SCHEDULERS.md §3). Line numbers are v6.6.
import { calcDeltaFair, sysctlFactor } from '../calcDelta';
import { RBTree, type RBNode, type TreeShape } from '../rbtree';
import { tickNsec } from '../sim';
import type { Ns, Scheduler, SchedulerView, Task } from '../types';

export interface EevdfConfig {
  baseSlice: Ns; // sysctl_sched_base_slice (after CPU scaling)
  tickNsec: Ns; // TICK_NSEC, used only by the lag clamp
  // v6.6 places a new task twice and the second placement drops the half-slice deadline
  // (docs/SCHEDULERS.md §3.2), so false matches v6.6 and WSL 6.6; v6.12+ behaves as true.
  newTaskHalfSlice: boolean;
}

// 750 000 ns (fair.c:78) x4 for 8 vCPUs, and HZ 250: the WSL 6.6 validation kernel.
export const EEVDF_DEFAULTS: EevdfConfig = {
  baseSlice: 750_000 * sysctlFactor(8),
  tickNsec: tickNsec(250),
  newTaskHalfSlice: false,
};

interface Entity {
  task: Task;
  vruntime: Ns;
  deadline: Ns; // virtual deadline
  minDeadline: Ns; // augmented: min deadline in this node's subtree
  vlag: Ns; // saved virtual lag while asleep; = deadline while running (RUN_TO_PARITY hack)
  sumExec: Ns;
  onRq: boolean;
  node: RBNode<Entity> | null;
}

export interface EevdfView extends SchedulerView {
  V: Ns;
  curr: number | null;
  parity: boolean; // curr is still on the deadline it was picked with
  tasks: { id: number; vruntime: Ns; deadline: Ns; lag: Ns; eligible: boolean }[]; // runnable, incl. curr
  tree: TreeShape<{ id: number; vruntime: Ns; deadline: Ns; minDeadline: Ns }> | null; // curr is not in it
}

// Division rounding towards -infinity, as avg_vruntime does ("left bias", 684-688).
export function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
}

export class Eevdf implements Scheduler {
  readonly name = 'EEVDF';
  // Keyed by vruntime (entity_before, 566) and augmented with min_deadline (813).
  readonly tree = new RBTree<Entity>(
    (a, b) => a.vruntime < b.vruntime,
    (n) => {
      n.value.minDeadline = Math.min(n.value.deadline, n.left?.value.minDeadline ?? Infinity, n.right?.value.minDeadline ?? Infinity);
    },
  );
  private readonly ents = new Map<Task, Entity>();
  private curr: Entity | null = null;
  private nrRunning = 0; // includes curr
  // V's running sums over every runnable entity, curr included. The kernel keeps them
  // relative to min_vruntime to fit in s64; absolute BigInt sums give the same V and the
  // same eligibility answers exactly: floor((S - v0*W)/W) + v0 = floor(S/W) for integer v0.
  private sumVW = 0n; // sum of v_i * w_i
  private sumW = 0; // sum of w_i
  private idleV: Ns = 0; // V while nothing is runnable (the kernel returns min_vruntime)
  private needResched = false;

  constructor(readonly cfg: EevdfConfig = EEVDF_DEFAULTS) {}

  // avg_vruntime (671): the weighted mean vruntime, rounded down.
  avgVruntime(): Ns {
    return this.sumW ? Number(floorDiv(this.sumVW, BigInt(this.sumW))) : this.idleV;
  }

  // entity_eligible (738): lag >= 0, tested without dividing: sum(v*w) >= v_i * sum(w).
  private eligible(se: Entity): boolean {
    return this.sumVW >= BigInt(se.vruntime) * BigInt(this.sumW);
  }

  enqueue(t: Task, _now: Ns, { initial }: { wakeup: boolean; initial: boolean }): void {
    let se = this.ents.get(t);
    if (!se) {
      // __sched_fork (core.c:4502-4504): vruntime 0, vlag 0, slice = base slice.
      se = { task: t, vruntime: 0, deadline: 0, minDeadline: 0, vlag: 0, sumExec: 0, onRq: false, node: null };
      this.ents.set(t, se);
    }
    // update_curr has already run (the simulation charges curr first), then enqueue_entity
    // places the entity (5116) before adding it to the sums and the tree.
    this.placeEntity(se, initial && this.cfg.newTaskHalfSlice);
    this.nrRunning++;
    this.addToSums(se);
    se.onRq = true;
    se.node = this.tree.insert(se);
  }

  dequeue(t: Task, _now: Ns, sleep: boolean): void {
    const se = this.ents.get(t)!;
    this.updateEntityLag(se); // 5195: while se still counts towards V
    if (se.node) this.tree.remove(se.node);
    se.node = null;
    this.subFromSums(se);
    se.onRq = false;
    this.nrRunning--;
    if (this.curr === se) this.curr = null;
    if (this.sumW === 0) this.idleV = se.vruntime;
    if (!sleep) this.ents.delete(t);
  }

  // pick_next_entity (5270) -> pick_eevdf (969), then set_next_entity (5220).
  pickNext(): Task | null {
    this.needResched = false;
    const se = this.pickEevdfEntity(null) ?? this.tree.min()?.value ?? null;
    if (!se) return null;
    this.tree.remove(se.node!);
    se.node = null;
    se.vlag = se.deadline; // 5238: the RUN_TO_PARITY marker
    this.curr = se;
    return se.task;
  }

  // put_prev_entity (5284).
  putPrev(t: Task): void {
    const se = this.ents.get(t)!;
    se.node = this.tree.insert(se);
    this.curr = null;
  }

  // update_curr (1150): advance vruntime, keep V's sums current, then update_deadline.
  account(t: Task, ran: Ns): void {
    const se = this.ents.get(t)!;
    const dv = calcDeltaFair(ran, t.spec.nice);
    se.sumExec += ran;
    se.vruntime += dv;
    this.sumVW += BigInt(dv) * BigInt(t.weight);
    this.updateDeadline(se);
  }

  // entity_tick (5307) only runs update_curr; a reschedule comes from update_deadline.
  tick(): boolean {
    const r = this.needResched;
    this.needResched = false;
    return r;
  }

  // check_preempt_wakeup (8055): a pending reschedule wins (8090); otherwise, with curr
  // already charged (update_curr, 8121), preempt only if the pick, with curr as a candidate,
  // would choose the woken task (8126). RUN_TO_PARITY therefore shields an eligible curr
  // that is still on the deadline it was picked with.
  checkPreemptWakeup(curr: Task, woken: Task): boolean {
    if (this.needResched) return true;
    return this.pickEevdfEntity(this.ents.get(curr)!) === this.ents.get(woken);
  }

  // HZ = 0 only: the real time at which curr's vruntime reaches its deadline.
  sliceEnd(t: Task, now: Ns): Ns {
    const se = this.ents.get(t)!;
    const rem = se.deadline - se.vruntime;
    let r = Math.max(1, Math.ceil((rem * t.weight) / 1024));
    while (calcDeltaFair(r, t.spec.nice) < rem) r++;
    while (r > 1 && calcDeltaFair(r - 1, t.spec.nice) >= rem) r--;
    return now + r;
  }

  // __pick_eevdf for tests and the UI, without changing any state.
  pickEevdf(considerCurr: boolean): Task | null {
    return this.pickEevdfEntity(considerCurr ? this.curr : null)?.task ?? null;
  }

  vlagOf(t: Task): Ns | undefined {
    return this.ents.get(t)?.vlag;
  }

  view(): EevdfView {
    const V = this.avgVruntime();
    const runnable = [...this.tree];
    if (this.curr?.onRq) runnable.push(this.curr);
    return {
      runqueue: [...this.tree].map((se) => se.task.spec.id),
      V,
      curr: this.curr ? this.curr.task.spec.id : null,
      parity: this.curr !== null && this.curr.vlag === this.curr.deadline,
      tasks: runnable.map((se) => ({
        id: se.task.spec.id,
        vruntime: se.vruntime,
        deadline: se.deadline,
        lag: V - se.vruntime,
        eligible: this.eligible(se),
      })),
      tree: this.tree.shape((se) => ({ id: se.task.spec.id, vruntime: se.vruntime, deadline: se.deadline, minDeadline: se.minDeadline })),
    };
  }

  // __pick_eevdf (875), ported loop for loop: the eligible entity with the earliest deadline.
  private pickEevdfEntity(currIn: Entity | null): Entity | null {
    let node = this.tree.root;
    const curr = currIn && currIn.onRq && this.eligible(currIn) ? currIn : null;
    let best: Entity | null = curr;
    let bestLeft: RBNode<Entity> | null = null;

    // RUN_TO_PARITY: keep curr until it is ineligible or has been given a new deadline.
    if (curr && curr.vlag === curr.deadline) return curr;

    while (node) {
      const se = node.value;
      // Not eligible: everything to the right has a larger vruntime, so go left.
      if (!this.eligible(se)) {
        node = node.left;
        continue;
      }
      if (!best || best.deadline > se.deadline) best = se;
      // Everything in node.left is eligible too; remember the best such subtree.
      if (node.left) {
        if (!bestLeft || bestLeft.value.minDeadline > node.left.value.minDeadline) bestLeft = node.left;
        if (node.left.value.minDeadline === se.minDeadline) break; // the min is in the left subtree
      }
      if (se.deadline === se.minDeadline) break; // the min is this node
      node = node.right; // the min is in the right subtree
    }

    if (!bestLeft || bestLeft.value.minDeadline > best!.deadline) return best;

    // bestLeft's subtree is all eligible: follow min_deadline down to its owner.
    let n: RBNode<Entity> | null = bestLeft;
    while (n) {
      const se = n.value;
      if (se.deadline === se.minDeadline) return se;
      if (n.left && n.left.value.minDeadline === se.minDeadline) n = n.left;
      else n = n.right;
    }
    return null;
  }

  // place_entity (4974).
  private placeEntity(se: Entity, halfSlice: boolean): void {
    const V = this.avgVruntime();
    let vslice = calcDeltaFair(this.cfg.baseSlice, se.task.spec.nice);
    let lag = 0;
    if (this.nrRunning > 0) {
      // Inflate the saved lag so it survives se joining the average: lag * (W + w) / W.
      // BigInt division truncates towards zero, like div_s64.
      const load = this.sumW;
      lag = Number((BigInt(se.vlag) * BigInt(load + se.task.weight)) / BigInt(load));
    }
    se.vruntime = V - lag;
    if (halfSlice) vslice = Math.floor(vslice / 2); // PLACE_DEADLINE_INITIAL
    se.deadline = se.vruntime + vslice;
  }

  // update_entity_lag (710): vlag = V - v, clamped to one request (at least a tick) each way.
  private updateEntityLag(se: Entity): void {
    const limit = calcDeltaFair(Math.max(2 * this.cfg.baseSlice, this.cfg.tickNsec), se.task.spec.nice);
    se.vlag = Math.min(limit, Math.max(-limit, this.avgVruntime() - se.vruntime));
  }

  // update_deadline (1019): once the request is used up, issue the next one.
  private updateDeadline(se: Entity): void {
    if (se.vruntime < se.deadline) return;
    se.deadline = se.vruntime + calcDeltaFair(this.cfg.baseSlice, se.task.spec.nice);
    if (this.nrRunning > 1) this.needResched = true;
  }

  private addToSums(se: Entity): void {
    this.sumVW += BigInt(se.vruntime) * BigInt(se.task.weight);
    this.sumW += se.task.weight;
  }

  private subFromSums(se: Entity): void {
    this.sumVW -= BigInt(se.vruntime) * BigInt(se.task.weight);
    this.sumW -= se.task.weight;
  }
}
