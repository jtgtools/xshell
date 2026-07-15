import { describe, expect, it } from 'vitest';

import { compareScalar, flattenQuantity } from '../benchmarks/crossval/compare.js';
import { assertConverged } from '../tools/reference/common/convergence.js';
import { ReferenceFixture, requiredReferenceQuantities } from '../tools/reference/common/types.js';

describe('crossval comparison helpers', () => {
  it('uses signed values in ratios', () => {
    const comparison = compareScalar(-2, 2, 0.02);
    expect(comparison.ratio).toBe(-1);
    expect(comparison.relErr).toBe(2);
    expect(comparison.passed).toBe(false);
  });

  it('uses a dimensioned absolute tolerance near zero', () => {
    const comparison = compareScalar(5e-3, 0, 0.02, 1e-2);
    expect(comparison.relErr).toBe(0);
    expect(comparison.passed).toBe(true);
    expect(compareScalar(2e-2, 0, 0.02, 1e-2).passed).toBe(false);
    expect(compareScalar(3e4, -3e4, 0.05, 5e4).passed).toBe(false);
  });

  it('flattens vectors and objects into scalar keys', () => {
    expect(flattenQuantity('center.displacement', [1, 2, 3])).toEqual([
      { key: 'center.displacement.ux', value: 1 },
      { key: 'center.displacement.uy', value: 2 },
      { key: 'center.displacement.uz', value: 3 },
    ]);
    expect(flattenQuantity('gp.resultants', { Mx: 4, My: 5 })).toEqual([
      { key: 'gp.resultants.Mx', value: 4 },
      { key: 'gp.resultants.My', value: 5 },
    ]);
  });

  it('rejects any unconverged reference scalar independently', () => {
    const tolerances=Object.fromEntries(requiredReferenceQuantities.map(name=>[name,.03])) as ReferenceFixture['tolerances'];
    const convergence=Object.fromEntries(requiredReferenceQuantities.map(name=>[name,{'0':.001}])) as unknown as ReferenceFixture['referenceConvergence'];
    convergence.resultants['4.Mx']=.02;
    expect(()=>assertConverged(convergence,tolerances,'case')).toThrow(/resultants\.4\.Mx/);
  });
});
