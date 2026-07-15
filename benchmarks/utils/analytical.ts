/**
 * Navier series central deflection for a simply-supported square plate a x a
 * under uniform pressure p.
 *
 * w = Σ_{odd m=1..M} Σ_{odd n=1..N} sign * p_mn / (π⁴ * D * (m²/a² + n²/a²)²)
 *
 * where p_mn = 16p / (π² m n)
 *       sign = +1 if ((m+n)/2) is even, -1 if odd
 */
export function navierSsPlateCenter(
  a: number,
  p: number,
  D: number,
  _nu: number,
  M: number,
  N: number,
): number {
  const piSq = Math.PI * Math.PI
  const pi4 = piSq * piSq
  const aSq = a * a
  let w = 0

  for (let m = 1; m <= M; m += 2) {
    for (let n = 1; n <= N; n += 2) {
      const sign = ((m + n) / 2) % 2 === 0 ? 1 : -1
      const p_mn = (16 * p) / (piSq * m * n)
      const denom = pi4 * D * (m * m / aSq + n * n / aSq) ** 2
      w += sign * p_mn / denom
    }
  }

  return w
}

/**
 * Beam tip deflection combining Euler-Bernoulli bending with optional
 * Timoshenko shear correction.
 *
 * bending = P·L³ / (3·E·I)
 * shear   = α_s·P·L / (G·A)   where α_s = 6/5
 */
export function beamTipDeflection(
  L: number,
  P: number,
  E: number,
  I: number,
  G: number,
  A: number,
  shearCorr: boolean,
): number {
  const bending = P * L * L * L / (3 * E * I)

  if (!shearCorr) {
    return bending
  }

  const alphaS = 6 / 5
  const shear = alphaS * P * L / (G * A)
  return bending + shear
}
