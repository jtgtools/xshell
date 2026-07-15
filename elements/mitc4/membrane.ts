import { ValidationError } from '../../core/errors.js';
import { Element } from '../../core/types.js';
import { Basis, Vec3, dot, subtract, cross, norm } from '../../core/transform.js';
import { getMembraneD, getInPlaneShearModulus } from '../../core/constitutive.js';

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
 * Computes the 24x24 element stiffness matrix for the MITC4 membrane component.
 * Includes standard Q4 plane stress stiffness and diagonal drilling DOF penalties.
 * Returns the matrix in local coordinates.
 */
export function computeMITC4MembraneStiffness(
  nodeCoords: Vec3[],
  element: Element,
  basis: Basis,
  drillingPenaltyBeta: number = 0.02
): Float64Array {
  // Local 2D coordinates
  const localCoords2D = nodeCoords.map((c) => {
    return [
      dot(basis.e1, c),
      dot(basis.e2, c),
    ] as [number, number];
  });

  // Calculate Element Area A_e by splitting quad into 2 triangles
  const [x1, x2, x3, x4] = nodeCoords;
  const a123 = 0.5 * norm(cross(subtract(x2, x1), subtract(x3, x1)));
  const a134 = 0.5 * norm(cross(subtract(x3, x1), subtract(x4, x1)));
  const Ae = a123 + a134;

  const t = element.thickness;

  // D_m constitutive matrix for plane stress
  const membraneModifier = element.modifiers?.membrane ?? 1;
  const Dm = getMembraneD(element);

  const K = new Float64Array(24 * 24);
  const gp = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
  const w = 1.0;

  // Integrate K_membrane = B_mᵀ · D_m · B_m · t · detJ · w
  for (let gxi = 0; gxi < 2; gxi++) {
    for (let geta = 0; geta < 2; geta++) {
      const xi = gp[gxi];
      const eta = gp[geta];

      const jac = computeJacobian2D(localCoords2D, xi, eta);
      const { dNdxi, dNdeta } = getQ4Derivatives(xi, eta);

      // B_m matrix (3x24)
      const Bm = new Float64Array(3 * 24);
      for (let i = 0; i < 4; i++) {
        const dN_dx = jac.inv[0][0] * dNdxi[i] + jac.inv[0][1] * dNdeta[i];
        const dN_dy = jac.inv[1][0] * dNdxi[i] + jac.inv[1][1] * dNdeta[i];

        // ε_x = ∂ux/∂x'
        Bm[0 * 24 + 6 * i + 0] = dN_dx;
        // ε_y = ∂uy/∂y'
        Bm[1 * 24 + 6 * i + 1] = dN_dy;
        // γ_xy = ∂ux/∂y' + ∂uy/∂x'
        Bm[2 * 24 + 6 * i + 0] = dN_dy;
        Bm[2 * 24 + 6 * i + 1] = dN_dx;
      }

      // Compute Bmᵀ · Dm
      const BmTD = new Float64Array(24 * 3);
      for (let i = 0; i < 24; i++) {
        for (let j = 0; j < 3; j++) {
          BmTD[i * 3 + j] =
            Bm[0 * 24 + i] * Dm[0 * 3 + j] +
            Bm[1 * 24 + i] * Dm[1 * 3 + j] +
            Bm[2 * 24 + i] * Dm[2 * 3 + j];
        }
      }

      const weight = jac.det * t * w * w;
      for (let i = 0; i < 24; i++) {
        for (let j = 0; j < 24; j++) {
          K[i * 24 + j] += (
            BmTD[i * 3 + 0] * Bm[0 * 24 + j] +
            BmTD[i * 3 + 1] * Bm[1 * 24 + j] +
            BmTD[i * 3 + 2] * Bm[2 * 24 + j]
          ) * weight;
        }
      }
    }
  }

  // 4. Add diagonal drilling penalty per node i: K_drill_ii = β * G12 * t * A_e / 4
  // (scaled with the membrane modifier so the penalty stays proportional to the
  // in-plane stiffness it stabilizes; G12 since this is a numerical stabilization,
  // not a directional physical quantity — materialAngle does not affect it)
  const G12 = getInPlaneShearModulus(element.material);
  const K_drill_ii = membraneModifier * (drillingPenaltyBeta * G12 * t * Ae) / 4;

  for (let i = 0; i < 4; i++) {
    const idx = 6 * i + 5; // rz degree of freedom
    K[idx * 24 + idx] += K_drill_ii;
  }

  return K;
}
