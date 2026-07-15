import { ValidationError } from './errors.js';
import { Element, StressTensor2D, StressTensor3D } from './types.js';

/** A 3D coordinate or vector [x, y, z]. */
export type Vec3 = [number, number, number];

export interface Basis {
  e1: [number, number, number];
  e2: [number, number, number];
  e3: [number, number, number];
}

// Vector operations helpers
export function cross(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function dot(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function norm(a: [number, number, number]): number {
  return Math.sqrt(dot(a, a));
}

export function normalize(a: [number, number, number]): [number, number, number] {
  const len = norm(a);
  if (len < 1e-18) {
    throw new ValidationError('Zero length vector cannot be normalized');
  }
  return [a[0] / len, a[1] / len, a[2] / len];
}

export function subtract(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

/**
 * Computes the orthonormal local basis {e1, e2, e3} for an element.
 * `nodeCoords` are the element's node coordinates in nodeIds order, resolved
 * by the caller (see core/model.ts prepareModel).
 */
export function computeLocalBasis(nodeCoords: Vec3[], element: Element): Basis {
  if (element.type === 'MITC4') {
    if (nodeCoords.length !== 4) {
      throw new ValidationError(`MITC4 element ${element.id} must have exactly 4 nodes`);
    }
    const [x1, x2, x3, x4] = nodeCoords;

    // e3 = normal computed from diagonal cross product for robustness
    const diag13 = subtract(x3, x1);
    const diag24 = subtract(x4, x2);
    const diagCross = cross(diag13, diag24);
    const e3 = normalize(diagCross);

    // Orthonormalize e1 and e2 to handle slightly warped quads
    const vTemp = subtract(x2, x1);
    const e2Cross = cross(e3, vTemp);
    const e2 = normalize(e2Cross);
    const e1 = cross(e2, e3); // e1 is unit since e2 and e3 are orthonormal

    return { e1, e2, e3 };
  } else if (element.type === 'DKT') {
    if (nodeCoords.length !== 3) {
      throw new ValidationError(`DKT element ${element.id} must have exactly 3 nodes`);
    }
    const [x1, x2, x3] = nodeCoords;

    // For a triangle, all three points are always strictly coplanar
    const v12 = subtract(x2, x1);
    const v13 = subtract(x3, x1);
    const cross12_13 = cross(v12, v13);
    const e3 = normalize(cross12_13);

    const e1 = normalize(v12);
    const e2 = cross(e3, e1);

    return { e1, e2, e3 };
  } else {
    throw new ValidationError(`Unsupported element type: ${(element as any).type}`);
  }
}

/**
 * Transforms a local 6x6 element stiffness block (connecting node i and node j)
 * to the global frame: K_global = Lambdaᵀ · K_local · Lambda
 */
export function transformBlockLocalToGlobal(
  kLocal: Float64Array, // 6x6 block in row-major
  basis: Basis,
  out?: Float64Array    // optional 36-entry scratch buffer (fully overwritten)
): Float64Array {
  const { e1, e2, e3 } = basis;

  // lambda is a 3x3 matrix whose rows are the local basis vectors:
  // lambda = [ e1, e2, e3 ]ᵀ
  const lambda = [
    e1[0], e1[1], e1[2],
    e2[0], e2[1], e2[2],
    e3[0], e3[1], e3[2],
  ];

  // Lambda (6x6) = [lambda, 0; 0, lambda]
  // We perform the transformation: K_global = Lambdaᵀ · K_local · Lambda
  // Partition kLocal into four 3x3 subblocks:
  // kLocal = [k_uu, k_ur; k_ru, k_rr]
  // For each subblock, k_global = lambdaᵀ · k_local · lambda
  const kGlobal = out ?? new Float64Array(36);

  const subblocks = [
    { rowOffset: 0, colOffset: 0 }, // k_uu
    { rowOffset: 0, colOffset: 3 }, // k_ur
    { rowOffset: 3, colOffset: 0 }, // k_ru
    { rowOffset: 3, colOffset: 3 }, // k_rr
  ];

  const temp3x3 = new Float64Array(9);

  for (const { rowOffset, colOffset } of subblocks) {
    // Extract local 3x3 subblock
    const kSubLocal = [
      kLocal[(rowOffset + 0) * 6 + (colOffset + 0)], kLocal[(rowOffset + 0) * 6 + (colOffset + 1)], kLocal[(rowOffset + 0) * 6 + (colOffset + 2)],
      kLocal[(rowOffset + 1) * 6 + (colOffset + 0)], kLocal[(rowOffset + 1) * 6 + (colOffset + 1)], kLocal[(rowOffset + 1) * 6 + (colOffset + 2)],
      kLocal[(rowOffset + 2) * 6 + (colOffset + 0)], kLocal[(rowOffset + 2) * 6 + (colOffset + 1)], kLocal[(rowOffset + 2) * 6 + (colOffset + 2)],
    ];

    // Compute temp = kSubLocal · lambda  (3x3)
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        temp3x3[r * 3 + c] =
          kSubLocal[r * 3 + 0] * lambda[0 * 3 + c] +
          kSubLocal[r * 3 + 1] * lambda[1 * 3 + c] +
          kSubLocal[r * 3 + 2] * lambda[2 * 3 + c];
      }
    }

    // Compute kSubGlobal = lambdaᵀ · temp  (3x3)
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const val =
          lambda[0 * 3 + r] * temp3x3[0 * 3 + c] +
          lambda[1 * 3 + r] * temp3x3[1 * 3 + c] +
          lambda[2 * 3 + r] * temp3x3[2 * 3 + c];

        kGlobal[(rowOffset + r) * 6 + (colOffset + c)] = val;
      }
    }
  }

  return kGlobal;
}

