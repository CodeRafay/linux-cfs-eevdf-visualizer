// Beginner explanations behind the ⓘ buttons. Analogy first, then the precise meaning.
// Every statement must agree with docs/SCHEDULERS.md; no numbers beyond what the app shows.

export interface Explanation {
  title: string;
  body: string[];
}

export const EXPLAIN = {
  // --- basics ---
  start: {
    title: 'What is this?',
    body: [
      'A computer usually has more programs that want to run than it has CPUs. The scheduler is the part of the operating system that decides who runs next and for how long.',
      'This page simulates the Linux schedulers (CFS and its successor EEVDF) on one CPU and shows every decision they make, next to two textbook baselines (Round Robin and MLFQ).',
    ],
  },
  task: {
    title: 'Task (process)',
    body: [
      'A running program. Here each task alternates between needing the CPU (a CPU burst) and waiting for something like a disk or the keyboard (an I/O sleep).',
      'While it sleeps it does not want the CPU, so the scheduler ignores it until it wakes up.',
    ],
  },
  singleCpu: {
    title: 'Single CPU model',
    body: [
      'Only one task can run at any moment. Real machines have several CPUs, each with its own run queue; this simulator models one of them, which is enough to see how the scheduling algorithm itself behaves.',
    ],
  },
  workload: {
    title: 'Workload',
    body: [
      'The set of tasks to simulate: when they arrive, their nice value, how long their CPU bursts and sleeps are. Presets show typical situations; "Edit tasks" lets you build your own.',
    ],
  },
  seed: {
    title: 'Seed',
    body: [
      'Burst and sleep lengths can be random. The seed fixes the random numbers, so the same seed always gives exactly the same run. Change it to see another random variation of the same workload.',
    ],
  },
  hz: {
    title: 'HZ (timer tick)',
    body: [
      'The kernel gets a timer interrupt HZ times per second (250 Hz = every 4 ms). In these kernels a task whose time is up is only noticed at the next tick, so turns are rounded up to whole ticks.',
      '"0 (exact)" is an idealised mode that switches exactly when the time is up. All schedulers here use the same HZ so the comparison is fair. Kernel defaults: 100 for the WSL 5.15 CFS kernel, 250 for the WSL 6.6 EEVDF kernel.',
    ],
  },
  nice: {
    title: 'Nice value',
    body: [
      'How "nice" a task is to others, from −20 (greedy) to 19 (very generous). Default is 0.',
      'CFS and EEVDF turn nice into a weight: each step of nice changes the weight by about 1.25×. Round Robin and MLFQ here ignore nice.',
    ],
  },
  weight: {
    title: 'Weight',
    body: [
      'A number from the kernel table sched_prio_to_weight; nice 0 is 1024, nice 5 is 335. Think of it as how many lottery tickets a task holds: over time each runnable task should get CPU in proportion to its weight.',
    ],
  },
  slice: {
    title: 'Time slice (quantum)',
    body: [
      'How long a task may run before the scheduler considers giving the CPU to someone else. Round Robin uses a fixed quantum; CFS computes a slice from the target latency and the weights; EEVDF uses a base slice as each task’s request.',
    ],
  },
  contextSwitch: {
    title: 'Context switch',
    body: [
      'Taking one task off the CPU and putting another on. Each switch costs real time on a real machine (saving registers, cold caches), so fewer is cheaper, but too few makes interactive tasks wait. This simulator counts them but charges no time for them.',
    ],
  },
  preemption: {
    title: 'Preemption',
    body: [
      'The scheduler stops a running task before it finishes its burst: because its slice is used up (checked on a tick) or because a task that just woke up deserves the CPU more (wakeup preemption).',
    ],
  },
  timeline: {
    title: 'Timeline (Gantt chart)',
    body: [
      'Time goes left to right, one row per task. A coloured bar means that task was on the CPU. Gaps in a row mean the task was waiting or sleeping. The red line is the current time; click anywhere to jump there.',
    ],
  },
  step: {
    title: 'Step',
    body: ['Jumps to the next (or previous) moment where something happened in the highlighted scheduler: a task arrived, woke, blocked, exited, or the scheduler picked someone.'],
  },
  window: {
    title: 'Zoom window',
    body: ['How much time the timeline shows around the red line. Use 10 ms to see individual slices, "all" for the whole run.'],
  },
  runqueue: {
    title: 'Run queue',
    body: ['All tasks that are ready to run but waiting for the CPU. The scheduler picks the next task from here.'],
  },

  // --- CFS ---
  cfs: {
    title: 'CFS (Completely Fair Scheduler)',
    body: [
      'Linux’s default scheduler for many years, until 6.6 replaced it with EEVDF. Idea: imagine an ideal CPU that runs every task at the same time, each at a speed proportional to its weight. CFS tries to stay as close to that as possible by always running the task that has received the least (weighted) CPU so far.',
    ],
  },
  vruntime: {
    title: 'vruntime (virtual runtime)',
    body: [
      'A per-task meter of CPU used, scaled by weight. A nice-0 task’s meter runs at real speed; a heavier task’s meter runs slower and a lighter task’s faster.',
      'CFS always picks the task with the smallest vruntime, so heavier tasks get picked more often and everyone’s vruntime stays close together.',
    ],
  },
  minVruntime: {
    title: 'min_vruntime',
    body: [
      'Roughly the smallest vruntime among runnable tasks, but it never moves backwards. New and waking tasks are placed relative to it, so they cannot jump the queue with a tiny old vruntime.',
    ],
  },
  rbtree: {
    title: 'Red-black tree',
    body: [
      'A self-balancing binary search tree: each node is red or black, a red node has no red child, and every path down to a leaf passes the same number of black nodes. Those rules keep the tree height O(log n), so inserting and removing tasks stays fast.',
      'CFS and EEVDF keep waiting tasks sorted by vruntime in such a tree. The running task is taken out while it runs, as in the kernel.',
    ],
  },
  leftmost: {
    title: 'Leftmost node',
    body: [
      'The node with the smallest key: the task with the smallest vruntime. The kernel remembers it so it can be found instantly. CFS normally runs this task next.',
    ],
  },
  nil: {
    title: 'NIL leaves',
    body: ['The empty spots below the last real nodes. They count as black leaves; the “same number of black nodes on every path” rule is counted down to them.'],
  },
  buddy: {
    title: 'Next / last buddy',
    body: [
      'Hints that can override the leftmost pick. The next buddy is a task that just woke and should run soon; the last buddy is the task that was just preempted (only used when many tasks are runnable).',
      'CFS picks a buddy instead of the leftmost only if that is not too unfair: the buddy’s vruntime must be within the wakeup granularity of the leftmost.',
    ],
  },
  sleeper: {
    title: 'Sleeper credit',
    body: [
      'When a task wakes after sleeping, CFS places it a little behind min_vruntime (at most half the target latency). That small head start lets interactive tasks respond quickly without letting them grab the CPU forever.',
    ],
  },

  // --- EEVDF ---
  eevdf: {
    title: 'EEVDF (Earliest Eligible Virtual Deadline First)',
    body: [
      'Linux’s default scheduler since 6.6, from a 1995 paper by Stoica and Abdel-Wahab. It keeps CFS’s fairness but adds deadlines: among the tasks that are owed CPU (eligible), run the one whose current request is due soonest.',
    ],
  },
  V: {
    title: 'V (average vruntime)',
    body: [
      'The weighted average vruntime of all runnable tasks. It is where an ideally fair CPU would have every task right now. Rounded down, so the task furthest behind always counts as eligible.',
    ],
  },
  lag: {
    title: 'Lag',
    body: [
      'Lag = V − vruntime: how much CPU a task is owed. Positive lag = it got less than its fair share so far (owed); negative = it got more (in debt).',
      'Weighted lags always add up to zero. When a task sleeps its lag is remembered, so it cannot escape debt by sleeping.',
    ],
  },
  eligible: {
    title: 'Eligible',
    body: ['A task is eligible when its lag is ≥ 0 (vruntime ≤ V): it is not ahead of its fair share. Only eligible tasks may be picked.'],
  },
  deadline: {
    title: 'Virtual deadline',
    body: [
      'Each task asks for a slice of CPU (its request). Its virtual deadline = vruntime + that request scaled by weight. EEVDF runs the eligible task with the earliest deadline, so a task with small requests (short bursts) gets served sooner.',
    ],
  },
  request: {
    title: 'Request (base slice)',
    body: ['The amount of CPU a task asks for each time. In the kernels modelled here every task requests the same base slice; when it has used it up, it gets a new deadline and may be switched out.'],
  },
  minDeadline: {
    title: 'min_deadline',
    body: [
      'Each tree node also stores the earliest deadline anywhere in its subtree. With it EEVDF can find the eligible task with the earliest deadline in O(log n) steps, without looking at every task.',
    ],
  },
  parity: {
    title: 'RUN_TO_PARITY',
    body: [
      'Once picked, a task keeps the CPU until it has used up its current request or stops being eligible, even if another task with an earlier deadline shows up. This avoids switching back and forth too often.',
    ],
  },

  // --- baselines ---
  rr: {
    title: 'Round Robin',
    body: ['Everyone stands in one line. The task at the front runs for a fixed quantum, then goes to the back. Simple and fair in turns, but it ignores nice and does nothing special for interactive tasks.'],
  },
  mlfq: {
    title: 'MLFQ (Multi-Level Feedback Queue)',
    body: [
      'Several queues with different priorities. New tasks start at the top; a task that uses up its allowance at a level drops one level, so CPU hogs sink and short interactive tasks stay on top.',
      'Every so often all tasks are boosted back to the top so none starves. Rules from the textbook Operating Systems: Three Easy Pieces, ch. 8.',
    ],
  },

  // --- metrics ---
  share: {
    title: 'CPU share',
    body: ['The fraction of all used CPU time that this task got.'],
  },
  expectedShare: {
    title: 'Expected share',
    body: [
      'What a perfectly weight-fair scheduler would give this task, counting only the time it was runnable. For tasks that never sleep this is simply its weight divided by the total weight.',
    ],
  },
  jain: {
    title: 'Jain’s fairness index',
    body: ['One number for fairness: 1 means every task got exactly its expected share; 1/n means one task got everything. Computed over share ÷ expected share.'],
  },
  wait: {
    title: 'Wait time',
    body: ['Total time a task was ready to run but someone else had the CPU.'],
  },
  latency: {
    title: 'Scheduling latency',
    body: [
      'How long a task waits from becoming ready (arriving or waking up) until it actually starts running. This is what makes an app feel snappy or laggy.',
      'p95 = 95% of waits were this short or shorter; p99 = 99%. They show the bad cases that an average hides.',
    ],
  },
  starvation: {
    title: 'Max starvation',
    body: ['The longest single stretch a task was ready but never got the CPU.'],
  },
  throughput: {
    title: 'Throughput',
    body: ['Tasks finished per simulated second. CPU hogs that never finish count as 0.'],
  },
} satisfies Record<string, Explanation>;

export type Term = keyof typeof EXPLAIN;
