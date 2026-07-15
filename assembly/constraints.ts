import { ValidationError } from '../core/errors.js';
import { BoundaryCondition, Constraint, Node } from '../core/types.js';
import { CSRMatrix } from './sparsity.js';

const EPS = 1e-12;

type Terms = Map<number, number>;

interface Definition {
  terms: Terms;
  constant: number;
  source: string;
}

interface ResolvedExpression {
  terms: Terms;
  constant: number;
}

export interface TransformRow {
  cols: Int32Array;
  vals: Float64Array;
}

export interface MatrixPrescribedDof {
  matrixDof: number;
  nodeId: number;
  dof: 0 | 1 | 2 | 3 | 4 | 5;
  value: number;
  direction?: [number, number, number];
}

/** Sparse affine map d_full = T * d_reduced + g. */
export interface ConstraintTransformation {
  nFull: number;
  nReduced: number;
  rows: TransformRow[];
  g: Float64Array;
  /** Reduced index only for retained physical DOFs; -1 for MPC/slave rows. */
  globalToReduced: Int32Array;
  skewPrescribed: MatrixPrescribedDof[];
}

function globalDof(nodeId: number, dof: number): number {
  return 6 * nodeId + dof;
}

function dofName(index: number): string {
  const names = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'];
  return `node ${Math.floor(index / 6)} ${names[index % 6]}`;
}

function requireNode(nodeId: number, nNodes: number, context: string): void {
  if (!Number.isInteger(nodeId) || nodeId < 0 || nodeId >= nNodes) {
    throw new ValidationError(`${context} references unknown node ${nodeId}`);
  }
}

function addTerm(terms: Terms, key: number, value: number): void {
  if (!Number.isFinite(value)) throw new ValidationError(`Constraint coefficient must be finite, got ${value}`);
  if (Math.abs(value) <= EPS) return;
  const next = (terms.get(key) ?? 0) + value;
  if (Math.abs(next) <= EPS) terms.delete(key);
  else terms.set(key, next);
}

function addDefinition(
  definitions: Map<number, Definition>,
  slave: number,
  terms: Terms,
  constant: number,
  source: string
): void {
  if (definitions.has(slave)) {
    throw new ValidationError(`${dofName(slave)} is a slave in more than one constraint (${source})`);
  }
  if (!Number.isFinite(constant)) throw new ValidationError(`${source}: rhs/value must be finite, got ${constant}`);
  definitions.set(slave, { terms, constant, source });
}

function validateFrame(frame: readonly (readonly number[])[], nodeId: number): void {
  if (frame.length !== 3 || frame.some(row => row.length !== 3)) {
    throw new ValidationError(`skewSupport at node ${nodeId}: frame must be 3x3`);
  }
  for (const row of frame) {
    for (const v of row) {
      if (!Number.isFinite(v)) throw new ValidationError(`skewSupport at node ${nodeId}: frame entries must be finite`);
    }
  }
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      let dot = 0;
      for (let k = 0; k < 3; k++) dot += frame[i][k] * frame[j][k];
      const target = i === j ? 1 : 0;
      if (Math.abs(dot - target) > 1e-10) {
        throw new ValidationError(`skewSupport at node ${nodeId}: frame rows must be orthonormal`);
      }
    }
  }
  const det =
    frame[0][0] * (frame[1][1] * frame[2][2] - frame[1][2] * frame[2][1]) -
    frame[0][1] * (frame[1][0] * frame[2][2] - frame[1][2] * frame[2][0]) +
    frame[0][2] * (frame[1][0] * frame[2][1] - frame[1][1] * frame[2][0]);
  if (Math.abs(det - 1) > 1e-10) {
    throw new ValidationError(`skewSupport at node ${nodeId}: frame must be right-handed (determinant +1)`);
  }
}

/**
 * Builds the sparse transformation and validates all constraint/BC interactions.
 * Skew supports are represented as a square nodal basis change, so their local
 * constrained coordinates remain explicit reduced DOFs and yield reactions.
 */
