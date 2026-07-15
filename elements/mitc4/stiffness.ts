import { ValidationError } from '../../core/errors.js';
import { Element } from '../../core/types.js';
import { Basis, Vec3, dot } from '../../core/transform.js';
import { getBendingD, getShearD } from '../../core/constitutive.js';

// Natural coordinates for Q4 shape functions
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
 * Covariant MITC shear tying rows (Bathe & Dvorkin 1985).
 *
 * The assumed strain interpolation is applied to the COVARIANT transverse
 * shear strains, not the Cartesian ones:
 *   γ_ξ = ∂uz/∂ξ + x,ξ·ry − y,ξ·rx   tied at A(0,−1), B(0,+1)
 *   γ_η = ∂uz/∂η + x,η·ry − y,η·rx   tied at C(−1,0), D(+1,0)
 * (right-hand-rule rotations: u = +z·ry, v = −z·rx, so the Cartesian strains
 * are γ_xz = ∂uz/∂x + ry, γ_yz = ∂uz/∂y − rx and γ_covariant = J·γ_cartesian.)
 *
 * At each evaluation point the interpolated covariant strains are mapped back
 * with the inverse Jacobian AT THAT POINT: [γ_xz, γ_yz]ᵀ = J⁻¹·[γ̃_ξ, γ̃_η]ᵀ.
 * For rectangular elements this reduces to the Cartesian tying; for distorted
 * quads it is the correct (non-locking, patch-test-passing) formulation.
 *
 * Returns the four covariant strain rows (each 1×24 over the element DOFs).
 */
export function buildMITC4ShearTying(localCoords2D: [number, number][]): {
  rowA: Float64Array; rowB: Float64Array; rowC: Float64Array; rowD: Float64Array;
} {
  const tyingPoints = [
    { xi: 0, eta: -1, dir: 'xi' as const },   // A
    { xi: 0, eta: 1, dir: 'xi' as const },    // B
    { xi: -1, eta: 0, dir: 'eta' as const },  // C
    { xi: 1, eta: 0, dir: 'eta' as const },   // D
  ];

  const rows = tyingPoints.map((tp) => {
    const { dNdxi, dNdeta } = getQ4Derivatives(tp.xi, tp.eta);
    const N = getQ4ShapeFunctions(tp.xi, tp.eta);
    const dN = tp.dir === 'xi' ? dNdxi : dNdeta;

    // Geometry derivatives in the tying direction at this point
    let x_d = 0, y_d = 0;
    for (let i = 0; i < 4; i++) {
      x_d += dN[i] * localCoords2D[i][0];
      y_d += dN[i] * localCoords2D[i][1];
    }

    const row = new Float64Array(24);
    for (let i = 0; i < 4; i++) {
      row[6 * i + 2] = dN[i];        // ∂uz/∂(ξ|η)
      row[6 * i + 3] = -y_d * N[i];  // rx
      row[6 * i + 4] = x_d * N[i];   // ry
    }
    return row;
  });

  return { rowA: rows[0], rowB: rows[1], rowC: rows[2], rowD: rows[3] };
}

/**
 * Computes the 24x24 element stiffness matrix for the MITC4 plate bending component (bending + shear).
 * Returns the matrix in local coordinates.
 */
export function computeMITC4PlateStiffness(
  nodeCoords: Vec3[],
  element: Element,
  basis: Basis
): Float64Array {
  // Transform to local 2D coordinates
  const localCoords2D = nodeCoords.map((c) => {
    return [
      dot(basis.e1, c),
      dot(basis.e2, c),
    ] as [number, number];
  });

  // 1. Covariant tying rows at A, B (γ_ξ) and C, D (γ_η)
  const { rowA: bsA, rowB: bsB, rowC: bsC, rowD: bsD } = buildMITC4ShearTying(localCoords2D);

  // 2. Setup constitutive matrices D_b and D_s
  const Db = getBendingD(element);
  const Ds = getShearD(element);

  // 3. Integrate over 2x2 Gauss points
  const K = new Float64Array(24 * 24);
  const gp = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
  const w = 1.0;

  for (let gxi = 0; gxi < 2; gxi++) {
    for (let geta = 0; geta < 2; geta++) {
      const xi = gp[gxi];
      const eta = gp[geta];

      const jac = computeJacobian2D(localCoords2D, xi, eta);
      const { dNdxi, dNdeta } = getQ4Derivatives(xi, eta);

      // 3.1 B_b matrix (3x24)
      const Bb = new Float64Array(3 * 24);
      for (let i = 0; i < 4; i++) {
        const dN_dx = jac.inv[0][0] * dNdxi[i] + jac.inv[0][1] * dNdeta[i];
        const dN_dy = jac.inv[1][0] * dNdxi[i] + jac.inv[1][1] * dNdeta[i];

        // Right-hand-rule kinematics: u = +z·ry, v = -z·rx, ε = z·κ
        // κ_x = ∂ry/∂x'
        Bb[0 * 24 + 6 * i + 4] = dN_dx;
        // κ_y = -∂rx/∂y'
        Bb[1 * 24 + 6 * i + 3] = -dN_dy;
        // κ_xy = ∂ry/∂y' - ∂rx/∂x'
        Bb[2 * 24 + 6 * i + 3] = -dN_dx;
        Bb[2 * 24 + 6 * i + 4] = dN_dy;
      }

      // 3.2 B_s matrix (2x24): interpolate covariant strains, then map to
      // Cartesian with the inverse Jacobian at THIS Gauss point
      const Bs = new Float64Array(2 * 24);
      const factorA = (1 - eta) / 2;
      const factorB = (1 + eta) / 2;
      const factorC = (1 - xi) / 2;
      const factorD = (1 + xi) / 2;

      for (let j = 0; j < 24; j++) {
        const covXi = factorA * bsA[j] + factorB * bsB[j];  // γ̃_ξ
        const covEta = factorC * bsC[j] + factorD * bsD[j]; // γ̃_η
        Bs[0 * 24 + j] = jac.inv[0][0] * covXi + jac.inv[0][1] * covEta; // γ_xz
        Bs[1 * 24 + j] = jac.inv[1][0] * covXi + jac.inv[1][1] * covEta; // γ_yz
      }

      // 3.3 Add bending contribution K_b = B_bᵀ · D_b · B_b · detJ · w
      const BbTD = new Float64Array(24 * 3);
      for (let i = 0; i < 24; i++) {
        for (let j = 0; j < 3; j++) {
          BbTD[i * 3 + j] =
            Bb[0 * 24 + i] * Db[0 * 3 + j] +
            Bb[1 * 24 + i] * Db[1 * 3 + j] +
            Bb[2 * 24 + i] * Db[2 * 3 + j];
        }
      }

      const weight = jac.det * w * w;
      for (let i = 0; i < 24; i++) {
        for (let j = 0; j < 24; j++) {
          const valBending =
            BbTD[i * 3 + 0] * Bb[0 * 24 + j] +
            BbTD[i * 3 + 1] * Bb[1 * 24 + j] +
            BbTD[i * 3 + 2] * Bb[2 * 24 + j];

          // 3.4 Add shear contribution K_s = B_sᵀ · D_s · B_s · detJ · w
          const valShear =
            Bs[0 * 24 + i] * (Ds.D11 * Bs[0 * 24 + j] + Ds.D12 * Bs[1 * 24 + j]) +
            Bs[1 * 24 + i] * (Ds.D12 * Bs[0 * 24 + j] + Ds.D22 * Bs[1 * 24 + j]);

          K[i * 24 + j] += (valBending + valShear) * weight;
        }
      }
    }
  }

  return K;
}
