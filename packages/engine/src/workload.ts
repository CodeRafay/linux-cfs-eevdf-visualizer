import { mulberry32, randInt, type Rng } from './prng';
import type { Ns, TaskSpec } from './types';

export const MS: Ns = 1_000_000;

export type DistSpec = { fixed: Ns } | { uniform: [Ns, Ns] } | { exp: Ns }; // exp: mean

export interface TaskTemplate {
  name: string;
  count?: number; // default 1
  nice: number;
  arrival: DistSpec;
  cycles: number; // number of cpu bursts; each but the last is followed by an io sleep
  cpu: DistSpec;
  io: DistSpec;
}

export interface WorkloadSpec {
  name: string;
  description: string;
  duration: Ns; // suggested simulation length
  tasks: TaskTemplate[];
}

// Draws are rounded to integer ns. cpu/io are at least 1 ns so every burst and sleep
// is a real event; arrival may be 0.
function sample(rng: Rng, d: DistSpec, min: number): Ns {
  let x: number;
  if ('fixed' in d) x = d.fixed;
  else if ('uniform' in d) x = randInt(rng, d.uniform[0], d.uniform[1]);
  else x = Math.round(-d.exp * Math.log(1 - rng())); // inverse-CDF exponential
  return Math.max(min, x);
}

// The only place randomness enters a run: same spec + seed -> identical tasks.
export function expand(spec: WorkloadSpec, seed: number): TaskSpec[] {
  const rng = mulberry32(seed);
  const out: TaskSpec[] = [];
  for (const tpl of spec.tasks) {
    const count = tpl.count ?? 1;
    for (let k = 0; k < count; k++) {
      const bursts = Array.from({ length: tpl.cycles }, (_, i) => ({
        cpu: sample(rng, tpl.cpu, 1),
        io: i === tpl.cycles - 1 ? 0 : sample(rng, tpl.io, 1),
      }));
      out.push({
        id: out.length,
        name: count > 1 ? `${tpl.name}-${k}` : tpl.name,
        arrival: sample(rng, tpl.arrival, 0),
        nice: tpl.nice,
        bursts,
      });
    }
  }
  return out;
}

// Preset parameters are illustrative inputs chosen to show each behaviour, not measurements.
const at0: DistSpec = { fixed: 0 };
const cpuHog = (name: string, nice: number, count = 1): TaskTemplate => ({
  name, count, nice, arrival: at0, cycles: 1, cpu: { fixed: 60_000 * MS }, io: { fixed: 0 },
});
const ioTask = (name: string, count: number, cpuMean: Ns, ioMean: Ns): TaskTemplate => ({
  name, count, nice: 0, arrival: at0, cycles: 10_000, cpu: { exp: cpuMean }, io: { exp: ioMean },
});

export const PRESETS: WorkloadSpec[] = [
  {
    name: 'cpu-bound',
    description: 'Three always-runnable nice-0 tasks: shares should be equal.',
    duration: 3000 * MS,
    tasks: [cpuHog('cpu', 0, 3)],
  },
  {
    name: 'io-bound',
    description: 'Four tasks with short CPU bursts (mean 1 ms) and long sleeps (mean 10 ms).',
    duration: 3000 * MS,
    tasks: [ioTask('io', 4, 1 * MS, 10 * MS)],
  },
  {
    name: 'mixed',
    description: 'Two CPU hogs and two I/O-bound tasks.',
    duration: 3000 * MS,
    tasks: [cpuHog('cpu', 0, 2), ioTask('io', 2, 1 * MS, 10 * MS)],
  },
  {
    name: 'interactive-vs-batch',
    description: 'One interactive task (0.5 ms bursts, 20 ms think time) against three CPU hogs: watch its latency.',
    duration: 3000 * MS,
    tasks: [ioTask('interactive', 1, MS / 2, 20 * MS), cpuHog('batch', 0, 3)],
  },
  {
    name: 'many-short-vs-few-long',
    description: 'Twenty short jobs (1-5 ms) arriving over the first second, plus two long 2 s jobs.',
    duration: 5000 * MS,
    tasks: [
      { name: 'short', count: 20, nice: 0, arrival: { uniform: [0, 1000 * MS] }, cycles: 1, cpu: { uniform: [1 * MS, 5 * MS] }, io: { fixed: 0 } },
      { name: 'long', count: 2, nice: 0, arrival: at0, cycles: 1, cpu: { fixed: 2000 * MS }, io: { fixed: 0 } },
    ],
  },
  {
    name: 'nice-spread',
    description: 'Five CPU hogs at nice -10, -5, 0, 5, 10: shares should follow the weight table.',
    duration: 5000 * MS,
    tasks: [-10, -5, 0, 5, 10].map((n) => cpuHog(`nice${n}`, n)),
  },
];