export function buildConstraintTransformation(
  nodes: Node[],
  constraints: Constraint[],
  bcs: BoundaryCondition[] = []
): ConstraintTransformation {
  const nFull = 6 * nodes.length;
  const definitions = new Map<number, Definition>();
  const physicalSlaves = new Set<number>();
  const skewNodes = new Set<number>();
  const skewRecords: Array<{
    nodeId: number;
    virtual: number[];
    constrainedDofs: Array<0 | 1 | 2 | 3 | 4 | 5>;
    values: number[];
    frame: [[number, number, number], [number, number, number], [number, number, number]];
  }> = [];
  let nextVirtual = nFull;

  // Rigid and explicitly-linear constraints have designated physical slaves.
  for (let ci = 0; ci < constraints.length; ci++) {
    const constraint = constraints[ci];
    if (constraint.type === 'skewSupport') continue;

    if (constraint.type === 'linear') {
      const source = `linear constraint ${ci}`;
      requireNode(constraint.slave.nodeId, nodes.length, source);
      if (constraint.masters.length === 0) {
        throw new ValidationError(`${source}: masters must contain at least one DOF`);
      }
      const slave = globalDof(constraint.slave.nodeId, constraint.slave.dof);
      const terms: Terms = new Map();
      for (const master of constraint.masters) {
        requireNode(master.nodeId, nodes.length, source);
        addTerm(terms, globalDof(master.nodeId, master.dof), master.coefficient);
      }
      addDefinition(definitions, slave, terms, constraint.rhs ?? 0, source);
      physicalSlaves.add(slave);
      continue;
    }

    const source = `rigidLink constraint ${ci}`;
    requireNode(constraint.masterNodeId, nodes.length, source);
    if (constraint.slaveNodeIds.length === 0) {
      throw new ValidationError(`${source}: slaveNodeIds must not be empty`);
    }
    const master = nodes[constraint.masterNodeId];
    const seen = new Set<number>();
    for (const slaveNodeId of constraint.slaveNodeIds) {
      requireNode(slaveNodeId, nodes.length, source);
      if (slaveNodeId === constraint.masterNodeId) {
        throw new ValidationError(`${source}: master node ${constraint.masterNodeId} cannot also be a slave`);
      }
      if (seen.has(slaveNodeId)) throw new ValidationError(`${source}: duplicate slave node ${slaveNodeId}`);
      seen.add(slaveNodeId);
      const slaveNode = nodes[slaveNodeId];
      const rx = slaveNode.x - master.x;
      const ry = slaveNode.y - master.y;
      const rz = slaveNode.z - master.z;
      const m = constraint.masterNodeId;

      const rigidRows: Array<Array<[number, number]>> = [
        [[globalDof(m, 0), 1], [globalDof(m, 4), rz], [globalDof(m, 5), -ry]],
        [[globalDof(m, 1), 1], [globalDof(m, 5), rx], [globalDof(m, 3), -rz]],
        [[globalDof(m, 2), 1], [globalDof(m, 3), ry], [globalDof(m, 4), -rx]],
        [[globalDof(m, 3), 1]],
        [[globalDof(m, 4), 1]],
        [[globalDof(m, 5), 1]],
      ];
      for (let d = 0; d < 6; d++) {
        const terms: Terms = new Map();
        for (const [key, value] of rigidRows[d]) addTerm(terms, key, value);
        const slave = globalDof(slaveNodeId, d);
        addDefinition(definitions, slave, terms, 0, source);
        physicalSlaves.add(slave);
      }
    }
  }

  // A skew support is a nodal coordinate change d_global = R^T d_support.
  // Keep all support-frame coordinates as terminal variables; ordinary BC
  // elimination then handles the selected coordinates and recovers reactions.
  for (let ci = 0; ci < constraints.length; ci++) {
    const constraint = constraints[ci];
    if (constraint.type !== 'skewSupport') continue;
    const source = `skewSupport constraint ${ci}`;
    requireNode(constraint.nodeId, nodes.length, source);
    if (skewNodes.has(constraint.nodeId)) {
      throw new ValidationError(`Node ${constraint.nodeId} has more than one skewSupport`);
    }
    skewNodes.add(constraint.nodeId);
    validateFrame(constraint.frame, constraint.nodeId);
    if (constraint.constrainedDofs.length === 0) {
      throw new ValidationError(`${source}: constrainedDofs must not be empty`);
    }
    const unique = new Set<number>();
    for (const dof of constraint.constrainedDofs) {
      if (!Number.isInteger(dof) || dof < 0 || dof > 5) {
        throw new ValidationError(`${source}: constrained DOF must be in 0..5, got ${dof}`);
      }
      if (unique.has(dof)) throw new ValidationError(`${source}: duplicate constrained DOF ${dof}`);
      unique.add(dof);
    }
    const values = constraint.values ?? constraint.constrainedDofs.map(() => 0);
    if (values.length !== constraint.constrainedDofs.length) {
      throw new ValidationError(`${source}: values length must match constrainedDofs length`);
    }
    if (values.some(v => !Number.isFinite(v))) throw new ValidationError(`${source}: values must be finite`);

    for (let d = 0; d < 6; d++) {
      if (definitions.has(globalDof(constraint.nodeId, d))) {
        throw new ValidationError(
          `${source}: node ${constraint.nodeId} is an MPC slave; put the skew support on a retained/master node`
        );
      }
    }

    const virtual = Array.from({ length: 6 }, () => nextVirtual++);
    for (let group = 0; group < 2; group++) {
      for (let globalAxis = 0; globalAxis < 3; globalAxis++) {
        const terms: Terms = new Map();
        for (let supportAxis = 0; supportAxis < 3; supportAxis++) {
          addTerm(
            terms,
            virtual[3 * group + supportAxis],
            constraint.frame[supportAxis][globalAxis]
          );
        }
        addDefinition(
          definitions,
          globalDof(constraint.nodeId, 3 * group + globalAxis),
          terms,
          0,
          source
        );
      }
    }
    skewRecords.push({
      nodeId: constraint.nodeId,
      virtual,
      constrainedDofs: constraint.constrainedDofs,
      values: [...values],
      frame: constraint.frame,
    });
  }

  // A physical MPC slave cannot also carry a support. Loads are allowed and
  // are transferred by T^T. Springs are assembled before transformation.
  for (const bc of bcs) {
    if ('type' in bc && bc.type === 'lineSpring') {
      for (const nodeId of bc.nodeIds) {
        requireNode(nodeId, nodes.length, 'lineSpring');
        for (let d = 0; d < 3; d++) {
          if (bc.k[d] !== 0 && physicalSlaves.has(globalDof(nodeId, d))) {
            throw new ValidationError(`${dofName(globalDof(nodeId, d))} is an MPC slave and cannot carry a line spring`);
          }
        }
        if (bc.kRotAxis) {
          for (let d = 3; d < 6; d++) {
            if (physicalSlaves.has(globalDof(nodeId, d))) {
              throw new ValidationError(`${dofName(globalDof(nodeId, d))} is an MPC slave and cannot carry a line spring`);
            }
          }
        }
      }
      continue;
    }
    const dof = globalDof(bc.nodeId, bc.dof);
    requireNode(bc.nodeId, nodes.length, 'Boundary condition');
    if (physicalSlaves.has(dof)) {
      throw new ValidationError(`${dofName(dof)} is an MPC slave and cannot carry a prescribed BC or spring; attach it to a master`);
    }
    if (!('type' in bc) && skewNodes.has(bc.nodeId)) {
      throw new ValidationError(
        `Prescribed BC at skew-support node ${bc.nodeId} is ambiguous in global coordinates; ` +
        `use skewSupport.constrainedDofs/values`
      );
    }
  }

  const memo = new Map<number, ResolvedExpression>();
  const visiting = new Set<number>();
  const stack: number[] = [];

  const resolve = (key: number): ResolvedExpression => {
    const cached = memo.get(key);
    if (cached) return cached;
    if (key >= nFull || !definitions.has(key)) {
      const terminal = { terms: new Map([[key, 1]]), constant: 0 };
      memo.set(key, terminal);
      return terminal;
    }
    if (visiting.has(key)) {
      const start = stack.indexOf(key);
      const cycle = [...stack.slice(start), key].map(dofName).join(' -> ');
      throw new ValidationError(`Constraint cycle detected: ${cycle}`);
    }
    visiting.add(key);
    stack.push(key);
    const definition = definitions.get(key)!;
    const result: ResolvedExpression = { terms: new Map(), constant: definition.constant };
    for (const [master, coefficient] of definition.terms) {
      const resolved = resolve(master);
      result.constant += coefficient * resolved.constant;
      for (const [terminal, value] of resolved.terms) {
        addTerm(result.terms, terminal, coefficient * value);
      }
    }
    stack.pop();
    visiting.delete(key);
    memo.set(key, result);
    return result;
  };

  const resolvedRows = Array.from({ length: nFull }, (_, dof) => resolve(dof));
  const terminals = new Set<number>();
  for (const row of resolvedRows) for (const key of row.terms.keys()) terminals.add(key);
  const terminalList = [...terminals].sort((a, b) => a - b);
  const terminalToReduced = new Map<number, number>();
  terminalList.forEach((key, index) => terminalToReduced.set(key, index));

  const rows: TransformRow[] = resolvedRows.map(expression => {
    const pairs = [...expression.terms]
      .map(([key, value]) => [terminalToReduced.get(key)!, value] as const)
      .sort((a, b) => a[0] - b[0]);
    return {
      cols: Int32Array.from(pairs.map(pair => pair[0])),
      vals: Float64Array.from(pairs.map(pair => pair[1])),
    };
  });
  const g = Float64Array.from(resolvedRows.map(row => row.constant));
  const globalToReduced = new Int32Array(nFull);
  globalToReduced.fill(-1);
  for (let dof = 0; dof < nFull; dof++) {
    if (!definitions.has(dof)) globalToReduced[dof] = terminalToReduced.get(dof) ?? -1;
  }

  const skewPrescribed: MatrixPrescribedDof[] = [];
  for (const record of skewRecords) {
    record.constrainedDofs.forEach((dof, index) => {
      const matrixDof = terminalToReduced.get(record.virtual[dof]);
      if (matrixDof === undefined) throw new ValidationError(`Internal error: missing skew-support coordinate`);
      skewPrescribed.push({
        matrixDof,
        nodeId: record.nodeId,
        dof,
        value: record.values[index],
        direction: [...record.frame[dof % 3]] as [number, number, number],
      });
    });
  }

  return {
    nFull,
    nReduced: terminalList.length,
    rows,
    g,
    globalToReduced,
    skewPrescribed,
  };
}

