import { describe, expect, it } from 'vitest';
import { analyze, analyzeInline } from '../api.js';
import {
  deserializeXShellError, serializeXShellError, SingularityError,
  ValidationError, XShellError,
} from '../core/errors.js';
import { CSRMatrix } from '../assembly/sparsity.js';
import { analyzeSparseLDLT, factorSparseLDLT } from '../solver/sparseLDLT.js';
import { generateRectMesh } from '../core/mesh.js';
import { AnalysisRequest } from '../core/types.js';

describe('public typed errors', () => {
  it('rejects malformed requests with a stable validation code', async () => {
    let caught: unknown;
    try {
      await analyze(undefined as never);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ValidationError);
    expect(caught).toBeInstanceOf(XShellError);
    expect((caught as ValidationError).code).toBe('E_VALIDATION');
    expect((caught as Error).message).toMatch(/request must be an object/i);
  });

  const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', { E: 30e9, nu: 0.2 }, 0.1);
  const validRequest: AnalysisRequest = {
    model: { nodes: mesh.nodes, elements: mesh.elements },
    loadCases: [{ id: 'empty', loads: [] }],
    options: { worker: 'off', resultDetail: 'displacements' },
  };
  const malformed: ReadonlyArray<readonly [
    string,
    (request: AnalysisRequest) => void,
  ]> = [
    ['node', request => { request.model.nodes = [null as never]; }],
    ['element', request => { request.model.elements = [null as never]; }],
    ['boundary condition', request => { request.model.boundaryConditions = [null as never]; }],
    ['constraint', request => { request.model.constraints = [null as never]; }],
    ['linear slave', request => {
      request.model.constraints = [{ type: 'linear', slave: null as never, masters: [] }];
    }],
    ['linear master', request => {
      request.model.constraints = [{
        type: 'linear',
        slave: { nodeId: 0, dof: 0 },
        masters: [null as never],
      }];
    }],
    ['load case', request => { request.loadCases = [null as never]; }],
    ['load', request => { request.loadCases[0].loads = [null as never]; }],
    ['settlement', request => { request.loadCases[0].settlements = [null as never]; }],
    ['combination', request => { request.combinations = [null as never]; }],
    ['envelope', request => { request.envelopes = [null as never]; }],
  ];

  it.each(malformed)('rejects a malformed nested %s with a typed validation error', async (_, mutate) => {
    const errors = await Promise.all([analyzeInline, analyze].map(async run => {
      const request = structuredClone(validRequest);
      mutate(request);
      try {
        await run(request);
      } catch (error) {
        return error;
      }
      return undefined;
    }));

    for (const error of errors) {
      expect(error).not.toBeInstanceOf(TypeError);
      expect(error).toBeInstanceOf(ValidationError);
      expect(error).toBeInstanceOf(XShellError);
      expect((error as ValidationError).code).toBe('E_VALIDATION');
    }
  });

  it('reports a zero direct-solver pivot as a singularity', () => {
    const matrix: CSRMatrix = {
      nrows: 1,
      indptr: Int32Array.of(0, 1),
      indices: Int32Array.of(0),
      data: Float64Array.of(0),
    };
    const symbolic = analyzeSparseLDLT(matrix, Int32Array.of(0));
    let caught: unknown;
    try {
      factorSparseLDLT(matrix, symbolic);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(SingularityError);
    expect((caught as SingularityError).code).toBe('E_SINGULARITY');
    expect((caught as SingularityError).diagnostic).toMatchObject({ matrixDof: 0 });
  });

  it('preserves code, class, message, and context across worker serialization', () => {
    const original = new SingularityError('mechanism', {
      context: { phase: 'numeric-factorization' },
      diagnostic: {
        matrixDof: 12, nodeId: 2, dof: 0, dofName: 'ux',
        pivotValue: 0, hint: 'add restraint',
      },
    });
    const restored = deserializeXShellError(serializeXShellError(original));
    expect(restored).toBeInstanceOf(SingularityError);
    expect(restored.code).toBe('E_SINGULARITY');
    expect(restored.message).toBe('mechanism');
    expect(restored.context).toEqual({ phase: 'numeric-factorization' });
    expect((restored as SingularityError).diagnostic).toMatchObject({
      matrixDof: 12, nodeId: 2, dofName: 'ux', hint: 'add restraint',
    });
  });
});
