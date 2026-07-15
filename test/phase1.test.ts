import { describe, it, expect } from 'vitest';
import { Node, Element } from '../core/types.js';
import * as transform from '../core/transform.js';
import { resolveElementCoords } from '../core/model.js';
import { validateMesh } from '../core/mesh.js';

describe('Phase 1: Vector and Basis Transformations', () => {
  it('vector helper functions behave correctly', () => {
    const a: [number, number, number] = [1, 2, 3];
    const b: [number, number, number] = [4, 5, 6];

    // Dot product
    expect(transform.dot(a, b)).toBe(32); // 1*4 + 2*5 + 3*6 = 32

    // Cross product
    expect(transform.cross(a, b)).toEqual([-3, 6, -3]);

    // Norm and subtraction
    const diff = transform.subtract(b, a); // [3, 3, 3]
    expect(diff).toEqual([3, 3, 3]);
    expect(transform.norm(diff)).toBeCloseTo(Math.sqrt(27));

    // Normalize
    const normDiff = transform.normalize(diff);
    expect(transform.norm(normDiff)).toBeCloseTo(1.0);
    expect(normDiff[0]).toBeCloseTo(1 / Math.sqrt(3));
  });

  it('computeLocalBasis creates orthonormal bases for both quad and triangle', () => {
    // 1. Triangle
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 2, y: 0, z: 0 },
      { id: 2, x: 1, y: 1.5, z: 0 },
    ];
    const triEl: Element = {
      id: 0,
      type: 'DKT',
      nodeIds: [0, 1, 2],
      material: { E: 2e11, nu: 0.3 },
      thickness: 0.01,
    };

    const triBasis = transform.computeLocalBasis(resolveElementCoords(nodes, triEl), triEl);
    // e1 must point along x-axis
    expect(triBasis.e1[0]).toBeCloseTo(1);
    expect(triBasis.e1[1]).toBeCloseTo(0);
    expect(triBasis.e1[2]).toBeCloseTo(0);

    // e3 must point in +z direction (right-hand rule for CCW nodes 0->1->2 in XY plane)
    expect(triBasis.e3[0]).toBeCloseTo(0);
    expect(triBasis.e3[1]).toBeCloseTo(0);
    expect(triBasis.e3[2]).toBeCloseTo(1);

    // 2. Quad (slightly warped/out-of-plane to test orthonormalization)
    const quadNodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0.00001 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 1, y: 1, z: 0 },
      { id: 3, x: 0, y: 1, z: -0.00001 },
    ];
    const quadEl: Element = {
      id: 1,
      type: 'MITC4',
      nodeIds: [0, 1, 2, 3],
      material: { E: 2e11, nu: 0.3 },
      thickness: 0.01,
    };

    const quadBasis = transform.computeLocalBasis(resolveElementCoords(quadNodes, quadEl), quadEl);
    // Check orthonormality: dot products must be 0, norms must be 1
    expect(transform.norm(quadBasis.e1)).toBeCloseTo(1.0);
    expect(transform.norm(quadBasis.e2)).toBeCloseTo(1.0);
    expect(transform.norm(quadBasis.e3)).toBeCloseTo(1.0);

    expect(transform.dot(quadBasis.e1, quadBasis.e2)).toBeCloseTo(0.0);
    expect(transform.dot(quadBasis.e2, quadBasis.e3)).toBeCloseTo(0.0);
    expect(transform.dot(quadBasis.e1, quadBasis.e3)).toBeCloseTo(0.0);
  });

  it('transforms vectors and blocks between local and global frames correctly', () => {
    // Arbitrary tilted coordinate basis
    const basis: transform.Basis = {
      e1: [1 / Math.sqrt(2), 1 / Math.sqrt(2), 0],
      e2: [-1 / Math.sqrt(2), 1 / Math.sqrt(2), 0],
      e3: [0, 0, 1],
    };

    // Transform vector
    const vLocal: [number, number, number] = [2, 3, 4];
    const vGlobal = transform.transformVectorLocalToGlobal(vLocal, basis);
    const vBack = transform.transformVectorGlobalToLocal(vGlobal, basis);

    expect(vBack[0]).toBeCloseTo(vLocal[0]);
    expect(vBack[1]).toBeCloseTo(vLocal[1]);
    expect(vBack[2]).toBeCloseTo(vLocal[2]);

    // Transform a mock stiffness block
    const kLocal = new Float64Array(36);
    // Let's set some values in local block
    kLocal[0] = 100.0; // local ux-ux stiffness
    kLocal[7] = 200.0; // local uy-uy stiffness
    kLocal[35] = 300.0; // local rz-rz stiffness

    const kGlobal = transform.transformBlockLocalToGlobal(kLocal, basis);

    // Under this 45-degree rotation in XY, the global stiffness in ux-ux and uy-uy
    // should be equal and represent rotated values
    expect(kGlobal[0]).toBeCloseTo(150.0); // kGlobal_00
    expect(kGlobal[7]).toBeCloseTo(150.0); // kGlobal_11
    expect(kGlobal[35]).toBeCloseTo(300.0); // kGlobal_55 (rz is invariant under z-rotation)
  });
});

