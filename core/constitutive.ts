import { ValidationError } from './errors.js';
import { Element, Material, OrthotropicMaterial } from './types.js';

/**
 * Plane-stress constitutive matrices (roadmap item 06). Isotropic and
 * orthotropic materials share one code path: an orthotropic material with
 * E1=E2=E, G12=E/(2(1+ν)) reduces to the isotropic matrices bit-for-bit (the
 * benchmark suite's degeneracy test enforces this), and at any rotation angle
 * (see rotateQ) — isotropic materials have no preferred direction, so their
 * D13/D23 shear-normal coupling terms are identically zero for every θ.
 *
 * All matrices are returned as flat row-major Float64Array(9) (D11 D12 D13 /
 * D12 D22 D23 / D13 D23 D33, Voigt order [x, y, xy], engineering shear) so
 * every B^T·D·B contraction in the mitc4 and dkt stiffness/membrane/stress
 * modules is a single, generic 3x3 multiply — no isotropic-only shortcut.
 */

export function isOrthotropic(m: Material): m is OrthotropicMaterial {
  return 'type' in m && m.type === 'orthotropic';
}

interface Q { Q11: number; Q12: number; Q22: number; Q66: number }

/** Material-frame in-plane reduced stiffness (Voigt, engineering shear). No thickness factor. */
function materialQ(material: Material): Q {
  if (isOrthotropic(material)) {
    const { E1, E2, nu12, G12 } = material;
    if (!(E1 > 0)) throw new ValidationError(`Orthotropic material E1 must be > 0, got ${E1}`);
    if (!(E2 > 0)) throw new ValidationError(`Orthotropic material E2 must be > 0, got ${E2}`);
    if (!(G12 > 0)) throw new ValidationError(`Orthotropic material G12 must be > 0, got ${G12}`);
    const nu21 = (nu12 * E2) / E1; // derived, never independently supplied (energy symmetry)
    const denom = 1 - nu12 * nu21;
    if (!(denom > 0)) {
      throw new ValidationError(
        `Orthotropic material is unstable: 1 - nu12*nu21 = ${denom} must be > 0 ` +
        `(nu12=${nu12}, nu21=${nu21.toFixed(6)} derived from nu12*E2/E1)`
      );
    }
    return { Q11: E1 / denom, Q22: E2 / denom, Q12: (nu12 * E2) / denom, Q66: G12 };
  }
  const { E, nu } = material;
  const factor = E / (1 - nu * nu);
  return { Q11: factor, Q22: factor, Q12: factor * nu, Q66: (factor * (1 - nu)) / 2 };
}

/**
 * Rotates the material-frame Q into the element local frame by theta [rad]
 * (angle from local e1 to the material 1-axis): the classical transformed
 * reduced stiffness (Jones, "Mechanics of Composite Materials", eq. 2.84).
 * Off-axis rotation couples normal and shear strain (D13, D23 generally
 * nonzero) — verified against a brute-force T_σ⁻¹·Q·T_ε numeric matrix
 * multiplication at several angles before this was relied on anywhere.
 * Returns the flat row-major Float64Array(9).
 */
function rotateQToD9(Q: Q, theta: number): Float64Array {
  const { Q11, Q12, Q22, Q66 } = Q;
  if (theta === 0) {
    return new Float64Array([Q11, Q12, 0, Q12, Q22, 0, 0, 0, Q66]);
  }
  const c = Math.cos(theta), s = Math.sin(theta);
  const c2 = c * c, s2 = s * s, cs = c * s;
  const c4 = c2 * c2, s4 = s2 * s2, s2c2 = s2 * c2;

  const D11 = Q11 * c4 + 2 * (Q12 + 2 * Q66) * s2c2 + Q22 * s4;
  const D22 = Q11 * s4 + 2 * (Q12 + 2 * Q66) * s2c2 + Q22 * c4;
  const D12 = (Q11 + Q22 - 4 * Q66) * s2c2 + Q12 * (s4 + c4);
  const D33 = (Q11 + Q22 - 2 * Q12 - 2 * Q66) * s2c2 + Q66 * (s4 + c4);
  const D13 = (Q11 - Q12 - 2 * Q66) * c2 * cs - (Q22 - Q12 - 2 * Q66) * s2 * cs;
  const D23 = (Q11 - Q12 - 2 * Q66) * s2 * cs - (Q22 - Q12 - 2 * Q66) * c2 * cs;

  return new Float64Array([D11, D12, D13, D12, D22, D23, D13, D23, D33]);
}

