# Contributing

Thanks for helping. This project is a teaching tool, so correctness and clear explanations matter more than features. Please read the [Code of Conduct](CODE_OF_CONDUCT.md) first.

## Ground rules

- **Kernel facts need a source.** Any constant, formula or behaviour taken from Linux needs a kernel tag and a `file:line` citation in [docs/SCHEDULERS.md](docs/SCHEDULERS.md) and in the code comment next to it, e.g. `fair.c:5084 @ v6.5`. Don't rely on memory or blog posts.
- **No unsourced numbers.** Every number in the README, the docs or the app must come from a script in this repo that anyone can re-run (`bench`, `compare`, `validate.sh`).
- **Tests come with the code.** Keep `main` green: lint, typecheck, tests and build must pass.
- **Small commits** with [Conventional Commits](https://www.conventionalcommits.org/) messages: `feat(engine): …`, `fix(web): …`, `docs: …`.
- **Keep the model honest.** It is a single-CPU model. A simplification is fine if it is documented in SCHEDULERS.md §4; a silent difference from the kernel is not.

## Setup

You need Node 24 or newer and pnpm 12 (the exact version is in the `packageManager` field of `package.json`).

```bash
pnpm install
pnpm lint && pnpm typecheck && pnpm test && pnpm build   # what CI runs
pnpm --filter @linux-cfs-eevdf-visualizer/web dev         # the app, with hot reload
pnpm demo                                                 # production build on http://localhost:4400, works offline
```

| Package | What it is |
|---|---|
| `packages/engine` | The simulator: event loop, red-black tree, schedulers, metrics. Plain TypeScript, no dependencies. Coverage must stay at or above 85 %. |
| `packages/web` | The React app. |
| `packages/bench` | The benchmark (`bench`), the real-kernel experiment (`validate.sh`) and the comparison (`compare`). |
| `results/` | Committed outputs of those scripts. Tests fail if they are out of date. |

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the pieces fit together.

## Add a scheduler in 5 steps

A scheduler is one file that implements the `Scheduler` interface (`packages/engine/src/types.ts`), plus one line to register it. The interface is modelled on the kernel's `struct sched_class`, so each method has a kernel counterpart. The smallest complete example is Round Robin, [`packages/engine/src/schedulers/rr.ts`](packages/engine/src/schedulers/rr.ts). The steps below walk through it.

### 1. Know who owns what

- The **simulation** (`sim.ts`) owns time, the tasks and their bursts. It decides *when* to call the scheduler.
- The **scheduler** owns its run queue and any per-task data (vruntime, deadlines, levels…), keyed by task. It decides *who* runs.
- **The running task is not on the run queue.** `pickNext` removes it, as the kernel's `set_next_entity` does. It comes back through `putPrev` when it is preempted, or leaves through `dequeue` when it blocks or exits.

### 2. Implement the methods

The simulation calls them in this order:

```
task arrives or wakes   account(curr) → enqueue(t) → CPU idle? pickNext() : checkPreemptWakeup(curr, t)
dispatch                pickNext() → sliceEnd(t)
timer tick (HZ > 0)     account(curr) → tick?(curr), or preempt once now ≥ sliceEnd
preemption              account(curr) → putPrev(curr) → pickNext()
burst ends              account(curr) → dequeue(curr, sleep = it will wake again) → pickNext()
```

Round Robin, method by method:

```ts
export class RoundRobin implements Scheduler {
  readonly name = 'RR';                  // shown in the app
  private queue: Task[] = [];            // the run queue: a plain FIFO

  constructor(private readonly quantum: Ns = RR_TIMESLICE) {}
```

```ts
  enqueue(t: Task): void {               // enqueue_task: a task became runnable (arrived or woke)
    this.queue.push(t);                  // RR: to the tail. CFS/EEVDF place it in the tree here (place_entity).
  }

  dequeue(t: Task): void {               // dequeue_task: the running task blocks or exits
    const i = this.queue.indexOf(t);     // the running task is not queued, so usually nothing to remove;
    if (i >= 0) this.queue.splice(i, 1); // schedulers with per-task state save or free it here
  }
```

```ts
  pickNext(): Task | null {              // pick_next_task: choose and REMOVE the next task (null = idle)
    return this.queue.shift() ?? null;   // RR: the head. CFS: the leftmost of the tree. EEVDF: earliest eligible deadline.
  }

  putPrev(t: Task): void {               // put_prev_task: the preempted task goes back on the queue
    this.queue.push(t);                  // RR: to the tail, which is what makes it "round"
  }
```

```ts
  account(): void {}                     // update_curr: charge the running task for `ran` ns.
                                         // RR keeps no per-task accounting; CFS advances vruntime here.

  sliceEnd(_curr: Task, now: Ns): Ns {   // when should the task just dispatched be preempted?
    return now + this.quantum;           // absolute time, or Infinity for "never by time"
  }

  checkPreemptWakeup(): boolean {        // check_preempt_wakeup: should a waking task take the CPU now?
    return false;                        // RR: never; the woken task waits its turn
  }
```

```ts
  view(): SchedulerView {                // a read-only snapshot for the app, taken after every event
    return { runqueue: this.queue.map((t) => t.spec.id) }; // at least the queue order; add your own fields
  }
}
```

Optional: `tick?(curr, now)` (`entity_tick`) is called on every timer tick when HZ > 0, after `account`. Return `true` to reschedule. Without it, the simulation preempts on the first tick at or after `sliceEnd`, which is how a kernel with HRTICK off behaves. CFS and EEVDF implement it; RR and MLFQ don't need to.

Rules that keep runs reproducible: use integer nanoseconds (`Ns`), no randomness and no floating-point values where ordering depends on them. The same input must always give the same trace.

### 3. Register it

Add one line to `SCHEDULERS` in [`packages/engine/src/schedulers/index.ts`](packages/engine/src/schedulers/index.ts):

```ts
export const SCHEDULERS: Record<string, () => Scheduler> = {
  rr: () => new RoundRobin(),
  // ...
  myqueue: () => new MyQueue(),
};
```

It now appears in the app's scheduler checkboxes, with a generic view that lists its run queue in `view()` order. It also joins the benchmark.

### 4. Test it

Add `packages/engine/src/schedulers/<name>.test.ts`, next to the existing ones:
- a **hand-traced schedule**: two or three tasks whose order and run times you can work out on paper;
- **determinism**: the same seed gives identical `JSON.stringify(simulate(...))`;
- the behaviour that defines your scheduler (a fairness bound, a priority rule, …).

The web tests already run every registered scheduler on every preset and check that recording matches `simulate()`.

### 5. Regenerate the committed results

The benchmark includes every registered scheduler, so `pnpm test` fails until you regenerate it:

```bash
pnpm --filter @linux-cfs-eevdf-visualizer/bench bench
```

Look at the diff of `results/bench/` and commit it with your scheduler.

### Optional extras

- **An explanation** for the ? button next to its checkbox: an entry in `packages/web/src/explain.ts` with the registry key as its name.
- **A chart colour:** a `--sched-<key>` token in `packages/web/src/index.css` for light and dark mode. Without it the scheduler is drawn in grey. Check that the new set of colours is still distinguishable for colour-blind readers.
- **A dedicated view** of its internals in `packages/web/src/components/Detail.tsx`, like the tree view for CFS or the levels for MLFQ.
- **Documentation:** if it models a real kernel scheduler, a section in SCHEDULERS.md with citations.

## Pull requests

Open an issue first for anything bigger than a fix, so we can agree on the approach. The pull request template has a short checklist. CI runs lint, typecheck, tests and the build.
