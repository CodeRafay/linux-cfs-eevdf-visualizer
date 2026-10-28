# Architecture

CFS-Viz models **one CPU** with one run queue. The engine is plain TypeScript with no dependencies, so the same code runs in the browser (`packages/web`) and in Node (`packages/bench`).

## Packages

| Path | Role |
|---|---|
| `packages/engine` | Simulation core and its tests |
| `packages/web` | React visualizer (static build, deployed to Vercel) |
| `packages/bench` | Benchmark and kernel-validation scripts |
| `results/` | Committed outputs of bench and validation runs |

## Engine modules (`packages/engine/src`)

| Module | What it does |
|---|---|
| `prng.ts` | `mulberry32` seeded PRNG |
| `weights.ts` | `sched_prio_to_weight` and `sched_prio_to_wmult` tables, `niceToWeight` ([SCHEDULERS.md §1.1](SCHEDULERS.md)) |
| `calcDelta.ts` | The kernel's fixed-point `__calc_delta` / `calc_delta_fair` in BigInt, and the tunable scaling factor ([§1.2–1.3](SCHEDULERS.md)) |
| `eventQueue.ts` | Binary min-heap of events ordered by `(time, seq)` |
| `rbtree.ts` | Red-black tree with cached leftmost, optional augmentation and `checkInvariants()` |
| `types.ts` | `TaskSpec`, `Task`, `TraceEntry`, and the `Scheduler` interface |
| `workload.ts` | `WorkloadSpec`, `expand(spec, seed)` and the presets |
| `sim.ts` | Discrete-event simulation loop |
| `metrics.ts` | `computeMetrics(result)` ([SCHEDULERS.md §5](SCHEDULERS.md)) |
| `schedulers/` | One file per scheduler, registered in `schedulers/index.ts`: `cfs.ts` ([§4.1](SCHEDULERS.md)), `eevdf.ts` ([§4.2](SCHEDULERS.md)), and the baselines `rr.ts` ([§6](SCHEDULERS.md)) and `mlfq.ts` ([§7](SCHEDULERS.md)) |

## Data flow

```
WorkloadSpec ──expand(spec, seed)──▶ TaskSpec[] ──Simulation(tasks, scheduler, {hz, until})──▶ SimResult ──computeMetrics──▶ Metrics
               (only random step)                (deterministic)                              {tasks, trace, end}
```

## Time and determinism

- All times are **integer nanoseconds** in a JS `number`, exact up to 2^53 ns (about 104 days).
- Randomness is used only in `expand`. After that the run is a pure function of its inputs: events at the same time are processed in the order they were scheduled (the `seq` tie-breaker), so the same seed always produces the same trace, byte for byte. The UI can "rewind" by re-running to an earlier step.

## The simulation loop

Events: `arrive`, `wake`, `burstEnd`, `sliceEnd`, `tick`.

- **arrive / wake** → the running task is charged first (the kernel runs `update_curr` before placing a waking task). Then the new task is passed to `scheduler.enqueue`. If the CPU is idle, the loop picks a task; otherwise it asks `checkPreemptWakeup`.
- **dispatch** → `pickNext` removes a task from the run queue and makes it current (the running task is never on the run queue, as in the kernel). The loop schedules its `burstEnd` and asks `sliceEnd` when it should be preempted.
- **slice expiry**:
  - With `hz = 0`, a `sliceEnd` event preempts at the exact time.
  - With `hz > 0`, a `tick` fires every `TICK_NSEC` while the CPU is busy. If the scheduler implements `tick()` (CFS: `check_preempt_tick`; EEVDF: a reschedule requested by `update_deadline`), it decides whether to reschedule. Otherwise preemption happens on the first tick at or after the slice end. This matches kernels with HRTICK off ([SCHEDULERS.md §1.4](SCHEDULERS.md)).
- **burstEnd** → the task sleeps for its I/O time (a `wake` event is scheduled) or exits after its last burst. Either way it leaves the scheduler through `dequeue`.
- Before any switch, `account(curr, ran)` charges the CPU time used since the last charge (`update_curr`).
- `burstEnd` and `sliceEnd` events carry the id of the dispatch that created them. If the task has been switched out since, the event is ignored rather than removed from the heap.

The trace records `run` segments, scheduling `decision`s, and `ready`/`block`/`exit` events. Metrics are computed from the trace alone.

## Adding a scheduler

Implement `Scheduler` (`types.ts`) in one file under `schedulers/`, then add one line to `SCHEDULERS` in `schedulers/index.ts`. The methods mirror the kernel's `struct sched_class`: `enqueue`, `dequeue`, `pickNext`, `putPrev`, `account`, `sliceEnd`, `checkPreemptWakeup`, plus `view()` for the UI. `schedulers/rr.ts` is the smallest example.
