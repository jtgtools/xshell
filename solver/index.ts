import { SolverError } from '../core/errors.js';
import { CSRMatrix } from '../assembly/sparsity.js';
import { solvePCG } from './pcg.js';
import { factorILU0, applyILU0 } from './ilu0.js';
import {
  buildDofGraphFromCSR, buildNodeGraphFromCSR, computeRCM, expandNodePermToDofs,
} from './ordering.js';
import { computeAMD } from './amd.js';
import {
  analyzeSparseLDLT, factorSparseLDLT, estimateFactorBytes,
} from './sparseLDLT.js';

export interface SolverOptions {
  solver?: 'auto' | 'direct' | 'iterative';
  directThresholdDof?: number;
  directMemoryBudgetMB?: number;
  pcgTolerance?: number;
  pcgMaxIter?: number;
}

export interface SolverResult {
  displacements: Float64Array;
  solverUsed: 'direct' | 'iterative';
  converged: boolean;
  iterations?: number;
  residualNorm?: number;
  warnings?: string[];
}

/** A matrix-specific solver whose expensive setup is reusable for every RHS. */
export interface PreparedSolver {
  solverUsed: 'direct' | 'iterative';
  warnings: string[];
  /** Direct setup failure retained when automatic fallback selects PCG. */
  setupFailure?: SolverError;
  symbolicAnalyses: number;
  numericFactorizations: number;
  preconditionerBuilds: number;
  solve(rhs: Float64Array): SolverResult;
}

const DIRECT_THRESHOLD = 150_000;
const DEFAULT_DIRECT_MEMORY_BUDGET_MB = 1024;

export function selectSolver(
  nDof: number,
  options?: Pick<SolverOptions, 'solver' | 'directThresholdDof'>
): 'direct' | 'iterative' {
  if (options?.solver && options.solver !== 'auto') return options.solver;
  return nDof <= (options?.directThresholdDof ?? DIRECT_THRESHOLD) ? 'direct' : 'iterative';
}

/** Node-level AMD when possible; DOF-level ordering for MPC-reduced matrices. */
export function computeFillReducingPermutation(
  K: CSRMatrix
): { perm: Int32Array; ordering: 'AMD' | 'RCM' } {
  const graph = K.nrows % 6 === 0 ? buildNodeGraphFromCSR(K) : buildDofGraphFromCSR(K);
  const expand = K.nrows % 6 === 0;
  try {
    const permutation = computeAMD(graph);
    return { perm: expand ? expandNodePermToDofs(permutation) : permutation, ordering: 'AMD' };
  } catch {
    const permutation = computeRCM(graph);
    return { perm: expand ? expandNodePermToDofs(permutation) : permutation, ordering: 'RCM' };
  }
}

function jacobiPreconditioner(K: CSRMatrix): (residual: Float64Array) => Float64Array {
  const diagonal = new Float64Array(K.nrows);
  for (let row = 0; row < K.nrows; row++) {
    for (let k = K.indptr[row]; k < K.indptr[row + 1]; k++) {
      if (K.indices[k] === row) { diagonal[row] = K.data[k]; break; }
    }
    if (diagonal[row] === 0) diagonal[row] = 1;
  }
  return residual => {
    const result = new Float64Array(residual.length);
    for (let i = 0; i < residual.length; i++) result[i] = residual[i] / diagonal[i];
    return result;
  };
}

/**
 * Performs ordering/factorization or preconditioner construction once. The
 * returned object can solve any number of right-hand sides for the same K.
 */
export function prepareSolver(
  K: CSRMatrix,
  nDof: number,
  options?: SolverOptions
): PreparedSolver {
  const requested = selectSolver(nDof, options);
  const warnings: string[] = [];
  let symbolicAnalyses = 0;
  let numericFactorizations = 0;
  let setupFailure: SolverError | undefined;

  if (requested === 'direct') {
    try {
      const { perm } = computeFillReducingPermutation(K);
      const symbolic = analyzeSparseLDLT(K, perm);
      symbolicAnalyses++;
      const budgetMB = options?.directMemoryBudgetMB ?? DEFAULT_DIRECT_MEMORY_BUDGET_MB;
      const estimatedMB = estimateFactorBytes(symbolic) / (1024 * 1024);
      if (options?.solver === 'direct' || estimatedMB <= budgetMB) {
        numericFactorizations++;
        const factor = factorSparseLDLT(K, symbolic);
        return {
          solverUsed: 'direct',
          warnings,
          symbolicAnalyses,
          numericFactorizations,
          preconditionerBuilds: 0,
          solve(rhs) {
            return {
              displacements: factor.solve(rhs),
              solverUsed: 'direct',
              converged: true,
              warnings: warnings.length > 0 ? [...warnings] : undefined,
            };
          },
        };
      }
      warnings.push(
        `Direct solver skipped: estimated factor memory ${estimatedMB.toFixed(0)} MB ` +
        `(nnz(L) = ${symbolic.nnzL}) exceeds budget ${budgetMB} MB; falling back to PCG`
      );
    } catch (error: unknown) {
      setupFailure = error instanceof SolverError
        ? error
        : new SolverError(error instanceof Error ? error.message : String(error),
          error instanceof Error ? { cause: error } : undefined);
      warnings.push(`Direct sparse LDLᵀ solver failed (${setupFailure.message}); falling back to PCG`);
    }
  }

  const tolerance = options?.pcgTolerance ?? 1e-8;
  const maxIterations = options?.pcgMaxIter ?? 3 * nDof;
  let primaryPreconditioner: (residual: Float64Array) => Float64Array;
  let primaryIsIlu = false;
  let jacobi: ((residual: Float64Array) => Float64Array) | undefined;
  const prepared: PreparedSolver = {
    solverUsed: 'iterative',
    warnings,
    ...(setupFailure && { setupFailure }),
    symbolicAnalyses,
    numericFactorizations,
    preconditionerBuilds: 1,
    solve(rhs) {
      const first = solvePCG(K, rhs, primaryPreconditioner, tolerance, maxIterations);
      if (first.converged || !primaryIsIlu) {
        return {
          displacements: first.x,
          solverUsed: 'iterative',
          converged: first.converged,
          iterations: first.iterations,
          residualNorm: first.residualNorm,
          warnings: warnings.length > 0 ? [...warnings] : undefined,
        };
      }

      if (!jacobi) {
        jacobi = jacobiPreconditioner(K);
        prepared.preconditionerBuilds++;
      }
      const retry = solvePCG(K, rhs, jacobi, tolerance, 3 * maxIterations);
      return {
        displacements: retry.x,
        solverUsed: 'iterative',
        converged: retry.converged,
        iterations: retry.iterations,
        residualNorm: retry.residualNorm,
        warnings: [
          ...warnings,
          `ILU(0) PCG did not converge; Jacobi retry ${retry.converged ? 'converged' : 'also did not converge'}`,
        ],
      };
    },
  };

  try {
    const factor = factorILU0(K);
    primaryPreconditioner = residual => applyILU0(factor, residual);
    primaryIsIlu = true;
  } catch {
    primaryPreconditioner = jacobiPreconditioner(K);
    jacobi = primaryPreconditioner;
    warnings.push('ILU(0) failed, fell back to Jacobi preconditioner');
  }
  return prepared;
}

/** Low-level one-RHS convenience wrapper used by solver tests and utilities. */
export function solve(
  K: CSRMatrix,
  F: Float64Array,
  nDof: number,
  options?: SolverOptions
): SolverResult {
  return prepareSolver(K, nDof, options).solve(F);
}
