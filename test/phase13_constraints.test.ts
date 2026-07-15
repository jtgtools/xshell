import { describe, expect, it } from 'vitest';
import { analyzeSingle as solve } from './helpers/analyzeSingle.js';
import {
  buildConstraintTransformation, expandDisplacements, transformSystem,
} from '../assembly/constraints.js';
import { CSRMatrix } from '../assembly/sparsity.js';
import { BoundaryCondition, Constraint, Material, Node } from '../core/types.js';
import { generateRectMesh } from '../core/mesh.js';

const material: Material = { E: 30e9, nu: 0.2 };

function setPhysicalDof(
  reduced: Float64Array,
  transformation: ReturnType<typeof buildConstraintTransformation>,
  nodeId: number,
  dof: number,
  value: number
): void {
  const index = transformation.globalToReduced[6 * nodeId + dof];
  expect(index).toBeGreaterThanOrEqual(0);
  reduced[index] = value;
}

describe('MPC transformation', () => {
  it('uses the signed right-hand-rule theta cross r rigid-link relation', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 2, y: 3, z: 4 },
    ];
    const constraints: Constraint[] = [
      { type: 'rigidLink', masterNodeId: 0, slaveNodeIds: [1] },
    ];
    const transformation = buildConstraintTransformation(nodes, constraints);
    const reduced = new Float64Array(transformation.nReduced);
    setPhysicalDof(reduced, transformation, 0, 3, 5);
    setPhysicalDof(reduced, transformation, 0, 4, 7);
    setPhysicalDof(reduced, transformation, 0, 5, 11);

    const full = expandDisplacements(reduced, transformation);
    // theta x r = [7*4 - 11*3, 11*2 - 5*4, 5*3 - 7*2]
    expect(full[6]).toBeCloseTo(-5, 12);
    expect(full[7]).toBeCloseTo(2, 12);
    expect(full[8]).toBeCloseTo(1, 12);
    expect([...full.slice(9, 12)]).toEqual([5, 7, 11]);
  });

  it('resolves chained linear constraints and affine rhs terms', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 2, y: 0, z: 0 },
    ];
    const constraints: Constraint[] = [
      {
        type: 'linear',
        slave: { nodeId: 1, dof: 0 },
        masters: [{ nodeId: 0, dof: 0, coefficient: 3 }],
        rhs: 4,
      },
      {
        type: 'linear',
        slave: { nodeId: 2, dof: 0 },
        masters: [{ nodeId: 1, dof: 0, coefficient: 2 }],
        rhs: 1,
      },
    ];
    const transformation = buildConstraintTransformation(nodes, constraints);
    const reduced = new Float64Array(transformation.nReduced);
    setPhysicalDof(reduced, transformation, 0, 0, 10);
    const full = expandDisplacements(reduced, transformation);

    expect(full[6]).toBeCloseTo(34, 12);
    expect(full[12]).toBeCloseTo(69, 12);
  });

  it('forms T-transpose K T and T-transpose (F - K g) for affine constraints', () => {
    const nodes: Node[] = [{ id: 0, x: 0, y: 0, z: 0 }];
    const transformation = buildConstraintTransformation(nodes, [{
      type: 'linear',
      slave: { nodeId: 0, dof: 1 },
      masters: [{ nodeId: 0, dof: 0, coefficient: 2 }],
      rhs: 3,
    }]);
    const K: CSRMatrix = {
      nrows: 6,
      indptr: Int32Array.from([0, 1, 2, 3, 4, 5, 6]),
      indices: Int32Array.from([0, 1, 2, 3, 4, 5]),
      data: Float64Array.from([4, 5, 1, 1, 1, 1]),
    };
    const F = Float64Array.from([8, 7, 0, 0, 0, 0]);
    const reduced = transformSystem(K, F, transformation);
    const q0 = transformation.globalToReduced[0];
    const diagonalIndex = [...reduced.K.indices.slice(
      reduced.K.indptr[q0], reduced.K.indptr[q0 + 1]
    )].indexOf(q0) + reduced.K.indptr[q0];

    expect(reduced.K.data[diagonalIndex]).toBeCloseTo(24, 12);
    expect(reduced.F[q0]).toBeCloseTo(-8, 12);
    // q0 = -8/24; d_slave = 2*q0 + 3.
    const q = new Float64Array(transformation.nReduced);
    q[q0] = reduced.F[q0] / reduced.K.data[diagonalIndex];
    const full = expandDisplacements(q, transformation);
    expect(full[0]).toBeCloseTo(-1 / 3, 12);
    expect(full[1]).toBeCloseTo(7 / 3, 12);
  });

  it('changes to a right-handed skew-support frame without reducing free coordinates', () => {
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    const nodes: Node[] = [{ id: 0, x: 0, y: 0, z: 0 }];
    const constraints: Constraint[] = [{
      type: 'skewSupport',
      nodeId: 0,
      frame: [[c, s, 0], [-s, c, 0], [0, 0, 1]],
      constrainedDofs: [0],
      values: [2],
    }];
    const transformation = buildConstraintTransformation(nodes, constraints);
    expect(transformation.nReduced).toBe(6);
    expect(transformation.skewPrescribed).toHaveLength(1);

    const reduced = new Float64Array(transformation.nReduced);
    reduced[transformation.skewPrescribed[0].matrixDof] = 2;
    // Find ub' by solving for the reduced column participating in both ux,uy
    // that is not the prescribed ua' column.
    const uxRow = transformation.rows[0];
    const ubIndex = [...uxRow.cols].find(i => i !== transformation.skewPrescribed[0].matrixDof)!;
    reduced[ubIndex] = 3;
    const full = expandDisplacements(reduced, transformation);

    expect(full[0]).toBeCloseTo(c * 2 - s * 3, 12);
    expect(full[1]).toBeCloseTo(s * 2 + c * 3, 12);
  });

  it('rejects cycles and supports attached to physical slave DOFs', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
    ];
    const cycle: Constraint[] = [
      { type: 'linear', slave: { nodeId: 0, dof: 0 }, masters: [{ nodeId: 1, dof: 0, coefficient: 1 }] },
      { type: 'linear', slave: { nodeId: 1, dof: 0 }, masters: [{ nodeId: 0, dof: 0, coefficient: 1 }] },
    ];
    expect(() => buildConstraintTransformation(nodes, cycle)).toThrow(/cycle/i);

    const rigid: Constraint[] = [{ type: 'rigidLink', masterNodeId: 0, slaveNodeIds: [1] }];
    const bcs: BoundaryCondition[] = [{ nodeId: 1, dof: 2, value: 0 }];
    expect(() => buildConstraintTransformation(nodes, rigid, bcs)).toThrow(/MPC slave/i);
  });
});

