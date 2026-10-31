import type { Ns } from '@linux-cfs-eevdf-visualizer/engine';
import { fmtMs } from '../config';
import { Explain } from './Explain';

export const SPEEDS = [0.001, 0.01, 0.1, 1]; // simulated seconds per real second
export const WINDOWS: { label: string; ns: Ns }[] = [
  { label: '10 ms', ns: 10e6 },
  { label: '50 ms', ns: 50e6 },
  { label: '200 ms', ns: 200e6 },
  { label: 'all', ns: Infinity },
];

interface Props {
  t: Ns;
  end: Ns;
  playing: boolean;
  speed: number;
  windowNs: Ns;
  onSeek: (t: Ns) => void;
  onPlay: (playing: boolean) => void;
  onStep: (dir: -1 | 1) => void;
  onSpeed: (s: number) => void;
  onWindow: (w: Ns) => void;
}

const btn = 'rounded border border-slate-300 px-2 py-1 hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800';

export function Controls({ t, end, playing, speed, windowNs, onSeek, onPlay, onStep, onSpeed, onWindow }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <button className={btn} onClick={() => onSeek(0)} aria-label="Back to start">⏮</button>
      <button className={btn} onClick={() => onStep(-1)} aria-label="Step back to the previous event">◀ step</button>
      <button className={btn} onClick={() => onPlay(!playing)} aria-label={playing ? 'Pause' : 'Play'}>{playing ? '⏸ pause' : '▶ play'}</button>
      <button className={btn} onClick={() => onStep(1)} aria-label="Step forward to the next event">step ▶</button>
      <Explain term="step" />
      <label className="flex items-center gap-1">
        speed
        <select className={btn} value={speed} onChange={(e) => onSpeed(Number(e.target.value))}>
          {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
        </select>
      </label>
      <label className="flex items-center gap-1">
        window<Explain term="window" />
        <select className={btn} value={windowNs} onChange={(e) => onWindow(Number(e.target.value))}>
          {WINDOWS.map((w) => <option key={w.label} value={w.ns}>{w.label}</option>)}
        </select>
      </label>
      <input
        type="range"
        className="min-w-40 flex-1"
        min={0}
        max={end}
        step={1000}
        value={t}
        onChange={(e) => onSeek(Number(e.target.value))}
        aria-label="Simulated time"
      />
      <span className="font-mono tabular-nums">{fmtMs(t)} / {fmtMs(end, 0)}</span>
    </div>
  );
}
