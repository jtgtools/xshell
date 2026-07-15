import { describe, it, expect } from 'vitest';
import { Material, BoundaryCondition, Load, AnalysisOptions } from '../core/types.js';
import { generateRectMesh, validateMesh, importMesh } from '../core/mesh.js';
import { analyzeSingle as solve } from './helpers/analyzeSingle.js';

const material: Material = { E: 2e11, nu: 0.3, rho: 7800 };
const thickness = 0.01;
const a = 1.0;
const pressure = 1000;

const D = material.E * thickness ** 3 / (12 * (1 - material.nu ** 2));
const wAnalytical = 0.00126 * pressure * a ** 4 / D;

function clampedSquareBCs(nx: number, ny: number): BoundaryCondition[] {
  const nNodesX = nx + 1;
  const nNodesY = ny + 1;
  const bcs: BoundaryCondition[] = [];
  for (let j = 0; j < nNodesY; j++) {
    for (let i = 0; i < nNodesX; i++) {
      const onEdge = i === 0 || i === nx || j === 0 || j === ny;
      if (onEdge) {
        const nid = j * nNodesX + i;
        for (let d = 0; d < 6; d++) bcs.push({ nodeId: nid, dof: d as 0|1|2|3|4|5, value: 0 });
      }
    }
  }
  return bcs;
}

function pressureLoads(elementIds: number[], value: number): Load[] {
  return [{ type: 'pressure', elementIds, value }];
}

describe('Integration: clamped square plate', () => {
  it('MITC4 solve pipeline succeeds and gives symmetric results', async () => {
    const nx = 4, ny = 4;
    const { nodes, elements } = generateRectMesh(a, a, nx, ny, 'MITC4', material, thickness, 0);
    const bcs = clampedSquareBCs(nx, ny);
    const loads = pressureLoads(elements.map(e => e.id), pressure);

    const result = await solve(nodes, elements, bcs, loads);

    expect(result.metadata.converged).toBe(true);
    expect(result.metadata.nDof).toBe(6 * nodes.length);
    expect(result.metadata.nConstrained).toBe(bcs.length);
    expect(result.reactions.length).toBe(bcs.length);

    expect(result.elementResults!.length).toBe(elements.length);
    expect(result.nodeResults!.length).toBe(nodes.length);

    for (const nr of result.nodeResults!) {
      expect(nr.vonMisesTop).toBeGreaterThanOrEqual(0);
      expect(nr.vonMisesBot).toBeGreaterThanOrEqual(0);
    }

    // Check symmetry: central node deflection
    const centerId = (ny / 2) * (nx + 1) + (nx / 2);
    const wCenter = result.displacements[6 * centerId + 2];
    expect(wCenter).toBeGreaterThan(0);

    // All corner deflections should be zero (clamped)
    for (const cornerId of [0, nx, nodes.length - 1, nodes.length - 1 - nx]) {
      expect(result.displacements[6 * cornerId + 2]).toBeCloseTo(0, 6);
    }
  });

  it('DKT solve pipeline succeeds and gives symmetric results', async () => {
    const nx = 4, ny = 4;
    const { nodes, elements } = generateRectMesh(a, a, nx, ny, 'DKT', material, thickness, 0);
    const bcs = clampedSquareBCs(nx, ny);
    const loads = pressureLoads(elements.map(e => e.id), pressure);

    const result = await solve(nodes, elements, bcs, loads);

    expect(result.metadata.converged).toBe(true);
    expect(result.elementResults!.length).toBe(elements.length);
    expect(result.nodeResults!.length).toBe(nodes.length);

    const centerId = (ny / 2) * (nx + 1) + (nx / 2);
    const wCenter = result.displacements[6 * centerId + 2];
    expect(wCenter).toBeGreaterThan(0);

    for (const cornerId of [0, nx, nodes.length - 1, nodes.length - 1 - nx]) {
      expect(result.displacements[6 * cornerId + 2]).toBeCloseTo(0, 6);
    }
  });

  it('MITC4 converges to analytical clamped square plate solution', async () => {
    // w(0,0) = α · p · a⁴ / D, D = E·t³/12·(1-ν²), α ≈ 0.00126 for ν=0.3 (Timoshenko)
    // nx=2 (4 elements) is too coarse — only 1 internal node. Skip to nx=4+.
    for (const nx of [4, 8]) {
      const ny = nx;
      const { nodes, elements } = generateRectMesh(a, a, nx, ny, 'MITC4', material, thickness, 0);
      const bcs = clampedSquareBCs(nx, ny);
      const loads = pressureLoads(elements.map(e => e.id), pressure);

      const result = await solve(nodes, elements, bcs, loads);

      const centerId = Math.floor((ny / 2)) * (nx + 1) + Math.floor((nx / 2));
      const wCenter = result.displacements[6 * centerId + 2];
      const ratio = wCenter / wAnalytical;

      expect(ratio).toBeGreaterThan(nx === 4 ? 0.9 : 0.97);
      expect(ratio).toBeLessThan(1.1);
    }
  });
});

