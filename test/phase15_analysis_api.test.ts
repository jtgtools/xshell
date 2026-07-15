import { describe, expect, it } from 'vitest';
import { analyze } from '../api.js';
import { assembleLoadVector, validateLoadDefinitions } from '../assembly/loads.js';
import { BoundaryCondition, Load, Material } from '../core/types.js';
import { generateRectMesh } from '../core/mesh.js';

const material: Material = { E: 30e9, nu: 0.2, rho: 2 };

function fixedUnitQuad() {
  const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', material, 0.5);
  const boundaryConditions: BoundaryCondition[] = [];
  for (const node of mesh.nodes) {
    for (let dof = 0; dof < 6; dof++) {
      boundaryConditions.push({ nodeId: node.id, dof: dof as 0 | 1 | 2 | 3 | 4 | 5, value: 0 });
    }
  }
  return { ...mesh, boundaryConditions };
}

describe('analysis request API', () => {
  it('solves cases and factored combinations with one shared factorization', async () => {
    const { nodes, elements, boundaryConditions } = fixedUnitQuad();
    const result = await analyze({
      model: { nodes, elements, boundaryConditions },
      loadCases: [
        { id: 'DL', loads: [{ type: 'nodal', nodeId: 3, force: [0, 0, -100] }] },
        { id: 'LL', loads: [{ type: 'nodal', nodeId: 3, force: [0, 0, -50] }] },
      ],
      combinations: [{ id: 'ULS', factors: { DL: 1.2, LL: 1.6 } }],
      options: { worker: 'off', resultDetail: 'displacements', solver: 'direct' },
    });

    expect(Object.keys(result.loadCases)).toEqual(['DL', 'LL']);
    expect(Object.keys(result.combinations)).toEqual(['ULS']);
    const reaction = (id: 'DL' | 'LL' | 'ULS') => {
      const collection = id === 'ULS' ? result.combinations : result.loadCases;
      return collection[id].reactions.find(item => item.nodeId === 3 && item.dof === 2)!.value;
    };
    expect(reaction('DL')).toBeCloseTo(100, 12);
    expect(reaction('LL')).toBeCloseTo(50, 12);
    expect(reaction('ULS')).toBeCloseTo(200, 12);

    expect(result.metadata.schemaVersion).toBe(1);
    expect(result.metadata.specVersion).toBe('2.15');
    expect(result.metadata.units).toBe('SI');
    expect(result.metadata.executionMode).toBe('inline');
    expect(result.metadata.stiffnessAssemblies).toBe(1);
    expect(result.metadata.symbolicAnalyses).toBe(1);
    expect(result.metadata.numericFactorizations).toBe(1);
    expect(result.metadata.rhsSolves).toBe(3);
    expect(result.metadata.systemReuse).toBe('shared');
    expect(result.metadata.combinationMethod).toBe('factoredLoadSolve');
    expect(result.loadCases.DL.elementResults).toBeUndefined();
    expect(result.loadCases.DL.nodeResults).toBeUndefined();
  });

  it('matches displacement superposition while solving the factored combination RHS', async () => {
    const nx = 2;
    const mesh = generateRectMesh(1, 1, nx, nx, 'MITC4', material, 0.05);
    const boundaryConditions: BoundaryCondition[] = [];
    for (const node of mesh.nodes) {
      if (node.x === 0 || node.x === 1 || node.y === 0 || node.y === 1) {
        for (let dof = 0; dof < 6; dof++) {
          boundaryConditions.push({ nodeId: node.id, dof: dof as 0 | 1 | 2 | 3 | 4 | 5, value: 0 });
        }
      }
    }
    const elementIds = mesh.elements.map(element => element.id);
    const result = await analyze({
      model: { ...mesh, boundaryConditions },
      loadCases: [
        { id: 'A', loads: [{ type: 'pressure', elementIds, value: -100 }] },
        { id: 'B', loads: [{ type: 'pressure', elementIds, value: -250 }] },
      ],
      combinations: [{ id: 'C', factors: { A: 1.2, B: 1.6 } }],
      envelopes: [{ id: 'response', sourceIds: ['A', 'B', 'C'], modes: ['min', 'max', 'absMax'] }],
      options: { worker: 'off', resultDetail: 'elements', solver: 'direct' },
    });
    const centerUz = 6 * 4 + 2;
    expect(result.combinations.C.displacements[centerUz]).toBeCloseTo(
      1.2 * result.loadCases.A.displacements[centerUz] +
      1.6 * result.loadCases.B.displacements[centerUz],
      12
    );
    expect(result.metadata.numericFactorizations).toBe(1);
    expect(result.metadata.rhsSolves).toBe(3);
    expect(result.metadata.envelopesComputed).toBe(1);

    const envelope = result.envelopes.response;
    expect(envelope.modes.min!.displacements.governingSourceIndices[centerUz]).toBe(2); // C, most negative
    expect(envelope.modes.max!.displacements.governingSourceIndices[centerUz]).toBe(0); // A, least negative
    expect(envelope.modes.absMax!.displacements.governingSourceIndices[centerUz]).toBe(2);
    expect(envelope.modes.absMax!.displacements.values[centerUz])
      .toBeCloseTo(result.combinations.C.displacements[centerUz], 12);
    expect(envelope.elementLayout?.elementIds.length).toBe(mesh.elements.length);
    const sourceMx = [
      result.loadCases.A.elementResults![0].gaussPoints[0].Mx,
      result.loadCases.B.elementResults![0].gaussPoints[0].Mx,
      result.combinations.C.elementResults![0].gaussPoints[0].Mx,
    ];
    const governingMx = sourceMx.reduce(
      (best, value, index) => Math.abs(value) > Math.abs(sourceMx[best]) ? index : best,
      0
    );
    expect(envelope.modes.absMax!.elementResultants!.Mx.governingSourceIndices[0]).toBe(governingMx);
    expect(envelope.modes.absMax!.elementResultants!.Mx.values[0]).toBeCloseTo(sourceMx[governingMx], 12);
  });

  it('combines case-specific support settlements without refactorization', async () => {
    const { nodes, elements, boundaryConditions } = fixedUnitQuad();
    const result = await analyze({
      model: { nodes, elements, boundaryConditions },
      loadCases: [
        { id: 'S1', loads: [], settlements: [{ nodeId: 3, dof: 2, value: -0.01 }] },
        { id: 'S2', loads: [], settlements: [{ nodeId: 3, dof: 2, value: -0.02 }] },
      ],
      combinations: [{ id: 'SC', factors: { S1: 0.5, S2: 2 } }],
      options: { worker: 'off', resultDetail: 'displacements', solver: 'direct' },
    });
    const uz = 6 * 3 + 2;
    expect(result.loadCases.S1.displacements[uz]).toBeCloseTo(-0.01, 14);
    expect(result.loadCases.S2.displacements[uz]).toBeCloseTo(-0.02, 14);
    expect(result.combinations.SC.displacements[uz]).toBeCloseTo(-0.045, 14);
    expect(result.metadata.numericFactorizations).toBe(1);
    expect(result.metadata.rhsSolves).toBe(3);
  });

  it('solves each unilateral case and combination with its own contact state', async () => {
    const nx = 2;
    const mesh = generateRectMesh(1, 1, nx, nx, 'MITC4', material, 0.1);
    const kNormal = 5e7;
    for (const element of mesh.elements) {
      element.foundation = { kNormal, behavior: 'compressionOnly' };
    }
    const boundaryConditions: BoundaryCondition[] = [
      { nodeId: 0, dof: 0, value: 0 },
      { nodeId: 0, dof: 1, value: 0 },
      { nodeId: nx, dof: 1, value: 0 },
    ];
    const elementIds = mesh.elements.map(element => element.id);
    const result = await analyze({
      model: { ...mesh, boundaryConditions },
      loadCases: [
        { id: 'P1', loads: [{ type: 'pressure', elementIds, value: -1_000 }] },
        { id: 'P2', loads: [{ type: 'pressure', elementIds, value: -2_000 }] },
      ],
      combinations: [{ id: 'P1+P2', factors: { P1: 1, P2: 1 } }],
      options: { worker: 'off', resultDetail: 'displacements', pcgTolerance: 1e-12 },
    });

    expect(result.metadata.systemReuse).toBe('perResultContact');
    expect(result.metadata.stiffnessAssemblies).toBe(3);
    expect(result.metadata.rhsSolves).toBe(3);
    for (const caseResult of [
      result.loadCases.P1,
      result.loadCases.P2,
      result.combinations['P1+P2'],
    ]) {
      expect(caseResult.metadata.contactIterations).toBe(1);
      expect(caseResult.metadata.contactConverged).toBe(true);
    }
    const center = 4;
    expect(result.combinations['P1+P2'].displacements[6 * center + 2])
      .toBeCloseTo(-3_000 / kNormal, 12);
  });

  it('assembles vector nodal, pressure, traction, line moment, and body loads in SI units', () => {
    const { nodes, elements } = fixedUnitQuad();
    const loads: Load[] = [
      { type: 'nodal', nodeId: 0, force: [1, 0, 0], moment: [4, 0, 0] },
      { type: 'pressure', elementIds: [0], value: -10 },
      { type: 'surfaceTraction', elementIds: [0], traction: [5, 0, 0] },
      { type: 'line', nodeIds: [0, 1], forcePerLength: [0, 2, 0], momentPerLength: [3, 0, 0] },
      { type: 'bodyAcceleration', acceleration: [0, 0, -10] },
    ];
    validateLoadDefinitions(nodes, elements, [{ id: 'all', loads }], []);
    const force = assembleLoadVector(nodes, elements, loads);
    let fx = 0, fy = 0, fz = 0, mx = 0;
    for (let node = 0; node < nodes.length; node++) {
      fx += force[6 * node];
      fy += force[6 * node + 1];
      fz += force[6 * node + 2];
      mx += force[6 * node + 3];
    }
    // Area=1, mass=rho*t*A=1. Pressure and body acceleration each add -10 N.
    expect(fx).toBeCloseTo(6, 12);
    expect(fy).toBeCloseTo(2, 12);
    expect(fz).toBeCloseTo(-20, 12);
    expect(mx).toBeCloseTo(7, 12);
  });

  it('rejects unknown combination cases and line segments that are not mesh edges', () => {
    const { nodes, elements } = fixedUnitQuad();
    expect(() => validateLoadDefinitions(
      nodes,
      elements,
      [{ id: 'A', loads: [{ type: 'line', nodeIds: [0, 3], forcePerLength: [0, 0, 1] }] }],
      [{ id: 'bad', factors: { missing: 1 } }]
    )).toThrow(/nodes 0-3 do not form a mesh edge[\s\S]*unknown load case "missing"/);
  });

  it('rejects settlements on free DOFs and envelopes with unknown sources', async () => {
    const { nodes, elements } = fixedUnitQuad();
    await expect(analyze({
      model: { nodes, elements },
      loadCases: [{
        id: 'S',
        loads: [],
        settlements: [{ nodeId: 0, dof: 2, value: -0.01 }],
      }],
      envelopes: [{ id: 'bad', sourceIds: ['missing'], modes: ['max'] }],
      options: { worker: 'off' },
    })).rejects.toThrow(/is not prescribed[\s\S]*unknown source "missing"/);
  });

  it('honors a pre-aborted signal before doing work', async () => {
    const { nodes, elements, boundaryConditions } = fixedUnitQuad();
    const controller = new AbortController();
    controller.abort();
    await expect(analyze({
      model: { nodes, elements, boundaryConditions },
      loadCases: [{ id: 'zero', loads: [] }],
      options: { worker: 'off' },
    }, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
