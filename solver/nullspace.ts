import { InternalError, SolverError } from '../core/errors.js';
import { ConditioningReport, Dof, Node } from '../core/types.js';
import { CSRMatrix } from '../assembly/sparsity.js';
import { csrMultiply } from './pcg.js';
import { computeFillReducingPermutation } from './index.js';
import { analyzeSparseLDLT, estimateFactorBytes, factorSparseLDLT } from './sparseLDLT.js';

export const DOF_NAMES = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'] as const;

export interface DominantModeDof {
  nodeId: number;
  dof: Dof;
  dofName: typeof DOF_NAMES[number];
  amplitude: number;
}

export interface NearNullMode {
  vector: Float64Array;
  shift: number;
  rayleighQuotient: number;
  relativeEigenvalue: number;
}

export interface RigidBodyClassification {
  mode: 'translationX' | 'translationY' | 'translationZ' | 'rotationX' | 'rotationY' | 'rotationZ';
  description: string;
  participation: number;
  rigidBodyParticipation: number;
}

export function conditioningReport(K: CSRMatrix): ConditioningReport {
  let maxAbsDiagonal = 0;
  let minAbsNonzeroDiagonal = Infinity;
  let zeroDiagonalCount = 0;
  for (let row = 0; row < K.nrows; row++) {
    let diagonal = 0;
    for (let p = K.indptr[row]; p < K.indptr[row + 1]; p++) {
      if (K.indices[p] === row) { diagonal = Math.abs(K.data[p]); break; }
    }
    maxAbsDiagonal = Math.max(maxAbsDiagonal, diagonal);
    if (diagonal === 0) zeroDiagonalCount++;
    else minAbsNonzeroDiagonal = Math.min(minAbsNonzeroDiagonal, diagonal);
  }
  if (!Number.isFinite(minAbsNonzeroDiagonal)) minAbsNonzeroDiagonal = 0;
  return {
    maxAbsDiagonal,
    minAbsNonzeroDiagonal,
    diagonalRatio: minAbsNonzeroDiagonal > 0
      ? maxAbsDiagonal / minAbsNonzeroDiagonal
      : Infinity,
    zeroDiagonalCount,
  };
}

function shiftedMatrix(K: CSRMatrix, shift: number): CSRMatrix {
  const data = Float64Array.from(K.data);
  for (let row = 0; row < K.nrows; row++) {
    let found = false;
    for (let p = K.indptr[row]; p < K.indptr[row + 1]; p++) {
      if (K.indices[p] === row) {
        data[p] += shift;
        found = true;
        break;
      }
    }
    if (!found) throw new InternalError(`Null-space diagnosis requires a diagonal entry in matrix row ${row}`);
  }
  return { nrows: K.nrows, indptr: K.indptr, indices: K.indices, data };
}

function norm(vector: Float64Array): number {
  let sum = 0;
  for (const value of vector) sum += value * value;
  return Math.sqrt(sum);
}

function normalize(vector: Float64Array): void {
  const magnitude = norm(vector);
  if (!(magnitude > 0) || !Number.isFinite(magnitude)) {
    throw new SolverError(`Null-space iteration produced a zero or non-finite vector`);
  }
  for (let i = 0; i < vector.length; i++) vector[i] /= magnitude;
}

function dot(a: Float64Array, b: Float64Array): number {
  let value = 0;
  for (let i = 0; i < a.length; i++) value += a[i] * b[i];
  return value;
}

/** Shifted inverse iteration on the failure path; deterministic for reproducible diagnostics. */
export function extractNearNullMode(
  K: CSRMatrix,
  iterations = 8,
  factorMemoryBudgetMB = 512
): NearNullMode {
  const report = conditioningReport(K);
  const diagonalScale = Math.max(report.maxAbsDiagonal, 1);
  const shift = 1e-8 * diagonalScale;
  const shifted = shiftedMatrix(K, shift);
  const { perm } = computeFillReducingPermutation(shifted);
  const symbolic = analyzeSparseLDLT(shifted, perm);
  const estimatedMB = estimateFactorBytes(symbolic) / (1024 * 1024);
  if (estimatedMB > factorMemoryBudgetMB) {
    throw new SolverError(
      `Near-null-mode factor would require approximately ${estimatedMB.toFixed(0)} MB, above the ${factorMemoryBudgetMB} MB diagnostic budget`
    );
  }
  const factor = factorSparseLDLT(shifted, symbolic);
  let vector: Float64Array = new Float64Array(K.nrows);
  for (let i = 0; i < vector.length; i++) {
    // Fixed, non-symmetric seed avoids hiding a null vector through cancellation.
    vector[i] = Math.sin((i + 1) * 1.618033988749895) + 0.5 * Math.cos((i + 1) * 0.754877666);
  }
  normalize(vector);
  for (let iteration = 0; iteration < iterations; iteration++) {
    vector = factor.solve(vector);
    normalize(vector);
  }
  const Kv = csrMultiply(K, vector);
  const rayleighQuotient = dot(vector, Kv);
  return {
    vector,
    shift,
    rayleighQuotient,
    relativeEigenvalue: Math.abs(rayleighQuotient) / diagonalScale,
  };
}

