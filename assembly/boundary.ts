import { ValidationError } from '../core/errors.js';
import { BoundaryCondition, Node, ReactionForce } from '../core/types.js';
import { CSRMatrix } from './sparsity.js';

export interface SparseRow {
  cols: Int32Array;
  vals: Float64Array;
}

export interface BCCache {
  bcRows: Map<number, SparseRow>; // Maps globalDof -> sparse row data of original K
  fOriginal: Map<number, number>; // Maps globalDof -> original F value
}

/** Prescribed coordinate in an arbitrary (possibly MPC-reduced) matrix. */
export interface MatrixBoundaryCondition {
  matrixDof: number;
  nodeId: number;
  dof: 0 | 1 | 2 | 3 | 4 | 5;
  value: number;
  direction?: [number, number, number];
}

export interface MatrixBCCache {
  entries: Array<{
    bc: MatrixBoundaryCondition;
    row: SparseRow;
    fOriginal: number;
  }>;
}

export interface PreparedMatrixBoundaryConditions {
  entries: Array<{ bc: MatrixBoundaryCondition; row: SparseRow }>;
}

type PrescribedBC = Extract<BoundaryCondition, { value: number }>;
type SpringBC = Extract<BoundaryCondition, { type: 'spring' }>;
type LineSpringBC = Extract<BoundaryCondition, { type: 'lineSpring' }>;

export function isSpringBC(bc: BoundaryCondition): bc is SpringBC {
  return 'type' in bc && bc.type === 'spring';
}

export function isLineSpringBC(bc: BoundaryCondition): bc is LineSpringBC {
  return 'type' in bc && bc.type === 'lineSpring';
}

/**
 * Adds nodal spring stiffnesses to the diagonal of K.
 * Must be called BEFORE applyBoundaryConditions so that reaction rows and
 * elimination see the spring-augmented matrix.
 *
 * `activeMask`, when given, is indexed by position in `bcs` (roadmap item 05's
 * active-set loop): a `false` entry skips that spring's stiffness contribution
 * entirely (it has lifted off). Omit for the all-active / bilateral case.
 */
export function applyNodalSprings(K: CSRMatrix, bcs: BoundaryCondition[], activeMask?: boolean[]): void {
  bcs.forEach((bc, i) => {
    if (!isSpringBC(bc)) return;
    if (!(bc.stiffness > 0)) {
      throw new ValidationError(`Spring at node ${bc.nodeId} dof ${bc.dof} must have stiffness > 0, got ${bc.stiffness}`);
    }
    if (activeMask && !activeMask[i]) return;
    const r = 6 * bc.nodeId + bc.dof;
    if (r >= K.nrows) {
      throw new ValidationError(`Spring references out-of-bounds global DOF ${r} (max DOF is ${K.nrows - 1})`);
    }
    let found = false;
    for (let k = K.indptr[r]; k < K.indptr[r + 1]; k++) {
      if (K.indices[k] === r) {
        K.data[k] += bc.stiffness;
        found = true;
        break;
      }
    }
    if (!found) {
      throw new ValidationError(`Spring at node ${bc.nodeId} dof ${bc.dof}: DOF not present in sparsity pattern (node not referenced by any element)`);
    }
  });
}

/**
 * Adds a value to K[row, col], throwing if that pattern entry does not exist.
 * Zero values are skipped without a pattern lookup — a lineSpring axis with
 * k=0 (or a kRotAxis projection that is exactly zero) must not require the
 * corresponding DOF pair to be present in the sparsity pattern.
 */
function addToK(K: CSRMatrix, row: number, col: number, val: number, context: string): void {
  if (val === 0) return;
  for (let k = K.indptr[row]; k < K.indptr[row + 1]; k++) {
    if (K.indices[k] === col) { K.data[k] += val; return; }
  }
  throw new ValidationError(
    `${context}: DOF pair (${row}, ${col}) not present in the sparsity pattern — ` +
    `lineSpring chain nodes must be mesh-adjacent (each consecutive pair must share an element)`
  );
}

