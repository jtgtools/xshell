import { describe, it, expect } from 'vitest';
import { Node, Element } from '../core/types.js';
import { prepareModel, resolveElementCoords } from '../core/model.js';
import { generateRectMesh } from '../core/mesh.js';
import { buildAndAssemble } from '../assembly/assembler.js';

const mat = { E: 2e11, nu: 0.3 };

function triElement(id: number, nodeIds: number[]): Element {
  return { id, type: 'DKT', nodeIds, material: mat, thickness: 0.01 };
}

describe('Phase 8: prepareModel index structures (roadmap item 9)', () => {
  it('resolves nodes and element coordinates regardless of array order', () => {
    // Dense ids 0..3, deliberately out of array order
    const nodes: Node[] = [
      { id: 2, x: 1, y: 1, z: 0 },
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 3, x: 0, y: 1, z: 5 },
      { id: 1, x: 1, y: 0, z: 0 },
    ];
    const el = triElement(7, [0, 1, 2]);
    const model = prepareModel(nodes, [el]);

    expect(model.getNode(3).z).toBe(5);
    expect(model.getElement(7)).toBe(el);
    expect(model.getElement(99)).toBeUndefined();
    expect(model.getElementCoords(el)).toEqual([
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
    ]);
    // Standalone resolver agrees
    expect(resolveElementCoords(nodes, el)).toEqual(model.getElementCoords(el));
  });

  it('rejects non-dense node ids (DOF numbering is 6·nodeId)', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 2, x: 1, y: 0, z: 0 }, // gap: id 1 missing, id 2 >= nodes.length
    ];
    expect(() => prepareModel(nodes, [])).toThrow(/dense/);
  });

  it('rejects duplicate node ids', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 0, x: 1, y: 0, z: 0 },
    ];
    expect(() => prepareModel(nodes, [])).toThrow(/Duplicate/);
  });

  it('throws a clear error for an element referencing a missing node', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
    ];
    const model = prepareModel(nodes, []);
    expect(() => model.getNode(5)).toThrow(/not found/);
  });

  it('assembly is invariant to node array order (pure lookup refactor)', () => {
    const { nodes, elements } = generateRectMesh(2, 2, 4, 4, 'MITC4', mat, 0.01);
    const csrA = buildAndAssemble(nodes, elements);

    // Reverse the node array; ids are unchanged, so results must be identical
    const shuffled = [...nodes].reverse();
    const csrB = buildAndAssemble(shuffled, elements);

    expect(csrB.data.length).toBe(csrA.data.length);
    for (let i = 0; i < csrA.data.length; i++) {
      if (csrB.data[i] !== csrA.data[i]) {
        expect.fail(`CSR data differs at index ${i}: ${csrA.data[i]} vs ${csrB.data[i]}`);
      }
    }
  });
});
