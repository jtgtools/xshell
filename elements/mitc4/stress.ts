import { ValidationError } from '../../core/errors.js';
import { Element, GaussPointResult } from '../../core/types.js';
import { Basis, Vec3, dot, transformVectorGlobalToLocal } from '../../core/transform.js';
import { buildMITC4ShearTying } from './stiffness.js';
import { getBendingD, getMembraneD, getShearD, contractD3 } from '../../core/constitutive.js';

function getQ4ShapeFunctions(xi: number, eta: number): number[] {
  return [
    (1 - xi) * (1 - eta) / 4,
    (1 + xi) * (1 - eta) / 4,
    (1 + xi) * (1 + eta) / 4,
    (1 - xi) * (1 + eta) / 4,
  ];
}

function getQ4Derivatives(xi: number, eta: number): { dNdxi: number[]; dNdeta: number[] } {
  const xiSigns = [-1, 1, 1, -1];
  const etaSigns = [-1, -1, 1, 1];

  const dNdxi = new Array(4);
  const dNdeta = new Array(4);

  for (let i = 0; i < 4; i++) {
    dNdxi[i] = xiSigns[i] * (1 + eta * etaSigns[i]) / 4;
    dNdeta[i] = etaSigns[i] * (1 + xi * xiSigns[i]) / 4;
  }

  return { dNdxi, dNdeta };
}

interface Jacobian {
  matrix: [[number, number], [number, number]];
  inv: [[number, number], [number, number]];
  det: number;
}

function computeJacobian2D(localCoords2D: [number, number][], xi: number, eta: number): Jacobian {
  const { dNdxi, dNdeta } = getQ4Derivatives(xi, eta);

  let dx_dxi = 0;
  let dy_dxi = 0;
  let dx_deta = 0;
  let dy_deta = 0;

  for (let i = 0; i < 4; i++) {
    const [x, y] = localCoords2D[i];
    dx_dxi += dNdxi[i] * x;
    dy_dxi += dNdxi[i] * y;
    dx_deta += dNdeta[i] * x;
    dy_deta += dNdeta[i] * y;
  }

  const det = dx_dxi * dy_deta - dx_deta * dy_dxi;
  if (det <= 0) {
    throw new ValidationError(`Jacobian determinant is non-positive (${det}) at natural coordinates (${xi}, ${eta})`);
  }

  const inv: [[number, number], [number, number]] = [
    [dy_deta / det, -dy_dxi / det],
    [-dx_deta / det, dx_dxi / det],
  ];

  return {
    matrix: [
      [dx_dxi, dy_dxi],
      [dx_deta, dy_deta],
    ],
    inv,
    det,
  };
}

/**
 * Recovers moments, shear forces, membrane forces, and surface stresses at 2x2 Gauss points.
 */
