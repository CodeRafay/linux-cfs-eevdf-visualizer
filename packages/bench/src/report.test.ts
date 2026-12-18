import { describe, expect, it } from 'vitest';
import { readSummary, renderReport, testCounts } from './report';
import type { BenchSummary, CompareSummary } from './types';

const input = {
  bench: readSummary<BenchSummary>('results/bench/summary.json'),
  valid: readSummary<CompareSummary>('results/validation/summary.json'),
  nTests: 1,
  nTestFiles: 1,
};

describe('report', () => {
  const html = renderReport(input);

  it('links every contents entry to a chapter heading that exists', () => {
    const hrefs = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.length).toBeGreaterThanOrEqual(8);
    for (const id of hrefs) expect(html).toContain(`id="${id}"`);
  });

  it('fills its numbers from the committed summaries', () => {
    const worst = Math.max(...input.valid.files.flatMap((f) => f.configs.map((c) => c.maxAbsErrorPp)));
    expect(html).toContain(`${worst.toFixed(3)} pp`);
    expect(html).not.toMatch(/undefined|NaN/);
  });

  it('has no student cover fields (the public copy carries no personal details)', () => {
    expect(html).not.toMatch(/Registration|Semester|Submitted to/i);
  });

  it('reads test counts from vitest output and refuses a failing run', () => {
    const ok = ' Test Files  12 passed (12)\n      Tests  102 passed (102)\n Test Files  2 passed (2)\n      Tests  9 passed (9)\n';
    expect(testCounts(ok)).toEqual({ nTests: 111, nTestFiles: 14 });
    expect(() => testCounts(' Tests  3 failed | 99 passed (102)\n')).toThrow('did not all pass');
  });
});
