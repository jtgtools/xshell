import { SolverError } from '../core/errors.js';
import { CSRMatrix } from '../assembly/sparsity.js';

/**
 * Incomplete LU factorization with zero fill-in (ILU(0)).
 * Uses IKJ (Crout) variant. Operates in place on CSR data.
 * Returns the ILU factors stored in the same CSR structure.
 * L is unit lower triangular, U is upper triangular.
 * The CSR matrix must be structurally symmetric (same pattern for L and U).
 */
export function factorILU0(
  K: CSRMatrix,
  shiftEpsilon: number = 1e-8
): CSRMatrix {
  const n = K.nrows;

  // Copy K into the ILU factor storage
  const LU: CSRMatrix = {
    nrows: n,
    data: new Float64Array(K.data),
    indices: K.indices,
    indptr: K.indptr,
  };

  // Compute matrix norm for shift reference
  let normInf = 0;
  for (let i = 0; i < n; i++) {
    const s = LU.indptr[i], e = LU.indptr[i + 1];
    let rowSum = 0;
    for (let k = s; k < e; k++) {
      rowSum += Math.abs(LU.data[k]);
    }
    if (rowSum > normInf) normInf = rowSum;
  }
  if (normInf < 1) normInf = 1;

  // Pre-locate the diagonal entry of every row (CSR column indices are sorted)
  const diagPos = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    let found = -1;
    for (let k = LU.indptr[i]; k < LU.indptr[i + 1]; k++) {
      if (LU.indices[k] === i) { found = k; break; }
    }
    if (found === -1) {
      throw new SolverError(`ILU(0): No diagonal entry found for row ${i}`);
    }
    diagPos[i] = found;
  }

  // Standard sparse IKJ ILU(0):
  // for each row i, for each k < i in row i's pattern (ascending):
  //   L[i,k] = A[i,k] / U[k,k]
  //   A[i,j] -= L[i,k] * U[k,j]  for all j > k present in BOTH row i and row k
  for (let i = 0; i < n; i++) {
    const iStart = LU.indptr[i], iEnd = LU.indptr[i + 1];
    const dI = diagPos[i];

    for (let kIdx = iStart; kIdx < dI; kIdx++) {
      const k = LU.indices[kIdx];

      const Lik = LU.data[kIdx] / LU.data[diagPos[k]];
      LU.data[kIdx] = Lik;

      // Merge-walk row i (cols > k) against row k (cols > k)
      let p = kIdx + 1;                 // in row i
      let q = diagPos[k] + 1;           // in row k, strictly upper part
      const kEnd = LU.indptr[k + 1];
      while (p < iEnd && q < kEnd) {
        const cp = LU.indices[p], cq = LU.indices[q];
        if (cp === cq) {
          LU.data[p] -= Lik * LU.data[q];
          p++; q++;
        } else if (cp < cq) {
          p++;
        } else {
          q++;
        }
      }
    }

    // Safeguard the pivot U[i,i]
    const dVal = LU.data[dI];
    if (Math.abs(dVal) < shiftEpsilon * normInf) {
      const shift = shiftEpsilon * normInf;
      LU.data[dI] = (dVal < 0 ? -1 : 1) * Math.max(Math.abs(dVal), shift);
    }
  }

  return LU;
}

/**
 * Solve M · x = b where M = L·U (ILU(0) preconditioner).
 * Forward: L · y = b → Backward: U · x = y
 */
export function applyILU0(
  LU: CSRMatrix,
  b: Float64Array
): Float64Array {
  const n = LU.nrows;
  const y = new Float64Array(n);

  // Forward substitution: L · y = b
  for (let i = 0; i < n; i++) {
    let sum = b[i];
    const s = LU.indptr[i], e = LU.indptr[i + 1];
    for (let k = s; k < e && LU.indices[k] < i; k++) {
      sum -= LU.data[k] * y[LU.indices[k]];
    }
    y[i] = sum;
  }

  // Back substitution: U · x = y
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i];
    const s = LU.indptr[i], e = LU.indptr[i + 1];
    // Find diagonal
    let diagIdx = -1;
    for (let k = s; k < e; k++) {
      if (LU.indices[k] === i) {
        diagIdx = k;
        break;
      }
    }
    for (let k = diagIdx + 1; k < e; k++) {
      sum -= LU.data[k] * x[LU.indices[k]];
    }
    x[i] = sum / LU.data[diagIdx];
  }

  return x;
}