export function recoverMITC4GaussPointResults(
  nodeCoords: Vec3[],
  element: Element,
  basis: Basis,
  globalDisplacements: Float64Array
): GaussPointResult[] {
  const localCoords2D = nodeCoords.map((c) => {
    return [
      dot(basis.e1, c),
      dot(basis.e2, c),
    ] as [number, number];
  });

  // Extract and transform global displacements to local coordinates
  const de = new Float64Array(24);
  for (let i = 0; i < 4; i++) {
    const nid = element.nodeIds[i];
    const gDofStart = 6 * nid;

    const uGlobal: [number, number, number] = [
      globalDisplacements[gDofStart + 0],
      globalDisplacements[gDofStart + 1],
      globalDisplacements[gDofStart + 2],
    ];
    const rGlobal: [number, number, number] = [
      globalDisplacements[gDofStart + 3],
      globalDisplacements[gDofStart + 4],
      globalDisplacements[gDofStart + 5],
    ];

    const uLocal = transformVectorGlobalToLocal(uGlobal, basis);
    const rLocal = transformVectorGlobalToLocal(rGlobal, basis);

    de[6 * i + 0] = uLocal[0];
    de[6 * i + 1] = uLocal[1];
    de[6 * i + 2] = uLocal[2];
    de[6 * i + 3] = rLocal[0];
    de[6 * i + 4] = rLocal[1];
    de[6 * i + 5] = rLocal[2];
  }

  // Covariant tying rows (must be the same construction as the stiffness)
  const { rowA: bsA, rowB: bsB, rowC: bsC, rowD: bsD } = buildMITC4ShearTying(localCoords2D);

  const t = element.thickness;

  // Constitutive matrices — must apply the same modifiers/rotation as the stiffness
  const Db = getBendingD(element);
  const Dm = getMembraneD(element);
  const Ds = getShearD(element);

  // Evaluate at 2x2 Gauss points
  const gp = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
  const results: GaussPointResult[] = [];

  for (let gxi = 0; gxi < 2; gxi++) {
    for (let geta = 0; geta < 2; geta++) {
      const xi = gp[gxi];
      const eta = gp[geta];

      const jac = computeJacobian2D(localCoords2D, xi, eta);
      const { dNdxi, dNdeta } = getQ4Derivatives(xi, eta);

      // 1. Curvatures κ = B_b · de
      let kx = 0, ky = 0, kxy = 0;
      for (let i = 0; i < 4; i++) {
        const dN_dx = jac.inv[0][0] * dNdxi[i] + jac.inv[0][1] * dNdeta[i];
        const dN_dy = jac.inv[1][0] * dNdxi[i] + jac.inv[1][1] * dNdeta[i];

        // Right-hand rule: κ_x = ∂ry/∂x, κ_y = -∂rx/∂y, κ_xy = ∂ry/∂y - ∂rx/∂x
        kx += dN_dx * de[6 * i + 4];
        ky += -dN_dy * de[6 * i + 3];
        kxy += dN_dy * de[6 * i + 4] - dN_dx * de[6 * i + 3];
      }

      // Moments M = D_b · κ
      const [Mx, My, Mxy] = contractD3(Db, kx, ky, kxy);

      // 2. Transverse shear strains: interpolate covariant components, then
      // map to Cartesian with J⁻¹ at this Gauss point (matches stiffness)
      const factorA = (1 - eta) / 2;
      const factorB = (1 + eta) / 2;
      const factorC = (1 - xi) / 2;
      const factorD = (1 + xi) / 2;

      let covXi = 0;
      let covEta = 0;
      for (let j = 0; j < 24; j++) {
        covXi += (factorA * bsA[j] + factorB * bsB[j]) * de[j];
        covEta += (factorC * bsC[j] + factorD * bsD[j]) * de[j];
      }
      const g_xz = jac.inv[0][0] * covXi + jac.inv[0][1] * covEta;
      const g_yz = jac.inv[1][0] * covXi + jac.inv[1][1] * covEta;

      // Shear forces Q = D_s · γ
      const Qx = Ds.D11 * g_xz + Ds.D12 * g_yz;
      const Qy = Ds.D12 * g_xz + Ds.D22 * g_yz;

      // 3. Membrane strains ε = B_m · de
      let ex = 0, ey = 0, exy = 0;
      for (let i = 0; i < 4; i++) {
        const dN_dx = jac.inv[0][0] * dNdxi[i] + jac.inv[0][1] * dNdeta[i];
        const dN_dy = jac.inv[1][0] * dNdxi[i] + jac.inv[1][1] * dNdeta[i];

        ex += dN_dx * de[6 * i + 0];
        ey += dN_dy * de[6 * i + 1];
        exy += dN_dy * de[6 * i + 0] + dN_dx * de[6 * i + 1];
      }

      // Membrane forces N = D_m · ε · t
      const [Nx0, Ny0, Nxy0] = contractD3(Dm, ex, ey, exy);
      const Nx = Nx0 * t, Ny = Ny0 * t, Nxy = Nxy0 * t;

      // 4. Surface stresses (local coords)
      const sigmaTop = {
        xx: +6 * Mx / (t ** 2) + Nx / t,
        yy: +6 * My / (t ** 2) + Ny / t,
        xy: +6 * Mxy / (t ** 2) + Nxy / t,
      };

      const sigmaBot = {
        xx: -6 * Mx / (t ** 2) + Nx / t,
        yy: -6 * My / (t ** 2) + Ny / t,
        xy: -6 * Mxy / (t ** 2) + Nxy / t,
      };

      results.push({
        xi,
        eta,
        Mx,
        My,
        Mxy,
        Qx,
        Qy,
        Nx,
        Ny,
        Nxy,
        sigmaTop,
        sigmaBot,
      });
    }
  }

  return results;
}
