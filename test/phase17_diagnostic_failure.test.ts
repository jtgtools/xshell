import { describe, expect, it, vi } from 'vitest';

vi.mock('../solver/nullspace.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../solver/nullspace.js')>();
  return {
    ...actual,
    extractNearNullMode: () => { throw new Error('injected extraction failure'); },
  };
});

import { analyze } from '../api.js';
import { SingularityError } from '../core/errors.js';
import { generateRectMesh } from '../core/mesh.js';

describe('diagnostic extraction failure', () => {
  it('preserves an established singularity and its pivot evidence', async () => {
    const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', { E: 30e9, nu: 0.2 }, 0.1);
    const promise = analyze({
      model: mesh,
      loadCases: [{
        id: 'P',
        loads: [{ type: 'pressure', elementIds: [0], value: -1 }],
      }],
      options: { worker: 'off', solver: 'auto', resultDetail: 'displacements' },
    });
    const error = await promise.catch(value => value) as SingularityError;

    expect(error).toBeInstanceOf(SingularityError);
    expect(error.code).toBe('E_SINGULARITY');
    expect(error.diagnostic?.matrixDof).toBeDefined();
    expect(error.context?.diagnosticExtractionFailure).toMatch(/injected extraction failure/);
  });
});