/**
 * Transforms local 3-vector (translation or rotation) to global frame: v_global = lambdaᵀ · v_local
 */
export function transformVectorLocalToGlobal(vLocal: [number, number, number], basis: Basis): [number, number, number] {
  const { e1, e2, e3 } = basis;
  return [
    e1[0] * vLocal[0] + e2[0] * vLocal[1] + e3[0] * vLocal[2],
    e1[1] * vLocal[0] + e2[1] * vLocal[1] + e3[1] * vLocal[2],
    e1[2] * vLocal[0] + e2[2] * vLocal[1] + e3[2] * vLocal[2],
  ];
}

/**
 * Transforms global 3-vector to local frame: v_local = lambda · v_global
 */
export function transformVectorGlobalToLocal(vGlobal: [number, number, number], basis: Basis): [number, number, number] {
  const { e1, e2, e3 } = basis;
  return [
    dot(e1, vGlobal),
    dot(e2, vGlobal),
    dot(e3, vGlobal),
  ];
}

/**
 * Transforms a local plane-stress tensor to the full global-frame 3×3
 * symmetric tensor:
 *   σ_global = λᵀ · [σ_xx, σ_xy, 0; σ_xy, σ_yy, 0; 0, 0, 0] · λ
 *            = σ_xx·e1⊗e1 + σ_yy·e2⊗e2 + σ_xy·(e1⊗e2 + e2⊗e1)
 * All six global components are kept — for elements not parallel to a global
 * coordinate plane the zz/yz/xz components are nonzero and are required for
 * correct principal / von Mises values.
 */
export function transformStressLocalToGlobal3D(sigmaLocal: StressTensor2D, basis: Basis): StressTensor3D {
  const { e1, e2 } = basis;
  const sxx = sigmaLocal.xx;
  const syy = sigmaLocal.yy;
  const sxy = sigmaLocal.xy;

  return {
    xx: sxx * e1[0] * e1[0] + syy * e2[0] * e2[0] + 2 * sxy * e1[0] * e2[0],
    yy: sxx * e1[1] * e1[1] + syy * e2[1] * e2[1] + 2 * sxy * e1[1] * e2[1],
    zz: sxx * e1[2] * e1[2] + syy * e2[2] * e2[2] + 2 * sxy * e1[2] * e2[2],
    xy: sxx * e1[0] * e1[1] + syy * e2[0] * e2[1] + sxy * (e1[0] * e2[1] + e2[0] * e1[1]),
    yz: sxx * e1[1] * e1[2] + syy * e2[1] * e2[2] + sxy * (e1[1] * e2[2] + e2[1] * e1[2]),
    xz: sxx * e1[0] * e1[2] + syy * e2[0] * e2[2] + sxy * (e1[0] * e2[2] + e2[0] * e1[2]),
  };
}
