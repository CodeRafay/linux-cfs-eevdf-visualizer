// Technical report: renders docs/report.pdf from results/bench/summary.json,
// results/validation/summary.json and a live test run, so every number in it is reproducible.
// `pnpm --filter @linux-cfs-eevdf-visualizer/bench report` (needs Chrome, Chromium or Edge; set CHROME_PATH to override).
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { BenchSummary, CompareSummary, ConfigResult, FileResult } from './types';

const ROOT = new URL('../../../', import.meta.url);
export const REPORT_PDF = new URL('docs/report.pdf', ROOT);
const IMG_DIR = new URL('docs/img/', ROOT).href;
const LINKS = { repo: 'https://github.com/CodeRafay/linux-cfs-eevdf-visualizer', demo: 'https://linux-cfs-eevdf-visualizer.vercel.app' };

export interface ReportInput {
  bench: BenchSummary;
  valid: CompareSummary;
  nTests: number;
  nTestFiles: number;
}

const must = <T>(x: T | undefined, what: string): T => {
  if (x === undefined) throw new Error(`report: missing ${what}`);
  return x;
};
type Cell = string | number;
const table = (head: string[], rows: Cell[][], cls = '') =>
  `<table class="${cls}"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const ms = (ns: number) => (ns / 1e6).toFixed(2);
const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
const j4 = (x: number) => x.toFixed(4);
const pp = (x: number) => x.toFixed(3);

export function renderReport({ bench, valid, nTests, nTestFiles }: ReportInput): string {
  const preset = (n: string) => must(bench.presets.find((p) => p.name === n), `preset ${n}`);
  const sch = (p: string, k: string) => must(preset(p).schedulers.find((s) => s.key === k), `${p}/${k}`);
  const tpl = (p: string, k: string, t: string) => must(sch(p, k).templates.find((x) => x.name === t), `${p}/${k}/${t}`);

  // Validation files ordered by kernel version (5.15 CFS, 6.6 EEVDF, 7.0 EEVDF runner)
  const ver = (u: string) => u.split(/[.-]/).slice(0, 2).map(Number) as [number, number];
  const files = [...valid.files].sort((a, b) => {
    const [x, y] = [ver(a.uname), ver(b.uname)];
    return x[0] - y[0] || x[1] - y[1];
  });
  const kname = (f: FileResult) => `${f.scheduler} ${f.uname.split('-')[0]}`;
  const envName = (f: FileResult) => (f.env.startsWith('github') ? 'GitHub runner, 2 vCPUs' : 'WSL2 laptop, 8 vCPUs');
  const fileWorst = (f: FileResult) => Math.max(...f.configs.map((c) => c.maxAbsErrorPp));
  const worstAll = Math.max(...files.map(fileWorst));
  const allPass = files.every((f) => f.configs.every((c) => c.pass));
  const nConfigs = files.reduce((a, f) => a + f.configs.length, 0);
  const repeats = must(must(files[0], 'validation file').configs[0], 'config').repeats;
  const cfsFile = must(files.find((f) => f.scheduler === 'CFS'), 'CFS file');
  const eevdfWsl = must(files.find((f) => f.scheduler === 'EEVDF' && !f.env.startsWith('github')), 'EEVDF WSL file');
  const runner = must(files.find((f) => f.env.startsWith('github')), 'runner file');
  const tun = (f: FileResult) => Object.entries(f.tunables).map(([k, v]) => `${k.replace(/_ns$/, '')} ${v / 1e6} ms`).join(', ');

  const first = must(bench.presets[0], 'first preset');
  const SCHEDS = first.schedulers.map((s) => s.key);
  const SNAME: Record<string, string> = Object.fromEntries(first.schedulers.map((s) => [s.key, s.name]));

  const validationTable = table(
    ['Kernel', 'Environment', 'HZ', 'Config', 'Workers (nice)', 'Mean |err|', 'Max |err|', 'CPU-0 util. (mean, min)', 'Result'],
    files.flatMap((f) =>
      f.configs.map((c) => [
        kname(f), envName(f), f.hz, c.name, c.tasks.map((t) => t.nice).join(', ').replace(/-/g, '−'),
        `${pp(c.meanAbsErrorPp)} pp`, `${pp(c.maxAbsErrorPp)} pp`,
        `${(c.utilisation.mean * 100).toFixed(1)}%, ${(c.utilisation.min * 100).toFixed(1)}%`, c.pass ? 'pass' : '<b>fail</b>',
      ]),
    ),
    'num',
  );

  const spreadOf = (f: FileResult): ConfigResult => must(f.configs.find((c) => c.name === 'spread'), 'spread');
  const spreadTable = table(
    ['nice', 'Theory w/Σw', ...files.flatMap((f) => [`${kname(f)} sim.`, `${kname(f)} kernel (± sd)`])],
    spreadOf(must(files[0], 'validation file')).tasks.map((t, i) => [
      String(t.nice).replace('-', '−'), pct(t.theory),
      ...files.flatMap((f) => {
        const x = must(spreadOf(f).tasks[i], `spread task ${i}`);
        return [pct(x.simulated), `${pct(x.measured.mean)} ± ${(x.measured.sd * 100).toFixed(2)}`];
      }),
    ]),
    'num',
  );

  const jainTable = table(['Workload', ...SCHEDS.map((k) => SNAME[k] ?? k)],
    bench.presets.map((p) => [p.name, ...SCHEDS.map((k) => { const s = sch(p.name, k); return `${j4(s.jain.mean)}${s.jain.sd ? ` ± ${j4(s.jain.sd)}` : ''}`; })]), 'num');
  const csTable = table(['Workload', ...SCHEDS.map((k) => SNAME[k] ?? k)],
    bench.presets.map((p) => [p.name, ...SCHEDS.map((k) => sch(p.name, k).contextSwitches.mean.toFixed(1))]), 'num');
  const groupTable = (pn: string) => table(['Task group', 'Scheduler', 'Share / expected', 'Latency p95', 'p99', 'Max starvation'],
    sch(pn, must(SCHEDS[0], 'scheduler')).templates.flatMap((t) => SCHEDS.map((k, i) => {
      const x = tpl(pn, k, t.name);
      return [i ? '' : `${t.name} (×${t.tasks})`, SNAME[k] ?? k, `${pct(x.share)} / ${pct(x.expectedShare)}`,
        x.latencyP95Ns == null ? '–' : `${ms(x.latencyP95Ns)} ms`, x.latencyP99Ns == null ? '–' : `${ms(x.latencyP99Ns)} ms`, `${ms(x.maxStarvationNs)} ms`];
    })), 'num');

  // Short-hands for numbers used in the prose
  const IB = 'interactive-vs-batch';
  const lat = (p: string, k: string, t: string) => ms(must(tpl(p, k, t).latencyP95Ns ?? undefined, `${p}/${k}/${t} latency`));
  const J = (p: string, k: string) => j4(sch(p, k).jain.mean);
  const CS = (p: string, k: string) => sch(p, k).contextSwitches.mean;
  const dur = (p: string) => preset(p).durationNs / 1e9;
  const img = (f: string) => IMG_DIR + f;

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>CFS vs EEVDF: technical report</title>
<style>
@page { size: A4; margin: 22mm 20mm 20mm 20mm; @bottom-center { content: counter(page); font: 9pt Georgia, serif; color: #555; } }
@page :first { @bottom-center { content: none; } }
body { font: 10.5pt/1.5 Georgia, 'Times New Roman', serif; color: #111; }
h1 { font-size: 16pt; margin: 18pt 0 6pt; }
.cover { break-after: page; }
h1.page { break-before: page; margin-top: 0; }
h2 { font-size: 12.5pt; margin: 14pt 0 4pt; }
h3 { font-size: 11pt; margin: 10pt 0 3pt; }
h1, h2, h3 { font-family: 'Segoe UI', Arial, sans-serif; break-after: avoid; }
p { margin: 0 0 7pt; text-align: justify; }
code { font: 9pt Consolas, monospace; background: #f3f3f3; padding: 0 2px; }
pre { font: 8.5pt/1.35 Consolas, monospace; background: #f6f6f6; border: 1px solid #ddd; padding: 6pt 8pt; white-space: pre-wrap; break-inside: avoid; }
table { border-collapse: collapse; margin: 6pt 0 4pt; font: 8.5pt/1.3 'Segoe UI', Arial, sans-serif; break-inside: avoid; }
th, td { border: 1px solid #bbb; padding: 2pt 5pt; text-align: left; vertical-align: top; }
th { background: #eef1f5; }
table.num td { font-variant-numeric: tabular-nums; }
.cap { font: italic 9pt Georgia, serif; color: #333; margin: 2pt 0 10pt; }
figure { margin: 8pt 0; text-align: center; break-inside: avoid; }
figure img { width: 88%; border: 1px solid #ccc; }
ul, ol { margin: 0 0 7pt 16pt; padding: 0; } li { margin-bottom: 2pt; }
.cover { text-align: center; padding-top: 60mm; }
.cover .kind { font: 12pt 'Segoe UI', Arial, sans-serif; color: #555; letter-spacing: .5px; }
.cover .title { font: bold 20pt/1.3 'Segoe UI', Arial, sans-serif; margin: 12mm 8mm 6mm; }
.cover .sub { font: 11.5pt Georgia, serif; color: #333; margin: 0 14mm; }
.cover .links { margin-top: 40mm; font: 9.5pt Consolas, monospace; color: #333; line-height: 1.8; }
.abstract { border-left: 3px solid #456; padding-left: 10pt; }
.toc ol { list-style: none; margin-left: 0; } .toc li { margin: 3pt 0; }
.toc a { color: #1a4d8f; text-decoration: none; }
.rq { margin-left: 12pt; }
</style></head><body>

<section class="cover">
  <div class="kind">TECHNICAL REPORT</div>
  <div class="title">CFS vs EEVDF: A Kernel-Faithful Simulator of the Linux Fair Scheduler, Validated Against Real Kernels</div>
  <div class="sub">A real-world systems engineering study of the Linux 6.6 scheduler change</div>
  <div class="links">Source code: ${LINKS.repo}<br>Live demo: ${LINKS.demo}</div>
</section>

<h1 style="margin-top:0">Abstract</h1>
<div class="abstract">
<p>Linux 6.6 replaced the Completely Fair Scheduler (CFS), which had scheduled every ordinary (<code>SCHED_NORMAL</code>) process, with Earliest Eligible Virtual Deadline First (EEVDF). The change affects every Linux system, yet the two schedulers are hard to compare: their decisions cannot be observed from user space, running both requires building and booting different kernels, and existing teaching simulators model textbook policies rather than the kernel's code. This project addresses that engineering problem. It builds a deterministic, single-CPU discrete-event simulator whose CFS and EEVDF models are ported from the kernel source (<code>kernel/sched/fair.c</code> at v6.5 and v6.6), including the red-black run queue, the weight table, the kernel's fixed-point arithmetic, lag, eligibility and virtual deadlines, with a file-and-line citation for every constant and formula. The model is then checked against real kernels: CPU-bound workers with different nice values were pinned to one CPU of a self-built Linux 5.15 kernel (CFS) and of Linux 6.6 and 7.0 kernels (EEVDF), and their measured CPU shares were compared with the simulator configured with each kernel's own tunables. All ${nConfigs} configurations ${allPass ? 'pass' : 'were scored against'} a pre-set 0.5 percentage-point threshold; the worst error was ${pp(worstAll)} pp. Using the validated model, the two schedulers are compared with Round Robin and MLFQ on six workloads. The main finding is a fairness/latency trade-off: with one interactive task against three CPU hogs, CFS wakes the interactive task with ${lat(IB, 'cfs', 'interactive')} ms p95 latency but divides the CPU unfairly (Jain index ${J(IB, 'cfs')}), while EEVDF keeps the division almost exactly fair (${J(IB, 'eevdf')}) at a cost of ${lat(IB, 'eevdf', 'interactive')} ms p95 latency. Both outcomes trace back to specific kernel mechanisms: CFS's sleeper credit and EEVDF's lag preservation. The simulator also ships as an interactive web visualizer.</p>
</div>

<div class="toc"><h2>Contents</h2><ol>
<!--TOC-->
</ol></div>

<h1 class="page">1 Introduction</h1>
<h2>1.1 Problem statement</h2>
<p>The CPU scheduler decides which runnable task runs next. For ordinary processes Linux used CFS up to version 6.5. From version 6.6 it uses EEVDF, an algorithm first published by Stoica and Abdel-Wahab in 1995 [4]. Both aim to divide the CPU in proportion to task weights derived from nice values, but they make different decisions about <em>when</em> a task runs, and therefore about latency, fairness over short intervals, and how often tasks are switched.</p>
<p>This is a <b>real-world systems engineering problem</b>: one change in the kernel alters the scheduling behaviour of every Linux machine, and engineers need to know what changes for their workloads. Three obstacles make that hard to establish:</p>
<ol>
<li><b>Limited observability.</b> From user space one sees only aggregates, such as total CPU time per process in <code>/proc/&lt;pid&gt;/schedstat</code>. The run queue, virtual runtimes, lag and deadlines cannot be watched.</li>
<li><b>Costly experimentation.</b> Comparing CFS and EEVDF on the same machine means building and booting two different kernels, and every run is affected by everything else on the machine.</li>
<li><b>Unfaithful models.</b> Scheduling simulators commonly used for teaching model textbook policies such as FCFS, SJF and Round Robin. They do not reproduce what the kernel actually does, so their conclusions cannot be checked against it.</li>
</ol>
<p>The engineering goal is therefore an executable model faithful enough to the kernel that its predictions can be tested against real kernels, and that can then be used to compare the two schedulers on identical, repeatable workloads.</p>

<h2>1.2 Research questions</h2>
<p class="rq"><b>RQ1 (fidelity).</b> Can a single-CPU discrete-event model, ported from kernel source, reproduce the CPU shares that real CFS and EEVDF kernels give to competing tasks?</p>
<p class="rq"><b>RQ2 (trade-off).</b> On identical workloads, how do CFS and EEVDF differ in fairness, scheduling latency and context switches, and which kernel mechanisms cause each difference?</p>
<p class="rq"><b>RQ3 (baselines).</b> How do both compare with the classical Round Robin and Multi-Level Feedback Queue (MLFQ) policies?</p>

<h2>1.3 Contributions</h2>
<ul>
<li>A <b>kernel-faithful simulator</b> of CFS (v6.5) and EEVDF (v6.6) in plain TypeScript. It ports <code>update_curr</code>, <code>place_entity</code>, <code>check_preempt_tick</code>, the wakeup-preemption rules, buddies, <code>avg_vruntime</code>, <code>entity_eligible</code> and a loop-for-loop <code>__pick_eevdf</code>, and reproduces the kernel's fixed-point <code>calc_delta_fair</code> bit for bit. Every constant and formula is cited to a kernel tag, file and line.</li>
<li>A <b>validation against real kernels</b>, including a CFS kernel (WSL 5.15) built for this purpose: ${nConfigs} configurations across three kernels, all within ${pp(worstAll)} percentage points of the simulator.</li>
<li>A <b>reproducible comparison</b> of CFS, EEVDF, Round Robin and MLFQ on six workloads over five seeds, which explains each difference through a specific kernel mechanism.</li>
<li>An <b>interactive visualizer</b> (React and D3, running fully in the browser) for stepping through the red-black tree, lag and deadlines event by event. It is deployed at ${LINKS.demo}.</li>
<li><b>Engineering discipline:</b> ${nTests} automated tests in ${nTestFiles} files; deterministic runs for a given seed; and every number in this report regenerated by a script in the repository (Appendix A).</li>
</ul>

<h1>2 Background: how Linux divides the CPU</h1>
<h2>2.1 Weights and virtual runtime</h2>
<p>Both schedulers turn a task's nice value (−20 to 19) into a weight using the kernel table <code>sched_prio_to_weight</code> [1, 2]. Nice 0 has weight 1024, and each nice step changes the weight by about 1.25×, so two always-runnable tasks at nice 0 and nice 5 should share the CPU as 1024 : 335. A task's <em>virtual runtime</em> (vruntime) advances more slowly the heavier the task is:</p>
<pre>vruntime += calc_delta_fair(delta_exec) = delta_exec × 1024 / w      (fair.c: update_curr)</pre>
<p>The kernel computes this division with a precomputed inverse table and a 64-bit multiply-and-shift (<code>__calc_delta</code>). The simulator reproduces this exactly, using <code>BigInt</code> for the one product that can exceed 2<sup>53</sup>. The base tunables are multiplied by <code>1 + ilog2(min(cpus, 8))</code> (<code>get_update_sysctl_factor</code>), which is 4 on an 8-vCPU machine.</p>

<h2>2.2 CFS (reference: Linux v6.5)</h2>
<ul>
<li><b>Run queue:</b> a red-black tree ordered by vruntime, with the leftmost (smallest) node cached. The running task is kept outside the tree.</li>
<li><b>Slices:</b> a scheduling period equal to <code>sched_latency</code> (or <code>nr × min_granularity</code> beyond 8 tasks) is divided by weight. On the tick, the running task is preempted once it has run longer than its slice (<code>check_preempt_tick</code>).</li>
<li><b>Placement:</b> a new task starts at <code>min_vruntime</code> plus one virtual slice (<code>START_DEBIT</code>). A waking task is placed at <code>max(own vruntime, min_vruntime − latency/2)</code> (<code>GENTLE_FAIR_SLEEPERS</code>), which is a <em>sleeper credit</em> that puts it near the left of the tree.</li>
<li><b>Wakeup preemption:</b> a woken task preempts the running one if it is behind it by more than the weight-scaled <code>wakeup_granularity</code>. Next and last <em>buddies</em> can override the leftmost pick to improve cache locality.</li>
</ul>

<h2>2.3 EEVDF (reference: Linux v6.6)</h2>
<ul>
<li><b>Virtual time:</b> V is the weight-averaged vruntime of all runnable tasks, including the running one (<code>avg_vruntime</code>).</li>
<li><b>Lag and eligibility:</b> a task's lag is <code>V − v<sub>i</sub></code>, how far behind its fair share it is. A task is <em>eligible</em> when its lag is ≥ 0. The kernel tests this without division (<code>entity_eligible</code>).</li>
<li><b>Virtual deadline:</b> each task requests a slice (the base slice, 0.75 ms × CPU factor). Its deadline is <code>v<sub>i</sub> + calc_delta_fair(slice)</code>.</li>
<li><b>Pick:</b> the eligible task with the earliest virtual deadline. It is found in O(log n) by walking a tree augmented with each subtree's minimum deadline (<code>__pick_eevdf</code>). With <code>RUN_TO_PARITY</code>, the running task keeps the CPU while it is eligible and still on its current request.</li>
<li><b>Placement:</b> on every enqueue a task is placed at <code>V − lag'</code>, where its saved lag is inflated by <code>(W + w<sub>i</sub>)/W</code> so that it keeps the same lag after joining. A sleeper therefore returns with the lag it left with, with no bonus and no penalty. The CFS sleeper credit, <code>START_DEBIT</code>, the buddies and the latency and granularity tunables are all removed.</li>
</ul>

<h2>2.4 Baselines</h2>
<p><b>Round Robin</b> uses a FIFO queue with a fixed quantum, by default Linux's <code>RR_TIMESLICE</code> of 100 ms [2]. It ignores weights and never preempts on wakeup. <b>MLFQ</b> follows the five rules of Arpaci-Dusseau's <em>Operating Systems: Three Easy Pieces</em>, ch. 8 [5], with 3 levels, quanta of 10/20/40 ms and a priority boost every 1 s. Neither is a model of a kernel scheduler; they provide reference points.</p>

<h1>3 Design and implementation</h1>
<h2>3.1 Architecture</h2>
<p>The project is a TypeScript monorepo with three packages. The engine has no dependencies, so the same code runs in the browser and in Node.</p>
<pre>packages/engine   discrete-event simulator: event queue, red-black tree,
                  CFS / EEVDF / RR / MLFQ, metrics (integer ns, seeded randomness)
packages/web      React + D3 visualizer; simulations run in a Web Worker
packages/bench    benchmark, real-kernel experiment (validate.sh), comparison (compare.ts)
results/          committed outputs of those scripts

WorkloadSpec ─expand(spec, seed)─▶ TaskSpec[]                 (the only random step)
TaskSpec[]   ─Simulation(tasks, scheduler, {hz, until})─▶ SimResult {tasks, trace, end}
SimResult    ─computeMetrics─▶ Metrics                         (deterministic)</pre>
<p>A scheduler is one file implementing a <code>Scheduler</code> interface modelled on the kernel's <code>struct sched_class</code>: <code>enqueue</code>, <code>dequeue</code>, <code>pickNext</code>, <code>putPrev</code>, <code>account</code>, <code>sliceEnd</code> and <code>checkPreemptWakeup</code>, plus <code>view()</code> for the visualizer.</p>

<h2>3.2 Simulation loop and determinism</h2>
<p>The loop processes five event types (<code>arrive</code>, <code>wake</code>, <code>burstEnd</code>, <code>sliceEnd</code>, <code>tick</code>) from a binary min-heap ordered by (time, sequence number). As in the kernel, the running task is charged (<code>update_curr</code>) before a waking task is placed, and it is never on the run queue. Slice expiry is noticed on a periodic tick at a configurable HZ, as in kernels with <code>HRTICK</code> disabled, which is the default in every tag examined. Wakeup preemption is immediate. All times are integer nanoseconds. Randomness enters only when a workload is expanded from a seed, so a given seed always produces the same trace, byte for byte.</p>

<h2>3.3 The CFS and EEVDF models</h2>
<p>The CFS model implements <code>update_curr</code>, <code>update_min_vruntime</code>, <code>__sched_period</code>, <code>sched_slice</code>, <code>place_entity</code> (START_DEBIT and GENTLE_FAIR_SLEEPERS), <code>check_preempt_tick</code>, <code>wakeup_preempt_entity</code> and <code>pick_next_entity</code> with the next and last buddies. The EEVDF model implements <code>avg_vruntime</code>, <code>entity_eligible</code>, <code>update_entity_lag</code> with its clamp, <code>place_entity</code> with lag inflation, <code>update_deadline</code>, the <code>min_deadline</code>-augmented tree, a loop-for-loop port of <code>__pick_eevdf</code> including RUN_TO_PARITY, and <code>check_preempt_wakeup</code>.</p>
<p><b>Computing V exactly.</b> The kernel keeps <code>Σ(v<sub>i</sub> − v<sub>0</sub>)·w<sub>i</sub></code> relative to <code>v<sub>0</sub> = min_vruntime</code> so that it fits in 64 bits. The model instead keeps <code>S = Σ v<sub>i</sub>·w<sub>i</sub></code> and <code>W = Σ w<sub>i</sub></code> as exact big integers. For integer v<sub>0</sub>, <code>⌊(S − v<sub>0</sub>W)/W⌋ + v<sub>0</sub> = ⌊S/W⌋</code> and <code>S − v<sub>0</sub>W ≥ (v<sub>i</sub> − v<sub>0</sub>)W ⇔ S ≥ v<sub>i</sub>W</code>, so V and every eligibility decision are identical to the kernel's. A unit test checks this against the kernel's formula on 1 000 random sets.</p>
<p>Two version details were confirmed in source rather than assumed. First, in v6.6 a new task ends up with a <em>full</em>-slice first deadline: <code>wake_up_new_task</code> re-places it without <code>ENQUEUE_INITIAL</code>, so the half-slice rule only takes effect from v6.12. Second, the v6.5 CFS caps the ideal runtime at <code>sched_latency</code> but 5.15 does not. Both are configuration switches in the model.</p>

<h2>3.4 Metrics</h2>
<p>Metrics are a pure function of the trace [docs/SCHEDULERS.md §5]:</p>
<ul>
<li><b>CPU share:</b> CPU time divided by busy time.</li>
<li><b>Expected share:</b> the weighted-fair share over the intervals in which the task was runnable. It equals <code>w<sub>i</sub>/Σw</code> for always-runnable tasks.</li>
<li><b>Jain's fairness index</b> over share/expected: 1 is perfectly fair, and 1/n means one task got everything.</li>
<li><b>Scheduling latency:</b> from a task becoming ready to its next run; p95 and p99 use the nearest-rank method.</li>
<li><b>Maximum starvation gap</b> and <b>context switches</b>.</li>
</ul>

<h2>3.5 Visualizer</h2>
<p>The web app compares up to four schedulers on the same workload and time axis. It can play, pause and step forwards or backwards. It draws the CFS red-black tree and EEVDF's virtual-time axis (V, eligibility, deadlines and lag), and it shows the benchmark and real-kernel results (Figures 1 and 2). The whole configuration is encoded in the URL, so a link reproduces a run exactly.</p>

<h2>3.6 Testing</h2>
<p>${nTests} tests in ${nTestFiles} files run in continuous integration together with lint, type checking and the production build. They cover:</p>
<ul>
<li><b>Data structures:</b> red-black tree invariants under random inserts and removals against a sorted-array oracle; balance on sorted inserts; FIFO tie-breaking in the event queue.</li>
<li><b>Kernel arithmetic:</b> <code>calc_delta_fair</code> against hand-traced values; the weight and inverse tables; the CPU scaling factor; <code>TICK_NSEC</code>.</li>
<li><b>Scheduling behaviour:</b> nice 0 vs nice 5 converging to 1024 : 335 under both CFS and EEVDF; slice lengths at HZ 100, HZ 250 and exact (HZ 0); sleeper placement; wakeup preemption; buddies; RUN_TO_PARITY.</li>
<li><b>EEVDF invariants at every step</b> over all presets, seeds and HZ settings: the pick matches a linear-scan oracle, the lag sum is zero, eligibility holds, and virtual lag stays bounded by one request plus one tick.</li>
<li><b>Determinism</b> for every scheduler and preset, and <b>metrics</b> against hand-computed traces.</li>
<li><b>Reproducibility:</b> tests regenerate <code>results/bench/summary.json</code> and <code>results/validation/summary.json</code> and fail if the committed copies differ.</li>
</ul>

<h1>4 Methodology</h1>
<h2>4.1 Real-kernel validation (RQ1)</h2>
<p><b>Claim tested:</b> with CPU-bound tasks pinned to one CPU, the simulator predicts the CPU share that a real kernel gives each task.</p>
<p><b>Environments.</b></p>
${table(['Kernel', 'Scheduler', 'Environment', 'HZ', 'Tunables (read from debugfs)'], files.map((f) => [`<code>${f.uname}</code>`, f.scheduler, envName(f), f.hz, tun(f)]))}
<p>The CFS kernel was built for this project, <b>unmodified</b>, from the Microsoft tag <code>linux-msft-wsl-5.15.167.4</code> with its stock configuration. It runs on the same laptop as the default WSL 6.6 kernel, so CFS and EEVDF are compared on identical hardware with only the kernel switched. The GitHub runner is a public cross-check that anyone can re-run.</p>
<p><b>Procedure</b> (<code>packages/bench/validate.sh</code>, run as root):</p>
<ol>
<li>Record the kernel version, HZ and scheduler tunables from debugfs. This also identifies the scheduler: <code>base_slice_ns</code> exists only on EEVDF, <code>latency_ns</code> only on CFS.</li>
<li>For each of three configurations, <b>pair</b> (nice 0, 5), <b>spread</b> (nice −10, −5, 0, 5, 10) and <b>equal</b> (three at nice 0), start one busy-loop worker per nice value with <code>nice -n K taskset -c 0</code>, and verify each worker's nice value.</li>
<li>After a 2 s warm-up, read each worker's CPU time (field 1 of <code>/proc/&lt;pid&gt;/schedstat</code>), wait a 10 s window, and read it again.</li>
<li>Repeat ${repeats} times with fresh workers.</li>
</ol>
<p><b>Scoring</b> (<code>packages/bench/src/compare.ts</code>): the measured share is each worker's fraction of the workers' total CPU time. The simulator runs the same workers with <em>the kernel's own</em> HZ and tunables, taken from the file header, over the same window. The error is measured mean minus simulated share, in percentage points (pp). The acceptance threshold is ${valid.thresholdPp} pp per worker. One nice step moves a share by several pp, so a wrong weight or a wrong formula would fail.</p>

<h2>4.2 Scheduler comparison (RQ2, RQ3)</h2>
<p><code>packages/bench/src/bench.ts</code> runs every workload under every scheduler for seeds ${bench.seeds.join(', ')} at HZ ${bench.hz}, with the same HZ for all schedulers so that differences come from the algorithm alone. The six workloads are:</p>
${table(['Workload', 'Description', 'Length'], bench.presets.map((p) => [p.name, p.description, `${p.durationNs / 1e9} s`]))}
<p>Workload parameters are illustrative inputs chosen to expose each behaviour, not measurements of real applications. Task-group values are means over seeds and over the group's tasks. Run-level values are reported as mean ± population standard deviation over the seeds.</p>

<h1>5 Results</h1>
<h2>5.1 The simulator matches real kernels (RQ1)</h2>
${validationTable}
<p class="cap">Table 1. Simulator vs real kernel, CPU shares. ${repeats} repeats of a 10 s window per configuration. Utilisation is the workers' share of CPU 0; the remainder went to other processes.</p>
<p>${allPass ? 'Every configuration passes.' : 'Not every configuration passes.'} The worst single-worker error is ${pp(fileWorst(cfsFile))} pp on CFS 5.15, ${pp(fileWorst(eevdfWsl))} pp on EEVDF 6.6, and ${pp(fileWorst(runner))} pp on the Linux 7.0 runner, against a threshold of ${valid.thresholdPp} pp. Table 2 shows the five-worker configuration in detail.</p>
${spreadTable}
<p class="cap">Table 2. The spread configuration: theory (w/Σw), simulator and kernel share per worker (± is the sample sd over repeats).</p>
<p>Most of the remaining error comes from the simulator's tick rounding rather than from kernel noise. Over a 10 s window, simulated shares move in steps of one tick (0.1% at HZ 100, 0.04% at HZ 250), while the kernel's repeat-to-repeat standard deviation is a few hundredths of a percentage point.</p>
<figure><img src="${img('real-kernels.png')}" alt="Real kernels tab"><figcaption class="cap">Figure 1. The visualizer's "Real kernels" tab: kernel share (bar, min–max whisker) vs simulator (tick) on EEVDF 6.6.</figcaption></figure>

<h2>5.2 Fairness across workloads</h2>
${jainTable}
<p class="cap">Table 3. Jain's fairness index over share/expected (1 = perfectly fair), mean ± sd over seeds ${bench.seeds[0]}–${bench.seeds.at(-1)}.</p>
${csTable}
<p class="cap">Table 4. Context switches per run (mean over seeds).</p>

<h2>5.3 Latency by task group</h2>
<h3>interactive-vs-batch</h3>
${groupTable(IB)}
<h3>mixed</h3>
${groupTable('mixed')}
<h3>many-short-vs-few-long</h3>
${groupTable('many-short-vs-few-long')}
<p class="cap">Tables 5–7. Per task group: CPU share vs expected weighted-fair share, scheduling latency p95 and p99 (mean of each task's percentile), and longest starvation gap.</p>
<figure><img src="${img('benchmarks.png')}" alt="Benchmarks tab"><figcaption class="cap">Figure 2. The visualizer's "Benchmarks" tab for interactive-vs-batch: latency by task group, fairness and context switches.</figcaption></figure>

<h1>6 Discussion</h1>
<h2>6.1 RQ1: fidelity</h2>
<p>For always-runnable tasks on one CPU, both real kernels divide the CPU according to the weight table to within hundredths of a percentage point, and the simulator configured with their tunables predicts the same division. This confirms the weight table, the fixed-point <code>calc_delta_fair</code> and the long-run behaviour of both pick rules. It also confirms that the two WSL kernels really run different schedulers: their debugfs tunables differ exactly as the source predicts.</p>

<h2>6.2 RQ2: CFS trades fairness for latency, EEVDF the reverse</h2>
<p><b>Interactive task against CPU hogs.</b> Under CFS the interactive task's p95 latency is ${lat(IB, 'cfs', 'interactive')} ms, but it receives ${pct(tpl(IB, 'cfs', 'interactive').share)} of the CPU against an expected ${pct(tpl(IB, 'cfs', 'interactive').expectedShare)}, and the Jain index falls to ${J(IB, 'cfs')}. The cause is CFS's sleeper credit: a waking task is placed at <code>min_vruntime − latency/2</code>, far to the left of the hogs, so it preempts at once and runs ahead of its fair share. EEVDF gives the interactive task ${pct(tpl(IB, 'eevdf', 'interactive').share)} against an expected ${pct(tpl(IB, 'eevdf', 'interactive').expectedShare)} (Jain ${J(IB, 'eevdf')}), but its p95 latency rises to ${lat(IB, 'eevdf', 'interactive')} ms. EEVDF places a waking task at <code>V − lag'</code>, so it returns with exactly the lag it left with and no bonus. RUN_TO_PARITY then lets an eligible running task finish its current request before the newcomer runs.</p>
<p><b>Mixed CPU and I/O tasks.</b> The same pattern holds. Under CFS the I/O tasks get ${pct(tpl('mixed', 'cfs', 'io').share)} each against an expected ${pct(tpl('mixed', 'cfs', 'io').expectedShare)}, with ${lat('mixed', 'cfs', 'io')} ms p95 latency (Jain ${J('mixed', 'cfs')}). Under EEVDF they get ${pct(tpl('mixed', 'eevdf', 'io').share)} against ${pct(tpl('mixed', 'eevdf', 'io').expectedShare)}, with ${lat('mixed', 'eevdf', 'io')} ms p95 latency (Jain ${J('mixed', 'eevdf')}).</p>
<p><b>New short jobs.</b> On many-short-vs-few-long, short jobs see ${lat('many-short-vs-few-long', 'cfs', 'short')} ms p95 latency under CFS against ${lat('many-short-vs-few-long', 'eevdf', 'short')} ms under EEVDF. CFS's <code>START_DEBIT</code> places a new task one virtual slice to the right of <code>min_vruntime</code>, behind the tasks already running. EEVDF places it at V with zero lag, so it is immediately eligible with an early deadline.</p>
<p><b>Context switches.</b> On cpu-bound, EEVDF switches ${CS('cpu-bound', 'eevdf')} times in ${dur('cpu-bound')} s against ${CS('cpu-bound', 'cfs')} for CFS. With three equal tasks, CFS gives each an ideal slice of 24 ms / 3 = 8 ms. EEVDF's 3 ms request is noticed on the next 4 ms tick at HZ 250, so it switches about twice as often. This buys lower latency (${lat('cpu-bound', 'eevdf', 'cpu')} ms against ${lat('cpu-bound', 'cfs', 'cpu')} ms p95) at the cost of more switches.</p>
<p><b>Weights.</b> On nice-spread, both kernel schedulers divide the CPU by weight (Jain ${J('nice-spread', 'cfs')} for CFS and ${J('nice-spread', 'eevdf')} for EEVDF), the same behaviour that was validated on real kernels in §5.1.</p>

<h2>6.3 RQ3: baselines</h2>
<p>Round Robin and MLFQ ignore nice values, so on nice-spread every task gets 20% and Jain falls to ${J('nice-spread', 'rr')} for both. Round Robin's 100 ms quantum makes it the worst choice for interactivity: the interactive task's p95 latency is ${lat(IB, 'rr', 'interactive')} ms. MLFQ starts every new job at top priority, which gives short jobs the lowest latency of all four (${lat('many-short-vs-few-long', 'mlfq', 'short')} ms p95), but it does not enforce weights. Only the two kernel schedulers honour nice values.</p>

<h2>6.4 What this means in practice</h2>
<p>The 6.6 switch makes CPU sharing among competing tasks more predictable. A task's share no longer depends on how often it sleeps; in the test suite EEVDF's virtual lag stays within one request plus one tick for CPU-bound task sets. The price is that a task waking up no longer jumps the queue: in these workloads its p95 wakeup latency is a few milliseconds rather than near zero. For latency-sensitive workloads on post-6.6 kernels this suggests looking at the base slice and the tick rate, which this simulator lets one explore before touching a real system.</p>

<h1>7 Limitations and threats to validity</h1>
<ul>
<li><b>Latency is validated only in the simulator.</b> The real-kernel experiment measures long-run CPU shares of always-running tasks, the one quantity that can be measured cleanly from user space. The latency, sleeper-placement and wakeup results in §5.3 rest on the source citations and the engine tests, not on real-kernel measurements. This is the main limitation of the study.</li>
<li><b>Scope of the model:</b> one CPU, one run queue and <code>SCHED_NORMAL</code> tasks only. There is no SMP load balancing, no cgroups or group scheduling, no PELT, no real-time classes, no cache effects, and context switches take zero time.</li>
<li><b>Versions:</b> CFS follows v6.5 and EEVDF follows v6.6. Later EEVDF changes, such as delayed dequeue in v6.12 and the 0.7 ms base slice in v6.15, are not modelled except for the new-task placement switch. The Linux 7.0 runner is therefore a cross-check, not a like-for-like comparison; it passes because always-running workers never exercise the sleep and wake paths that later kernels changed.</li>
<li><b>Environment:</b> WSL2 is a virtual machine. Hypervisor time stealing affects all workers on CPU 0 equally, which changes absolute CPU time but hardly the shares. The two WSL kernels also differ in HZ (100 vs 250). That does not affect long-run shares, but it would matter for any real-kernel latency comparison.</li>
<li><b>Workloads</b> are synthetic presets chosen to expose behaviours. They are not traces of real applications.</li>
<li><b>Expected share</b> for tasks that sleep is computed from the runnable intervals each schedule actually produced. It approximates, but is not, ideal generalised processor sharing.</li>
</ul>

<h1>8 Conclusion and future work</h1>
<p>This project set out to make the Linux 6.6 scheduler change measurable. A simulator ported from kernel source reproduces the CPU shares of real CFS and EEVDF kernels to within ${pp(worstAll)} percentage points across ${nConfigs} configurations (RQ1). With that confidence, comparing the schedulers on identical workloads shows a clear trade-off (RQ2). CFS's sleeper credit gives waking tasks near-zero latency but lets them take more than their fair share. EEVDF's lag preservation keeps shares almost exactly fair but makes waking tasks wait a few milliseconds. Both kernel schedulers dominate Round Robin and MLFQ on proportional sharing (RQ3).</p>
<p><b>Future work:</b></p>
<ul>
<li>Measure wakeup latency on the real CFS and EEVDF kernels, so the main trade-off is confirmed outside the simulator. <code>/proc/&lt;pid&gt;/schedstat</code> also reports run-queue wait time, which would give a kernel-side cross-check.</li>
<li>Model the post-6.6 EEVDF changes (delayed dequeue, custom slices).</li>
<li>Extend the model to multiple CPUs with load balancing.</li>
</ul>

<h1>References</h1>
<ol>
<li>Linux kernel source, <code>kernel/sched/fair.c</code>, <code>kernel/sched/core.c</code>, <code>kernel/sched/features.h</code>, tag v6.5. https://elixir.bootlin.com/linux/v6.5/source</li>
<li>Linux kernel source, same files, tag v6.6 (first release with EEVDF); also <code>include/linux/sched/rt.h</code>. https://elixir.bootlin.com/linux/v6.6/source</li>
<li>Microsoft WSL2 Linux kernel, tags <code>linux-msft-wsl-5.15.167.4</code> and <code>linux-msft-wsl-6.6.87.2</code>. https://github.com/microsoft/WSL2-Linux-Kernel</li>
<li>I. Stoica and H. Abdel-Wahab, <em>Earliest Eligible Virtual Deadline First: A Flexible and Accurate Mechanism for Proportional Share Resource Allocation</em>, Technical Report TR-95-22, Dept. of Computer Science, Old Dominion University, 1995.</li>
<li>R. H. Arpaci-Dusseau and A. C. Arpaci-Dusseau, <em>Operating Systems: Three Easy Pieces</em>, v1.10, ch. 8, "Scheduling: The Multi-Level Feedback Queue".</li>
</ol>

<h1 class="page">Appendix A: Reproduction and artifacts</h1>
<p>Everything below runs from a clone of the repository. There are <b>no kernel patches</b>: the CFS kernel was built unmodified from <code>linux-msft-wsl-5.15.167.4</code>, and the build steps are in <code>docs/VALIDATION.md</code> §1.</p>
${table(['Result', 'Command (from the repository root; Node 24+, pnpm 12)'], [
  ['Install, check, test, build', '<code>pnpm install &amp;&amp; pnpm lint &amp;&amp; pnpm typecheck &amp;&amp; pnpm test &amp;&amp; pnpm build</code>'],
  ['Run the visualizer offline', '<code>pnpm demo</code> → http://localhost:4400'],
  ['Benchmark → <code>results/bench/</code> (Tables 3–7)', '<code>pnpm --filter @linux-cfs-eevdf-visualizer/bench bench</code>'],
  ['Real-kernel experiment → <code>results/validation/*.csv</code>', '<code>sudo bash packages/bench/validate.sh &lt;label&gt;</code> (on the kernel under test)'],
  ['Simulator vs kernel → <code>results/validation/summary.json</code> (Tables 1–2)', '<code>pnpm --filter @linux-cfs-eevdf-visualizer/bench compare</code>'],
  ['This report → <code>docs/report.pdf</code>', '<code>pnpm --filter @linux-cfs-eevdf-visualizer/bench report</code>'],
])}
<p>Further documentation in the repository: <code>docs/SCHEDULERS.md</code> (every constant and formula with tag and line citations), <code>docs/VALIDATION.md</code> (kernel build, experiment, full results) and <code>docs/ARCHITECTURE.md</code>.</p>

<h1>Appendix B: Kernel source map</h1>
<p>Key kernel functions modelled and where they are defined (<code>fair.c</code> = <code>kernel/sched/fair.c</code>). Full citations are in <code>docs/SCHEDULERS.md</code>.</p>
${table(['Function / constant', 'Role', 'Location'], [
  ['<code>sched_prio_to_weight</code>', 'nice → weight table', 'core.c:11495 @ v6.5; core.c:11542 @ v6.6'],
  ['<code>__calc_delta</code> / <code>calc_delta_fair</code>', 'fixed-point delta × 1024 / w', 'fair.c:323 / 709 @ v6.5; fair.c:281 / 311 @ v6.6'],
  ['<code>get_update_sysctl_factor</code>', 'tunable scaling 1 + ilog2(min(cpus, 8))', 'fair.c:253 @ v6.5; fair.c:213 @ v6.6'],
  ['<code>HRTICK</code> feature (false)', 'slice expiry checked on the tick', 'features.h:40 @ v6.5; features.h:29 @ v6.6'],
  ['<code>update_min_vruntime</code>', 'CFS: monotonic min_vruntime', 'fair.c:607 @ v6.5'],
  ['<code>__sched_period</code> / <code>sched_slice</code>', 'CFS: period and weighted slice', 'fair.c:725 / 741 @ v6.5'],
  ['<code>update_curr</code>', 'charge runtime, advance vruntime', 'fair.c:897 @ v6.5'],
  ['<code>place_entity</code>', 'CFS: START_DEBIT, sleeper credit', 'fair.c:4732 @ v6.5'],
  ['<code>check_preempt_tick</code>', 'CFS: tick preemption', 'fair.c:4993 @ v6.5'],
  ['<code>pick_next_entity</code>', 'CFS: leftmost + buddies', 'fair.c:5084 @ v6.5'],
  ['<code>wakeup_gran</code> / <code>wakeup_preempt_entity</code>', 'CFS: wakeup preemption', 'fair.c:7850 / 7885 @ v6.5'],
  ['<code>avg_vruntime</code>', 'EEVDF: virtual time V', 'fair.c:671 @ v6.6'],
  ['<code>update_entity_lag</code>', 'EEVDF: lag with clamp', 'fair.c:710 @ v6.6'],
  ['<code>entity_eligible</code>', 'EEVDF: lag ≥ 0 without division', 'fair.c:738 @ v6.6'],
  ['<code>min_deadline_update</code>', 'EEVDF: tree augmentation', 'fair.c:813 @ v6.6'],
  ['<code>__pick_eevdf</code> / <code>pick_eevdf</code>', 'EEVDF: earliest eligible deadline', 'fair.c:875 / 969 @ v6.6'],
  ['<code>update_deadline</code>', 'EEVDF: new request, reschedule', 'fair.c:1019 @ v6.6'],
  ['<code>place_entity</code>', 'EEVDF: lag-preserving placement', 'fair.c:4974 @ v6.6'],
  ['<code>check_preempt_wakeup</code>', 'EEVDF: wakeup preemption', 'fair.c:8055 @ v6.6'],
  ['<code>RR_TIMESLICE</code>', 'Round Robin quantum, 100 ms', 'include/linux/sched/rt.h:57 @ v6.6'],
])}
</body></html>
`;

  // Contents: every chapter heading after the abstract gets an id and a link in the list
  const sections: { id: string; text: string }[] = [];
  const linked = html
    .replace(/<h1([^>]*)>([^<]+)<\/h1>/g, (m, attrs: string, text: string) => {
      if (text === 'Abstract') return m;
      const id = `sec${sections.length + 1}`;
      sections.push({ id, text });
      return `<h1 id="${id}"${attrs}>${text}</h1>`;
    })
    .replace('<!--TOC-->', () => sections.map((s) => `<li><a href="#${s.id}">${s.text}</a></li>`).join(''));
  if (sections.length < 8) throw new Error(`report: found only ${sections.length} chapter headings for the contents`);
  return linked;
}

