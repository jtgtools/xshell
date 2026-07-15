import { describe, it, expect } from 'vitest';
import { Node, Element, BoundaryCondition } from '../core/types.js';
import { buildSparsityPattern } from '../assembly/sparsity.js';
import { assembleGlobalStiffness } from '../assembly/assembler.js';
import { applyBoundaryConditions, extractReactions } from '../assembly/boundary.js';
import { solve } from '../solver/index.js';

describe('Phase 4: Assembly, BCs, and Solver', () => {
  it('assembles and solves a 1-element fixed cantilever with reaction check', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 1, y: 1, z: 0 },
      { id: 3, x: 0, y: 1, z: 0 },
    ];
    const elements: Element[] = [
      { id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: { E: 2e11, nu: 0.3 }, thickness: 0.01 },
    ];

    const { csr, elementMaps } = buildSparsityPattern(nodes, elements);
    assembleGlobalStiffness(nodes, elements, csr, elementMaps, { drillingPenalty: 0.02 });

    const nDof = 24;
    const F = new Float64Array(nDof);
    F[6 * 1 + 2] = -1.0; // uz at node 1

    const bcs: BoundaryCondition[] = [];
    for (const nid of [0, 3]) {
      for (let d = 0; d < 6; d++) {
        bcs.push({ nodeId: nid, dof: d as 0 | 1 | 2 | 3 | 4 | 5, value: 0 });
      }
    }

    const cache = applyBoundaryConditions(csr, F, bcs);
    const result = solve(csr, F, nDof, { solver: 'direct', pcgTolerance: 1e-8 });
    expect(result.converged).toBe(true);

    const reactions = extractReactions(bcs, result.displacements, cache);
    let totalRz = 0;
    for (const r of reactions) {
      if (r.dof === 2) totalRz += r.value;
    }
    expect(totalRz).toBeCloseTo(1.0, 3);

    const uz1 = result.displacements[6 * 1 + 2];
    expect(Math.abs(uz1)).toBeGreaterThan(0);
  });

  it('assembles 2 elements and direct/PCG solutions agree', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 2, y: 0, z: 0 },
      { id: 3, x: 0, y: 1, z: 0 },
      { id: 4, x: 1, y: 1, z: 0 },
      { id: 5, x: 2, y: 1, z: 0 },
    ];
    const elements: Element[] = [
      { id: 0, type: 'MITC4', nodeIds: [0, 1, 4, 3], material: { E: 2e11, nu: 0.3 }, thickness: 0.01 },
      { id: 1, type: 'MITC4', nodeIds: [1, 2, 5, 4], material: { E: 2e11, nu: 0.3 }, thickness: 0.01 },
    ];

    const { csr, elementMaps } = buildSparsityPattern(nodes, elements);
    assembleGlobalStiffness(nodes, elements, csr, elementMaps, { drillingPenalty: 0.02 });

    const nDof = 36;
    const F = new Float64Array(nDof);
    F[6 * 2 + 2] = -1.0;

    const bcs: BoundaryCondition[] = [];
    for (const nid of [0, 3]) {
      for (let d = 0; d < 6; d++) {
        bcs.push({ nodeId: nid, dof: d as 0 | 1 | 2 | 3 | 4 | 5, value: 0 });
      }
    }

    applyBoundaryConditions(csr, F, bcs);
    const result1 = solve(csr, F, nDof, { solver: 'direct', pcgTolerance: 1e-8 });
    expect(result1.converged).toBe(true);

    const result2 = solve(csr, F, nDof, { solver: 'iterative', pcgTolerance: 1e-8 });
    expect(result2.converged).toBe(true);

    for (let i = 0; i < nDof; i++) {
      expect(result2.displacements[i]).toBeCloseTo(result1.displacements[i], 4);
    }
  });
});
