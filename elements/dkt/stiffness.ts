import { ValidationError } from '../../core/errors.js';
import { Element } from '../../core/types.js';
import { Basis, Vec3, dot } from '../../core/transform.js';
import { prepareDKTGeometry, computeDKTBMatrix, DKT_GAUSS_POINTS } from './batoz.js';
import { getBendingD } from '../../core/constitutive.js';

/**
 * DKT plate bending stiffness — literal Batoz, Bathe & Ho (1980) element.
 *
 * The Batoz nodal DOFs [w, θx, θy] are right-hand-rule rotations that map to
 * the xshell DOFs as the identity: θx ≡ rx, θy ≡ ry (see elements/dkt/batoz.ts).
 *
 * Returns: 18×18 element stiffness in local coordinates
 * (6 DOFs per node, only uz/rx/ry populated).
 */
export function computeDKTPlateStiffness(
  nodeCoords: Vec3[],
  element: Element,
  basis: Basis
): Float64Array {
  const xy = nodeCoords.map(c => [dot(basis.e1, c), dot(basis.e2, c)] as [number, number]);

  const geom = prepareDKTGeometry(xy);
  const A = 0.5 * Math.abs(geom.A2);
  if (A < 1e-18) throw new ValidationError(`DKT element ${element.id} has zero area`);

  const D = getBendingD(element); // flat row-major 3x3: D11 D12 D13 / D12 D22 D23 / D13 D23 D33

  // Map the 9 Batoz DOFs [w, θx, θy] per node into the 18-DOF layout
  // [ux, uy, uz, rx, ry, rz]: w→uz(2), θx→rx(3), θy→ry(4) — identity signs.
  const dofMap = [2, 3, 4, 8, 9, 10, 14, 15, 16];

  const K = new Float64Array(18 * 18);

  for (const gp of DKT_GAUSS_POINTS) {
    const B = computeDKTBMatrix(geom, gp.xi, gp.eta);
    const weight = gp.w * A;

    for (let i = 0; i < 9; i++) {
      const Bxi = B[0 * 9 + i], Byi = B[1 * 9 + i], Bsi = B[2 * 9 + i];
      // (BᵀD)_i rows (full 3x3 — D13/D23 generally nonzero for rotated orthotropic material)
      const t0 = Bxi * D[0] + Byi * D[1] + Bsi * D[2];
      const t1 = Bxi * D[3] + Byi * D[4] + Bsi * D[5];
      const t2 = Bxi * D[6] + Byi * D[7] + Bsi * D[8];

      const fi = dofMap[i];
      for (let j = 0; j < 9; j++) {
        const kVal = (t0 * B[0 * 9 + j] + t1 * B[1 * 9 + j] + t2 * B[2 * 9 + j]) * weight;
        K[fi * 18 + dofMap[j]] += kVal;
      }
    }
  }

  return K;
}
