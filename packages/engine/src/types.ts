// Integer nanoseconds everywhere. A JS number is exact up to 2^53 ns (about 104 days).
export type Ns = number;

export interface Burst {
  cpu: Ns; // run this long (>= 1)
  io: Ns; // then sleep this long; 0 on the last burst (task exits instead)
}

// A task after workload expansion: no randomness left.
export interface TaskSpec {
  id: number;
  name: string;
  arrival: Ns;
  nice: number; // -20..19
  bursts: Burst[];
}

export type TaskState = 'new' | 'runnable' | 'running' | 'sleeping' | 'done';

// Runtime state owned by the simulation. Schedulers keep their own per-task data
// (vruntime, deadline, ...) keyed by task, not here.
export interface Task {
  spec: TaskSpec;
  weight: number; // sched_prio_to_weight[nice + 20]
  state: TaskState;
  burstIdx: number;
  burstLeft: Ns; // CPU time still needed by the current burst
}

export type DecisionReason = 'slice' | 'wake' | 'block' | 'exit';

export type TraceEntry =
  | { type: 'run'; taskId: number; start: Ns; end: Ns }
  | { type: 'decision'; time: Ns; picked: number | null; reason: DecisionReason } // picked null = CPU idle
  | { type: 'ready'; time: Ns; taskId: number; cause: 'arrive' | 'wake' }
  | { type: 'block' | 'exit'; time: Ns; taskId: number };

export interface SchedulerView {
  runqueue: number[]; // task ids in the scheduler's own order
}

// Modelled on the kernel's struct sched_class, so each method maps to a kernel hook.
// The running task is NOT on the run queue (pickNext removes it, as set_next_entity does).
export interface Scheduler {
  readonly name: string;
  enqueue(t: Task, now: Ns, flags: { wakeup: boolean; initial: boolean }): void; // enqueue_task / place_entity
  dequeue(t: Task, now: Ns, sleep: boolean): void; // dequeue_task: curr blocks (sleep) or exits
  pickNext(now: Ns): Task | null; // pick_next_task
  putPrev(t: Task, now: Ns): void; // put_prev_task: preempted curr goes back on the queue
  account(curr: Task, ran: Ns, now: Ns): void; // update_curr
  sliceEnd(curr: Task, now: Ns): Ns; // absolute time curr should be preempted, or Infinity
  checkPreemptWakeup(curr: Task, woken: Task, now: Ns): boolean; // check_preempt_wakeup
  // entity_tick: called on each timer tick (HZ > 0) after account(); true = reschedule.
  // Without it the simulation preempts once now >= sliceEnd.
  tick?(curr: Task, now: Ns): boolean;
  view(): SchedulerView;
}
