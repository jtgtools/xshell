import { ValidationError } from '../../core/errors.js';
import { Element } from '../../core/types.js';
import { Basis, Vec3, dot } from '../../core/transform.js';
import { getMembraneD } from '../../core/constitutive.js';

/**
 * Allman triangular membrane element with drilling DOFs.
 * Based on Allman (1984), Computers & Structures 19:1-8.
 *
 * DOF order per node: [ux, uy, rz] → full 6-DOF: [ux, uy, uz, rx, ry, rz]
 * Only ux, uy, rz are populated; uz, rx, ry are zero.
 *
 * Returns: 18×18 element stiffness in local coordinates.
 */
export function computeAllmanMembraneStiffness(
  nodeCoords: Vec3[],
  element: Element,
  basis: Basis
): Float64Array {
  const xy = nodeCoords.map(c => [dot(basis.e1, c), dot(basis.e2, c)] as [number, number]);
  const [x1, y1] = xy[0], [x2, y2] = xy[1], [x3, y3] = xy[2];

  const A = 0.5 * Math.abs((x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1));
  if (A < 1e-18) throw new ValidationError(`Allman element ${element.id} has zero area`);

  const b: [number, number, number] = [y2 - y3, y3 - y1, y1 - y2];
  const c: [number, number, number] = [x3 - x2, x1 - x3, x2 - x1];

  // Edge data: for edge k (opposite node k), connecting nodes i→j
  // edgeCoords[k] = [[xi, yi], [xj, yj]]
  const edgeIdx: Array<[number, number]> = [[1, 2], [2, 0], [0, 1]];
  const edgeVectors: Array<[number, number, number]> = [];
  for (let k = 0; k < 3; k++) {
    const [ei, ej] = edgeIdx[k];
    const dx = xy[ej][0] - xy[ei][0];
    const dy = xy[ej][1] - xy[ei][1];
    edgeVectors.push([dx, dy, Math.sqrt(dx * dx + dy * dy)]);
  }

  const t = element.thickness;
  const D = getMembraneD(element); // flat row-major 3x3: D11 D12 D13 / D12 D22 D23 / D13 D23 D33

  // 3-point Gauss quadrature
  const pts: [number, number, number, number][] = [
    [2 / 3, 1 / 6, 1 / 6, 1 / 3],
    [1 / 6, 2 / 3, 1 / 6, 1 / 3],
    [1 / 6, 1 / 6, 2 / 3, 1 / 3],
  ];

  const K = new Float64Array(18 * 18);
  const B = new Float64Array(3 * 9); // B_m: 3 rows (ε_x, ε_y, γ_xy), 9 cols

  for (const [L1, L2, L3, wgt] of pts) {
    const L = [L1, L2, L3];

    // Bubble functions P_k = 4 * L_i * L_j (edge k opposite node k)
    const P: [number, number, number] = [4 * L2 * L3, 4 * L3 * L1, 4 * L1 * L2];
    const dP_dL: Array<[number, number, number]> = [
      [0, 4 * L3, 4 * L2],
      [4 * L3, 0, 4 * L1],
      [4 * L2, 4 * L1, 0],
    ];

    // Derivatives of bubble functions wrt x,y
    const P_x: [number, number, number] = [0, 0, 0];
    const P_y: [number, number, number] = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < 3; i++) {
        P_x[k] += dP_dL[k][i] * b[i] / (2 * A);
        P_y[k] += dP_dL[k][i] * c[i] / (2 * A);
      }
    }

    // Zero B matrix
    for (let i = 0; i < 3 * 9; i++) B[i] = 0;

    // Contribution from linear shape functions (standard CST part)
    for (let node = 0; node < 3; node++) {
      // ux at this node: col = 3*node + 0
      B[0 * 9 + 3 * node + 0] = b[node] / (2 * A); // ε_x = u,x → L_node,x * ux_node
      B[2 * 9 + 3 * node + 0] = c[node] / (2 * A); // γ_xy = u,y → L_node,y * ux_node

      // uy at this node: col = 3*node + 1
      B[1 * 9 + 3 * node + 1] = c[node] / (2 * A); // ε_y = v,y → L_node,y * uy_node
      B[2 * 9 + 3 * node + 1] = b[node] / (2 * A); // γ_xy = v,x → L_node,x * uy_node
    }

    // Contributions from edge bubble functions (Allman quadratic terms)
    // For edge k (opposite node k, connecting nodes i→j):
    // δu_k = (y_j - y_i)/8 * (rz_j - rz_i)
    // δv_k = (x_i - x_j)/8 * (rz_j - rz_i)
    // The midside displacement field is P_k * [δu_k, δv_k]
    // This contributes to rz_i (positive) and rz_j (negative) columns
    for (let k = 0; k < 3; k++) {
      const [ei, ej] = edgeIdx[k];
      const [dx, dy, len] = edgeVectors[k];

      // Edge direction: from node ei to node ej
      // δu = dy/8 * (rz_ej - rz_ei)
      // δv = -dx/8 * (rz_ej - rz_ei)

      const coeffRzEj = 1 / 8; // coefficient for rz_ej
      const coeffRzEi = -1 / 8; // coefficient for rz_ei (negative)

      // ε_x contribution from this edge bubble
      // u = P_k * δu → u,x = P_k,x * δu
      // = P_k,x * dy/8 * (rz_ej - rz_ei)
      B[0 * 9 + 3 * ej + 2] += P_x[k] * dy * coeffRzEj;
      B[0 * 9 + 3 * ei + 2] += P_x[k] * dy * coeffRzEi;

      // ε_y contribution
      // v = P_k * δv → v,y = P_k,y * δv
      B[1 * 9 + 3 * ej + 2] += P_y[k] * (-dx) * coeffRzEj;
      B[1 * 9 + 3 * ei + 2] += P_y[k] * (-dx) * coeffRzEi;

      // γ_xy contribution
      // u,y + v,x = P_k,y * δu + P_k,x * δv
      B[2 * 9 + 3 * ej + 2] += (P_y[k] * dy + P_x[k] * (-dx)) * coeffRzEj;
      B[2 * 9 + 3 * ei + 2] += (P_y[k] * dy + P_x[k] * (-dx)) * coeffRzEi;
    }

    // Bᵀ · D (full 3x3 — D13/D23 generally nonzero for rotated orthotropic material)
    const BTD = new Float64Array(9 * 3);
    for (let i = 0; i < 9; i++) {
      BTD[i * 3 + 0] = B[0 * 9 + i] * D[0] + B[1 * 9 + i] * D[1] + B[2 * 9 + i] * D[2];
      BTD[i * 3 + 1] = B[0 * 9 + i] * D[3] + B[1 * 9 + i] * D[4] + B[2 * 9 + i] * D[5];
      BTD[i * 3 + 2] = B[0 * 9 + i] * D[6] + B[1 * 9 + i] * D[7] + B[2 * 9 + i] * D[8];
    }

    const weight = wgt * t * A;

    // Map 9 membrane DOF to 18-DOF system: [ux, uy, rz] → indices [0, 1, 5] in 6-DOF set
    const fullDofMap = [0, 1, 5, 6, 7, 11, 12, 13, 17];

    for (let i = 0; i < 9; i++) {
      for (let j = 0; j < 9; j++) {
        const kVal = (
          BTD[i * 3 + 0] * B[0 * 9 + j] +
          BTD[i * 3 + 1] * B[1 * 9 + j] +
          BTD[i * 3 + 2] * B[2 * 9 + j]
        ) * weight;

        const fi = fullDofMap[i];
        const fj = fullDofMap[j];
        K[fi * 18 + fj] += kVal;
      }
    }
  }

  return K;
}
