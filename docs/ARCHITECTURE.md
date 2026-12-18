# Architecture

The Linux CFS & EEVDF Visualizer models **one CPU** with one run queue. The engine is plain TypeScript with no dependencies, so the same code runs in the browser (`packages/web`) and in Node (`packages/bench`).

## Packages

| Path | Role |
|---|---|
| `packages/engine` | Simulation core and its tests |
| `packages/web` | React visualizer (static build, deployed to Vercel) |
| `packages/bench` | `bench.ts` (benchmark matrix → `results/bench/`), `validate.sh` (real-kernel experiment, run as root), `compare.ts` (simulator vs kernel → `results/validation/summary.json`), `report.ts` (the technical report → `docs/report.pdf`, numbers filled from both summaries and a test run), `types.ts` (result shapes the web app imports). Scripts run with `tsx`; tests keep both summaries in sync with their inputs |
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
| `csv.ts` | Per-task metric rows as CSV (`metricRows`, `toCsv`), shared by the web export and the benchmark |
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

Implement `Scheduler` (`types.ts`) in one file under `schedulers/`, then add one line to `SCHEDULERS` in `schedulers/index.ts`. The methods mirror the kernel's `struct sched_class`: `enqueue`, `dequeue`, `pickNext`, `putPrev`, `account`, `sliceEnd`, `checkPreemptWakeup`, plus `view()` for the UI. `schedulers/rr.ts` is the smallest example; [CONTRIBUTING.md](../CONTRIBUTING.md) walks through it step by step, including how the simulation loop calls each method.

## Web app (`packages/web/src`)

A static React + Vite page with no backend. It imports the engine directly (`@linux-cfs-eevdf-visualizer/engine`). D3 is used only for scales (`d3-scale`) and the tree layout (`d3-hierarchy`); React draws the SVG.

```
Config {workload, seed, hz, schedulers} ──expand──▶ TaskSpec[] ──record() per scheduler──▶ Run {result, metrics, steps[]}
      ▲                                                                                    steps[i] = view() after event i
      └── URL hash #s=<base64url JSON>                     playhead t ──binary search──▶ step shown in every view
```

| Module | What it does |
|---|---|
| `record.ts` | Runs a `Simulation` once and stores `scheduler.view()` after every event, so scrubbing backwards is a lookup, not a re-run. Snapshots stop at 300 000 steps (the run is flagged); the trace and metrics always cover the whole run |
| `recordWorker.ts`, `useRuns.ts` | `record()` runs in a Web Worker so the page stays responsive on slow machines; replies for an outdated config are dropped by request id |
| `config.ts` | The run configuration, defaults, task colours |
| `share.ts` | URL encoding and `validate()`: the hash is untrusted, so the config is rebuilt field by field with limits (32 tasks, 10 s, 10 000 cycles, times ≤ 60 s) |
| `exportData.ts` | Metrics as CSV (times in integer ns) and JSON (with the config) |
| `components/Timeline.tsx` | Gantt chart per scheduler on a shared time axis, drawn up to the playhead |
| `components/TreeView.tsx` | The run-queue red-black tree (CFS and EEVDF) with NIL leaves |
| `components/LagView.tsx` | EEVDF on a virtual-time axis: V, eligibility, requests, deadlines, lag |
| `components/QueueView.tsx` | RR queue and MLFQ levels |
| `components/Detail.tsx` | Picks the view for the focused scheduler and lists the trace events at the playhead |
| `components/Metrics.tsx` | Whole-run metrics table, share-vs-expected chart, export buttons |
| `components/Editor.tsx`, `Controls.tsx` | Workload, seed, HZ and scheduler selection; task editor; playback |
| `components/BenchView.tsx`, `ValidationView.tsx` | The Benchmarks and Real kernels tabs: read the committed `results/*/summary.json` (types from `@linux-cfs-eevdf-visualizer/bench/types`) |
| `explain.ts`, `components/Explain.tsx` | Beginner explanations behind the ? buttons (native `popover`), checked against SCHEDULERS.md |

Every scheduler in a comparison uses the same HZ, so differences come from the algorithm alone.