describe('MPC solve integration', () => {
  it('transfers a slave load and reaction to a free rigid-link master node', async () => {
    const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', material, 0.1);
    const slave = 3;
    const p = mesh.nodes[slave];
    const master = mesh.nodes.length;
    const nodes: Node[] = [
      ...mesh.nodes,
      { id: master, x: p.x, y: p.y, z: p.z + 1 },
    ];
    const constraints: Constraint[] = [
      { type: 'rigidLink', masterNodeId: master, slaveNodeIds: [slave] },
    ];
    const bcs: BoundaryCondition[] = [];
    for (const nodeId of [0, 1, 2, master]) {
      for (let dof = 0; dof < 6; dof++) {
        bcs.push({ nodeId, dof: dof as 0 | 1 | 2 | 3 | 4 | 5, value: 0 });
      }
    }

    const result = await solve(
      nodes,
      mesh.elements,
      bcs,
      [{ type: 'nodal', nodeId: slave, force: [0, 0, 100] }],
      { worker: 'off' },
      constraints
    );

    expect(result.metadata.converged).toBe(true);
    expect(result.metadata.nRetainedDof).toBe(6 * nodes.length - 6);
    expect(result.displacements[6 * slave + 2]).toBeCloseTo(0, 12);
    const masterZ = result.reactions.find(r => r.nodeId === master && r.dof === 2);
    expect(masterZ?.value).toBeCloseTo(-100, 8);
    const forceBalance = result.reactions
      .filter(r => r.dof < 3)
      .reduce((sum, reaction) => sum + reaction.value, 100);
    expect(forceBalance).toBeCloseTo(0, 8);
  });

  it('reports skew-support reactions along explicit global direction vectors', async () => {
    const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', material, 0.1);
    const supported = 3;
    const angle = Math.PI / 5;
    const c = Math.cos(angle), s = Math.sin(angle);
    const constraints: Constraint[] = [{
      type: 'skewSupport',
      nodeId: supported,
      frame: [[c, s, 0], [-s, c, 0], [0, 0, 1]],
      constrainedDofs: [0, 1, 2, 3, 4, 5],
    }];
    const bcs: BoundaryCondition[] = [];
    for (const nodeId of [0, 1, 2]) {
      for (let dof = 0; dof < 6; dof++) {
        bcs.push({ nodeId, dof: dof as 0 | 1 | 2 | 3 | 4 | 5, value: 0 });
      }
    }

    const result = await solve(
      mesh.nodes,
      mesh.elements,
      bcs,
      [{ type: 'nodal', nodeId: supported, force: [100, 0, 0] }],
      { worker: 'off' },
      constraints
    );

    const ra = result.reactions.find(r => r.nodeId === supported && r.dof === 0)!;
    const rb = result.reactions.find(r => r.nodeId === supported && r.dof === 1)!;
    expect(ra.value).toBeCloseTo(-100 * c, 8);
    expect(rb.value).toBeCloseTo(100 * s, 8);
    expect(ra.direction).toEqual([c, s, 0]);
    expect(rb.direction).toEqual([-s, c, 0]);

    let balanceX = 100, balanceY = 0;
    for (const reaction of result.reactions) {
      if (reaction.dof >= 3) continue;
      const direction = reaction.direction ?? [
        reaction.dof === 0 ? 1 : 0,
        reaction.dof === 1 ? 1 : 0,
        reaction.dof === 2 ? 1 : 0,
      ];
      balanceX += reaction.value * direction[0];
      balanceY += reaction.value * direction[1];
    }
    expect(balanceX).toBeCloseTo(0, 8);
    expect(balanceY).toBeCloseTo(0, 8);
  });
});
