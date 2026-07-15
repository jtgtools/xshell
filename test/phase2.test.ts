import { describe, it, expect } from 'vitest';
import { Node, Element, BoundaryCondition } from '../core/types.js';
import { buildSparsityPattern } from '../assembly/sparsity.js';
import { applyBoundaryConditions, extractReactions } from '../assembly/boundary.js';

describe('Phase 2: Sparsity Pattern Assembly', () => {
  it('buildSparsityPattern constructs a correct CSR structure and element mapping', () => {
    // 2 nodes, 1 DKT element (nodeIds: [0, 1, 2])
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 0, y: 1, z: 0 },
    ];
    const elements: Element[] = [
      { id: 0, type: 'DKT', nodeIds: [0, 1, 2], material: { E: 2e11, nu: 0.3 }, thickness: 0.01 },
    ];

    const { csr, elementMaps } = buildSparsityPattern(nodes, elements);

    // Total DOFs = 6 * 3 = 18
    expect(csr.nrows).toBe(18);
    expect(csr.indptr.length).toBe(19);

    // DKT connects all 18 DOFs, so it's a dense 18x18 block global matrix
    expect(csr.indices.length).toBe(18 * 18); // 324 entries
    expect(csr.indptr[18]).toBe(324);

    // Element map should map local entry to CSR index
    expect(elementMaps.length).toBe(1);
    const map = elementMaps[0];
    expect(map.elementId).toBe(0);
    expect(map.mapping.length).toBe(18 * 18);

    // Check sorted column indices: each row must have columns 0 to 17
    for (let r = 0; r < 18; r++) {
      const start = csr.indptr[r];
      const end = csr.indptr[r + 1];
      expect(end - start).toBe(18);
      for (let c = 0; c < 18; c++) {
        expect(csr.indices[start + c]).toBe(c);
      }
    }
  });
});

describe('Phase 2: Boundary Conditions and Reactions', () => {
  it('correctly applies boundary conditions and extracts reactions', () => {
    // Simple 2-node system: 12 DOFs
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
    ];
    const elements: Element[] = [
      // Mock element connecting node 0 and 1
      { id: 0, type: 'MITC4', nodeIds: [0, 1, 0, 1], material: { E: 2e11, nu: 0.3 }, thickness: 0.01 },
    ];

    // Build sparsity pattern
    const { csr } = buildSparsityPattern(nodes, elements);

    // Populate K with some values
    // Let's make it look like a 12x12 identity matrix plus coupling
    for (let r = 0; r < 12; r++) {
      const start = csr.indptr[r];
      const end = csr.indptr[r + 1];
      for (let k = start; k < end; k++) {
        const c = csr.indices[k];
        if (r === c) {
          csr.data[k] = 10.0; // Diagonal
        } else if (Math.abs(r - c) === 6) {
          csr.data[k] = -5.0; // Coupling between node 0 and 1 (r and r+6)
        }
      }
    }

    // Force vector
    const F = new Float64Array(12);
    F[0] = 2.0;
    F[6] = 3.0;

    // Constrain Node 0 DOF 0 (global DOF 0) to 0.5
    // Constrain Node 1 DOF 0 (global DOF 6) to 1.0
    const bcs: BoundaryCondition[] = [
      { nodeId: 0, dof: 0, value: 0.5 },
      { nodeId: 1, dof: 0, value: 1.0 },
    ];

    // Apply BCs
    const cache = applyBoundaryConditions(csr, F, bcs);

    // Helper to get CSR value at row r, col c
    const getCSRValue = (r: number, c: number): number => {
      const start = csr.indptr[r];
      const end = csr.indptr[r + 1];
      for (let k = start; k < end; k++) {
        if (csr.indices[k] === c) return csr.data[k];
      }
      return -999.0;
    };

    // Check diagonal and RHS values for constrained DOFs
    expect(getCSRValue(0, 0)).toBe(1.0); // K[0,0] = 1
    expect(F[0]).toBe(0.5); // F[0] = 0.5

    expect(getCSRValue(6, 6)).toBe(1.0); // K[6,6] = 1
    expect(F[6]).toBe(1.0); // F[6] = 1.0

    // Check coupling zeroing: K[0,6] and K[6,0] should be 0
    expect(getCSRValue(0, 6)).toBe(0.0);
    expect(getCSRValue(6, 0)).toBe(0.0);

    // Check RHS modification on free DOFs:
    // Global DOF 0 was connected to Global DOF 6.
    // Original equation: K[6,0]*d0 + K[6,6]*d6 = F6
    // Since both 0 and 6 are constrained, their rows are zeroed and set to diagonal=1.
    // Let's verify that a non-constrained DOF that was coupled to a constrained DOF got modified:
    // If we had DOF 1 and DOF 7 coupled:
    // Constrain only DOF 1: nodeId 0 dof 1 to 0.8
    const bcs2: BoundaryCondition[] = [
      { nodeId: 0, dof: 1, value: 0.8 }, // global DOF 1
    ];
    // Re-initialize K and F
    const F2 = new Float64Array(12);
    F2[7] = 4.0; // global DOF 7
    const { csr: csr2 } = buildSparsityPattern(nodes, elements);
    for (let r = 0; r < 12; r++) {
      const start = csr2.indptr[r];
      const end = csr2.indptr[r + 1];
      for (let k = start; k < end; k++) {
        const c = csr2.indices[k];
        if (r === c) csr2.data[k] = 10.0;
        else if (Math.abs(r - c) === 6) csr2.data[k] = -5.0; // coupling
      }
    }

    const cache2 = applyBoundaryConditions(csr2, F2, bcs2);
    // DOF 7 was coupled to constrained DOF 1 with K[7,1] = -5.0.
    // F2[7] should be modified: F2[7] -= K[7,1] * u_1 = 4.0 - (-5.0 * 0.8) = 4.0 + 4.0 = 8.0
    expect(F2[7]).toBeCloseTo(8.0);

    // Mock displacement solution
    const displacements = new Float64Array(12);
    displacements[1] = 0.8; // Prescribed
    displacements[7] = 1.2; // Solved displacement

    // Extract reactions
    const reactions = extractReactions(bcs2, displacements, cache2);
    expect(reactions.length).toBe(1);
    expect(reactions[0].nodeId).toBe(0);
    expect(reactions[0].dof).toBe(1);

    // Analytical reaction R_1:
    // Original equation for DOF 1: K[1,1]*d1 + K[1,7]*d7 - F_orig[1]
    // = 10.0 * 0.8 + (-5.0) * 1.2 - 0.0 = 8.0 - 6.0 = 2.0
    expect(reactions[0].value).toBeCloseTo(2.0);
  });
});
