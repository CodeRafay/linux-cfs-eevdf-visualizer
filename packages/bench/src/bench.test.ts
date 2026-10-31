import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OUT_DIR, runBench, summaryJson } from './bench';

describe('bench', () => {
  const { csv, summary } = runBench();

  it('committed results/bench files match a fresh run (regenerate with `pnpm --filter @linux-cfs-eevdf-visualizer/bench bench`)', () => {
    expect(readFileSync(new URL('tasks.csv', OUT_DIR), 'utf8')).toBe(csv);
    expect(readFileSync(new URL('summary.json', OUT_DIR), 'utf8')).toBe(summaryJson(summary));
  });

  it('shows the expected direction: weighted schedulers are fairer than RR on nice-spread', () => {
    const p = summary.presets.find((x) => x.name === 'nice-spread')!;
    const jain = (k: string) => p.schedulers.find((s) => s.key === k)!.jain.mean;
    expect(jain('cfs')).toBeGreaterThan(jain('rr'));
    expect(jain('eevdf')).toBeGreaterThan(jain('rr'));
  });
});
