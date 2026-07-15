import { describe, it, expect } from 'vitest';
import { runSsPlateSuite } from '../benchmarks/cases/ssPlate.js';

describe('Benchmark: SS Plate', () => {
  it('MITC4 converges at 32×32', async () => {
    const results = await runSsPlateSuite('MITC4');
    expect(results[results.length - 1].passed).toBe(true);
  });
  it('DKT converges at 32×32', async () => {
    const results = await runSsPlateSuite('DKT');
    expect(results[results.length - 1].passed).toBe(true);
  });
});
