import { expand, type Ns } from '@cfs-viz/engine';
import { useEffect, useMemo, useState } from 'react';
import { Controls } from './components/Controls';
import { Detail } from './components/Detail';
import { Metrics } from './components/Metrics';
import { Editor } from './components/Editor';
import { Timeline } from './components/Timeline';
import { DEFAULT_CONFIG, type Config } from './config';
import { nextStepTime, prevStepTime, record } from './record';

export function App() {
  const [config, setConfig] = useState<Config>(DEFAULT_CONFIG);
  const [t, setT] = useState<Ns>(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(0.01);
  const [windowNs, setWindowNs] = useState<Ns>(50e6);
  const [focus, setFocus] = useState(0);

  const runs = useMemo(() => {
    const tasks = expand(config.workload, config.seed);
    return config.schedulers.map((key) => record(tasks, key, config.hz, config.workload.duration));
  }, [config]);
  const end = Math.max(...runs.map((r) => r.result.end));
  const focused = runs[Math.min(focus, runs.length - 1)]!;

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let id = requestAnimationFrame(function frame(now) {
      const dt = (now - last) * 1e6 * speed; // real ms -> simulated ns
      last = now;
      setT((cur) => Math.min(end, Math.round(cur + dt)));
      id = requestAnimationFrame(frame);
    });
    return () => cancelAnimationFrame(id);
  }, [playing, speed, end]);
  useEffect(() => {
    if (playing && t >= end) setPlaying(false);
  }, [playing, t, end]);

  const play = (on: boolean) => {
    if (on && t >= end) setT(0);
    setPlaying(on);
  };

  const change = (c: Config) => {
    setConfig(c);
    setT(0);
    setPlaying(false);
  };
  const step = (dir: -1 | 1) => {
    setPlaying(false);
    setT(dir > 0 ? (nextStepTime(focused, t) ?? end) : prevStepTime(focused, t));
  };

  const from = windowNs === Infinity ? 0 : Math.max(0, Math.min(t - windowNs / 2, end - windowNs));
  const to = windowNs === Infinity ? end : from + windowNs;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-3 p-4">
      <header className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-xl font-bold">CFS-Viz</h1>
        <p className="text-slate-600 dark:text-slate-400">Linux CFS (v6.5) and EEVDF (v6.6) simulator</p>
        <span className="rounded bg-amber-100 px-2 text-sm text-amber-900">Single CPU model</span>
      </header>
      <Editor config={config} onChange={change} />
      <Controls t={t} end={end} playing={playing} speed={speed} windowNs={windowNs} onSeek={(v) => { setPlaying(false); setT(v); }} onPlay={play} onStep={step} onSpeed={setSpeed} onWindow={setWindowNs} />
      <div className="flex flex-col gap-3">
        {runs.map((run, i) => (
          <Timeline key={run.key} run={run} t={t} from={from} to={to} focused={run === focused} onFocus={() => setFocus(i)} onSeek={(v) => { setPlaying(false); setT(v); }} />
        ))}
      </div>
      <Detail run={focused} t={t} />
      <Metrics runs={runs} config={config} />
    </div>
  );
}
