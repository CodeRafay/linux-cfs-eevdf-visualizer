// Runs the simulations off the main thread so a slow laptop doesn't freeze while recording.
import { expand } from '@linux-cfs-eevdf-visualizer/engine';
import type { Config } from './config';
import { record, type Run } from './record';

export interface RunRequest {
  id: number;
  config: Config;
}

export interface RunReply {
  id: number;
  runs: Run[];
}

self.onmessage = ({ data: { id, config } }: MessageEvent<RunRequest>) => {
  const tasks = expand(config.workload, config.seed);
  const runs = config.schedulers.map((key) => record(tasks, key, config.hz, config.workload.duration));
  self.postMessage({ id, runs } satisfies RunReply);
};