function findIndex(K: CSRMatrix, row: number, col: number): number {
  let lo = K.indptr[row];
  let hi = K.indptr[row + 1] - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const value = K.indices[mid];
    if (value === col) return mid;
    if (value < col) lo = mid + 1;
    else hi = mid - 1;
  }
  throw new ValidationError(`Internal constraint transform error: missing (${row}, ${col}) in reduced pattern`);
}

export interface PreparedConstraintSystem {
  K: CSRMatrix;
  /** Constant −TᵀKg term reused by every load-case RHS. */
  loadOffset: Float64Array;
}

/** Computes K_r = TᵀKT and the reusable affine load offset −TᵀKg. */
export function prepareConstraintSystem(
  K: CSRMatrix,
  transformation: ConstraintTransformation
): PreparedConstraintSystem {
  if (K.nrows !== transformation.nFull) {
    throw new ValidationError(`Constraint transformation size does not match the assembled system`);
  }
  const n = transformation.nReduced;
  const pattern = Array.from({ length: n }, () => new Set<number>());
  for (let i = 0; i < n; i++) pattern[i].add(i);

  for (let i = 0; i < K.nrows; i++) {
    const ti = transformation.rows[i];
    for (let k = K.indptr[i]; k < K.indptr[i + 1]; k++) {
      const tj = transformation.rows[K.indices[k]];
      for (const row of ti.cols) for (const col of tj.cols) pattern[row].add(col);
    }
  }

  const indptr = new Int32Array(n + 1);
  const sortedRows: number[][] = new Array(n);
  for (let row = 0; row < n; row++) {
    sortedRows[row] = [...pattern[row]].sort((a, b) => a - b);
    indptr[row + 1] = indptr[row] + sortedRows[row].length;
  }
  const indices = new Int32Array(indptr[n]);
  for (let row = 0; row < n; row++) indices.set(sortedRows[row], indptr[row]);
  const reduced: CSRMatrix = { nrows: n, data: new Float64Array(indices.length), indices, indptr };

  for (let i = 0; i < K.nrows; i++) {
    const ti = transformation.rows[i];
    for (let k = K.indptr[i]; k < K.indptr[i + 1]; k++) {
      const value = K.data[k];
      if (value === 0) continue;
      const tj = transformation.rows[K.indices[k]];
      for (let a = 0; a < ti.cols.length; a++) {
        for (let b = 0; b < tj.cols.length; b++) {
          const row = ti.cols[a], col = tj.cols[b];
          reduced.data[findIndex(reduced, row, col)] += ti.vals[a] * value * tj.vals[b];
        }
      }
    }
  }

  const kg = new Float64Array(K.nrows);
  for (let row = 0; row < K.nrows; row++) {
    for (let k = K.indptr[row]; k < K.indptr[row + 1]; k++) {
      kg[row] += K.data[k] * transformation.g[K.indices[k]];
    }
  }
  const loadOffset = new Float64Array(n);
  for (let row = 0; row < K.nrows; row++) {
    const transformRow = transformation.rows[row];
    for (let k = 0; k < transformRow.cols.length; k++) {
      loadOffset[transformRow.cols[k]] -= transformRow.vals[k] * kg[row];
    }
  }
  return { K: reduced, loadOffset };
}

