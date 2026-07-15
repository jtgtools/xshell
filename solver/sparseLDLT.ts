import { SingularityError, SolverError } from '../core/errors.js';
import { CSRMatrix } from '../assembly/sparsity.js';

/**
 * Sparse simplicial LDLᵀ (up-looking, Davis "Algorithm 849" formulation),
 * split into a symbolic analysis (elimination tree + exact column counts,
 * reusable across refactorizations with the same pattern) and a numeric
 * phase. L is unit lower triangular in CSC; D is the pivot diagonal.
 *
 * The input is the assembled CSR stiffness matrix with BOTH triangles stored
 * (structurally symmetric) — the permutation is applied on the fly, and only
 * entries in the upper triangle of P·A·Pᵀ are consumed.
 */

export interface SymbolicLDLT {
  n: number;
  perm: Int32Array;    // new position → old index
  pinv: Int32Array;    // old index → new position
  parent: Int32Array;  // elimination tree of P·A·Pᵀ
  Lp: Int32Array;      // CSC column pointers of L, length n+1
  nnzL: number;        // strictly-lower nonzeros in L
}

export interface SparseLDLTFactor {
  sym: SymbolicLDLT;
  Li: Int32Array;
  Lx: Float64Array;
  D: Float64Array;
  /** Solve K·x = b (b in original DOF order; x returned in original order). */
  solve(b: Float64Array): Float64Array;
  /** Refactor a matrix with the SAME sparsity pattern (new values) in place. */
  refactorNumeric(K: CSRMatrix, epsilonPivot?: number): void;
}

/**
 * Symbolic analysis: elimination tree and exact per-column counts of L for
 * P·A·Pᵀ. O(nnz(A)) time (amortized by path compression via the flag array).
 */
export function analyzeSparseLDLT(K: CSRMatrix, perm: Int32Array): SymbolicLDLT {
  const n = K.nrows;
  if (perm.length !== n) {
    throw new SolverError(`analyzeSparseLDLT: perm length ${perm.length} does not match n=${n}`);
  }
  const pinv = new Int32Array(n);
  for (let k = 0; k < n; k++) pinv[perm[k]] = k;

  const parent = new Int32Array(n).fill(-1);
  const flag = new Int32Array(n).fill(-1);
  const Lnz = new Int32Array(n);

  for (let k = 0; k < n; k++) {
    flag[k] = k;
    const kk = perm[k];
    for (let p = K.indptr[kk]; p < K.indptr[kk + 1]; p++) {
      let i = pinv[K.indices[p]];
      if (i >= k) continue;
      // Walk up the etree from i to the root of the subtree below k; every
      // vertex on the path gains a nonzero L(k, i).
      for (; flag[i] !== k; i = parent[i]) {
        if (parent[i] === -1) parent[i] = k;
        Lnz[i]++;
        flag[i] = k;
      }
    }
  }

  let nnzL = 0;
  for (let k = 0; k < n; k++) nnzL += Lnz[k];
  if (nnzL > 2147483647) {
    throw new SolverError(
      `Sparse LDLᵀ factor too large: nnz(L) = ${nnzL} exceeds the Int32 index range — use the iterative solver`
    );
  }
  const Lp = new Int32Array(n + 1);
  for (let k = 0; k < n; k++) Lp[k + 1] = Lp[k] + Lnz[k];

  return { n, perm, pinv, parent, Lp, nnzL };
}

/** Estimated peak memory of the numeric factor (L indices+values, D, workspace). */
export function estimateFactorBytes(sym: SymbolicLDLT): number {
  return sym.nnzL * 12 + sym.n * 40;
}

/**
 * Numeric factorization. Throws on a non-positive pivot (relative tolerance,
 * same convention as the skyline reference solver), naming the original DOF.
 */
export function factorSparseLDLT(
  K: CSRMatrix,
  sym: SymbolicLDLT,
  epsilonPivot: number = 1e-14
): SparseLDLTFactor {
  const Li = new Int32Array(sym.nnzL);
  const Lx = new Float64Array(sym.nnzL);
  const D = new Float64Array(sym.n);

  const factor: SparseLDLTFactor = {
    sym, Li, Lx, D,
    solve(b: Float64Array): Float64Array {
      return solveFactored(sym, Li, Lx, D, b);
    },
    refactorNumeric(K2: CSRMatrix, eps: number = epsilonPivot): void {
      numericLDLT(K2, sym, Li, Lx, D, eps);
    },
  };
  numericLDLT(K, sym, Li, Lx, D, epsilonPivot);
  return factor;
}

