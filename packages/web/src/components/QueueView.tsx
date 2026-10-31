import { fmtMs, taskColor } from '../config';

interface Props {
  queues: { label: string; ids: number[] }[]; // shown top to bottom, each head first
  name: (id: number) => string;
}

// FIFO run queues: one for RR, one per priority level for MLFQ.
export function QueueView({ queues, name }: Props) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      {queues.map((q) => (
        <div key={q.label} className="flex flex-wrap items-center gap-1">
          <span className="w-44 shrink-0 text-slate-500 dark:text-slate-400">{q.label}</span>
          {q.ids.length ? q.ids.map((id) => (
            <span key={id} className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-0.5 text-xs dark:border-slate-600">
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: taskColor(id) }} />
              {name(id)}
            </span>
          )) : <span className="text-xs text-slate-500 dark:text-slate-400">empty</span>}
        </div>
      ))}
    </div>
  );
}

export const mlfqLabel = (level: number, quantum: number) => `level ${level} (quantum ${fmtMs(quantum, 0)})`;
