# CFS-Viz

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

## Develop

    pnpm install
    pnpm lint && pnpm typecheck && pnpm test && pnpm build
    pnpm --filter @cfs-viz/web dev

License: MIT.
