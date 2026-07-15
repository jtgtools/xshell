import { describe, expect, it } from 'vitest';
import { analyze } from '../api.js';
import { SingularityError } from '../core/errors.js';
import { generateRectMesh } from '../core/mesh.js';
import { BoundaryCondition, Node } from '../core/types.js';
import { CSRMatrix } from '../assembly/sparsity.js';
import {
  classifyRigidBodyMode, dominantModeDofs, extractNearNullMode,
} from '../solver/nullspace.js';

const material = { E: 30e9, nu: 0.2 };

function allFixed(nodeIds: number[]): BoundaryCondition[] {
  return nodeIds.flatMap(nodeId =>
    ([0, 1, 2, 3, 4, 5] as const).map(dof => ({ nodeId, dof, value: 0 }))
  );
}

async function captureFailure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('Expected analysis to fail');
}

describe('singularity and conditioning diagnostics', () => {
  it('extracts a deterministic near-null vector from a constructed matrix', () => {
    const matrix: CSRMatrix = {
      nrows: 3,
      indptr: Int32Array.of(0, 1, 2, 3),
      indices: Int32Array.of(0, 1, 2),
      data: Float64Array.of(0, 2, 3),
    };
    const mode = extractNearNullMode(matrix);
    expect(mode.relativeEigenvalue).toBeLessThan(1e-12);
    expect(Math.abs(mode.vector[0])).toBeGreaterThan(0.999999);
  });

  it('classifies analytic rigid translation and reports its dominant DOFs', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 2, y: 0, z: 0 },
      { id: 2, x: 0, y: 1, z: 0 },
    ];
    const vector = new Float64Array(18);
    for (const node of nodes) vector[6 * node.id] = 1;
    const classification = classifyRigidBodyMode(nodes, vector)!;
    expect(classification.mode).toBe('translationX');
    expect(classification.rigidBodyParticipation).toBeCloseTo(1, 12);
    expect(dominantModeDofs(vector, 3).every(entry => entry.dofName === 'ux')).toBe(true);
  });

  it.each(['auto', 'iterative'] as const)(
    'names and classifies a free-plate rigid-body mechanism (%s solver)',
    async solver => {
    const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', material, 0.1);
    const error = await captureFailure(() => analyze({
      model: mesh,
      loadCases: [{ id: 'P', loads: [{ type: 'pressure', elementIds: [0], value: -1000 }] }],
      options: { worker: 'off', solver, resultDetail: 'displacements' },
    }));
    expect(error).toBeInstanceOf(SingularityError);
    const singularity = error as SingularityError;
    expect(singularity.code).toBe('E_SINGULARITY');
    expect(singularity.hint).toMatch(/rigid|restraint/i);
    expect(singularity.diagnostic?.dominantDofs?.length).toBeGreaterThan(0);
    expect(singularity.diagnostic?.rigidBodyParticipation).toBeGreaterThan(0.7);
    expect(singularity.message).not.toMatch(/permuted/i);
  });

  it('identifies an orphan node as the source of zero-stiffness DOFs', async () => {
    const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', material, 0.1);
    mesh.nodes.push({ id: 4, x: 2, y: 2, z: 0 });
    const error = await captureFailure(() => analyze({
      model: { ...mesh, boundaryConditions: allFixed([0, 1, 2, 3]) },
      loadCases: [{ id: 'empty', loads: [] }],
      options: { worker: 'off', resultDetail: 'displacements' },
    })) as SingularityError;
    expect(error).toBeInstanceOf(SingularityError);
    expect(error.nodeId).toBe(4);
    expect(error.hint).toMatch(/not referenced by any element/i);
  });

  it('maps a reduced MPC pivot back to the physical orphan node', async () => {
    const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', material, 0.1);
    mesh.nodes.push({ id: 4, x: 2, y: 2, z: 0 });
    const error = await captureFailure(() => analyze({
      model: {
        ...mesh,
        boundaryConditions: allFixed([0, 1, 2, 3]),
        constraints: [{
          type: 'linear',
          slave: { nodeId: 4, dof: 0 },
          masters: [{ nodeId: 0, dof: 0, coefficient: 1 }],
        }],
      },
      loadCases: [{ id: 'empty', loads: [] }],
      options: { worker: 'off', resultDetail: 'displacements' },
    })) as SingularityError;
    expect(error).toBeInstanceOf(SingularityError);
    expect(error.nodeId).toBe(4);
    expect(error.diagnostic?.matrixDof).toBeDefined();
    expect(error.hint).toMatch(/not referenced by any element/i);
  });

  it('gives the Allman drilling-mode mitigation for a DKT rz mechanism', async () => {
    const nx = 4;
    const mesh = generateRectMesh(1, 1, nx, nx, 'DKT', { E: 2e11, nu: 0.3 }, 0.1);
    // Remove all five ordinary plate rigid modes while deliberately leaving
    // the connected DKT region's uniform drilling mode unrestrained.
    const boundaryConditions: BoundaryCondition[] = [
      { nodeId: 0, dof: 0, value: 0 },
      { nodeId: 0, dof: 1, value: 0 },
      { nodeId: 0, dof: 2, value: 0 },
      { nodeId: nx, dof: 1, value: 0 },
      { nodeId: nx, dof: 2, value: 0 },
      { nodeId: (nx + 1) * nx, dof: 2, value: 0 },
    ];
    const error = await captureFailure(() => analyze({
      model: { ...mesh, boundaryConditions },
      loadCases: [{
        id: 'P',
        loads: [{ type: 'pressure', elementIds: mesh.elements.map(element => element.id), value: -1 }],
      }],
      options: { worker: 'off', resultDetail: 'displacements' },
    })) as SingularityError;
    expect(error).toBeInstanceOf(SingularityError);
    expect(error.dofName).toBe('rz');
    expect(error.hint).toMatch(/DKT|Allman|drilling/i);
  });

  it('does not falsely diagnose a restrained long, thin cantilever', async () => {
    const mesh = generateRectMesh(20, 1, 8, 1, 'MITC4', material, 0.01);
    const boundaryConditions = allFixed(
      mesh.nodes.filter(node => node.x === 0).map(node => node.id)
    );
    const tip = mesh.nodes.find(node => node.x === 20 && node.y === 1)!;
    const result = await analyze({
      model: { ...mesh, boundaryConditions },
      loadCases: [{ id: 'tip', loads: [{ type: 'nodal', nodeId: tip.id, force: [0, 0, -1] }] }],
      options: { worker: 'off', solver: 'direct', resultDetail: 'displacements' },
    });
    expect(result.loadCases.tip.metadata.converged).toBe(true);
    expect(Number.isFinite(result.loadCases.tip.displacements[6 * tip.id + 2])).toBe(true);
  });

  it('adds an opt-in conditioning report without changing a healthy solution', async () => {
    const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', material, 0.1);
    const result = await analyze({
      model: { ...mesh, boundaryConditions: allFixed(mesh.nodes.map(node => node.id)) },
      loadCases: [{ id: 'P', loads: [{ type: 'pressure', elementIds: [0], value: -1000 }] }],
      options: {
        worker: 'off', resultDetail: 'displacements',
        report: { conditioning: true },
      },
    });
    expect(result.metadata.conditioning).toBeDefined();
    expect(result.metadata.conditioning!.maxAbsDiagonal).toBeGreaterThan(0);
    expect(result.metadata.conditioning!.diagonalRatio).toBeGreaterThanOrEqual(1);
    expect(result.loadCases.P.metadata.converged).toBe(true);
  });
});
