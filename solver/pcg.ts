import { SolverError } from '../core/errors.js';
import { CSRMatrix } from '../assembly/sparsity.js';

/**
 * Sparse matrix-vector product: y = A · x
 */
export function csrMultiply(A: CSRMatrix, x: Float64Array): Float64Array {
  const n = A.nrows;
  const y = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const start = A.indptr[i];
    const end = A.indptr[i + 1];
    let sum = 0;
    for (let k = start; k < end; k++) {
      sum += A.data[k] * x[A.indices[k]];
    }
    y[i] = sum;
  }

  return y;
}

/**
 * Dot product of two vectors.
 */
function dot(a: Float64Array, b: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

/**
 * Scales vector a by scalar s: a = s * a
 */
function scale(a: Float64Array, s: number): void {
  for (let i = 0; i < a.length; i++) {
    a[i] *= s;
  }
}

/**
 * Adds vector b to a: a = a + b
 */
function add(a: Float64Array, b: Float64Array): void {
  for (let i = 0; i < a.length; i++) {
    a[i] += b[i];
  }
}

/**
 * Adds scaled vector: a = a + s * b
 */
function addScaled(a: Float64Array, b: Float64Array, s: number): void {
  for (let i = 0; i < a.length; i++) {
    a[i] += s * b[i];
  }
}

/**
 * Copies vector b to a.
 */
function copy(a: Float64Array, b: Float64Array): void {
  for (let i = 0; i < a.length; i++) {
    a[i] = b[i];
  }
}

export interface PCGResult {
  x: Float64Array;
  iterations: number;
  residualNorm: number;
  converged: boolean;
}

/**
 * Preconditioned Conjugate Gradient solver.
 * Solves K · x = b.
 * @param K - Stiffness matrix in CSR format (must be symmetric positive definite).
 * @param b - Right-hand side vector.
 * @param applyPreconditioner - Function M⁻¹ · r to apply the preconditioner.
 * @param tol - Relative residual tolerance.
 * @param maxIter - Maximum number of iterations.
 */
export function solvePCG(
  K: CSRMatrix,
  b: Float64Array,
  applyPreconditioner: (r: Float64Array) => Float64Array,
  tol: number = 1e-8,
  maxIter: number = 3000
): PCGResult {
  const n = K.nrows;

  // x₀ = 0
  const x = new Float64Array(n);

  // r₀ = b - K · x₀ = b
  const r = new Float64Array(b);

  // z₀ = M⁻¹ · r₀
  const z = applyPreconditioner(r);

  // p₀ = z₀
  const p = new Float64Array(z);

  const r0Norm = Math.sqrt(dot(r, r));
  if (r0Norm === 0) {
    return { x, iterations: 0, residualNorm: 0, converged: true };
  }

  let rz = dot(r, z);
  const Kp = new Float64Array(n);

  for (let iter = 1; iter <= maxIter; iter++) {
    // K · p_{k-1}
    csrMultiplyInto(K, p, Kp);

    // α = (r·z) / (p·K·p)
    const pKp = dot(p, Kp);
    if (pKp <= 0) {
      throw new SolverError(`PCG: p·K·p = ${pKp} (not positive definite)`);
    }
    const alpha = rz / pKp;

    // x_k = x_{k-1} + α·p
    addScaled(x, p, alpha);

    // r_k = r_{k-1} - α·K·p
    addScaled(r, Kp, -alpha);

    const rNorm = Math.sqrt(dot(r, r));

    // Check convergence
    if (rNorm / r0Norm < tol) {
      return { x, iterations: iter, residualNorm: rNorm, converged: true };
    }

    // Divergence check
    if (rNorm > 1e10 * r0Norm) {
      throw new SolverError('PCG diverged — matrix may be ill-conditioned or indefinite');
    }

    // z_k = M⁻¹ · r_k
    const zNew = applyPreconditioner(r);
    copy(z, zNew);

    const rzNew = dot(r, z);

    // β = (r·z)_k / (r·z)_{k-1}
    const beta = rzNew / rz;

    // p_k = z_k + β·p_{k-1}
    scale(p, beta);
    add(p, z);

    rz = rzNew;
  }

  return { x, iterations: maxIter, residualNorm: Math.sqrt(dot(r, r)), converged: false };
}

/**
 * CSR matrix-vector product into a pre-allocated array (avoids allocation).
 */
function csrMultiplyInto(A: CSRMatrix, x: Float64Array, y: Float64Array): void {
  const n = A.nrows;
  for (let i = 0; i < n; i++) {
    const start = A.indptr[i];
    const end = A.indptr[i + 1];
    let sum = 0;
    for (let k = start; k < end; k++) {
      sum += A.data[k] * x[A.indices[k]];
    }
    y[i] = sum;
  }
}