export function dominantModeDofs(vector: Float64Array, count = 10): DominantModeDof[] {
  const indices = Array.from({ length: vector.length }, (_, index) => index);
  indices.sort((a, b) => Math.abs(vector[b]) - Math.abs(vector[a]) || a - b);
  return indices.slice(0, Math.min(count, indices.length)).map(globalDof => {
    const dof = (globalDof % 6) as Dof;
    return {
      nodeId: Math.floor(globalDof / 6),
      dof,
      dofName: DOF_NAMES[dof],
      amplitude: vector[globalDof],
    };
  });
}

function rigidBodyVectors(nodes: Node[], constrainedDofs: ReadonlySet<number>): Array<{
  mode: RigidBodyClassification['mode'];
  description: string;
  vector: Float64Array;
}> {
  const centroid = nodes.reduce(
    (sum, node) => [sum[0] + node.x, sum[1] + node.y, sum[2] + node.z] as [number, number, number],
    [0, 0, 0] as [number, number, number]
  );
  if (nodes.length > 0) for (let i = 0; i < 3; i++) centroid[i] /= nodes.length;
  const definitions = [
    { mode: 'translationX' as const, description: 'rigid translation along global X' },
    { mode: 'translationY' as const, description: 'rigid translation along global Y' },
    { mode: 'translationZ' as const, description: 'rigid translation along global Z' },
    { mode: 'rotationX' as const, description: 'rigid rotation about global X' },
    { mode: 'rotationY' as const, description: 'rigid rotation about global Y' },
    { mode: 'rotationZ' as const, description: 'rigid rotation about global Z' },
  ];
  return definitions.map((definition, modeIndex) => {
    const vector = new Float64Array(6 * nodes.length);
    for (const node of nodes) {
      const x = node.x - centroid[0], y = node.y - centroid[1], z = node.z - centroid[2];
      const o = 6 * node.id;
      if (modeIndex === 0) vector[o] = 1;
      else if (modeIndex === 1) vector[o + 1] = 1;
      else if (modeIndex === 2) vector[o + 2] = 1;
      else if (modeIndex === 3) { vector[o + 1] = -z; vector[o + 2] = y; vector[o + 3] = 1; }
      else if (modeIndex === 4) { vector[o] = z; vector[o + 2] = -x; vector[o + 4] = 1; }
      else { vector[o] = -y; vector[o + 1] = x; vector[o + 5] = 1; }
    }
    for (const dof of constrainedDofs) vector[dof] = 0;
    return { ...definition, vector };
  });
}

/** Projection onto an orthonormalized analytic rigid-body subspace. */
export function classifyRigidBodyMode(
  nodes: Node[],
  physicalMode: Float64Array,
  constrainedDofs: ReadonlySet<number> = new Set()
): RigidBodyClassification | undefined {
  const sourceNorm = norm(physicalMode);
  if (!(sourceNorm > 0)) return undefined;
  const basis: Array<{
    mode: RigidBodyClassification['mode'];
    description: string;
    vector: Float64Array;
  }> = [];
  for (const candidate of rigidBodyVectors(nodes, constrainedDofs)) {
    const vector = Float64Array.from(candidate.vector);
    for (const existing of basis) {
      const projection = dot(vector, existing.vector);
      for (let i = 0; i < vector.length; i++) vector[i] -= projection * existing.vector[i];
    }
    const magnitude = norm(vector);
    if (magnitude <= 1e-12) continue;
    for (let i = 0; i < vector.length; i++) vector[i] /= magnitude;
    basis.push({ ...candidate, vector });
  }
  let rigidEnergy = 0;
  let best: typeof basis[number] | undefined;
  let bestProjection = 0;
  for (const candidate of basis) {
    const projection = dot(physicalMode, candidate.vector) / sourceNorm;
    rigidEnergy += projection * projection;
    if (Math.abs(projection) > Math.abs(bestProjection)) {
      bestProjection = projection;
      best = candidate;
    }
  }
  if (!best) return undefined;
  return {
    mode: best.mode,
    description: best.description,
    participation: Math.min(1, Math.abs(bestProjection)),
    rigidBodyParticipation: Math.min(1, Math.sqrt(rigidEnergy)),
  };
}
