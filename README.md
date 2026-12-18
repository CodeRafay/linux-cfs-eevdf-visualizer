# Linux CFS & EEVDF Visualizer

[![CI](https://github.com/CodeRafay/linux-cfs-eevdf-visualizer/actions/workflows/ci.yml/badge.svg)](https://github.com/CodeRafay/linux-cfs-eevdf-visualizer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**An interactive, zero-install simulator of the two Linux CPU schedulers for ordinary processes: CFS (Completely Fair Scheduler, up to Linux 6.5) and EEVDF (Earliest Eligible Virtual Deadline First, Linux 6.6 onwards).** Watch the red-black run queue, vruntime, lag and virtual deadlines change event by event, compare them with Round Robin and MLFQ on the same workload, and see that the simulator's CPU shares match real Linux kernels.

### ▶ Live demo: **https://linux-cfs-eevdf-visualizer.vercel.app**

Runs entirely in the browser: no install, no sign-up, no tracking. Single-CPU model.

![CFS and EEVDF scheduling the same workload side by side](docs/img/hero.gif)

## Why another scheduler simulator?

Most scheduling simulators treat schedulers as textbook policies (FCFS, SJF, Round Robin, priority). This one models what the Linux kernel actually does, using the kernel's own data structures and formulas, and cites the source for each of them:

- **CFS** (`kernel/sched/fair.c` @ v6.5): a hand-written red-black tree keyed by vruntime, the `sched_prio_to_weight` table, the kernel's fixed-point `calc_delta_fair`, slices from the target latency and minimum granularity, sleeper placement, wakeup preemption and the next/last buddies.
- **EEVDF** (`fair.c` @ v6.6): the weighted average vruntime V, lag and eligibility, virtual deadlines, lag-preserving placement, the tree augmented with `min_deadline`, a loop-for-loop port of `__pick_eevdf`, and RUN_TO_PARITY.
- **Checked against real kernels:** CPU shares measured on Linux 5.15 (CFS), 6.6 and 7.0 (EEVDF) match the simulator to within a few hundredths of a percentage point (below).
- **Every number is reproducible:** runs are deterministic for a given seed, and every number in this README and in the app comes from a script in this repo.

## What you can do

**Step through the CFS red-black tree.** The leftmost node, the one with the smallest vruntime, is the next pick unless a buddy overrides it. The running task sits outside the tree, as in the kernel.

![Stepping through CFS: the leftmost node is picked](docs/img/cfs-tree.gif)

**See EEVDF's virtual time.** V, the eligible region, each task's lag and its virtual deadline, live while it runs.

![EEVDF lag, eligibility and deadlines while running](docs/img/eevdf-lag.gif)

**And more:**
- Compare up to four schedulers (CFS, EEVDF, Round Robin, MLFQ) on the same workload and time axis. Play, pause, step forwards and backwards, zoom, and click to seek.
- Six workload presets, or your own tasks (nice value, arrival, CPU bursts and I/O sleeps). The whole configuration lives in the URL, so a link reproduces the same run.
- Metrics: CPU share vs weighted-fair expected share, Jain's fairness index, wait time, scheduling latency (p95/p99), max starvation and context switches. Export as CSV or JSON.
- A **?** button next to every term explains it in plain language, for students meeting schedulers for the first time.

![Beginner explanations, benchmarks and real-kernel results](docs/img/tour.gif)

## Benchmarks

Every preset under every scheduler, seeds 1–5, HZ 250 (`results/bench/summary.json`, also in the app's Benchmarks tab). One interactive task against three CPU hogs (`interactive-vs-batch`):

| Scheduler | Interactive task p95 latency | Jain fairness index |
|---|---|---|
| Round Robin | 302.44 ms | 0.7522 |
| CFS | 0.00 ms | 0.8645 |
| EEVDF | 6.16 ms | 0.9998 |
| MLFQ | 0.00 ms | 0.9121 |

CFS gives a waking task an immediate turn (its sleeper credit), which keeps latency at zero but lets the interactive task take more than its fair share. EEVDF preserves each task's lag instead, so shares stay exactly fair at the cost of a few milliseconds of latency. On `nice-spread`, CFS (0.9991) and EEVDF (0.9998) divide the CPU by weight; Round Robin and MLFQ ignore nice values (0.3922).

![Benchmarks tab: latency by task group](docs/img/benchmarks.png)

## Does it match real Linux?

Workers with different nice values were pinned to one CPU of a real kernel, and each worker's CPU time was read from `/proc/<pid>/schedstat`. The simulator was then run with that kernel's own tunables. The two WSL kernels ran on the same laptop, one at a time; the GitHub runner is a public cross-check anyone can re-run. Each configuration: 10 repeats of 10 s.

| Kernel | Configurations | Worst worker error vs simulator |
|---|---|---|
| CFS, Linux 5.15 (HZ 100) | nice 0/5, nice −10…10, three × nice 0 | 0.073 percentage points |
| EEVDF, Linux 6.6 (HZ 250) | same | 0.034 percentage points |
| EEVDF, Linux 7.0 (HZ 1000), GitHub runner (cross-check) | same | 0.014 percentage points |

The acceptance threshold is 0.5 percentage points per worker, and every configuration passes. Method, full tables and limitations (this checks CPU shares of always-running tasks, not latencies) are in [docs/VALIDATION.md](docs/VALIDATION.md).

![Real kernels tab: measured vs simulated shares](docs/img/real-kernels.png)

## Quick start

You need Node 24+ and pnpm 12.

```bash
git clone https://github.com/CodeRafay/linux-cfs-eevdf-visualizer.git
cd linux-cfs-eevdf-visualizer
pnpm install
pnpm --filter @linux-cfs-eevdf-visualizer/web dev   # development server
pnpm demo                                           # production build on http://localhost:4400, works offline
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

## Reproduce every number

| What | Command |
|---|---|
| Benchmark (all presets × schedulers × seeds) → `results/bench/` | `pnpm --filter @linux-cfs-eevdf-visualizer/bench bench` |
| Real-kernel experiment (as root, on the kernel to test) → `results/validation/*.csv` | `sudo bash packages/bench/validate.sh <label>` |
| Simulator vs kernel comparison → `results/validation/summary.json` | `pnpm --filter @linux-cfs-eevdf-visualizer/bench compare` |
| Technical report (needs Chrome, Chromium or Edge) → `docs/report.pdf` | `pnpm --filter @linux-cfs-eevdf-visualizer/bench report` |

Tests fail if the committed results no longer match what these commands produce.

## How it works

```
packages/engine   discrete-event simulator in plain TypeScript: event queue, red-black tree,
                  CFS / EEVDF / RR / MLFQ, metrics. Integer nanoseconds, seeded randomness.
packages/web      React + D3 app; simulations run in a Web Worker
packages/bench    benchmark, real-kernel experiment and comparison scripts
results/          committed outputs of those scripts
docs/             ARCHITECTURE, SCHEDULERS (kernel reference with citations), VALIDATION, report.pdf
```

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): the event loop, determinism, and how the app records and replays runs.
- [docs/SCHEDULERS.md](docs/SCHEDULERS.md): every kernel constant and formula used, with tag and `file:line` citations, and the metric definitions.
- [docs/VALIDATION.md](docs/VALIDATION.md): building the CFS kernel for WSL, the experiment, and the results.
- [docs/report.pdf](docs/report.pdf): the technical report. It covers the problem, design, real-kernel validation, results and limitations in one document.

## Add your own scheduler

A scheduler is one file implementing the `Scheduler` interface, modelled on the kernel's `struct sched_class`, plus one line to register it. [CONTRIBUTING.md](CONTRIBUTING.md) walks through the Round Robin implementation step by step.

## Scope and limitations

- **One CPU, one run queue, ordinary (SCHED_NORMAL) tasks.** No cgroups or group scheduling, no SMP load balancing, no NUMA, no real-time classes, no cache effects, and context switches take zero time.
- Slice expiry is noticed on a periodic tick at a chosen HZ, as in kernels with HRTICK off. The finer tick and hrtimer details are not modelled.
- CFS follows v6.5 and EEVDF follows v6.6. Later EEVDF changes (e.g. delayed dequeue) are not modelled; [SCHEDULERS.md §4](docs/SCHEDULERS.md) lists every simplification.
- The real-kernel check covers long-run CPU shares of always-running tasks. Latencies and sleeping tasks rest on the source citations and the engine tests.

## References

- Linux kernel source, `kernel/sched/fair.c` and `kernel/sched/core.c`, tags v5.15, v6.5 and v6.6 (citations in [SCHEDULERS.md](docs/SCHEDULERS.md)).
- I. Stoica and H. Abdel-Wahab, *Earliest Eligible Virtual Deadline First: A Flexible and Accurate Mechanism for Proportional Share Resource Allocation*, Technical Report TR-95-22, Old Dominion University, 1995.
- R. H. Arpaci-Dusseau and A. C. Arpaci-Dusseau, *Operating Systems: Three Easy Pieces*, ch. 8 "Scheduling: The Multi-Level Feedback Queue" (the MLFQ baseline).

## Contributing

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE) © 2026 Rafay Adeel
