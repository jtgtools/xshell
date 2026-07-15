import { SingularityError } from '../core/errors.js';
import { CSRMatrix } from '../assembly/sparsity.js';

/**
 * Profile (skyline) LDLᵀ solver. Superseded on the production direct path by
 * the sparse LDLᵀ in sparseLDLT.ts (spec v2.9); kept as the independent
 * reference factorization for solver agreement tests. Orderings come from
 * ordering.ts (computeRCM).
 */
export interface SkylineMatrix {
  n: number;
  /** Maps each skyline index back to the original matrix DOF. */
  invPerm: Int32Array;
  diag: Float64Array;
  lower: Float64Array;
  colHeight: Int32Array;
  colStart: Int32Array;
}

/**
 * Convert CSR to skyline format using RCM reordering.
 * perm maps old DOF → new DOF. invPerm maps new DOF → old DOF.
 */
export function convertToSkyline(
  csr: CSRMatrix,
  perm: Int32Array,
  invPerm: Int32Array
): SkylineMatrix {
  const n = csr.nrows;
  const colHeight = new Int32Array(n), colStart = new Int32Array(n + 1);

  for (let r = 0; r < n; r++) {
    const origR = invPerm[r];
    const s = csr.indptr[origR], e = csr.indptr[origR + 1];

    let minCol = r;
    for (let k = s; k < e; k++) {
      const c_orig = csr.indices[k];
      const c = perm[c_orig];
      if (c < minCol) minCol = c;
    }
    colHeight[r] = r - minCol;
  }

  colStart[0] = 0;
  for (let j = 0; j < n; j++) {
    colStart[j + 1] = colStart[j] + colHeight[j];
  }

  const lower = new Float64Array(colStart[n]);
  const diag = new Float64Array(n);

  // Row-profile storage, left-to-right: entry (r, c) with c in
  // [r - colHeight[r], r - 1] lives at lower[colStart[r] + (c - (r - colHeight[r]))].
  for (let r = 0; r < n; r++) {
    const origR = invPerm[r];
    const s = csr.indptr[origR], e = csr.indptr[origR + 1];
    const firstCol = r - colHeight[r];

    for (let k = s; k < e; k++) {
      const origC = csr.indices[k];
      const c = perm[origC];
      const val = csr.data[k];

      if (c === r) {
        diag[r] = val;
      } else if (c < r) {
        lower[colStart[r] + (c - firstCol)] = val;
      }
    }
  }

  return { n, invPerm, diag, lower, colHeight, colStart };
}

/**
 * Left-looking Cholesky factorization of skyline matrix A = L·D·Lᵀ.
 * D stored in diag, L unit lower stored in lower (below diag).
 * Factorizes IN PLACE.
 */
export function factorSkylineCholesky(
  A: SkylineMatrix,
  epsilonPivot: number = 1e-14
): void {
  const { n, diag, lower, colHeight, colStart } = A;

  let maxDiag = 0;
  for (let i = 0; i < n; i++) {
    if (diag[i] > maxDiag) maxDiag = diag[i];
  }
  const pivotTol = epsilonPivot * Math.max(maxDiag, 1);

  for (let j = 0; j < n; j++) {
    const jFirst = j - colHeight[j];

    // Compute row j of L within the profile: L[j,i] for i in [jFirst, j)
    for (let i = jFirst; i < j; i++) {
      const iFirst = i - colHeight[i];

      const ji = colStart[j] + (i - jFirst);
      let sum = lower[ji];

      // sum -= L[j,k] * D[k] * L[i,k] over the common profile
      const firstK = Math.max(iFirst, jFirst);
      for (let k = firstK; k < i; k++) {
        const ik = colStart[i] + (k - iFirst);
        const jk = colStart[j] + (k - jFirst);
        sum -= lower[ik] * lower[jk] * diag[k];
      }

      lower[ji] = sum / diag[i];
    }

    // Diagonal: D[j] = A[j,j] - sum L[j,k]^2 * D[k]
    let sum = diag[j];
    for (let k = jFirst; k < j; k++) {
      const v = lower[colStart[j] + (k - jFirst)];
      sum -= v * v * diag[k];
    }

    if (sum <= pivotTol) {
      const matrixDof = A.invPerm[j];
      throw new SingularityError(
        `Singular or near-singular stiffness matrix at matrix DOF ${matrixDof}: ${sum} (pivotTol ${pivotTol}) — check boundary conditions for unconstrained rigid body modes`,
        { diagnostic: { matrixDof, pivotValue: sum, pivotTolerance: pivotTol } }
      );
    }
    diag[j] = sum;
  }
}

/**
 * Forward substitution: L · y = b (L unit lower triangular).
 */
function forwardSubstitute(A: SkylineMatrix, b: Float64Array): Float64Array {
  const { n, diag, lower, colHeight, colStart } = A;
  const y = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    let sum = b[i];
    const s = colStart[i], h = colHeight[i];
    for (let k = 0; k < h; k++) {
      const row = i - h + k;
      sum -= lower[s + k] * y[row];
    }
    y[i] = sum;
  }
  return y;
}

/**
 * Back substitution: D·Lᵀ · x = y → Lᵀ · x = D⁻¹ · y
 * Actually with LDLᵀ: solve L·y = b, then D·z = y, then Lᵀ·x = z
 * Combined: back-sub through diag and Lᵀ
 */
function backSubstitute(A: SkylineMatrix, y: Float64Array): Float64Array {
  const { n, diag, lower, colHeight, colStart } = A;
  const x = new Float64Array(n);

  // First: z_i = y_i / diag[i]
  for (let i = 0; i < n; i++) {
    x[i] = y[i] / diag[i];
  }

  // Then: Lᵀ · x = z (upper triangular)
  for (let i = n - 1; i >= 0; i--) {
    const s = colStart[i], h = colHeight[i];
    for (let k = 0; k < h; k++) {
      const row = i - h + k;
      x[row] -= lower[s + k] * x[i];
    }
  }

  return x;
}

/**
 * Solve A·x = b using skyline Cholesky (LDLᵀ) factorization.
 */
export function solveSkyline(A: SkylineMatrix, b: Float64Array): Float64Array {
  factorSkylineCholesky(A);
  const y = forwardSubstitute(A, b);
  return backSubstitute(A, y);
}

/**
 * Reorder a vector from reordered (new) DOF numbering to original.
 */
export function unreorderSolution(
  reorderedD: Float64Array,
  invPerm: Int32Array
): Float64Array {
  const n = reorderedD.length;
  const d = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    d[invPerm[i]] = reorderedD[i];
  }
  return d;
}
