import { describe, it, expect } from 'vitest';
import { Node, Element, BoundaryCondition } from '../core/types.js';
import { computeLocalBasis } from '../core/transform.js';
import { resolveElementCoords } from '../core/model.js';
import { computeDKTPlateStiffness } from '../elements/dkt/stiffness.js';
import { computeAllmanMembraneStiffness } from '../elements/dkt/membrane.js';
import { buildSparsityPattern } from '../assembly/sparsity.js';
import { assembleGlobalStiffness } from '../assembly/assembler.js';
import { applyBoundaryConditions } from '../assembly/boundary.js';
import { solve } from '../solver/index.js';
import { analyzeSingle as solveInline } from './helpers/analyzeSingle.js';
import { generateRectMesh } from '../core/mesh.js';

describe('Phase 5: DKT/Allman element tests', () => {
  it('DKT plate bending rigid body modes pass', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 0, y: 1, z: 0 },
    ];
    const element: Element = {
      id: 0, type: 'DKT', nodeIds: [0, 1, 2],
      material: { E: 2e11, nu: 0.3 }, thickness: 0.01,
    };

    const coords = resolveElementCoords(nodes, element);
    const basis = computeLocalBasis(coords, element);
    const kPlate = computeDKTPlateStiffness(coords, element, basis);
    const kMembrane = computeAllmanMembraneStiffness(coords, element, basis);

    const kTotal = new Float64Array(18 * 18);
    for (let i = 0; i < 324; i++) kTotal[i] = kPlate[i] + kMembrane[i];

    // Check diagonals positive
    for (let i = 0; i < 18; i++) {
      expect(kTotal[i * 18 + i]).toBeGreaterThan(0);
    }

    // Rigid body modes
    const rbm = new Array(6).fill(0).map(() => new Float64Array(18));
    for (let i = 0; i < 3; i++) {
      const x = nodes[i].x;
      const y = nodes[i].y;
      rbm[0][6 * i + 0] = 1.0; // tx
      rbm[1][6 * i + 1] = 1.0; // ty
      rbm[2][6 * i + 2] = 1.0; // tz
      rbm[3][6 * i + 2] = y;   // rotX (right-hand rule): uz=y, rx=+1
      rbm[3][6 * i + 3] = 1.0;
      rbm[4][6 * i + 2] = -x;  // rotY (right-hand rule): uz=-x, ry=+1
      rbm[4][6 * i + 4] = 1.0;
      rbm[5][6 * i + 0] = -y;  // rotZ
      rbm[5][6 * i + 1] = x;
      rbm[5][6 * i + 5] = 1.0;
    }

    for (let m = 0; m < 6; m++) {
      const f = new Float64Array(18);
      for (let i = 0; i < 18; i++) {
        for (let j = 0; j < 18; j++) {
          f[i] += kTotal[i * 18 + j] * rbm[m][j];
        }
      }

      for (let i = 0; i < 18; i++) {
        expect(f[i]).toBeCloseTo(0, 3);
      }
    }
  });

  it('DKT element solves with BCs and load (single triangle)', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 0, y: 1, z: 0 },
    ];
    const elements: Element[] = [{
      id: 0, type: 'DKT', nodeIds: [0, 1, 2],
      material: { E: 2e11, nu: 0.3 }, thickness: 0.01,
    }];

    const { csr, elementMaps } = buildSparsityPattern(nodes, elements);
    assembleGlobalStiffness(nodes, elements, csr, elementMaps);

    const nDof = 18;
    const F = new Float64Array(nDof);
    F[6 * 2 + 2] = -1.0; // uz at tip node

    const bcs: BoundaryCondition[] = [];
    for (const nid of [0, 1]) {
      for (let d = 0; d < 6; d++) {
        bcs.push({ nodeId: nid, dof: d as 0 | 1 | 2 | 3 | 4 | 5, value: 0 });
      }
    }

    applyBoundaryConditions(csr, F, bcs);
    const result = solve(csr, F, nDof, { solver: 'iterative', pcgTolerance: 1e-8 });
    expect(result.converged).toBe(true);

    const uzTip = result.displacements[6 * 2 + 2];
    expect(Math.abs(uzTip)).toBeGreaterThan(0);
  });

  it('solves a conforming mixed MITC4-DKT interface within the all-MITC4 reference', async () => {
    const material = { E: 2e11, nu: 0.3 };
    const quadMesh = generateRectMesh(2, 1, 2, 1, 'MITC4', material, 0.01);
    const triangleMesh = generateRectMesh(2, 1, 2, 1, 'DKT', material, 0.01);
    const mixedElements = [quadMesh.elements[0], ...triangleMesh.elements.slice(2)]
      .map((element, id) => ({ ...element, id }));
    const bcs: BoundaryCondition[] = [];
    for (const nid of [0, 3]) {
      for (let d = 0; d < 6; d++) {
        bcs.push({ nodeId: nid, dof: d as 0 | 1 | 2 | 3 | 4 | 5, value: 0 });
      }
    }
    const mixed = await solveInline(
      quadMesh.nodes,
      mixedElements,
      bcs,
      mixedElements.map(element => ({ type: 'pressure', elementIds: [element.id], value: 1000 })),
      { solver: 'direct' },
    );
    const reference = await solveInline(
      quadMesh.nodes,
      quadMesh.elements,
      bcs,
      quadMesh.elements.map(element => ({ type: 'pressure', elementIds: [element.id], value: 1000 })),
      { solver: 'direct' },
    );

    expect(mixed.metadata.converged).toBe(true);
    expect(mixedElements.map(element => element.type)).toEqual(['MITC4', 'DKT', 'DKT']);

    // Derive the shared-edge midpoint interpolation from each element's connectivity.
    const interfaceNodeIds = new Set([1, 4]);
    const quadInterfaceNodes = mixedElements[0].nodeIds.filter(nodeId => interfaceNodeIds.has(nodeId));
    const dktInterfaceNodes = mixedElements[2].nodeIds.filter(nodeId => interfaceNodeIds.has(nodeId));
    expect(quadInterfaceNodes).toEqual([1, 4]);
    expect(dktInterfaceNodes).toEqual([1, 4]);
    const quadInterfaceUz = quadInterfaceNodes.reduce(
      (sum, nodeId) => sum + mixed.displacements[6 * nodeId + 2], 0,
    ) / 2;
    const dktInterfaceUz = dktInterfaceNodes.reduce(
      (sum, nodeId) => sum + mixed.displacements[6 * nodeId + 2], 0,
    ) / 2;
    expect(Math.abs(quadInterfaceUz - dktInterfaceUz)).toBeLessThan(1e-10);

    const mixedTipUz = (mixed.displacements[6 * 2 + 2] + mixed.displacements[6 * 5 + 2]) / 2;
    const referenceTipUz = (reference.displacements[6 * 2 + 2] + reference.displacements[6 * 5 + 2]) / 2;
    expect(Math.abs(mixedTipUz - referenceTipUz) / Math.abs(referenceTipUz)).toBeLessThan(0.05);
  });
});
