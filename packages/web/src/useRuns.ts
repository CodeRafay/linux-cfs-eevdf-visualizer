import { useEffect, useRef, useState } from 'react';
import type { Config } from './config';
import type { Run } from './record';
import type { RunReply, RunRequest } from './recordWorker';

// The recorded runs for a config, computed in a Web Worker; null while a run is in progress.
// Replies to older configs are dropped by id, so a quick change never shows stale runs.
export function useRuns(config: Config): Run[] | null {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const worker = useRef<Worker | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    const w = new Worker(new URL('./recordWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<RunReply>) => {
      if (data.id === latest.current) setRuns(data.runs);
    };
    worker.current = w;
    return () => w.terminate();
  }, []);

  useEffect(() => {
    const id = ++latest.current;
    setRuns(null);
    worker.current?.postMessage({ id, config } satisfies RunRequest);
  }, [config]);

  return runs;
}
