import { describe, it, expect } from 'vitest';
import { Node, Element, OrthotropicMaterial, BoundaryCondition, Load } from '../core/types.js';
import { validateMesh, generateRectMesh } from '../core/mesh.js';
import { getMembraneD, getBendingD, getShearD } from '../core/constitutive.js';
import { analyzeSingle as solve } from './helpers/analyzeSingle.js';

const thickness = 0.1;

function baseElement(overrides: Partial<Element>): Element {
  return {
    id: 0,
    type: 'MITC4',
    nodeIds: [0, 1, 2, 3],
    material: { E: 2e11, nu: 0.3 },
    thickness,
    ...overrides,
  };
}

describe('Phase 12: Orthotropic materials (roadmap item 06)', () => {
  describe('D-matrix construction', () => {
    const E1 = 30e9, E2 = 10e9, nu12 = 0.25, G12 = 6e9;
    const nu21 = (nu12 * E2) / E1;
    const denom = 1 - nu12 * nu21;
    const Q11 = E1 / denom, Q22 = E2 / denom, Q12 = (nu12 * E2) / denom, Q66 = G12;
    const mat: OrthotropicMaterial = { type: 'orthotropic', E1, E2, nu12, G12 };

    it('theta=0 membrane D matches material-frame Q directly (hand values)', () => {
      const el = baseElement({ material: mat, materialAngle: 0 });
      const D = getMembraneD(el);
      expect(D[0]).toBeCloseTo(Q11, 6);
      expect(D[4]).toBeCloseTo(Q22, 6);
      expect(D[1]).toBeCloseTo(Q12, 6);
      expect(D[3]).toBeCloseTo(Q12, 6);
      expect(D[8]).toBeCloseTo(Q66, 6);
      expect(D[2]).toBeCloseTo(0, 6);
      expect(D[5]).toBeCloseTo(0, 6);
      expect(D[6]).toBeCloseTo(0, 6);
      expect(D[7]).toBeCloseTo(0, 6);
    });

    it('theta=90deg swaps the material axes: D11(90)=Q22, D22(90)=Q11, off-diagonal shear coupling vanishes', () => {
      const el = baseElement({ material: mat, materialAngle: Math.PI / 2 });
      const D = getMembraneD(el);
      expect(D[0]).toBeCloseTo(Q22, 3);
      expect(D[4]).toBeCloseTo(Q11, 3);
      expect(D[1]).toBeCloseTo(Q12, 3);
      expect(D[8]).toBeCloseTo(Q66, 3);
      expect(D[2]).toBeCloseTo(0, 3);
      expect(D[5]).toBeCloseTo(0, 3);
    });

    it('theta=45deg produces nonzero D13/D23 shear-normal coupling (brute-force T_sigma^-1 * Q * T_eps check)', () => {
      const theta = Math.PI / 4;
      const el = baseElement({ material: mat, materialAngle: theta });
      const D = getMembraneD(el);

      // Independent brute-force rotation: build Q (material frame), then
      // Qbar = Tsigma(-theta) * Q * Teps(theta) via direct 3x3 matrix
      // multiplication, NOT reusing core/constitutive.ts's closed-form
      // rotation formula. Tensor transformation of a symmetric 2nd-order
      // tensor by angle a: T' = A(a)*T*A(a)^T is equivalent, for a strain/
      // stress ENGINEERING vector [xx,yy,xy], to the matrix form below; the
      // stress and (engineering-shear) strain transforms differ by the
      // Reuter matrix R=diag(1,1,2): Tsigma(a) = Rinv*Teps(a)*R.
      const Q = [
        [Q11, Q12, 0],
        [Q12, Q22, 0],
        [0, 0, Q66],
      ];
      const R = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 2],
      ];
      const Rinv = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 0.5],
      ];
      function Teps(a: number): number[][] {
        const cc = Math.cos(a), ss = Math.sin(a);
        return [
          [cc * cc, ss * ss, cc * ss],
          [ss * ss, cc * cc, -cc * ss],
          [-2 * cc * ss, 2 * cc * ss, cc * cc - ss * ss],
        ];
      }
      function matMul(A: number[][], B: number[][]): number[][] {
        const out = Array.from({ length: 3 }, () => [0, 0, 0]);
        for (let i = 0; i < 3; i++)
          for (let j = 0; j < 3; j++)
            for (let k = 0; k < 3; k++) out[i][j] += A[i][k] * B[k][j];
        return out;
      }
      function Tsigma(a: number): number[][] {
        return matMul(matMul(Rinv, Teps(a)), R);
      }

      const Qbar = matMul(matMul(Tsigma(-theta), Q), Teps(theta));

      expect(D[0]).toBeCloseTo(Qbar[0][0], 3);
      expect(D[4]).toBeCloseTo(Qbar[1][1], 3);
      expect(D[8]).toBeCloseTo(Qbar[2][2], 3);
      expect(D[1]).toBeCloseTo(Qbar[0][1], 3);
      expect(D[2]).toBeCloseTo(Qbar[0][2], 3);
      expect(D[5]).toBeCloseTo(Qbar[1][2], 3);
      // Off-axis coupling must be genuinely nonzero (this is the whole point
      // of the D13/D23 generalization) -- not just close to the closed form.
      expect(Math.abs(D[2])).toBeGreaterThan(1e6);
      expect(Math.abs(D[5])).toBeGreaterThan(1e6);
    });

    it('bending D includes t^3/12 baked in; shear D includes ks*t baked in', () => {
      const el = baseElement({ material: mat, materialAngle: 0, thickness: 0.2 });
      const Db = getBendingD(el);
      expect(Db[0]).toBeCloseTo(Q11 * (0.2 ** 3) / 12, 3);
      const Ds = getShearD(el);
      const ks = 5 / 6;
      expect(Ds.D11).toBeCloseTo(G12 * ks * 0.2, 3);
      expect(Ds.D22).toBeCloseTo(G12 * ks * 0.2, 3);
      expect(Ds.D12).toBeCloseTo(0, 6);
    });

    it('directional transverse shear (G13 != G23) rotates as diag(G13,G23) similarity transform', () => {
      const matS: OrthotropicMaterial = { type: 'orthotropic', E1, E2, nu12, G12, G13: 4e9, G23: 8e9 };
      const el = baseElement({ material: matS, materialAngle: Math.PI / 4, thickness: 0.2 });
      const Ds = getShearD(el);
      const ks = 5 / 6;
      const factor = ks * 0.2;
      // At 45 deg, D11 = D22 = (G13+G23)/2, D12 = (G13-G23)/2
      expect(Ds.D11).toBeCloseTo(((4e9 + 8e9) / 2) * factor, 0);
      expect(Ds.D22).toBeCloseTo(((4e9 + 8e9) / 2) * factor, 0);
      expect(Ds.D12).toBeCloseTo(((4e9 - 8e9) / 2) * factor, 0);
    });
  });

  describe('Isotropic degeneracy', () => {
    const E = 2e11, nu = 0.3;
    const G = E / (2 * (1 + nu));
    const isoMat = { E, nu };
    const orthoMat: OrthotropicMaterial = { type: 'orthotropic', E1: E, E2: E, nu12: nu, G12: G };

    it.each([0, Math.PI / 6, Math.PI / 4, Math.PI / 2, 1.2345])(
      'orthotropic E1=E2=E, G12=E/(2(1+nu)) reproduces isotropic D matrices bit-for-bit at theta=%f',
      (theta) => {
        const isoEl = baseElement({ material: isoMat, materialAngle: theta });
        const orthoEl = baseElement({ material: orthoMat, materialAngle: theta });

        const Dm_iso = getMembraneD(isoEl);
        const Dm_ortho = getMembraneD(orthoEl);
        for (let i = 0; i < 9; i++) expect(Dm_ortho[i]).toBeCloseTo(Dm_iso[i], 6);

        const Db_iso = getBendingD(isoEl);
        const Db_ortho = getBendingD(orthoEl);
        for (let i = 0; i < 9; i++) expect(Db_ortho[i]).toBeCloseTo(Db_iso[i], 6);

        const Ds_iso = getShearD(isoEl);
        const Ds_ortho = getShearD(orthoEl);
        expect(Ds_ortho.D11).toBeCloseTo(Ds_iso.D11, 6);
        expect(Ds_ortho.D22).toBeCloseTo(Ds_iso.D22, 6);
        expect(Ds_ortho.D12).toBeCloseTo(Ds_iso.D12, 6);
      },
    );

    it('full benchmark-style rigid body mode check passes bit-for-bit with degenerate orthotropic material (MITC4)', async () => {
      const nx = 4, ny = 4, a = 1.0;
      const { nodes, elements: isoElements } = generateRectMesh(a, a, nx, ny, 'MITC4', isoMat, thickness, 0);
      const orthoElements = isoElements.map(e => ({ ...e, material: { ...orthoMat } }));
      const bcs: BoundaryCondition[] = [
        { nodeId: 0, dof: 0, value: 0 },
        { nodeId: 0, dof: 1, value: 0 },
        { nodeId: 0, dof: 2, value: 0 },
        { nodeId: nx, dof: 1, value: 0 },
        { nodeId: nx, dof: 2, value: 0 },
        { nodeId: (nx + 1) * ny, dof: 2, value: 0 },
      ];
      const loads: Load[] = [{ type: 'pressure', elementIds: isoElements.map(e => e.id), value: -1000 }];
      const isoResult = await solve(nodes, isoElements, bcs, loads);
      const orthoResult = await solve(nodes, orthoElements, bcs, loads);
      for (let i = 0; i < isoResult.displacements.length; i++) {
        expect(orthoResult.displacements[i]).toBeCloseTo(isoResult.displacements[i], 9);
      }
    });

    it('full benchmark-style check passes bit-for-bit with degenerate orthotropic material (DKT)', async () => {
      const nx = 4, ny = 4, a = 1.0;
      const { nodes, elements: isoElements } = generateRectMesh(a, a, nx, ny, 'DKT', isoMat, thickness, 0);
      const orthoElements = isoElements.map(e => ({ ...e, material: { ...orthoMat } }));
      const bcs: BoundaryCondition[] = [
        { nodeId: 0, dof: 0, value: 0 },
        { nodeId: 0, dof: 1, value: 0 },
        { nodeId: 0, dof: 2, value: 0 },
        { nodeId: nx, dof: 1, value: 0 },
        { nodeId: nx, dof: 2, value: 0 },
        { nodeId: (nx + 1) * ny, dof: 2, value: 0 },
        // DKT's uniform Allman drilling mode is a real null mode; pin it so
        // this remains a constitutive-degeneracy check, not a singular model.
        { nodeId: 0, dof: 5, value: 0 },
      ];
      const loads: Load[] = [{ type: 'pressure', elementIds: isoElements.map(e => e.id), value: -1000 }];
      const isoResult = await solve(nodes, isoElements, bcs, loads);
      const orthoResult = await solve(nodes, orthoElements, bcs, loads);
      for (let i = 0; i < isoResult.displacements.length; i++) {
        expect(orthoResult.displacements[i]).toBeCloseTo(isoResult.displacements[i], 9);
      }
    });
  });

  describe('Orthotropic patch tests (constant strain, sigma1-axis at theta=0 and theta=30deg)', () => {
    const E1 = 30e9, E2 = 10e9, nu12 = 0.25, G12 = 6e9;
    const mat: OrthotropicMaterial = { type: 'orthotropic', E1, E2, nu12, G12 };

    function regularQuad(): Node[] {
      return [
        { id: 0, x: 0, y: 0, z: 0 },
        { id: 1, x: 1, y: 0, z: 0 },
        { id: 2, x: 1, y: 1, z: 0 },
        { id: 3, x: 0, y: 1, z: 0 },
      ];
    }

    // Independent brute-force Qbar builder (NOT reusing core/constitutive.ts),
    // used to compute the expected N-forces from a prescribed constant strain.
    function bruteForceQbar(theta: number): number[][] {
      const nu21 = (nu12 * E2) / E1;
      const denom = 1 - nu12 * nu21;
      const Q11 = E1 / denom, Q22 = E2 / denom, Q12 = (nu12 * E2) / denom, Q66 = G12;
      const c = Math.cos(theta), s = Math.sin(theta);
      const Q = [
        [Q11, Q12, 0],
        [Q12, Q22, 0],
        [0, 0, Q66],
      ];
      const R = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 2],
      ];
      const Rinv = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 0.5],
      ];
      function Teps(a: number): number[][] {
        const cc = Math.cos(a), ss = Math.sin(a);
        return [
          [cc * cc, ss * ss, cc * ss],
          [ss * ss, cc * cc, -cc * ss],
          [-2 * cc * ss, 2 * cc * ss, cc * cc - ss * ss],
        ];
      }
      function matMul(A: number[][], B: number[][]): number[][] {
        const out = Array.from({ length: 3 }, () => [0, 0, 0]);
        for (let i = 0; i < 3; i++)
          for (let j = 0; j < 3; j++)
            for (let k = 0; k < 3; k++) out[i][j] += A[i][k] * B[k][j];
        return out;
      }
      // Tsigma(a) = Rinv*Teps(a)*R (see the D-matrix construction describe
      // block above for the derivation of this Reuter-matrix relation).
      const TsigmaNeg = matMul(matMul(Rinv, Teps(-theta)), R);
      return matMul(matMul(TsigmaNeg, Q), Teps(theta));
    }

    it.each([0, Math.PI / 6])('constant ex=1e-4 strain patch reproduces brute-force Qbar-derived N forces at theta=%f', async (theta) => {
      const nodes = regularQuad();
      const el: Element = { id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: mat, thickness, materialAngle: theta };
      const ex = 1e-4;
      const refDisp = (n: Node) => [ex * n.x, 0, 0, 0, 0, 0];
      const bcs: BoundaryCondition[] = [];
      for (const n of nodes) {
        const d = refDisp(n);
        for (let dof = 0; dof < 6; dof++) bcs.push({ nodeId: n.id, dof: dof as 0 | 1 | 2 | 3 | 4 | 5, value: d[dof] });
      }
      const result = await solve(nodes, [el], bcs, []);
      const Qbar = bruteForceQbar(theta);
      const expectedNx = (Qbar[0][0] * ex) * thickness;
      const expectedNy = (Qbar[1][0] * ex) * thickness;
      const expectedNxy = (Qbar[2][0] * ex) * thickness;
      for (const gp of result.elementResults![0].gaussPoints) {
        expect(gp.Nx).toBeCloseTo(expectedNx, 1);
        expect(gp.Ny).toBeCloseTo(expectedNy, 1);
        expect(gp.Nxy).toBeCloseTo(expectedNxy, 1);
        expect(gp.Mx).toBeCloseTo(0, 6);
        expect(gp.My).toBeCloseTo(0, 6);
        expect(gp.Mxy).toBeCloseTo(0, 6);
      }
    });

    it('frame-invariant: principal N values at theta=0 and theta=30deg patches under the SAME global strain differ (direction-dependent stiffness confirmed) but each is internally consistent with its own Qbar', async () => {
      const nodes = regularQuad();
      const ex = 1e-4;
      const refDisp = (n: Node) => [ex * n.x, 0, 0, 0, 0, 0];
      const bcs: BoundaryCondition[] = [];
      for (const n of nodes) {
        const d = refDisp(n);
        for (let dof = 0; dof < 6; dof++) bcs.push({ nodeId: n.id, dof: dof as 0 | 1 | 2 | 3 | 4 | 5, value: d[dof] });
      }
      const el0: Element = { id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: mat, thickness, materialAngle: 0 };
      const el30: Element = { id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: mat, thickness, materialAngle: Math.PI / 6 };
      const r0 = await solve(nodes, [el0], bcs, []);
      const r30 = await solve(nodes, [el30], bcs, []);
      const gp0 = r0.elementResults![0].gaussPoints[0];
      const gp30 = r30.elementResults![0].gaussPoints[0];
      // Same applied global strain, different material orientation -> genuinely
      // different N response (not a frame artifact -- both are already
      // expressed in the SAME global/local element frame since materialAngle=0
      // is aligned with local axes for this undistorted, axis-aligned quad).
      expect(Math.abs(gp30.Nx - gp0.Nx)).toBeGreaterThan(1e3);
      expect(Math.abs(gp30.Nxy)).toBeGreaterThan(1e3); // off-axis material induces shear coupling
    });
  });

  describe('Stiffness/recovery consistency', () => {
    it('recovered N/M from a prescribed strain state scale exactly with the D used in stiffness (MITC4, orthotropic, rotated)', async () => {
      const E1 = 30e9, E2 = 10e9, nu12 = 0.25, G12 = 6e9;
      const mat: OrthotropicMaterial = { type: 'orthotropic', E1, E2, nu12, G12 };
      const nodes: Node[] = [
        { id: 0, x: 0, y: 0, z: 0 },
        { id: 1, x: 1, y: 0, z: 0 },
        { id: 2, x: 1, y: 1, z: 0 },
        { id: 3, x: 0, y: 1, z: 0 },
      ];
      const theta = Math.PI / 5;
      const el: Element = { id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: mat, thickness, materialAngle: theta };

      const Dm = getMembraneD(el);
      const ex = 3e-5, ey = -2e-5, exy = 1e-5;
      const expectedNx = (Dm[0] * ex + Dm[1] * ey + Dm[2] * exy) * thickness;
      const expectedNy = (Dm[3] * ex + Dm[4] * ey + Dm[5] * exy) * thickness;
      const expectedNxy = (Dm[6] * ex + Dm[7] * ey + Dm[8] * exy) * thickness;

      const refDisp = (n: Node) => [ex * n.x + (exy / 2) * n.y, ey * n.y + (exy / 2) * n.x, 0, 0, 0, 0];
      const bcs: BoundaryCondition[] = [];
      for (const n of nodes) {
        const d = refDisp(n);
        for (let dof = 0; dof < 6; dof++) bcs.push({ nodeId: n.id, dof: dof as 0 | 1 | 2 | 3 | 4 | 5, value: d[dof] });
      }
      const result = await solve(nodes, [el], bcs, []);
      for (const gp of result.elementResults![0].gaussPoints) {
        expect(gp.Nx).toBeCloseTo(expectedNx, 2);
        expect(gp.Ny).toBeCloseTo(expectedNy, 2);
        expect(gp.Nxy).toBeCloseTo(expectedNxy, 2);
      }
    });

    it('recovered M from a prescribed curvature state scales exactly with the bending D used in stiffness (DKT, orthotropic, rotated)', async () => {
      const E1 = 30e9, E2 = 10e9, nu12 = 0.25, G12 = 6e9;
      const mat: OrthotropicMaterial = { type: 'orthotropic', E1, E2, nu12, G12 };
      const nodes: Node[] = [
        { id: 0, x: 0, y: 0, z: 0 },
        { id: 1, x: 1, y: 0, z: 0 },
        { id: 2, x: 0, y: 1, z: 0 },
      ];
      const theta = Math.PI / 5;
      const el: Element = { id: 0, type: 'DKT', nodeIds: [0, 1, 2], material: mat, thickness, materialAngle: theta };

      const Db = getBendingD(el);
      const kx = 0.01, ky = -0.006, kxy = 0.004;
      const expectedMx = Db[0] * kx + Db[1] * ky + Db[2] * kxy;
      const expectedMy = Db[3] * kx + Db[4] * ky + Db[5] * kxy;
      const expectedMxy = Db[6] * kx + Db[7] * ky + Db[8] * kxy;

      // Kirchhoff field for constant curvature, same convention as
      // benchmarks/cases/patch.ts: rx=-ky*y, ry=kx*x reproduce (kx,ky,0)
      // exactly; the Mxy-only field there (rx=-a*x, ry=a*y) recovers
      // kxy_true = 2a via DKT's B matrix, so a = kxy/2 here.
      const w = (n: Node) => -0.5 * (kx * n.x ** 2 + ky * n.y ** 2) - (kxy / 2) * n.x * n.y;
      const rx = (n: Node) => -ky * n.y - (kxy / 2) * n.x;
      const ry = (n: Node) => kx * n.x + (kxy / 2) * n.y;
      const bcs: BoundaryCondition[] = [];
      for (const n of nodes) {
        const d = [0, 0, w(n), rx(n), ry(n), 0];
        for (let dof = 0; dof < 6; dof++) bcs.push({ nodeId: n.id, dof: dof as 0 | 1 | 2 | 3 | 4 | 5, value: d[dof] });
      }
      const result = await solve(nodes, [el], bcs, []);
      for (const gp of result.elementResults![0].gaussPoints) {
        expect(gp.Mx).toBeCloseTo(expectedMx, 0);
        expect(gp.My).toBeCloseTo(expectedMy, 0);
        expect(gp.Mxy).toBeCloseTo(expectedMxy, 0);
      }
    });
  });

  describe('Analytic benchmark: simply supported orthotropic plate under uniform load', () => {
    function centerDeflection(a: number, b: number, D11: number, D12: number, D22: number, D33: number, q0: number, nTerms: number): number {
      let w = 0;
      for (let m = 1; m <= nTerms; m += 2) {
        for (let n = 1; n <= nTerms; n += 2) {
          const Delta = D11 * (m / a) ** 4 + 2 * (D12 + 2 * D33) * (m / a) ** 2 * (n / b) ** 2 + D22 * (n / b) ** 4;
          const qmn = (16 * q0) / (Math.PI * Math.PI * m * n);
          const wmn = qmn / (Math.PI ** 4 * Delta);
          const sx = Math.sin((m * Math.PI) / 2);
          const sy = Math.sin((n * Math.PI) / 2);
          w += wmn * sx * sy;
        }
      }
      return w;
    }

    it('center deflection matches the Navier series reference within 2% at 32x32 (MITC4)', async () => {
      const a = 2, b = 1.5, t = 0.01;
      const E1 = 30e9, E2 = 10e9, nu12 = 0.25, G12 = 6e9;
      const nu21 = (nu12 * E2) / E1;
      const denom = 1 - nu12 * nu21;
      const D11 = (E1 / denom) * (t ** 3) / 12;
      const D22 = (E2 / denom) * (t ** 3) / 12;
      const D12 = ((nu12 * E2) / denom) * (t ** 3) / 12;
      const D33 = G12 * (t ** 3) / 12;
      const q0 = -1e3;
      const wRef = centerDeflection(a, b, D11, D12, D22, D33, q0, 39);

      const mat: OrthotropicMaterial = { type: 'orthotropic', E1, E2, nu12, G12 };
      const nx = 32, ny = 24;
      const { nodes, elements } = generateRectMesh(a, b, nx, ny, 'MITC4', mat, t);
      const bcs: BoundaryCondition[] = [];
      const eps = 1e-9;
      for (const n of nodes) {
        const onEdge = n.x < eps || n.y < eps || Math.abs(n.x - a) < eps || Math.abs(n.y - b) < eps;
        if (onEdge) bcs.push({ nodeId: n.id, dof: 2, value: 0 });
      }
      bcs.push({ nodeId: 0, dof: 0, value: 0 });
      bcs.push({ nodeId: 0, dof: 1, value: 0 });
      bcs.push({ nodeId: nx, dof: 1, value: 0 });
      const loads: Load[] = [{ type: 'pressure', elementIds: elements.map(e => e.id), value: q0 }];
      const result = await solve(nodes, elements, bcs, loads, { pcgTolerance: 1e-12 });

      let centerId = 0, bestDist = Infinity;
      for (const n of nodes) {
        const d = (n.x - a / 2) ** 2 + (n.y - b / 2) ** 2;
        if (d < bestDist) { bestDist = d; centerId = n.id; }
      }
      const wFem = result.displacements[6 * centerId + 2];
      const relErr = Math.abs(wFem / wRef - 1);
      expect(relErr).toBeLessThan(0.02);
    });
  });

  describe('validateMesh: orthotropic material sanity checks', () => {
    function twoNodeQuadMesh(material: any): { nodes: Node[]; elements: Element[] } {
      const nodes: Node[] = [
        { id: 0, x: 0, y: 0, z: 0 },
        { id: 1, x: 1, y: 0, z: 0 },
        { id: 2, x: 1, y: 1, z: 0 },
        { id: 3, x: 0, y: 1, z: 0 },
      ];
      const elements: Element[] = [{ id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material, thickness }];
      return { nodes, elements };
    }

    it('accepts a valid orthotropic material', () => {
      const { nodes, elements } = twoNodeQuadMesh({ type: 'orthotropic', E1: 30e9, E2: 10e9, nu12: 0.25, G12: 6e9 });
      const v = validateMesh(nodes, elements);
      expect(v.valid).toBe(true);
    });

    it('rejects E1 <= 0', () => {
      const { nodes, elements } = twoNodeQuadMesh({ type: 'orthotropic', E1: 0, E2: 10e9, nu12: 0.25, G12: 6e9 });
      const v = validateMesh(nodes, elements);
      expect(v.valid).toBe(false);
      expect(v.errors.some(e => e.includes('E1'))).toBe(true);
    });

    it('rejects E2 <= 0', () => {
      const { nodes, elements } = twoNodeQuadMesh({ type: 'orthotropic', E1: 30e9, E2: -1, nu12: 0.25, G12: 6e9 });
      const v = validateMesh(nodes, elements);
      expect(v.valid).toBe(false);
      expect(v.errors.some(e => e.includes('E2'))).toBe(true);
    });

    it('rejects G12 <= 0', () => {
      const { nodes, elements } = twoNodeQuadMesh({ type: 'orthotropic', E1: 30e9, E2: 10e9, nu12: 0.25, G12: 0 });
      const v = validateMesh(nodes, elements);
      expect(v.valid).toBe(false);
      expect(v.errors.some(e => e.includes('G12'))).toBe(true);
    });

    it('rejects an unstable nu12/nu21 combination (1 - nu12*nu21 <= 0)', () => {
      // nu12=0.9, E2/E1=1 -> nu21=0.9 -> denom = 1-0.81 = 0.19 > 0 (stable);
      // push nu12 close to sqrt(E1/E2) to break it: E1=E2 -> need nu12>=1
      const { nodes, elements } = twoNodeQuadMesh({ type: 'orthotropic', E1: 10e9, E2: 10e9, nu12: 1.1, G12: 6e9 });
      const v = validateMesh(nodes, elements);
      expect(v.valid).toBe(false);
      expect(v.errors.some(e => e.includes('unstable'))).toBe(true);
    });

    it('rejects non-positive G13/G23 when supplied', () => {
      const { nodes, elements } = twoNodeQuadMesh({ type: 'orthotropic', E1: 30e9, E2: 10e9, nu12: 0.25, G12: 6e9, G13: -1 });
      const v = validateMesh(nodes, elements);
      expect(v.valid).toBe(false);
      expect(v.errors.some(e => e.includes('G13'))).toBe(true);
    });
  });
});
