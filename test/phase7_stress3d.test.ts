import { describe, it, expect } from 'vitest';
import { Node, BoundaryCondition, Load } from '../core/types.js';
import { generateRectMesh } from '../core/mesh.js';
import { principalStresses3D, vonMises3D } from '../postprocess/principal.js';
import { analyzeSingle as solve } from './helpers/analyzeSingle.js';

const mat = { E: 2e11, nu: 0.3 };

function rotationMatrix(): number[][] {
  // Rz(30°) · Rx(40°) — an arbitrary, non-axis-aligned rotation
  const a = Math.PI / 6, b = (40 * Math.PI) / 180;
  const Rz = [
    [Math.cos(a), -Math.sin(a), 0],
    [Math.sin(a), Math.cos(a), 0],
    [0, 0, 1],
  ];
  const Rx = [
    [1, 0, 0],
    [0, Math.cos(b), -Math.sin(b)],
    [0, Math.sin(b), Math.cos(b)],
  ];
  const R: number[][] = [];
  for (let i = 0; i < 3; i++) {
    R.push([0, 0, 0]);
    for (let j = 0; j < 3; j++) {
      for (let k = 0; k < 3; k++) R[i][j] += Rz[i][k] * Rx[k][j];
    }
  }
  return R;
}

function rotate(R: number[][], v: [number, number, number]): [number, number, number] {
  return [
    R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2],
    R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2],
    R[2][0] * v[0] + R[2][1] * v[1] + R[2][2] * v[2],
  ];
}

describe('Phase 7: full 3D nodal stress tensor', () => {
  it.each(['MITC4', 'DKT'] as const)(
    'nodal von Mises and principal stresses are invariant under mesh rotation (%s)',
    async (type) => {
      const nx = 8, ny = 2;
      const { nodes, elements } = generateRectMesh(2, 0.5, nx, ny, type, mat, 0.01);

      const bcs: BoundaryCondition[] = [];
      for (let j = 0; j <= ny; j++) {
        const nid = j * (nx + 1);
        for (let d = 0; d < 6; d++) bcs.push({ nodeId: nid, dof: d as any, value: 0 });
      }
      const tipLoad = -200;
      const loads: Load[] = [];
      for (let j = 0; j <= ny; j++) {
        loads.push({
          type: 'nodal',
          nodeId: j * (nx + 1) + nx,
          force: [0, 0, tipLoad / (ny + 1)],
        });
      }

      const flat = await solve(nodes, elements, bcs, loads, { pcgTolerance: 1e-12 });

      // Rotated configuration: same mesh and load, rotated rigidly
      const R = rotationMatrix();
      const nodesRot: Node[] = nodes.map(n => {
        const [x, y, z] = rotate(R, [n.x, n.y, n.z]);
        return { id: n.id, x, y, z };
      });
      const f = rotate(R, [0, 0, tipLoad]);
      const loadsRot: Load[] = [];
      for (let j = 0; j <= ny; j++) {
        loadsRot.push({
          type: 'nodal',
          nodeId: j * (nx + 1) + nx,
          force: [f[0] / (ny + 1), f[1] / (ny + 1), f[2] / (ny + 1)],
        });
      }

      const rot = await solve(nodesRot, elements, bcs, loadsRot, { pcgTolerance: 1e-12 });

      // Invariants must match node-for-node
      for (const nr of flat.nodeResults!) {
        const nrR = rot.nodeResults![nr.nodeId];
        const scale = Math.max(Math.abs(nr.vonMisesTop), 1);
        expect(Math.abs(nrR.vonMisesTop - nr.vonMisesTop) / scale).toBeLessThan(1e-6);
        expect(Math.abs(nrR.sigma1Top - nr.sigma1Top) / scale).toBeLessThan(1e-6);
        expect(Math.abs(nrR.sigma3Bot - nr.sigma3Bot) / scale).toBeLessThan(1e-6);
      }
    }
  );

  it('flat XY mesh has zero out-of-plane global components and sigma3 consistent with plane stress', async () => {
    const nx = 4, ny = 4;
    const { nodes, elements } = generateRectMesh(1, 1, nx, ny, 'MITC4', mat, 0.01);
    const bcs: BoundaryCondition[] = [];
    for (const n of nodes) {
      const onEdge = n.x === 0 || n.y === 0 || Math.abs(n.x - 1) < 1e-12 || Math.abs(n.y - 1) < 1e-12;
      if (onEdge) for (let d = 0; d < 6; d++) bcs.push({ nodeId: n.id, dof: d as any, value: 0 });
    }
    const loads: Load[] = [{ type: 'pressure', elementIds: elements.map(e => e.id), value: -1e4 }];
    const r = await solve(nodes, elements, bcs, loads);

    for (const nr of r.nodeResults!) {
      expect(nr.sigmaTop.zz).toBeCloseTo(0, 8);
      expect(nr.sigmaTop.yz).toBeCloseTo(0, 8);
      expect(nr.sigmaTop.xz).toBeCloseTo(0, 8);
      // One principal value must be (numerically) zero for plane stress
      const eigs = [nr.sigma1Top, nr.sigma2Top, nr.sigma3Top];
      const minAbs = Math.min(...eigs.map(Math.abs));
      expect(minAbs).toBeLessThan(1e-3 * Math.max(...eigs.map(Math.abs), 1));
      expect(nr.sigma1Top).toBeGreaterThanOrEqual(nr.sigma2Top);
      expect(nr.sigma2Top).toBeGreaterThanOrEqual(nr.sigma3Top);
    }
  });

  it('principalStresses3D and vonMises3D agree with hand values', () => {
    // Diagonal tensor
    let p = principalStresses3D({ xx: 3, yy: 1, zz: -2, xy: 0, yz: 0, xz: 0 });
    expect(p.sigma1).toBeCloseTo(3, 12);
    expect(p.sigma2).toBeCloseTo(1, 12);
    expect(p.sigma3).toBeCloseTo(-2, 12);

    // Pure shear: eigenvalues ±τ, 0; von Mises = √3·τ
    p = principalStresses3D({ xx: 0, yy: 0, zz: 0, xy: 5, yz: 0, xz: 0 });
    expect(p.sigma1).toBeCloseTo(5, 10);
    expect(p.sigma2).toBeCloseTo(0, 10);
    expect(p.sigma3).toBeCloseTo(-5, 10);
    expect(vonMises3D({ xx: 0, yy: 0, zz: 0, xy: 5, yz: 0, xz: 0 })).toBeCloseTo(5 * Math.sqrt(3), 10);

    // Hydrostatic: von Mises = 0
    expect(vonMises3D({ xx: 7, yy: 7, zz: 7, xy: 0, yz: 0, xz: 0 })).toBeCloseTo(0, 12);
  });
});
