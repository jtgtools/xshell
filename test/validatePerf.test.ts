import { describe, expect, it } from 'vitest';
import { medianOfThree } from '../benchmarks/cases/validatePerf.js';

describe('validateMesh performance statistics', () => {
  it('uses the median sample so one timing outlier does not decide the gate', () => {
    expect(medianOfThree([10, 1000, 12])).toBe(12);
  });
});
