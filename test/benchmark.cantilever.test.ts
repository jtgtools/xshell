import { describe, it, expect } from 'vitest';
import { runCantilever } from '../benchmarks/cases/cantilever.js';

describe('Benchmark: Cantilever', () => {
  for (const el of ['MITC4', 'DKT'] as const) {
    for (const mode of ['inPlane', 'outOfPlane'] as const) {
      it(`${el} ${mode} within 5%`, async () => {
        const r = await runCantilever(el, mode);
        expect(r.passed, `${r.name}: ratio=${r.metrics[0]?.ratio?.toFixed(4)}`).toBe(true);
      });
    }
  }
});
