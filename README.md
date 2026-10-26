# CFS-Viz

A browser-based simulator and visualizer of the Linux Completely Fair Scheduler (CFS) and its successor EEVDF, compared against Round Robin and MLFQ baselines. **Single CPU model.**

Work in progress. See `docs/`.

## Develop

    pnpm install
    pnpm lint && pnpm typecheck && pnpm test && pnpm build
    pnpm --filter @cfs-viz/web dev

License: MIT.
