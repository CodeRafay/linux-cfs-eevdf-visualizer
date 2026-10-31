import { MLFQ_DEFAULTS, RR_TIMESLICE, type CfsView, type EevdfView, type MlfqView, type Ns, type TraceEntry } from '@linux-cfs-eevdf-visualizer/engine';
import { fmtMs } from '../config';
import { stepIndexAt, type Run } from '../record';
import { LagView } from './LagView';
import { QueueView, mlfqLabel } from './QueueView';
import { TreeView } from './TreeView';
import { Terms } from './Explain';

interface Props {
  run: Run;
  t: Ns;
}

// Scheduler internals for the focused run at the playhead.
export function Detail({ run, t }: Props) {
  const step = run.steps[stepIndexAt(run, t)]!;
  const name = (id: number) => run.result.tasks[id]?.name ?? `#${id}`;
  // every trace entry produced at this step's time (several events can share a time)
  const before = run.steps[stepIndexAt(run, step.time - 1)]!;
  const events = run.result.trace.slice(step.time === 0 ? 0 : before.traceEnd, step.traceEnd).filter((e) => e.type !== 'run');

  let body: React.ReactNode;
  if (run.key === 'cfs') {
    const v = step.view as CfsView;
    const badges: Record<number, string> = {};
    if (v.next !== null) badges[v.next] = 'next buddy';
    if (v.last !== null) badges[v.last] = (badges[v.last] ? badges[v.last] + ', ' : '') + 'last buddy';
    body = (
      <>
        <Running name={v.curr === null ? null : name(v.curr)} detail={v.curr === null ? '' : `v ${fmtMs(v.vruntime[v.curr]!)}`} extra={`min_vruntime ${fmtMs(v.minVruntime)}`} />
        <Terms terms={['cfs', 'runqueue', 'vruntime', 'minVruntime', 'weight', 'rbtree', 'leftmost', 'nil', 'buddy', 'sleeper', 'preemption']} />
        <TreeView tree={v.tree} name={name} highlight={v.runqueue[0] ?? null} highlightLabel="leftmost" badges={badges} />
        <p className="text-sm text-slate-500 dark:text-slate-400">
          The tree is keyed by vruntime. CFS picks the leftmost node (smallest vruntime) unless a next/last buddy is within wakeup_granularity of it
          (pick_next_entity, fair.c:5084 @ v6.5). The running task is not in the tree.
        </p>
      </>
    );
  } else if (run.key === 'eevdf') {
    const v = step.view as EevdfView;
    const byId = new Map(v.tasks.map((x) => [x.id, x]));
    const queued = v.tasks.filter((x) => x.id !== v.curr && x.eligible);
    const best = queued.reduce<(typeof queued)[number] | null>((b, x) => (!b || x.deadline < b.deadline ? x : b), null);
    const curr = v.curr === null ? undefined : byId.get(v.curr);
    body = (
      <>
        <Running
          name={v.curr === null ? null : name(v.curr)}
          detail={curr ? `v ${fmtMs(curr.vruntime)}, deadline ${fmtMs(curr.deadline)}${v.parity ? ', running to parity' : ''}` : ''}
          extra={`V ${fmtMs(v.V)}`}
        />
        <Terms terms={['eevdf', 'runqueue', 'vruntime', 'V', 'lag', 'eligible', 'request', 'deadline', 'minDeadline', 'parity', 'rbtree', 'nil']} />
        <TreeView tree={v.tree} name={name} highlight={best?.id ?? null} highlightLabel="earliest eligible deadline" dimmed={(id) => !byId.get(id)?.eligible} />
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Still keyed by vruntime, but each node also stores min_deadline of its subtree, so __pick_eevdf (fair.c:875 @ v6.6) finds the eligible task (v ≤ V, solid outline)
          with the earliest virtual deadline in O(log n). Dashed = not eligible. RUN_TO_PARITY keeps the running task until its deadline renews.
        </p>
        <LagView view={v} name={name} />
      </>
    );
  } else if (run.key === 'mlfq') {
    const v = step.view as MlfqView;
    body = (
      <>
        <Running name={step.curr === null ? null : name(step.curr)} detail="" extra="" />
        <Terms terms={['mlfq', 'runqueue', 'slice', 'preemption']} />
        <QueueView queues={v.levels.map((ids, i) => ({ label: mlfqLabel(i, MLFQ_DEFAULTS.quanta[i]!), ids }))} name={name} />
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Highest non-empty level runs, round robin within a level. A job is demoted once it has used its level&apos;s allotment, however often it slept
          (OSTEP ch. 8, Rule 4). Every {fmtMs(MLFQ_DEFAULTS.boostPeriod, 0)} all jobs go back to the top (Rule 5). Nice is ignored.
        </p>
      </>
    );
  } else if (run.key === 'rr') {
    body = (
      <>
        <Running name={step.curr === null ? null : name(step.curr)} detail="" extra="" />
        <Terms terms={['rr', 'runqueue', 'slice']} />
        <QueueView queues={[{ label: 'FIFO run queue (head first)', ids: step.view.runqueue }]} name={name} />
        <p className="text-sm text-slate-500 dark:text-slate-400">Round Robin: the head runs for a fixed quantum ({fmtMs(RR_TIMESLICE, 0)}), then goes to the tail. Nice is ignored.</p>
      </>
    );
  } else {
    // Any scheduler without a dedicated view: the generic SchedulerView every scheduler provides.
    body = (
      <>
        <Running name={step.curr === null ? null : name(step.curr)} detail="" extra="" />
        <QueueView queues={[{ label: 'Run queue (scheduler order)', ids: step.view.runqueue }]} name={name} />
        <p className="text-sm text-slate-500 dark:text-slate-400">This scheduler has no dedicated view yet; it shows the run queue in the order its view() reports.</p>
      </>
    );
  }

  return (
    <section className="flex min-w-0 flex-col gap-2 rounded border border-slate-300 p-3 dark:border-slate-700">
      <h2 className="font-semibold">{run.name} internals at {fmtMs(step.time)}</h2>
      {body}
      <div className="text-sm">
        <h3 className="font-semibold">Events at this time</h3>
        <ul className="font-mono text-xs">
          {events.length ? events.map((e, i) => <li key={i}>{describe(e, name)}</li>) : <li>none (start, or a tick that changed nothing)</li>}
        </ul>
      </div>
    </section>
  );
}

function Running({ name, detail, extra }: { name: string | null; detail: string; extra: string }) {
  return (
    <p className="text-sm">
      <span className="font-semibold">Running:</span> {name ?? 'idle'} {detail && <span className="text-slate-500 dark:text-slate-400">({detail})</span>}
      <span className="ml-3 text-slate-500 dark:text-slate-400">{extra}</span>
    </p>
  );
}

function describe(e: TraceEntry, name: (id: number) => string): string {
  switch (e.type) {
    case 'decision':
      return `pick ${e.picked === null ? 'idle' : name(e.picked)} (${e.reason})`;
    case 'ready':
      return `${name(e.taskId)} ${e.cause === 'arrive' ? 'arrives' : 'wakes up'}`;
    case 'block':
      return `${name(e.taskId)} blocks (I/O)`;
    case 'exit':
      return `${name(e.taskId)} exits`;
    default:
      return '';
  }
}
