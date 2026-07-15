import { describe, it, expect } from 'vitest';
import { runPatchTests } from '../benchmarks/cases/patch.js';

describe('Benchmark: Patch Tests', () => {
  it('all patch tests pass (constant stress fields to machine precision)', async () => {
    const results = await runPatchTests();
    for (const r of results) {
      expect(r.passed, `${r.name}: ${r.errors.join('; ')}`).toBe(true);
    }
  });
});
