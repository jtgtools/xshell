import { ValidationError } from '../../core/errors.js';
/**
 * Literal DKT (Discrete Kirchhoff Triangle) shape function matrices from
 * Batoz, Bathe & Ho (1980), IJNME 15:1771–1812.
 *
 * Element DOFs per node (local frame): [w, θx, θy] where θx and θy are
 * RIGHT-HAND-RULE rotations about the local x and y axes. In the Kirchhoff
 * limit θx = +∂w/∂y and θy = −∂w/∂x, which is exactly the xshell convention
 * (§1.2/§2.1.2): θx ≡ rx, θy ≡ ry — the mapping is the identity.
 *
 * The fiber rotations are βx = Hxᵀ·U, βy = Hyᵀ·U (u = z·βx, v = z·βy), with
 * βx(corner i) = θy_i and βy(corner i) = −θx_i, and the discrete Kirchhoff
 * constraints applied along the edges eliminate the mid-side rotations.
 * Curvatures (ε = z·κ): κ = [βx,x ; βy,y ; βx,y + βy,x] = B·U.
 *
 * Side numbering: k=4 ↔ edge 2-3, k=5 ↔ edge 3-1, k=6 ↔ edge 1-2.
 * Natural coordinates: ξ = L2, η = L3 (L1 = 1 − ξ − η).
 */

interface SideCoefficients {
  a: number; b: number; c: number; d: number; e: number;
}

export interface DKTGeometry {
  x12: number; x23: number; x31: number;
  y12: number; y23: number; y31: number;
  A2: number; // 2 × area (positive for CCW nodes in local coords)
  s4: SideCoefficients; s5: SideCoefficients; s6: SideCoefficients;
}

function sideCoefficients(xij: number, yij: number): SideCoefficients {
  const l2 = xij * xij + yij * yij;
  return {
    a: -xij / l2,
    b: (0.75 * xij * yij) / l2,
    c: (0.25 * xij * xij - 0.5 * yij * yij) / l2,
    d: -yij / l2,
    e: (0.25 * yij * yij - 0.5 * xij * xij) / l2,
  };
}

export function prepareDKTGeometry(xy: [number, number][]): DKTGeometry {
  const [p1, p2, p3] = xy;
  const x12 = p1[0] - p2[0], y12 = p1[1] - p2[1];
  const x23 = p2[0] - p3[0], y23 = p2[1] - p3[1];
  const x31 = p3[0] - p1[0], y31 = p3[1] - p1[1];
  const A2 = x31 * y12 - x12 * y31; // = x21·y31 − x31·y21

  if (!(Math.abs(A2) > 1e-30)) {
    throw new ValidationError('DKT geometry: degenerate triangle (zero area)');
  }

  return {
    x12, x23, x31, y12, y23, y31, A2,
    s4: sideCoefficients(x23, y23),
    s5: sideCoefficients(x31, y31),
    s6: sideCoefficients(x12, y12),
  };
}

/**
 * Quadratic 6-node shape functions and their natural derivatives at (ξ, η).
 * Order: [N1, N2, N3, N4(mid 2-3), N5(mid 3-1), N6(mid 1-2)].
 */
function shapeFunctions(xi: number, eta: number): {
  N: number[]; dNdxi: number[]; dNdeta: number[];
} {
  const L1 = 1 - xi - eta;
  return {
    N: [
      (2 * L1 - 1) * L1,
      (2 * xi - 1) * xi,
      (2 * eta - 1) * eta,
      4 * xi * eta,
      4 * eta * L1,
      4 * xi * L1,
    ],
    dNdxi: [1 - 4 * L1, 4 * xi - 1, 0, 4 * eta, -4 * eta, 4 * (L1 - xi)],
    dNdeta: [1 - 4 * L1, 0, 4 * eta - 1, 4 * xi, 4 * (L1 - eta), -4 * xi],
  };
}

/**
 * H_x and H_y (each 9 components) evaluated with the given shape function
 * values. Because H is linear in N, passing dN/dξ or dN/dη yields the
 * corresponding natural derivative of H.
 * DOF order: [w1, θx1, θy1, w2, θx2, θy2, w3, θx3, θy3].
 */
function evalH(g: DKTGeometry, N: number[]): { Hx: number[]; Hy: number[] } {
  const [N1, N2, N3, N4, N5, N6] = N;
  const { s4, s5, s6 } = g;

  const Hx = [
    1.5 * (s6.a * N6 - s5.a * N5),
    s5.b * N5 + s6.b * N6,
    N1 - s5.c * N5 - s6.c * N6,
    1.5 * (s4.a * N4 - s6.a * N6),
    s6.b * N6 + s4.b * N4,
    N2 - s6.c * N6 - s4.c * N4,
    1.5 * (s5.a * N5 - s4.a * N4),
    s4.b * N4 + s5.b * N5,
    N3 - s4.c * N4 - s5.c * N5,
  ];

  const Hy = [
    1.5 * (s6.d * N6 - s5.d * N5),
    -N1 + s5.e * N5 + s6.e * N6,
    -(s5.b * N5 + s6.b * N6),
    1.5 * (s4.d * N4 - s6.d * N6),
    -N2 + s6.e * N6 + s4.e * N4,
    -(s6.b * N6 + s4.b * N4),
    1.5 * (s5.d * N5 - s4.d * N4),
    -N3 + s4.e * N4 + s5.e * N5,
    -(s4.b * N4 + s5.b * N5),
  ];

  return { Hx, Hy };
}

/**
 * The 3×9 curvature-displacement matrix B(ξ, η) in row-major order.
 * κ = B · [w1, rx1, ry1, w2, rx2, ry2, w3, rx3, ry3]ᵀ  (rx ≡ θx, ry ≡ θy).
 */
export function computeDKTBMatrix(g: DKTGeometry, xi: number, eta: number): Float64Array {
  const { dNdxi, dNdeta } = shapeFunctions(xi, eta);
  const dXi = evalH(g, dNdxi);
  const dEta = evalH(g, dNdeta);

  const B = new Float64Array(3 * 9);
  const inv2A = 1 / g.A2;

  for (let j = 0; j < 9; j++) {
    // βx,x
    B[0 * 9 + j] = inv2A * (g.y31 * dXi.Hx[j] + g.y12 * dEta.Hx[j]);
    // βy,y
    B[1 * 9 + j] = inv2A * (-g.x31 * dXi.Hy[j] - g.x12 * dEta.Hy[j]);
    // βx,y + βy,x
    B[2 * 9 + j] = inv2A * (
      -g.x31 * dXi.Hx[j] - g.x12 * dEta.Hx[j] +
      g.y31 * dXi.Hy[j] + g.y12 * dEta.Hy[j]
    );
  }

  return B;
}

/**
 * 3-point Gauss rule (degree-2 exact) in (ξ, η), weights summing to 1;
 * multiply by the element area when integrating.
 */
export const DKT_GAUSS_POINTS: Array<{ xi: number; eta: number; w: number }> = [
  { xi: 1 / 6, eta: 1 / 6, w: 1 / 3 },
  { xi: 2 / 3, eta: 1 / 6, w: 1 / 3 },
  { xi: 1 / 6, eta: 2 / 3, w: 1 / 3 },
];
