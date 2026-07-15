import { StressTensor2D, StressTensor3D } from '../core/types.js';

/**
 * Principal values of a 2D plane-stress tensor (element-local use).
 */
export function principalStresses(sigma: StressTensor2D): { sigma1: number; sigma2: number } {
  const { xx, yy, xy } = sigma;
  const avg = (xx + yy) / 2;
  const diff = (xx - yy) / 2;
  const r = Math.sqrt(diff * diff + xy * xy);
  return { sigma1: avg + r, sigma2: avg - r };
}

/**
 * Eigenvalues of a symmetric 3×3 stress tensor, sorted descending.
 * Closed-form trigonometric method (stable for the symmetric case).
 */
export function principalStresses3D(s: StressTensor3D): { sigma1: number; sigma2: number; sigma3: number } {
  const { xx, yy, zz, xy, yz, xz } = s;

  const p1 = xy * xy + yz * yz + xz * xz;
  const scale = Math.max(Math.abs(xx), Math.abs(yy), Math.abs(zz), Math.abs(xy), Math.abs(yz), Math.abs(xz), 1e-300);

  if (p1 / (scale * scale) < 1e-28) {
    // Effectively diagonal
    const eig = [xx, yy, zz].sort((a, b) => b - a);
    return { sigma1: eig[0], sigma2: eig[1], sigma3: eig[2] };
  }

  const q = (xx + yy + zz) / 3;
  const p2 = (xx - q) ** 2 + (yy - q) ** 2 + (zz - q) ** 2 + 2 * p1;
  const p = Math.sqrt(p2 / 6);

  // B = (A - q·I) / p ; r = det(B) / 2, clamped to [-1, 1]
  const bxx = (xx - q) / p, byy = (yy - q) / p, bzz = (zz - q) / p;
  const bxy = xy / p, byz = yz / p, bxz = xz / p;
  const detB =
    bxx * (byy * bzz - byz * byz) -
    bxy * (bxy * bzz - byz * bxz) +
    bxz * (bxy * byz - byy * bxz);
  const r = Math.min(1, Math.max(-1, detB / 2));

  const phi = Math.acos(r) / 3;
  const sigma1 = q + 2 * p * Math.cos(phi);
  const sigma3 = q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3);
  const sigma2 = 3 * q - sigma1 - sigma3;

  return { sigma1, sigma2, sigma3 };
}

/**
 * Von Mises equivalent stress from the full symmetric 3×3 tensor.
 */
export function vonMises3D(s: StressTensor3D): number {
  const { xx, yy, zz, xy, yz, xz } = s;
  return Math.sqrt(
    0.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) +
    3 * (xy * xy + yz * yz + xz * xz)
  );
}

/**
 * Von Mises from two in-plane principal stresses (plane stress; kept for
 * element-local Gauss-point use).
 */
export function vonMises(sigma1: number, sigma2: number): number {
  return Math.sqrt(sigma1 * sigma1 - sigma1 * sigma2 + sigma2 * sigma2);
}

export function computeNodeResults(
  sigmaTop: StressTensor3D,
  sigmaBot: StressTensor3D
): {
  sigma1Top: number; sigma2Top: number; sigma3Top: number;
  sigma1Bot: number; sigma2Bot: number; sigma3Bot: number;
  vonMisesTop: number; vonMisesBot: number;
} {
  const t = principalStresses3D(sigmaTop);
  const b = principalStresses3D(sigmaBot);
  return {
    sigma1Top: t.sigma1, sigma2Top: t.sigma2, sigma3Top: t.sigma3,
    sigma1Bot: b.sigma1, sigma2Bot: b.sigma2, sigma3Bot: b.sigma3,
    vonMisesTop: vonMises3D(sigmaTop),
    vonMisesBot: vonMises3D(sigmaBot),
  };
}