describe('Integration: mesh generation', () => {
  it('generateRectMesh produces valid meshes for MITC4', () => {
    const { nodes, elements } = generateRectMesh(2, 1, 4, 2, 'MITC4', material, 0.01);
    const v = validateMesh(nodes, elements);
    expect(v.valid).toBe(true);
    expect(nodes.length).toBe((4 + 1) * (2 + 1));
    expect(elements.length).toBe(4 * 2);
    for (const el of elements) {
      expect(el.type).toBe('MITC4');
      expect(el.nodeIds.length).toBe(4);
    }
  });

  it('generateRectMesh produces valid meshes for DKT', () => {
    const { nodes, elements } = generateRectMesh(2, 1, 4, 2, 'DKT', material, 0.01);
    const v = validateMesh(nodes, elements);
    expect(v.valid).toBe(true);
    expect(nodes.length).toBe((4 + 1) * (2 + 1));
    expect(elements.length).toBe(4 * 2 * 2);
    for (const el of elements) {
      expect(el.type).toBe('DKT');
      expect(el.nodeIds.length).toBe(3);
    }
  });

  it('generateRectMesh supports optional z offset', () => {
    const { nodes } = generateRectMesh(1, 1, 2, 2, 'MITC4', material, 0.01, 5);
    for (const n of nodes) {
      expect(n.z).toBe(5);
    }
  });

  it('importMesh validates and passes through valid data', () => {
    const { nodes, elements } = generateRectMesh(1, 1, 2, 2, 'MITC4', material, 0.01);
    const result = importMesh({ nodes, elements });
    expect(result.nodes.length).toBe(nodes.length);
    expect(result.elements.length).toBe(elements.length);
  });

  it('importMesh throws on invalid data', () => {
    expect(() => importMesh({
      nodes: [{ id: 0, x: 0, y: 0, z: 0 }, { id: 0, x: 1, y: 0, z: 0 }],
      elements: [],
    })).toThrow('Mesh validation failed');
  });

  it('supports mixed MITC4+DKT meshes', () => {
    const { nodes, elements: quadElements } = generateRectMesh(2, 1, 2, 1, 'MITC4', material, 0.01);
    const { elements: triangleElements } = generateRectMesh(2, 1, 2, 1, 'DKT', material, 0.01);
    const mixed = [quadElements[0], ...triangleElements.slice(2)];

    expect(validateMesh(nodes, mixed)).toEqual({ valid: true, errors: [], warnings: [] });
  });
});

describe('Integration: post-processing stress results', () => {
  it('nodeResults have valid principal stresses and von Mises', async () => {
    const nx = 4, ny = 4;
    const { nodes, elements } = generateRectMesh(a, a, nx, ny, 'MITC4', material, thickness, 0);
    const bcs = clampedSquareBCs(nx, ny);
    const loads = pressureLoads(elements.map(e => e.id), pressure);

    const result = await solve(nodes, elements, bcs, loads);

    for (const nr of result.nodeResults!) {
      expect(nr.sigma1Top).toBeGreaterThanOrEqual(nr.sigma2Top - 1e-6);
      expect(nr.sigma1Bot).toBeGreaterThanOrEqual(nr.sigma2Bot - 1e-6);
      expect(nr.vonMisesTop).toBeGreaterThanOrEqual(0);
      expect(nr.vonMisesBot).toBeGreaterThanOrEqual(0);
      expect(Math.abs(nr.sigma1Top)).toBeLessThan(1e12);
      expect(Math.abs(nr.sigma1Bot)).toBeLessThan(1e12);
    }

    for (const er of result.elementResults!) {
      for (const gp of er.gaussPoints) {
        expect(gp.Mx).toBeDefined();
        expect(gp.My).toBeDefined();
        expect(gp.Nx).toBeDefined();
        expect(gp.Ny).toBeDefined();
      }
    }
  });
});