/**
 * Adds distributed line-spring stiffness to K: for each segment (i, j) of a
 * chain, the consistent 2-node matrix k·L/6·[[2,1],[1,2]] per translational
 * DOF, plus a t̂t̂ᵀ rank-3 block on the rotation DOFs for kRotAxis (t̂ = unit
 * segment direction). Must be called BEFORE applyBoundaryConditions, same as
 * applyNodalSprings.
 *
 * `activeMask`, when given (roadmap item 05's active-set loop), maps bcs-array
 * position -> a flat per-(chain node, direction) active array (length
 * `3 * nodeIds.length`, indexed `3*chainPos + direction`), for lineSprings with
 * `behavior === 'compressionOnly'`. A segment's own-node diagonal term
 * requires only that node active in that direction; its coupling term
 * requires BOTH endpoints active — an inactive node contributes nothing, and
 * loses its coupling to neighbors, but an active neighbor keeps its own
 * (uncoupled) diagonal contribution. This is a node-level approximation, not
 * a true partial-segment contact length — finer chain discretization
 * converges toward the continuum answer, same as h-refinement elsewhere.
 */
export function applyLineSprings(
  K: CSRMatrix,
  bcs: BoundaryCondition[],
  nodes: Node[],
  activeMask?: Map<number, boolean[]>
): void {
  const nodeMap = new Map<number, Node>();
  for (const n of nodes) nodeMap.set(n.id, n);

  bcs.forEach((bc, bcIndex) => {
    if (!isLineSpringBC(bc)) return;
    if (bc.nodeIds.length < 2) {
      throw new ValidationError(`lineSpring must have at least 2 nodeIds, got ${bc.nodeIds.length}`);
    }
    if (bc.behavior === 'compressionOnly' && bc.kRotAxis) {
      throw new ValidationError(
        `lineSpring behavior 'compressionOnly' combined with kRotAxis is not supported ` +
        `(rotational-support activation is not implemented); set kRotAxis only with 'bilateral'`
      );
    }
    const [kx, ky, kz] = bc.k;
    if (!(kx >= 0) || !(ky >= 0) || !(kz >= 0)) {
      throw new ValidationError(`lineSpring k components must be >= 0, got [${bc.k.join(', ')}]`);
    }
    if (bc.kRotAxis !== undefined && !(bc.kRotAxis >= 0)) {
      throw new ValidationError(`lineSpring kRotAxis must be >= 0, got ${bc.kRotAxis}`);
    }
    if (kx === 0 && ky === 0 && kz === 0 && !(bc.kRotAxis && bc.kRotAxis > 0)) {
      throw new ValidationError(`lineSpring must have at least one positive stiffness component (k or kRotAxis)`);
    }

    const mask = activeMask?.get(bcIndex);

    for (let s = 0; s < bc.nodeIds.length - 1; s++) {
      const ni = nodeMap.get(bc.nodeIds[s]);
      const nj = nodeMap.get(bc.nodeIds[s + 1]);
      if (!ni) throw new ValidationError(`lineSpring references unknown node ${bc.nodeIds[s]}`);
      if (!nj) throw new ValidationError(`lineSpring references unknown node ${bc.nodeIds[s + 1]}`);

      const dx = nj.x - ni.x, dy = nj.y - ni.y, dz = nj.z - ni.z;
      const L = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (L < 1e-12) {
        throw new ValidationError(`lineSpring segment ${ni.id}-${nj.id} has zero length`);
      }

      const i = ni.id, j = nj.id;
      const context = `lineSpring segment ${i}-${j}`;
      const kd = [kx, ky, kz];
      for (let d = 0; d < 3; d++) {
        if (kd[d] === 0) continue;
        const c = kd[d] * L / 6;
        const iActive = !mask || mask[3 * s + d];
        const jActive = !mask || mask[3 * (s + 1) + d];
        if (iActive) addToK(K, 6 * i + d, 6 * i + d, 2 * c, context);
        if (jActive) addToK(K, 6 * j + d, 6 * j + d, 2 * c, context);
        if (iActive && jActive) {
          addToK(K, 6 * i + d, 6 * j + d, c, context);
          addToK(K, 6 * j + d, 6 * i + d, c, context);
        }
      }

      if (bc.kRotAxis) {
        const t = [dx / L, dy / L, dz / L];
        const c = bc.kRotAxis * L / 6;
        for (let a = 0; a < 3; a++) {
          for (let b = 0; b < 3; b++) {
            const val = c * t[a] * t[b];
            if (val === 0) continue;
            addToK(K, 6 * i + 3 + a, 6 * i + 3 + b, 2 * val, context);
            addToK(K, 6 * j + 3 + a, 6 * j + 3 + b, 2 * val, context);
            addToK(K, 6 * i + 3 + a, 6 * j + 3 + b, val, context);
            addToK(K, 6 * j + 3 + a, 6 * i + 3 + b, val, context);
          }
        }
      }
    }
  });
}