/** Projects one physical RHS: F_r = TᵀF − TᵀKg. */
export function transformLoadVector(
  F: Float64Array,
  transformation: ConstraintTransformation,
  loadOffset?: Float64Array
): Float64Array {
  if (F.length !== transformation.nFull) {
    throw new ValidationError(`Load vector size does not match the constraint transformation`);
  }
  const reduced = loadOffset
    ? Float64Array.from(loadOffset)
    : new Float64Array(transformation.nReduced);
  for (let row = 0; row < F.length; row++) {
    const transformRow = transformation.rows[row];
    for (let k = 0; k < transformRow.cols.length; k++) {
      reduced[transformRow.cols[k]] += transformRow.vals[k] * F[row];
    }
  }
  return reduced;
}

/** One-shot helper retained for focused transformation tests. */
export function transformSystem(
  K: CSRMatrix,
  F: Float64Array,
  transformation: ConstraintTransformation
): { K: CSRMatrix; F: Float64Array } {
  const prepared = prepareConstraintSystem(K, transformation);
  return {
    K: prepared.K,
    F: transformLoadVector(F, transformation, prepared.loadOffset),
  };
}

function expandConstraintVector(
  reduced: Float64Array,
  transformation: ConstraintTransformation,
  includeOffset: boolean
): Float64Array {
  if (reduced.length !== transformation.nReduced) {
    throw new ValidationError(`Reduced vector length does not match constraint transformation`);
  }
  const full = new Float64Array(transformation.nFull);
  for (let i = 0; i < full.length; i++) {
    let value = includeOffset ? transformation.g[i] : 0;
    const row = transformation.rows[i];
    for (let k = 0; k < row.cols.length; k++) value += row.vals[k] * reduced[row.cols[k]];
    full[i] = value;
  }
  return full;
}

export function expandDisplacements(
  reduced: Float64Array,
  transformation: ConstraintTransformation
): Float64Array {
  return expandConstraintVector(reduced, transformation, true);
}

/** Expands a direction/mode through T only; affine settlement offsets are excluded. */
export function expandHomogeneousVector(
  reduced: Float64Array,
  transformation: ConstraintTransformation
): Float64Array {
  return expandConstraintVector(reduced, transformation, false);
}

/** Maps ordinary prescribed global BCs to retained matrix coordinates. */
export function mapPrescribedBoundaryConditions(
  bcs: BoundaryCondition[],
  transformation: ConstraintTransformation
): MatrixPrescribedDof[] {
  const result: MatrixPrescribedDof[] = [];
  for (const bc of bcs) {
    if ('type' in bc) continue;
    const full = globalDof(bc.nodeId, bc.dof);
    const matrixDof = transformation.globalToReduced[full];
    if (matrixDof < 0) {
      throw new ValidationError(`${dofName(full)} is not a retained DOF and cannot carry a prescribed BC`);
    }
    result.push({ matrixDof, nodeId: bc.nodeId, dof: bc.dof, value: bc.value });
  }
  return result;
}