const DOF_NAMES = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'];

function numericLDLT(
  K: CSRMatrix,
  sym: SymbolicLDLT,
  Li: Int32Array,
  Lx: Float64Array,
  D: Float64Array,
  epsilonPivot: number
): void {
  const { n, perm, pinv, parent, Lp } = sym;
  const Y = new Float64Array(n);
  const pattern = new Int32Array(n);
  const flag = new Int32Array(n).fill(-1);
  const Lnz = new Int32Array(n);

  // Pivot tolerance relative to the matrix scale (skyline convention).
  let maxDiag = 0;
  for (let r = 0; r < n; r++) {
    for (let p = K.indptr[r]; p < K.indptr[r + 1]; p++) {
      if (K.indices[p] === r) {
        if (K.data[p] > maxDiag) maxDiag = K.data[p];
        break;
      }
    }
  }
  const pivotTol = epsilonPivot * Math.max(maxDiag, 1);

  for (let k = 0; k < n; k++) {
    // --- pattern of row k of L (topological order via etree traversal) ---
    let top = n;
    flag[k] = k;
    Lnz[k] = 0;
    const kk = perm[k];
    for (let p = K.indptr[kk]; p < K.indptr[kk + 1]; p++) {
      const col = pinv[K.indices[p]];
      if (col > k) continue;
      Y[col] += K.data[p];
      let len = 0;
      let i = col;
      for (; flag[i] !== k; i = parent[i]) {
        pattern[len++] = i;  // path from col toward the root
        flag[i] = k;
      }
      while (len > 0) pattern[--top] = pattern[--len];  // reverse onto stack
    }

    // --- sparse triangular solve: compute row k of L and D[k] ---
    D[k] = Y[k];
    Y[k] = 0;
    for (; top < n; top++) {
      const i = pattern[top];
      const yi = Y[i];
      Y[i] = 0;
      const p2 = Lp[i] + Lnz[i];
      let p = Lp[i];
      for (; p < p2; p++) {
        Y[Li[p]] -= Lx[p] * yi;
      }
      const lki = yi / D[i];
      D[k] -= lki * yi;
      Li[p] = k;   // p === p2: append L(k,i) to column i
      Lx[p] = lki;
      Lnz[i]++;
    }

    if (D[k] <= pivotTol) {
      const oldDof = perm[k];
      let where = `global DOF ${oldDof}`;
      if (n % 6 === 0) {
        const node = (oldDof / 6) | 0;
        const local = oldDof % 6;
        where += ` (node ${node}, ${DOF_NAMES[local]})`;
        if (local === 5) {
          where += ' — a zero rz (drilling) pivot usually means the drilling stiffness vanished; check membrane stiffness modifiers';
        }
      }
      throw new SingularityError(
        `Singular or near-singular stiffness matrix: pivot ${D[k]} ≤ tol ${pivotTol} at ${where} — unconstrained rigid-body mode, mechanism, or free node; check boundary conditions`,
        {
          diagnostic: {
            matrixDof: oldDof,
            pivotValue: D[k],
            pivotTolerance: pivotTol,
          },
        }
      );
    }
  }
}

function solveFactored(
  sym: SymbolicLDLT,
  Li: Int32Array,
  Lx: Float64Array,
  D: Float64Array,
  b: Float64Array
): Float64Array {
  const { n, perm, Lp } = sym;
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) y[i] = b[perm[i]];

  // L·y = b  (unit lower triangular, CSC columns)
  for (let j = 0; j < n; j++) {
    const yj = y[j];
    if (yj !== 0) {
      for (let p = Lp[j]; p < Lp[j + 1]; p++) y[Li[p]] -= Lx[p] * yj;
    }
  }
  // D·z = y
  for (let i = 0; i < n; i++) y[i] /= D[i];
  // Lᵀ·x = z
  for (let j = n - 1; j >= 0; j--) {
    let yj = y[j];
    for (let p = Lp[j]; p < Lp[j + 1]; p++) yj -= Lx[p] * y[Li[p]];
    y[j] = yj;
  }

  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[perm[i]] = y[i];
  return x;
}