describe('Phase 1: Mesh Validation', () => {
  it('passes a valid mesh with mixed elements', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 1, y: 1, z: 0 },
      { id: 3, x: 0, y: 1, z: 0 },
      { id: 4, x: 2, y: 0.5, z: 0 },
    ];
    const elements: Element[] = [
      { id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: { E: 2e11, nu: 0.3 }, thickness: 0.01 },
      { id: 1, type: 'DKT', nodeIds: [1, 4, 2], material: { E: 2e11, nu: 0.3 }, thickness: 0.01 },
    ];

    const result = validateMesh(nodes, elements);
    expect(result.valid).toBe(true);
    expect(result.errors.length).toBe(0);
  });

  it('fails mesh validation for structural errors', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 0, x: 1, y: 0, z: 0 }, // Duplicate node ID
    ];
    const elements: Element[] = [
      { id: 0, type: 'DKT', nodeIds: [0, 1, 2], material: { E: 2e11, nu: 0.3 }, thickness: 0.01 }, // Node 2 does not exist
    ];

    const result = validateMesh(nodes, elements);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('Duplicate Node ID'))).toBe(true);
    expect(result.errors.some(e => e.includes('references non-existent Node ID'))).toBe(true);
  });

  it('fails mesh validation for coincident nodes', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1e-13, y: 0, z: 0 }, // Too close
    ];
    const elements: Element[] = [];

    const result = validateMesh(nodes, elements);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('Coincident nodes'))).toBe(true);
  });

  it('fails mesh validation for degenerate quad and negative Jacobians', () => {
    // 1. Self-intersecting quad (non-collinear diagonals, negative Jacobian)
    const nodesDegenerate: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 0.1, y: 1, z: 0 }, // Self-intersecting topology: 1-2 and 3-0 intersect
      { id: 3, x: 0.9, y: 1, z: 0 },
    ];
    const elementsDegenerate: Element[] = [
      { id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: { E: 2e11, nu: 0.3 }, thickness: 0.01 },
    ];

    const resultDegenerate = validateMesh(nodesDegenerate, elementsDegenerate);
    expect(resultDegenerate.valid).toBe(false);
    expect(resultDegenerate.errors.some(e => e.includes('Jacobian determinant') || e.includes('ordered clockwise'))).toBe(true);

    // 2. Collinear diagonals (degenerate shape, triggers basis failure)
    const nodesCollinear: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 0, y: 1, z: 0 }, // Diagonals 0-2 and 1-3 are collinear
      { id: 3, x: 1, y: 1, z: 0 },
    ];
    const elementsCollinear: Element[] = [
      { id: 1, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: { E: 2e11, nu: 0.3 }, thickness: 0.01 },
    ];

    const resultCollinear = validateMesh(nodesCollinear, elementsCollinear);
    expect(resultCollinear.valid).toBe(false);
    expect(resultCollinear.errors.some(e => e.includes('local basis computation failed') || e.includes('Zero length vector'))).toBe(true);
  });

  it('fails mesh validation for non-coplanar MITC4 elements', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 1, y: 1, z: 0 },
      { id: 3, x: 0, y: 1, z: 0.1 }, // Warp is 0.1 m, which is way larger than 1e-4 * minEdge (1e-4)
    ];
    const elements: Element[] = [
      { id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: { E: 2e11, nu: 0.3 }, thickness: 0.01 },
    ];

    const result = validateMesh(nodes, elements);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('non-coplanar'))).toBe(true);
  });
});
