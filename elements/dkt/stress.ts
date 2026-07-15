import { Element, GaussPointResult } from '../../core/types.js';
import { Basis, Vec3, dot } from '../../core/transform.js';
import { prepareDKTGeometry, computeDKTBMatrix, DKT_GAUSS_POINTS } from './batoz.js';
import { getBendingD, getMembraneD, contractD3 } from '../../core/constitutive.js';

/**
 * Recovers moments, membrane forces, and surface stresses at 3 Gauss points
 * for a DKT/Allman flat shell element. Uses the same Batoz B matrix as the
 * stiffness (elements/dkt/batoz.ts) and the same Allman strain relations as
 * the membrane stiffness, so recovered forces are consistent with the element.
 */
export function recoverDKTGaussPointResults(
  nodeCoords: Vec3[],
  element: Element,
  basis: Basis,
  globalDisplacements: Float64Array
): GaussPointResult[] {
  const xy = nodeCoords.map(c => [dot(basis.e1, c), dot(basis.e2, c)] as [number, number]);
  const geom = prepareDKTGeometry(xy);
  const A = 0.5 * Math.abs(geom.A2);
  const [x1, y1] = xy[0], [x2, y2] = xy[1], [x3, y3] = xy[2];
  const b: [number, number, number] = [y2 - y3, y3 - y1, y1 - y2];
  const c: [number, number, number] = [x3 - x2, x1 - x3, x2 - x1];

  const edgeIdx: Array<[number, number]> = [[1, 2], [2, 0], [0, 1]];
  const edgeVectors: Array<[number, number]> = [];
  for (let k = 0; k < 3; k++) {
    const [ei, ej] = edgeIdx[k];
    edgeVectors.push([xy[ej][0] - xy[ei][0], xy[ej][1] - xy[ei][1]]);
  }

  // Transform global displacements to local
  const de = new Float64Array(18);
  for (let i = 0; i < 3; i++) {
    const nid = element.nodeIds[i];
    const gDofStart = 6 * nid;
    const uGlobal: [number, number, number] = [
      globalDisplacements[gDofStart],
      globalDisplacements[gDofStart + 1],
      globalDisplacements[gDofStart + 2],
    ];
    const rGlobal: [number, number, number] = [
      globalDisplacements[gDofStart + 3],
      globalDisplacements[gDofStart + 4],
      globalDisplacements[gDofStart + 5],
    ];
    const uLocal = [dot(basis.e1, uGlobal), dot(basis.e2, uGlobal), dot(basis.e3, uGlobal)];
    const rLocal = [dot(basis.e1, rGlobal), dot(basis.e2, rGlobal), dot(basis.e3, rGlobal)];

    de[6 * i + 0] = uLocal[0];
    de[6 * i + 1] = uLocal[1];
    de[6 * i + 2] = uLocal[2];
    de[6 * i + 3] = rLocal[0];
    de[6 * i + 4] = rLocal[1];
    de[6 * i + 5] = rLocal[2];
  }

  // Batoz bending DOF vector [w, θx(=rx), θy(=ry)] per node — identity mapping
  const dBend = new Float64Array(9);
  for (let i = 0; i < 3; i++) {
    dBend[3 * i + 0] = de[6 * i + 2];
    dBend[3 * i + 1] = de[6 * i + 3];
    dBend[3 * i + 2] = de[6 * i + 4];
  }

  const tShell = element.thickness;

  // Must apply the same modifiers/rotation as the stiffness
  const Db = getBendingD(element);
  const Dm = getMembraneD(element);

  const results: GaussPointResult[] = [];

  for (const gp of DKT_GAUSS_POINTS) {
    // --- Bending curvatures: κ = B_batoz · dBend ---
    const B = computeDKTBMatrix(geom, gp.xi, gp.eta);
    let kx = 0, ky = 0, kxy = 0;
    for (let j = 0; j < 9; j++) {
      kx += B[0 * 9 + j] * dBend[j];
      ky += B[1 * 9 + j] * dBend[j];
      kxy += B[2 * 9 + j] * dBend[j];
    }

    const [Mx, My, Mxy] = contractD3(Db, kx, ky, kxy);

    // --- Membrane strains (Allman) — same relations as the membrane stiffness ---
    const L1 = 1 - gp.xi - gp.eta, L2 = gp.xi, L3 = gp.eta;
    const P_L: [number, number, number] = [L1, L2, L3];

    // Bubble derivative helpers (P_k = 4·L_i·L_j for edge k opposite node k)
    const dP_dL: Array<[number, number, number]> = [
      [0, 4 * P_L[2], 4 * P_L[1]],
      [4 * P_L[2], 0, 4 * P_L[0]],
      [4 * P_L[1], 4 * P_L[0], 0],
    ];
    const P_x: [number, number, number] = [0, 0, 0];
    const P_y: [number, number, number] = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < 3; i++) {
        P_x[k] += dP_dL[k][i] * b[i] / (2 * A);
        P_y[k] += dP_dL[k][i] * c[i] / (2 * A);
      }
    }

    let ex = 0, ey = 0, exy = 0;

    // CST part
    for (let node = 0; node < 3; node++) {
      const uxVal = de[6 * node + 0];
      const uyVal = de[6 * node + 1];
      ex += b[node] / (2 * A) * uxVal;
      ey += c[node] / (2 * A) * uyVal;
      exy += c[node] / (2 * A) * uxVal + b[node] / (2 * A) * uyVal;
    }

    // Allman edge corrections
    for (let k = 0; k < 3; k++) {
      const [ei, ej] = edgeIdx[k];
      const [dx, dy] = edgeVectors[k];
      const drz = de[6 * ej + 5] - de[6 * ei + 5];

      ex += P_x[k] * dy / 8 * drz;
      ey += P_y[k] * (-dx) / 8 * drz;
      exy += (P_y[k] * dy + P_x[k] * (-dx)) / 8 * drz;
    }

    const [Nx0, Ny0, Nxy0] = contractD3(Dm, ex, ey, exy);
    const Nx = Nx0 * tShell, Ny = Ny0 * tShell, Nxy = Nxy0 * tShell;

    const sigmaTop = {
      xx: +6 * Mx / (tShell ** 2) + Nx / tShell,
      yy: +6 * My / (tShell ** 2) + Ny / tShell,
      xy: +6 * Mxy / (tShell ** 2) + Nxy / tShell,
    };
    const sigmaBot = {
      xx: -6 * Mx / (tShell ** 2) + Nx / tShell,
      yy: -6 * My / (tShell ** 2) + Ny / tShell,
      xy: -6 * Mxy / (tShell ** 2) + Nxy / tShell,
    };

    results.push({
      xi: gp.xi, eta: gp.eta,
      Mx, My, Mxy,
      Qx: 0, Qy: 0, // DKT is Kirchhoff — transverse shear not recovered
      Nx, Ny, Nxy,
      sigmaTop, sigmaBot,
    });
  }

  return results;
}