// Chrome, Chromium or Edge, whichever is installed; CHROME_PATH wins.
function findBrowser(): string {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  const found = candidates.find((p) => p && existsSync(p));
  if (!found) throw new Error('no Chrome, Chromium or Edge found: set CHROME_PATH');
  return found;
}

// Prints the HTML to PDF with headless Chromium; page numbers come from CSS @page margin boxes.
export function printPdf(html: string, pdf: URL): void {
  const dir = mkdtempSync(join(tmpdir(), 'report-'));
  try {
    const page = join(dir, 'report.html');
    writeFileSync(page, html);
    rmSync(pdf, { force: true });
    execFileSync(findBrowser(), ['--headless', '--disable-gpu', '--no-pdf-header-footer', '--generate-pdf-document-outline', `--user-data-dir=${join(dir, 'profile')}`, `--print-to-pdf=${fileURLToPath(pdf)}`, pathToFileURL(page).href], { stdio: 'ignore', timeout: 120_000 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (!existsSync(pdf) || statSync(pdf).size < 10_000) throw new Error('report: the PDF was not written');
}

// Test counts come from a real run, which must pass.
export function testCounts(output: string): { nTests: number; nTestFiles: number } {
  const sum = (re: RegExp) => [...output.matchAll(re)].reduce((a, m) => a + Number(m[1]), 0);
  const nTests = sum(/^\s*Tests\s+(\d+) passed/gm);
  const nTestFiles = sum(/^\s*Test Files\s+(\d+) passed/gm);
  if (/failed/i.test(output) || !nTests) throw new Error('report: the tests did not all pass');
  return { nTests, nTestFiles };
}

export const readSummary = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, ROOT), 'utf8')) as T;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log('running the test suite for the test counts ...');
  const output = execSync('pnpm test', { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
  const html = renderReport({
    bench: readSummary<BenchSummary>('results/bench/summary.json'),
    valid: readSummary<CompareSummary>('results/validation/summary.json'),
    ...testCounts(output),
  });
  printPdf(html, REPORT_PDF);
  console.log(`wrote docs/report.pdf (${(statSync(REPORT_PDF).size / 1024).toFixed(0)} KB)`);
}
