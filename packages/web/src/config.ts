import { PRESETS, type Ns, type WorkloadSpec } from '@linux-cfs-eevdf-visualizer/engine';

// Everything that determines a set of runs. Runs are deterministic, so this is all a shared link needs.
export interface Config {
  workload: WorkloadSpec;
  seed: number;
  hz: number; // one tick rate for every scheduler, so a comparison differs only in the algorithm
  schedulers: string[]; // SCHEDULERS keys, 1-4
}

export const HZ_OPTIONS = [0, 100, 250, 1000];
export const MAX_SCHEDULERS = 4;

export const DEFAULT_CONFIG: Config = {
  workload: PRESETS.find((p) => p.name === 'interactive-vs-batch')!,
  seed: 1,
  hz: 250,
  schedulers: ['cfs', 'eevdf'],
};

// Same colour for a task in every view. Golden-angle steps keep neighbouring ids apart; hues stay in
// 30-330 so no task looks like a red tree node.
export const taskColor = (id: number) => `hsl(${Math.round(30 + ((id * 137.508) % 300))} 65% 48%)`;

export const fmtMs = (ns: Ns, digits = 3) => `${(ns / 1e6).toFixed(digits)} ms`;

// Colour of a scheduler in the result charts (CSS variables in index.css, light and dark steps);
// a scheduler without its own token is drawn in neutral grey.
export const schedulerColor = (key: string) => `var(--sched-${key}, #64748b)`;
