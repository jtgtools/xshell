import { describe, it, expect } from 'vitest';
import { Node, Element, BoundaryCondition, Load } from '../core/types.js';
import { generateRectMesh, validateMesh } from '../core/mesh.js';
import { computeLocalBasis } from '../core/transform.js';
import { resolveElementCoords } from '../core/model.js';
import { recoverMITC4GaussPointResults } from '../elements/mitc4/stress.js';
import { analyzeSingle as solve } from './helpers/analyzeSingle.js';
import { buildSparsityPattern } from '../assembly/sparsity.js';
import { applyLineSprings } from '../assembly/boundary.js';

const concrete = { E: 30e9, nu: 0.2 };

function inPlanePins(nx: number): BoundaryCondition[] {
  // Kill the 3 in-plane rigid-body modes of a mesh in the XY plane
  return [
    { nodeId: 0, dof: 0, value: 0 },
    { nodeId: 0, dof: 1, value: 0 },
    { nodeId: nx, dof: 1, value: 0 },
  ];
}

describe('Phase 6: elastic supports and foundations', () => {
  it.each(['MITC4', 'DKT'] as const)(
    'uniform pressure on Winkler foundation gives exact uniform settlement w = p/k (%s)',
    async (type) => {
      const nx = 4, ny = 4;
      const kNormal = 5e7;   // N/m³
      const p = 1e4;         // Pa, along +e3 (+z)

      const { nodes, elements } = generateRectMesh(1, 1, nx, ny, type, concrete, 0.05);
      for (const el of elements) el.foundation = { kNormal };

      const bcs: BoundaryCondition[] = [
        ...inPlanePins(nx),
        // pin one drilling DOF to remove the Allman uniform-rz mode (DKT)
        { nodeId: 0, dof: 5, value: 0 },
      ];
      const loads: Load[] = [{ type: 'pressure', elementIds: elements.map(e => e.id), value: p }];

      const result = await solve(nodes, elements, bcs, loads, { pcgTolerance: 1e-12 });

      const wExact = p / kNormal;
      for (const n of nodes) {
        expect(result.displacements[6 * n.id + 2]).toBeCloseTo(wExact, 12);
      }
    }
  );

  it('corner spring supports satisfy global equilibrium: sum(k·uz) = p·A', async () => {
    const nx = 4, ny = 4;
    const kSpring = 1e6; // N/m
    const p = 1e3;       // Pa

    const { nodes, elements } = generateRectMesh(1, 1, nx, ny, 'MITC4', concrete, 0.05);
    const cornerIds = [0, nx, ny * (nx + 1), ny * (nx + 1) + nx];

    const bcs: BoundaryCondition[] = [
      ...inPlanePins(nx),
      ...cornerIds.map(nodeId => ({ type: 'spring' as const, nodeId, dof: 2 as const, stiffness: kSpring })),
    ];
    const loads: Load[] = [{ type: 'pressure', elementIds: elements.map(e => e.id), value: p }];

    const result = await solve(nodes, elements, bcs, loads, { pcgTolerance: 1e-12 });

    let springForceSum = 0;
    for (const nid of cornerIds) {
      springForceSum += kSpring * result.displacements[6 * nid + 2];
    }
    const totalLoad = p * 1 * 1;
    expect(springForceSum / totalLoad).toBeCloseTo(1.0, 8);

    // Four-fold symmetry: all corner deflections equal
    const w0 = result.displacements[6 * cornerIds[0] + 2];
    for (const nid of cornerIds) {
      expect(result.displacements[6 * nid + 2]).toBeCloseTo(w0, 10);
    }
  });

  it('bending stiffness modifier scales SS-plate deflection by 1/modifier', async () => {
    const nx = 8, ny = 8, a = 1, t = 0.005;
    const mod = 0.35;

    const run = async (bending?: number) => {
      const { nodes, elements } = generateRectMesh(a, a, nx, ny, 'MITC4', concrete, t);
      if (bending !== undefined) for (const el of elements) el.modifiers = { bending };
      const bcs: BoundaryCondition[] = [...inPlanePins(nx)];
      for (const n of nodes) {
        const onEdge = n.x === 0 || n.y === 0 || Math.abs(n.x - a) < 1e-12 || Math.abs(n.y - a) < 1e-12;
        if (onEdge) bcs.push({ nodeId: n.id, dof: 2, value: 0 });
      }
      const loads: Load[] = [{ type: 'pressure', elementIds: elements.map(e => e.id), value: -1e3 }];
      const r = await solve(nodes, elements, bcs, loads, { pcgTolerance: 1e-12 });
      const center = (ny / 2) * (nx + 1) + nx / 2;
      return r.displacements[6 * center + 2];
    };

    const wBase = await run();
    const wMod = await run(mod);

    // Thin plate (t/a = 1/200): transverse shear contribution is negligible,
    // so deflection scales by ~1/bending-modifier
    expect(wMod / wBase).toBeCloseTo(1 / mod, 2);
  });

  it('stress recovery applies the same modifiers as the stiffness (Mx scales exactly)', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 1, y: 1, z: 0 },
      { id: 3, x: 0, y: 1, z: 0 },
    ];
    const element: Element = {
      id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3],
      material: { E: 1.2e11, nu: 0.0 }, thickness: 0.1,
      modifiers: { bending: 0.5 },
    };

    // Constant curvature κ_x = ∂ry/∂x = 0.02 (right-hand rule; see phase3)
    const d = new Float64Array(24);
    for (let i = 0; i < 4; i++) {
      const x = nodes[i].x;
      d[6 * i + 2] = -0.01 * x ** 2;
      d[6 * i + 4] = 0.02 * x;
    }

    const coords = resolveElementCoords(nodes, element);
    const basis = computeLocalBasis(coords, element);
    const gps = recoverMITC4GaussPointResults(coords, element, basis, d);

    // Unmodified Mx would be 2e5 (phase3); with bending modifier 0.5 → 1e5
    for (const gp of gps) {
      expect(gp.Mx).toBeCloseTo(100000.0, 1);
    }
  });

  it('validateMesh rejects non-positive modifiers and negative foundation modulus', () => {
    const { nodes, elements } = generateRectMesh(1, 1, 1, 1, 'MITC4', concrete, 0.05);
    elements[0].modifiers = { bending: 0 };
    let v = validateMesh(nodes, elements);
    expect(v.valid).toBe(false);

    elements[0].modifiers = { bending: 0.5 };
    elements[0].foundation = { kNormal: -1 };
    v = validateMesh(nodes, elements);
    expect(v.valid).toBe(false);

    elements[0].foundation = { kNormal: 1e7 };
    v = validateMesh(nodes, elements);
    expect(v.valid).toBe(true);
  });

  it.each(['MITC4', 'DKT'] as const)(
    'lineSpring: uniform edge line load gives exact rigid-mode settlement u = w/k (%s)',
    async (type) => {
      const nx = 4, ny = 4;
      const kz = 2e6; // N/m per m
      const w = 5e3;  // N/m, uniform along the y=0 edge, +z

      const { nodes, elements } = generateRectMesh(2, 1, nx, ny, type, concrete, 0.1);
      const chain: number[] = [];
      for (let i = 0; i <= nx; i++) chain.push(i); // y=0 edge, row-major ids 0..nx

      const bcs: BoundaryCondition[] = [
        { nodeId: 0, dof: 0, value: 0 },
        { nodeId: 0, dof: 1, value: 0 },
        { nodeId: nx, dof: 1, value: 0 },
        { nodeId: 0, dof: 3, value: 0 }, // remove rocking rigid mode about global X
        { nodeId: 0, dof: 4, value: 0 }, // remove rocking rigid mode about global Y
        { nodeId: 0, dof: 5, value: 0 }, // pin drilling / Allman uniform-rz mode
        { type: 'lineSpring', nodeIds: chain, k: [0, 0, kz] },
      ];
      const loads: Load[] = [{
        type: 'line',
        nodeIds: chain,
        forcePerLength: [0, 0, w],
      }];

      const result = await solve(nodes, elements, bcs, loads, { pcgTolerance: 1e-12 });

      // Uniform z-translation is an exact zero-energy rigid mode of a flat
      // plate: the line-spring row sums match the line-load's lumped
      // half-loads segment-by-segment (both reduce to tributary length), so
      // EVERY node — not just the chain — settles by exactly w/k.
      const wExact = w / kz;
      for (const n of nodes) {
        expect(result.displacements[6 * n.id + 2]).toBeCloseTo(wExact, 10);
      }
    }
  );

  it('applyLineSprings matches the hand-computed consistent 2-node segment matrix', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 3, y: 0, z: 0 }, // segment length L = 3
      { id: 2, x: 3, y: 1, z: 0 },
      { id: 3, x: 0, y: 1, z: 0 },
    ];
    const elements: Element[] = [
      { id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: concrete, thickness: 0.1 },
    ];
    const { csr } = buildSparsityPattern(nodes, elements);
    csr.data.fill(0);
    const k = 10; // N/m per m
    const bcs: BoundaryCondition[] = [{ type: 'lineSpring', nodeIds: [0, 1], k: [0, 0, k] }];
    applyLineSprings(csr, bcs, nodes);

    const L = 3;
    const expected = (k * L) / 6; // c
    function K(row: number, col: number): number {
      for (let p = csr.indptr[row]; p < csr.indptr[row + 1]; p++) {
        if (csr.indices[p] === col) return csr.data[p];
      }
      return 0;
    }
    expect(K(6 * 0 + 2, 6 * 0 + 2)).toBeCloseTo(2 * expected, 10);
    expect(K(6 * 1 + 2, 6 * 1 + 2)).toBeCloseTo(2 * expected, 10);
    expect(K(6 * 0 + 2, 6 * 1 + 2)).toBeCloseTo(expected, 10);
    expect(K(6 * 1 + 2, 6 * 0 + 2)).toBeCloseTo(expected, 10);
    // untouched DOFs (kx=ky=0, no kRotAxis) must remain exactly zero
    expect(K(6 * 0 + 0, 6 * 0 + 0)).toBe(0);
    expect(K(6 * 0 + 3, 6 * 0 + 3)).toBe(0);
  });

  it('lineSpring kRotAxis monotonically approaches the clamped-edge limit as stiffness grows', async () => {
    const nx = 8, ny = 8, a = 1, t = 0.01;
    const { nodes, elements } = generateRectMesh(a, a, nx, ny, 'MITC4', concrete, t);

    const chain: number[] = [];
    for (let j = 0; j <= ny; j++) chain.push(j * (nx + 1)); // x=0 edge

    const otherEdgeIds: number[] = [];
    for (let i = 0; i <= nx; i++) { otherEdgeIds.push(i); otherEdgeIds.push(ny * (nx + 1) + i); }
    for (let j = 0; j <= ny; j++) otherEdgeIds.push(j * (nx + 1) + nx);

    const run = async (kRotAxis: number) => {
      const bcs: BoundaryCondition[] = [
        { nodeId: 0, dof: 0, value: 0 },
        { nodeId: 0, dof: 1, value: 0 },
        { nodeId: nx, dof: 1, value: 0 },
        { nodeId: 0, dof: 5, value: 0 },
        { type: 'lineSpring', nodeIds: chain, k: [0, 0, 1e12], kRotAxis },
        ...otherEdgeIds.map(nodeId => ({ nodeId, dof: 2 as const, value: 0 })),
      ];
      const loads: Load[] = [{ type: 'pressure', elementIds: elements.map(e => e.id), value: -1e3 }];
      const r = await solve(nodes, elements, bcs, loads, { pcgTolerance: 1e-12 });
      const mid = chain[Math.floor(chain.length / 2)];
      return Math.abs(r.displacements[6 * mid + 4]); // |ry| at the edge (rotation about its own axis)
    };

    const ry0 = await run(0);
    const ry2 = await run(1e2);
    const ry4 = await run(1e4);
    const ry6 = await run(1e6);
    const ry9 = await run(1e9);

    // Monotone decrease toward the clamped-edge limit (ry → 0)
    expect(ry2).toBeLessThan(ry0);
    expect(ry4).toBeLessThan(ry2);
    expect(ry6).toBeLessThan(ry4);
    expect(ry9).toBeLessThan(ry6);
    expect(ry9).toBeLessThan(1e-6);
  });

  it('lineSpring rejects invalid input with actionable errors', () => {
    const { nodes, elements } = generateRectMesh(1, 1, 2, 2, 'MITC4', concrete, 0.05);
    const { csr: csr1 } = buildSparsityPattern(nodes, elements);
    expect(() => applyLineSprings(csr1, [{ type: 'lineSpring', nodeIds: [0], k: [1, 0, 0] }], nodes))
      .toThrow(/at least 2 nodeIds/);

    const { csr: csr2 } = buildSparsityPattern(nodes, elements);
    expect(() => applyLineSprings(csr2, [{ type: 'lineSpring', nodeIds: [0, 1], k: [-1, 0, 0] }], nodes))
      .toThrow(/k components must be >= 0/);

    const { csr: csr3 } = buildSparsityPattern(nodes, elements);
    expect(() => applyLineSprings(csr3, [{ type: 'lineSpring', nodeIds: [0, 1], k: [0, 0, 0] }], nodes))
      .toThrow(/at least one positive stiffness component/);

    // node 0 and node 2 (row-major, 3x3 grid) are diagonal, not mesh-adjacent
    const { csr: csr4 } = buildSparsityPattern(nodes, elements);
    expect(() => applyLineSprings(csr4, [{ type: 'lineSpring', nodeIds: [0, 8], k: [1, 0, 0] }], nodes))
      .toThrow(/not present in the sparsity pattern/);

    const { csr: csr5 } = buildSparsityPattern(nodes, elements);
    expect(() => applyLineSprings(csr5, [{ type: 'lineSpring', nodeIds: [0, 1], k: [1, 0, 0], kRotAxis: 5, behavior: 'compressionOnly' }], nodes))
      .toThrow(/combined with kRotAxis is not supported/);
  });
});