/**
 * Applies prescribed-displacement boundary conditions to K and F using the
 * elimination method (spring/lineSpring entries in `bcs` are ignored here).
 * Returns a cache of the original rows and force values for reaction recovery.
 */
export function applyBoundaryConditions(
  K: CSRMatrix,
  F: Float64Array,
  allBcs: BoundaryCondition[]
): BCCache {
  const bcs = allBcs.filter((b): b is PrescribedBC => !isSpringBC(b) && !isLineSpringBC(b));
  const bcRows = new Map<number, SparseRow>();
  const fOriginal = new Map<number, number>();

  // 1. Cache original rows of K and elements of F before modification
  for (const bc of bcs) {
    const r = 6 * bc.nodeId + bc.dof;
    if (r >= K.nrows) {
      throw new ValidationError(`BC references out-of-bounds global DOF ${r} (max DOF is ${K.nrows - 1})`);
    }

    const start = K.indptr[r];
    const end = K.indptr[r + 1];
    bcRows.set(r, {
      cols: K.indices.slice(start, end),
      vals: K.data.slice(start, end),
    });

    fOriginal.set(r, F[r]);
  }

  // Step 1: RHS modification (must use original K values cached in bcRows)
  for (const bc of bcs) {
    const r = 6 * bc.nodeId + bc.dof;
    const u_val = bc.value;
    if (u_val === 0) continue; // No modification needed if prescribed displacement is zero

    const originalRow = bcRows.get(r)!;
    for (let idx = 0; idx < originalRow.cols.length; idx++) {
      const col = originalRow.cols[idx];
      const val = originalRow.vals[idx];

      if (col !== r) {
        F[col] -= val * u_val;
      }
    }
  }

  // Step 2 & 3: Zero out rows/columns, set diagonal to 1, and set prescribed F value
  for (const bc of bcs) {
    const r = 6 * bc.nodeId + bc.dof;
    const u_val = bc.value;

    const originalRow = bcRows.get(r)!;

    // Zero out row entries of K and search-zero column entries of K
    for (let idx = 0; idx < originalRow.cols.length; idx++) {
      const col = originalRow.cols[idx];

      if (col !== r) {
        // Zero in row r: K[r, col] = 0
        const rStart = K.indptr[r];
        const rEnd = K.indptr[r + 1];
        for (let k = rStart; k < rEnd; k++) {
          if (K.indices[k] === col) {
            K.data[k] = 0;
            break;
          }
        }

        // Zero in column r of row col: K[col, r] = 0
        const colStart = K.indptr[col];
        const colEnd = K.indptr[col + 1];
        for (let k = colStart; k < colEnd; k++) {
          if (K.indices[k] === r) {
            K.data[k] = 0;
            break;
          }
        }
      }
    }

    // Set K[r, r] = 1
    const rStart = K.indptr[r];
    const rEnd = K.indptr[r + 1];
    let diagFound = false;
    for (let k = rStart; k < rEnd; k++) {
      if (K.indices[k] === r) {
        K.data[k] = 1.0;
        diagFound = true;
        break;
      }
    }
    if (!diagFound) {
      throw new ValidationError(`Diagonal entry not found in sparsity pattern for DOF ${r}`);
    }

    // Set F[r] = prescribed value
    F[r] = u_val;
  }

  return { bcRows, fOriginal };
}

/**
 * Caches prescribed rows and modifies K once. The returned preparation can be
 * applied to any number of right-hand sides for load-case factor reuse.
 */
