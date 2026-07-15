import { describe, it, expect } from 'vitest';
import { runCooksMembrane } from '../benchmarks/cases/cooksMembrane.js';

describe("Benchmark: Cook's Membrane", () => {
  it('MITC4 within 50% (Q4 locking — known v1 limitation)', async () => {
    const r = await runCooksMembrane('MITC4');
    expect(r.passed, `${r.name}: tip=${r.metrics[0]?.value?.toFixed(3)}`).toBe(true);
  });

  it('DKT within 50% (Q4 locking — known v1 limitation)', async () => {
    const r = await runCooksMembrane('DKT');
    expect(r.passed, `${r.name}: tip=${r.metrics[0]?.value?.toFixed(3)}`).toBe(true);
  });
});