function scale9(D: Float64Array, factor: number): Float64Array {
  const out = new Float64Array(9);
  for (let i = 0; i < 9; i++) out[i] = D[i] * factor;
  return out;
}

/**
 * In-plane (membrane) constitutive matrix D_m, flat row-major 3x3, NO
 * thickness factor — callers apply `t` themselves (stiffness integration
 * weight or an explicit `*t` in stress recovery), matching this engine's
 * existing convention.
 */
export function getMembraneD(element: Element): Float64Array {
  const theta = element.materialAngle ?? 0;
  const Q = materialQ(element.material);
  const modifier = element.modifiers?.membrane ?? 1;
  return scale9(rotateQToD9(Q, theta), modifier);
}

/**
 * Flexural (bending) constitutive matrix D_b, flat row-major 3x3, INCLUDES
 * t³/12 baked in (matches this engine's existing convention: the stiffness
 * integration weight and stress recovery apply no separate thickness factor).
 */
export function getBendingD(element: Element): Float64Array {
  const theta = element.materialAngle ?? 0;
  const Q = materialQ(element.material);
  const modifier = element.modifiers?.bending ?? 1;
  const factor = (modifier * element.thickness ** 3) / 12;
  return scale9(rotateQToD9(Q, theta), factor);
}

export interface ShearD { D11: number; D12: number; D22: number }

/**
 * Transverse shear constitutive matrix D_s (MITC4 only), INCLUDES k_s·t.
 * Unlike the in-plane/bending case, [γxz, γyz] transform as an ordinary 2-D
 * vector (not Voigt engineering-shear tensor components — there is no
 * "τzz"), so the rotated matrix is a plain similarity-transform rotation of
 * diag(G13, G23), with no factor-of-2 bookkeeping and no shear-normal
 * coupling term. Reduces to isotropic diag(G,G) when G13=G23.
 */
export function getShearD(element: Element): ShearD {
  const material = element.material;
  const G13 = isOrthotropic(material) ? material.G13 ?? material.G12 : material.E / (2 * (1 + material.nu));
  const G23 = isOrthotropic(material) ? material.G23 ?? material.G12 : material.E / (2 * (1 + material.nu));
  if (!(G13 > 0)) throw new ValidationError(`Transverse shear modulus G13 must be > 0, got ${G13}`);
  if (!(G23 > 0)) throw new ValidationError(`Transverse shear modulus G23 must be > 0, got ${G23}`);

  const theta = element.materialAngle ?? 0;
  const c = Math.cos(theta), s = Math.sin(theta);
  const D11 = G13 * c * c + G23 * s * s;
  const D22 = G13 * s * s + G23 * c * c;
  const D12 = (G13 - G23) * s * c;

  const modifier = element.modifiers?.shear ?? 1;
  const ks = 5 / 6;
  const factor = modifier * ks * element.thickness;
  return { D11: D11 * factor, D12: D12 * factor, D22: D22 * factor };
}

/** In-plane shear modulus for non-directional uses (the MITC4 drilling penalty is a numerical stabilization, not a physical quantity — G12 is the natural scalar choice regardless of materialAngle). */
export function getInPlaneShearModulus(material: Material): number {
  return isOrthotropic(material) ? material.G12 : material.E / (2 * (1 + material.nu));
}

/** [D11·e1+D12·e2+D13·e3, D12·e1+D22·e2+D23·e3, D13·e1+D23·e2+D33·e3] for a flat row-major D9. */
export function contractD3(D: Float64Array, e1: number, e2: number, e3: number): [number, number, number] {
  return [
    D[0] * e1 + D[1] * e2 + D[2] * e3,
    D[3] * e1 + D[4] * e2 + D[5] * e3,
    D[6] * e1 + D[7] * e2 + D[8] * e3,
  ];
}