export function prepareMatrixBoundaryConditions(
  K: CSRMatrix,
  bcs: MatrixBoundaryCondition[]
): PreparedMatrixBoundaryConditions {
  const entries: PreparedMatrixBoundaryConditions['entries'] = [];
  const seen = new Set<number>();
  for (const bc of bcs) {
    const row = bc.matrixDof;
    if (!Number.isInteger(row) || row < 0 || row >= K.nrows) {
      throw new ValidationError(`BC references out-of-bounds matrix DOF ${row} (max DOF is ${K.nrows - 1})`);
    }
    if (seen.has(row)) {
      const existing = entries.find(entry => entry.bc.matrixDof === row)!;
      if (existing.bc.value !== bc.value) {
        throw new ValidationError(`Matrix DOF ${row} has conflicting prescribed values ${existing.bc.value} and ${bc.value}`);
      }
      continue; // repeated identical support declarations are harmless
    }
    seen.add(row);
    entries.push({
      bc,
      row: {
        cols: K.indices.slice(K.indptr[row], K.indptr[row + 1]),
        vals: K.data.slice(K.indptr[row], K.indptr[row + 1]),
      },
    });
  }

  for (const entry of entries) {
    const row = entry.bc.matrixDof;
    let diagonal = -1;
    for (let k = K.indptr[row]; k < K.indptr[row + 1]; k++) {
      const col = K.indices[k];
      if (col === row) diagonal = k;
      else {
        K.data[k] = 0;
        for (let q = K.indptr[col]; q < K.indptr[col + 1]; q++) {
          if (K.indices[q] === row) { K.data[q] = 0; break; }
        }
      }
    }
    if (diagonal < 0) throw new ValidationError(`Diagonal entry not found for matrix DOF ${row}`);
    K.data[diagonal] = 1;
  }
  return { entries };
}

/** Applies prescribed values to one RHS and captures its reaction load terms. */
export function applyPreparedBoundaryConditions(
  F: Float64Array,
  prepared: PreparedMatrixBoundaryConditions,
  prescribedValues?: ReadonlyMap<number, number>
): MatrixBCCache {
  const entries: MatrixBCCache['entries'] = prepared.entries.map(entry => {
    const value = prescribedValues?.get(entry.bc.matrixDof) ?? entry.bc.value;
    return {
      bc: value === entry.bc.value ? entry.bc : { ...entry.bc, value },
      row: entry.row,
      fOriginal: F[entry.bc.matrixDof],
    };
  });
  // First modify the complete RHS using original rows. Set prescribed rows
  // only after every modification so constrained coordinates cannot alter one
  // another based on declaration order.
  for (const entry of entries) {
    const row = entry.bc.matrixDof;
    if (entry.bc.value === 0) continue;
    for (let i = 0; i < entry.row.cols.length; i++) {
      const col = entry.row.cols[i];
      if (col !== row) F[col] -= entry.row.vals[i] * entry.bc.value;
    }
  }
  for (const entry of entries) F[entry.bc.matrixDof] = entry.bc.value;
  return { entries };
}

/**
 * One-shot compatibility helper. New analysis code should prepare K once and
 * call applyPreparedBoundaryConditions for every load-case RHS.
 */
export function applyMatrixBoundaryConditions(
  K: CSRMatrix,
  F: Float64Array,
  bcs: MatrixBoundaryCondition[]
): MatrixBCCache {
  return applyPreparedBoundaryConditions(F, prepareMatrixBoundaryConditions(K, bcs));
}

export function extractMatrixReactions(
  displacements: Float64Array,
  cache: MatrixBCCache
): ReactionForce[] {
  return cache.entries.map(entry => {
    let kDotD = 0;
    for (let i = 0; i < entry.row.cols.length; i++) {
      kDotD += entry.row.vals[i] * displacements[entry.row.cols[i]];
    }
    return {
      nodeId: entry.bc.nodeId,
      dof: entry.bc.dof,
      value: kDotD - entry.fOriginal,
      ...(entry.bc.direction && { direction: entry.bc.direction }),
    };
  });
}

export function extractReactions(
  allBcs: BoundaryCondition[],
  displacements: Float64Array,
  cache: BCCache
): ReactionForce[] {
  const bcs = allBcs.filter((b): b is PrescribedBC => !isSpringBC(b) && !isLineSpringBC(b));
  const reactions: ReactionForce[] = [];

  for (const bc of bcs) {
    const r = 6 * bc.nodeId + bc.dof;
    const originalRow = cache.bcRows.get(r)!;
    const originalF = cache.fOriginal.get(r) ?? 0.0;

    let kDotD = 0;
    for (let idx = 0; idx < originalRow.cols.length; idx++) {
      const col = originalRow.cols[idx];
      const val = originalRow.vals[idx];
      kDotD += val * displacements[col];
    }

    const value = kDotD - originalF;
    reactions.push({
      nodeId: bc.nodeId,
      dof: bc.dof,
      value,
    });
  }

  return reactions;
}
