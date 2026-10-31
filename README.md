# Linux CFS & EEVDF Visualizer

A browser-based simulator and visualizer of the Linux Completely Fair Scheduler (CFS) and its successor EEVDF, compared against Round Robin and MLFQ baselines. **Single CPU model.**

It models the kernel's own data structures and formulas (red-black run queue, `sched_prio_to_weight`, vruntime, lag, virtual deadlines), citing `kernel/sched/fair.c` at v6.5 (CFS) and v6.6 (EEVDF). See [docs/SCHEDULERS.md](docs/SCHEDULERS.md).

Work in progress. See `docs/`.

## What you can see

- **Timeline:** a Gantt chart per scheduler on the same workload and time axis. Play, pause, step event by event (forwards and backwards), change speed, zoom, click to seek.
- **CFS tree:** the run-queue red-black tree with each task's vruntime; the leftmost node (next pick) and the next/last buddies are marked. The running task sits outside the tree, as in the kernel.
- **EEVDF:** the same tree with virtual deadlines and the augmented `min_deadline`, plus a virtual-time axis showing V, which tasks are eligible, their requests and their lag.
- **RR / MLFQ:** their queues, per level for MLFQ.
- **Metrics:** CPU share vs weighted-fair expected share, Jain's index, wait, latency p95/p99, max starvation, context switches. Export as CSV or JSON.
- **Workloads:** six presets or your own tasks (nice, arrival, CPU bursts, I/O sleeps). The whole configuration is in the URL, so a link reproduces the same run: runs are deterministic for a given seed.

## Does it match real Linux?

Workers with different nice values were pinned to one CPU of a real kernel, and each worker's CPU time was read from `/proc/<pid>/schedstat`. The simulator was then run with that kernel's own tunables. The two WSL kernels ran on the same laptop, one at a time; the GitHub runner is a public cross-check anyone can re-run. Each configuration: 10 repeats of 10 s.

| Kernel | Configurations | Worst worker error vs simulator |
|---|---|---|
| CFS, Linux 5.15 (HZ 100) | nice 0/5, nice −10…10, three × nice 0 | 0.073 percentage points |
| EEVDF, Linux 6.6 (HZ 250) | same | 0.034 percentage points |
| EEVDF, Linux 7.0 (HZ 1000), GitHub runner (cross-check) | same | 0.014 percentage points |

The acceptance threshold is 0.5 percentage points per worker, and every configuration passes. Method, full tables and limitations (this checks CPU shares of always-running tasks, not latencies) are in [docs/VALIDATION.md](docs/VALIDATION.md). Re-run with `sudo bash packages/bench/validate.sh <label>` and `pnpm --filter @linux-cfs-eevdf-visualizer/bench compare`.

The benchmark across all presets and schedulers (`pnpm --filter @linux-cfs-eevdf-visualizer/bench bench`) is in `results/bench/` and the app's Benchmarks tab.

## Develop

    pnpm install
    pnpm lint && pnpm typecheck && pnpm test && pnpm build
    pnpm --filter @linux-cfs-eevdf-visualizer/web dev

License: MIT.
