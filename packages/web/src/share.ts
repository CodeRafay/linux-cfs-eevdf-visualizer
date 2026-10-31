// A run configuration as a URL hash (#s=<base64url JSON>), so a link reproduces the same runs
// with no server. The hash is untrusted input: validate() rebuilds the config field by field
// and enforces limits that keep a crafted link from hanging the tab.
import { SCHEDULERS, type DistSpec, type Ns, type TaskTemplate, type WorkloadSpec } from '@linux-cfs-eevdf-visualizer/engine';
import { HZ_OPTIONS, MAX_SCHEDULERS, type Config } from './config';

export const LIMITS = {
  tasks: 32, // total, after counts
  cycles: 10_000,
  time: 60_000_000_000, // any single time value: 60 s
  duration: 10_000_000_000, // 10 s
  name: 40,
  description: 300,
};

export type Checked = { ok: true; config: Config } | { ok: false; error: string };

class Invalid extends Error {}
const fail = (msg: string): never => {
  throw new Invalid(msg);
};
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const int = (x: unknown, lo: number, hi: number, what: string): number =>
  Number.isSafeInteger(x) && (x as number) >= lo && (x as number) <= hi ? (x as number) : fail(`${what} must be an integer in [${lo}, ${hi}]`);
const str = (x: unknown, max: number, what: string): string => (typeof x === 'string' && x.length <= max ? x : fail(`${what} must be text of at most ${max} characters`));

function dist(x: unknown, what: string, min: number): DistSpec {
  if (!isObj(x) || Object.keys(x).length !== 1) return fail(`${what} must be one of fixed / uniform / exp`);
  if ('fixed' in x) return { fixed: int(x.fixed, min, LIMITS.time, `${what}.fixed`) };
  if ('exp' in x) return { exp: int(x.exp, Math.max(1, min), LIMITS.time, `${what}.exp`) };
  if ('uniform' in x && Array.isArray(x.uniform) && x.uniform.length === 2) {
    const a = int(x.uniform[0], min, LIMITS.time, `${what}.uniform[0]`);
    const b = int(x.uniform[1], a, LIMITS.time, `${what}.uniform[1]`);
    return { uniform: [a, b] };
  }
  return fail(`${what} must be one of fixed / uniform / exp`);
}

function template(x: unknown, i: number): TaskTemplate {
  const at = `task ${i + 1}`;
  if (!isObj(x)) return fail(`${at} must be an object`);
  return {
    name: str(x.name, LIMITS.name, `${at} name`) || fail(`${at} name is empty`),
    ...(x.count === undefined ? {} : { count: int(x.count, 1, LIMITS.tasks, `${at} count`) }),
    nice: int(x.nice, -20, 19, `${at} nice`),
    arrival: dist(x.arrival, `${at} arrival`, 0),
    cycles: int(x.cycles, 1, LIMITS.cycles, `${at} cycles`),
    cpu: dist(x.cpu, `${at} cpu`, 1),
    io: dist(x.io, `${at} io`, 0),
  };
}

function workload(x: unknown): WorkloadSpec {
  if (!isObj(x) || !Array.isArray(x.tasks)) return fail('workload must have a task list');
  const tasks = x.tasks.map(template);
  const total = tasks.reduce((s, t) => s + (t.count ?? 1), 0);
  if (total < 1 || total > LIMITS.tasks) fail(`workload must have 1 to ${LIMITS.tasks} tasks (has ${total})`);
  return {
    name: str(x.name, LIMITS.name, 'workload name'),
    description: str(x.description, LIMITS.description, 'workload description'),
    duration: int(x.duration, 1, LIMITS.duration, 'duration (ns)'),
    tasks,
  };
}

export function validate(x: unknown): Checked {
  try {
    if (!isObj(x)) fail('not an object');
    const c = x as Record<string, unknown>;
    if (!HZ_OPTIONS.includes(c.hz as number)) fail(`HZ must be one of ${HZ_OPTIONS.join(', ')}`);
    const schedulers = Array.isArray(c.schedulers) ? c.schedulers : fail('schedulers must be a list');
    if (schedulers.length < 1 || schedulers.length > MAX_SCHEDULERS) fail(`choose 1 to ${MAX_SCHEDULERS} schedulers`);
    if (new Set(schedulers).size !== schedulers.length || !schedulers.every((k) => typeof k === 'string' && Object.hasOwn(SCHEDULERS, k)))
      fail(`schedulers must be distinct names from: ${Object.keys(SCHEDULERS).join(', ')}`);
    return {
      ok: true,
      config: { workload: workload(c.workload), seed: int(c.seed, 0, 2 ** 32 - 1, 'seed'), hz: c.hz as number, schedulers: schedulers as string[] },
    };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message };
    throw e;
  }
}

export function encodeState(c: Config): string {
  const bytes = new TextEncoder().encode(JSON.stringify(c));
  return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function decodeState(s: string): Checked {
  let parsed: unknown;
  try {
    const bin = atob(s.replaceAll('-', '+').replaceAll('_', '/'));
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0))));
  } catch {
    return { ok: false, error: 'the link is damaged (not valid base64 JSON)' };
  }
  return validate(parsed);
}

export const toNs = (ms: number): Ns => Math.round(ms * 1e6);
