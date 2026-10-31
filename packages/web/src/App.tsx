import type { Ns } from '@linux-cfs-eevdf-visualizer/engine';
import { useEffect, useState } from 'react';
import { Controls } from './components/Controls';
import { Detail } from './components/Detail';
import { Metrics } from './components/Metrics';
import { BenchView } from './components/BenchView';
import { Editor } from './components/Editor';
import { Explain } from './components/Explain';
import { Timeline } from './components/Timeline';
import { ValidationView } from './components/ValidationView';
import { DEFAULT_CONFIG, type Config } from './config';
import { nextStepTime, prevStepTime } from './record';
import { decodeState, encodeState } from './share';
import { useRuns } from './useRuns';

// The config in the URL hash (#s=...), or the default plus an error if the link is bad.
function fromHash(): { config: Config; error: string | null } {
  const m = /^#s=(.+)$/.exec(location.hash);
  if (!m) return { config: DEFAULT_CONFIG, error: null };
  const r = decodeState(m[1]!);
  return r.ok ? { config: r.config, error: null } : { config: DEFAULT_CONFIG, error: `Could not load the shared link: ${r.error}. Showing the default workload.` };
}

const TABS = [
  ['sim', 'Simulator'],
  ['bench', 'Benchmarks'],
  ['kernel', 'Real kernels'],
] as const;

export function App() {
  const [loaded] = useState(fromHash);
  const [config, setConfig] = useState<Config>(loaded.config);
  const [linkError, setLinkError] = useState(loaded.error);
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('sim');
  const [t, setT] = useState<Ns>(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(0.01);
  const [windowNs, setWindowNs] = useState<Ns>(50e6);
  const [focus, setFocus] = useState(0);

  const runs = useRuns(config); // null while the worker simulates
  const end = runs ? Math.max(...runs.map((r) => r.result.end)) : 0;
  const focused = runs?.[Math.min(focus, runs.length - 1)];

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

  // Keep the URL in sync (replaceState fires no hashchange); follow links pasted into this tab.
  useEffect(() => history.replaceState(null, '', `#s=${encodeState(config)}`), [config]);
  useEffect(() => {
    const onHash = () => {
      const r = fromHash();
      setLinkError(r.error);
      change(r.config);
    };
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);
  const copyLink = () => {
    void navigator.clipboard?.writeText(location.href).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const play = (on: boolean) => {
    if (on && t >= end) setT(0);
    setPlaying(on);
  };

  function change(c: Config) {
    setConfig(c);
    setT(0);
    setPlaying(false);
  }
  const step = (dir: -1 | 1) => {
    if (!focused) return;
    setPlaying(false);
    setT(dir > 0 ? (nextStepTime(focused, t) ?? end) : prevStepTime(focused, t));
  };

  const from = windowNs === Infinity ? 0 : Math.max(0, Math.min(t - windowNs / 2, end - windowNs));
  const to = windowNs === Infinity ? end : from + windowNs;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-3 p-4">
      <header className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-xl font-bold">Linux CFS &amp; EEVDF Visualizer</h1>
        <p className="text-slate-600 dark:text-slate-400">models kernel v6.5 (CFS) and v6.6 (EEVDF)</p>
        <span className="rounded bg-amber-100 px-2 text-sm text-amber-900">Single CPU model</span>
        <button className="ml-auto rounded border border-slate-300 px-2 py-1 text-sm hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800" onClick={copyLink}>
          {copied ? 'Link copied' : 'Copy link to this run'}
        </button>
      </header>
      <details open className="rounded border border-sky-300 bg-sky-50 p-3 text-sm dark:border-sky-800 dark:bg-sky-950">
        <summary className="cursor-pointer font-semibold">New here? Start here</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>
            Pick a workload<Explain term="workload" /> and tick the schedulers to compare. Each task<Explain term="task" /> needs the CPU for a while, then
            sleeps.
          </li>
          <li>
            Press ▶ play or step ▶ and watch the timelines<Explain term="timeline" />. Only one bar is coloured at a time: there is one CPU
            <Explain term="singleCpu" />.
          </li>
          <li>
            Click a scheduler&apos;s name to look inside it below. CFS<Explain term="cfs" /> and EEVDF<Explain term="eevdf" /> keep waiting tasks in a
            red-black tree<Explain term="rbtree" /> sorted by vruntime<Explain term="vruntime" />.
          </li>
          <li>
            Try the <em>nice-spread</em> workload: tasks with different nice<Explain term="nice" /> values get different CPU shares under CFS and EEVDF, but
            equal shares under Round Robin.
          </li>
          <li>
            Scroll to the metrics: compare each task&apos;s share with its expected share<Explain term="expectedShare" />, and the latency
            <Explain term="latency" /> of the interactive task in <em>interactive-vs-batch</em>.
          </li>
        </ol>
        <p className="mt-2 text-slate-600 dark:text-slate-400">Every ? button explains the word next to it.</p>
      </details>
      {linkError && <p role="alert" className="rounded bg-red-100 px-3 py-2 text-sm text-red-900">{linkError}</p>}
      <nav role="tablist" className="flex gap-1 border-b border-slate-300 dark:border-slate-700">
        {TABS.map(([k, label]) => (
          <button
            key={k}
            id={`tab-${k}`}
            role="tab"
            aria-selected={tab === k}
            aria-controls="tabpanel"
            onClick={() => setTab(k)}
            className={`-mb-px rounded-t border px-3 py-1.5 text-sm ${tab === k ? 'border-slate-300 border-b-white bg-white font-semibold dark:border-slate-700 dark:border-b-slate-950 dark:bg-slate-950' : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-current'}`}
          >
            {label}
          </button>
        ))}
      </nav>
      <div id="tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="flex min-w-0 flex-col gap-3">
        {tab === 'bench' && <BenchView />}
        {tab === 'kernel' && <ValidationView />}
        {tab === 'sim' && (
          <>
            <Editor config={config} onChange={change} />
            {!runs || !focused ? (
              <p role="status" className="rounded border border-dashed border-slate-400 p-4 text-sm text-slate-500 dark:text-slate-400">Simulating…</p>
            ) : (
              <>
                <Controls t={t} end={end} playing={playing} speed={speed} windowNs={windowNs} onSeek={(v) => { setPlaying(false); setT(v); }} onPlay={play} onStep={step} onSpeed={setSpeed} onWindow={setWindowNs} />
                <div className="flex flex-col gap-3">
                  {runs.map((run, i) => (
                    <Timeline key={run.key} run={run} t={t} from={from} to={to} focused={run === focused} onFocus={() => setFocus(i)} onSeek={(v) => { setPlaying(false); setT(v); }} />
                  ))}
                </div>
                <Detail run={focused} t={t} />
                <Metrics runs={runs} config={config} />
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
