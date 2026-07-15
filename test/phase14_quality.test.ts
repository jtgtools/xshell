import { describe, expect, it, vi } from 'vitest';
import { analyze } from '../api.js';
import { analyzeSingle as solveInline } from './helpers/analyzeSingle.js';
import { validateMesh } from '../core/mesh.js';
import { checkMeshOrientation } from '../core/quality.js';
import { BoundaryCondition, Element, Node } from '../core/types.js';

const material = { E: 30e9, nu: 0.2 };

function element(
  id: number,
  type: 'DKT' | 'MITC4',
  nodeIds: number[],
): Element {
  return { id, type, nodeIds, material, thickness: 0.2 };
}

describe('Phase 14: mesh orientation topology', () => {
  it('accepts consistently wound DKT neighbors', () => {
    const result = checkMeshOrientation([
      element(0, 'DKT', [0, 1, 2]),
      element(1, 'DKT', [0, 2, 3]),
    ], 4);

    expect(result).toEqual({ errors: [], warnings: [] });
  });

  it('rejects DKT neighbors traversing a shared edge in the same direction', () => {
    const result = checkMeshOrientation([
      element(0, 'DKT', [0, 1, 2]),
      element(1, 'DKT', [0, 3, 2]),
    ], 4);

    expect(result.errors).toEqual([
      expect.stringMatching(/Elements 0 and 1.*edge 0-2.*same direction.*reverse/i),
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('accepts a whole patch reversed consistently', () => {
    const result = checkMeshOrientation([
      element(0, 'DKT', [2, 1, 0]),
      element(1, 'DKT', [3, 2, 0]),
    ], 4);

    expect(result).toEqual({ errors: [], warnings: [] });
  });

  it('checks MITC4 and mixed MITC4-DKT neighbors', () => {
    const validQuads = checkMeshOrientation([
      element(10, 'MITC4', [0, 1, 4, 3]),
      element(11, 'MITC4', [1, 2, 5, 4]),
    ], 6);
    const invalidQuads = checkMeshOrientation([
      element(10, 'MITC4', [0, 1, 4, 3]),
      element(11, 'MITC4', [4, 5, 2, 1]),
    ], 6);
    const mixed = checkMeshOrientation([
      element(20, 'MITC4', [0, 1, 4, 3]),
      element(21, 'DKT', [1, 2, 4]),
    ], 5);

    expect(validQuads.errors).toEqual([]);
    expect(invalidQuads.errors[0]).toMatch(/Elements 10 and 11.*edge 1-4/i);
    expect(mixed.errors).toEqual([]);
  });

  it('accepts folded-shell connectivity because orientation is topological', () => {
    const result = checkMeshOrientation([
      element(0, 'DKT', [0, 1, 2]),
      element(1, 'DKT', [0, 2, 3]),
    ], 4);

    expect(result.errors).toEqual([]);
  });

  it('warns once and stops propagation at a non-manifold edge', () => {
    const result = checkMeshOrientation([
      element(0, 'DKT', [0, 1, 2]),
      element(1, 'DKT', [1, 0, 3]),
      element(2, 'DKT', [0, 1, 4]),
    ], 5);

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      expect.stringMatching(/Non-manifold edge 0-1.*Elements 0, 1, 2/i),
    ]);
  });

  it('selects the same exact non-orientable diagnostic under permuted input', () => {
    const elements = [
      element(0, 'MITC4', [0, 1, 2, 3]),
      element(1, 'MITC4', [3, 2, 4, 5]),
      element(2, 'MITC4', [5, 4, 0, 1]),
    ];
    const expected = {
      errors: [
        'Inconsistent element winding: Elements 0 and 2 traverse shared edge 0-1 in the same direction; reverse the complete node order of one element',
        'Non-orientable element patch detected at shared edge 4-5 between Elements 1 and 2; no consistent winding assignment exists',
      ],
      warnings: [],
    };

    expect(checkMeshOrientation(elements, 6)).toEqual(expected);
    expect(checkMeshOrientation([elements[2], elements[0], elements[1]], 6)).toEqual(expected);
  });

  it('returns diagnostics in deterministic order regardless of element order', () => {
    const elements = [
      element(8, 'DKT', [0, 1, 2]),
      element(3, 'DKT', [0, 3, 2]),
      element(12, 'DKT', [1, 0, 4]),
    ];

    expect(checkMeshOrientation(elements, 5)).toEqual(
      checkMeshOrientation([...elements].reverse(), 5),
    );
  });

  it('orders multiple diagnostics deterministically without comparison sorting', () => {
    const largeId = 2 ** 40;
    const largerId = 2 ** 48;
    const elements = [
      element(largeId, 'DKT', [0, 1, 2]),
      element(3, 'DKT', [0, 3, 2]),
      element(Number.MAX_SAFE_INTEGER, 'DKT', [4, 5, 6]),
      element(15, 'DKT', [4, 7, 6]),
      element(2 ** 32, 'DKT', [8, 9, 10]),
      element(25, 'DKT', [9, 8, 11]),
      element(largerId, 'DKT', [8, 9, 12]),
    ];
    const reversed = [...elements].reverse();
    const sort = vi.spyOn(Array.prototype, 'sort').mockImplementation(() => {
      throw new Error('comparison sort used');
    });
    let forward;
    let backward;

    try {
      forward = checkMeshOrientation(elements, 13);
      backward = checkMeshOrientation(reversed, 13);
    } finally {
      sort.mockRestore();
    }

    expect(forward).toEqual({
      errors: [
        `Inconsistent element winding: Elements 3 and ${largeId} traverse shared edge 0-2 in the same direction; reverse the complete node order of one element`,
        `Inconsistent element winding: Elements 15 and ${Number.MAX_SAFE_INTEGER} traverse shared edge 4-6 in the same direction; reverse the complete node order of one element`,
      ],
      warnings: [
        `Non-manifold edge 8-9 is shared by Elements 25, ${2 ** 32}, ${largerId}; winding consistency is not checked across this edge`,
      ],
    });
    expect(backward).toEqual(forward);
  });

  it('orders exactly represented element IDs above the safe-integer range', () => {
    const largeId = 2 ** 55;
    const elements = [
      element(largeId, 'DKT', [0, 1, 2]),
      element(0, 'DKT', [0, 3, 2]),
    ];
    const forward = checkMeshOrientation(elements, 4);
    const backward = checkMeshOrientation([...elements].reverse(), 4);

    expect(forward).toEqual({
      errors: [
        `Inconsistent element winding: Elements 0 and ${largeId} traverse shared edge 0-2 in the same direction; reverse the complete node order of one element`,
      ],
      warnings: [],
    });
    expect(backward).toEqual(forward);
  });

  it('orders negative and non-finite element IDs deterministically', () => {
    const elements = [
      element(-2, 'DKT', [0, 1, 2]),
      element(-10, 'DKT', [0, 3, 2]),
      element(Number.POSITIVE_INFINITY, 'DKT', [4, 5, 6]),
      element(Number.NEGATIVE_INFINITY, 'DKT', [4, 7, 6]),
      element(Number.NaN, 'DKT', [8, 9, 10]),
      element(1, 'DKT', [8, 11, 10]),
    ];
    let forward;
    let backward;

    expect(() => {
      forward = checkMeshOrientation(elements, 12);
      backward = checkMeshOrientation([...elements].reverse(), 12);
    }).not.toThrow();
    expect(forward).toEqual({
      errors: [
        'Inconsistent element winding: Elements -10 and -2 traverse shared edge 0-2 in the same direction; reverse the complete node order of one element',
        'Inconsistent element winding: Elements -Infinity and Infinity traverse shared edge 4-6 in the same direction; reverse the complete node order of one element',
        'Inconsistent element winding: Elements 1 and NaN traverse shared edge 8-10 in the same direction; reverse the complete node order of one element',
      ],
      warnings: [],
    });
    expect(backward).toEqual(forward);
  });
});

describe('Phase 14: orientation validation integration', () => {
  const nodes: Node[] = [
    { id: 0, x: 0, y: 0, z: 0 },
    { id: 1, x: 1, y: 0, z: 0 },
    { id: 2, x: 1, y: 1, z: 0 },
    { id: 3, x: 0, y: 1, z: 0 },
  ];

  const reversedElements: Element[] = [
    element(0, 'DKT', [0, 1, 2]),
    element(1, 'DKT', [0, 3, 2]),
  ];

  it('merges winding failures into validateMesh errors', () => {
    const result = validateMesh(nodes, reversedElements);

    expect(result.valid).toBe(false);
    expect(result.errors.some((error) =>
      /Elements 0 and 1.*edge 0-2.*same direction/i.test(error)
    )).toBe(true);
  });

  it('merges non-manifold findings into validateMesh warnings', () => {
    const extraNodes: Node[] = [
      ...nodes,
      { id: 4, x: 0.5, y: -1, z: 0 },
    ];
    const elements = [
      element(0, 'DKT', [0, 1, 2]),
      element(1, 'DKT', [1, 0, 3]),
      element(2, 'DKT', [0, 1, 4]),
    ];

    const result = validateMesh(extraNodes, elements);

    expect(result.valid).toBe(true);
    expect(result.warnings.some((warning) => /Non-manifold edge 0-1/i.test(warning))).toBe(true);
  });

  it('carries a non-manifold validation warning into solve metadata', async () => {
    const extraNodes: Node[] = [
      ...nodes,
      { id: 4, x: 0.5, y: -1, z: 0 },
    ];
    const elements = [
      element(0, 'DKT', [0, 1, 2]),
      element(1, 'DKT', [1, 0, 3]),
      element(2, 'DKT', [0, 1, 4]),
    ];
    const bcs: BoundaryCondition[] = [];
    for (const node of extraNodes) {
      for (let dof = 0; dof < 6; dof++) {
        bcs.push({ nodeId: node.id, dof: dof as 0 | 1 | 2 | 3 | 4 | 5, value: 0 });
      }
    }

    const result = await analyze({
      model: { nodes: extraNodes, elements, boundaryConditions: bcs },
      loadCases: [{ id: 'quality', loads: [] }],
      options: { solver: 'direct', worker: 'off' },
    });

    expect(result.metadata.warnings).toContain(
      'Non-manifold edge 0-1 is shared by Elements 0, 1, 2; winding consistency is not checked across this edge',
    );
  });

  it('rejects reversed loaded triangles before pressure assembly', async () => {
    await expect(solveInline(
      nodes,
      reversedElements,
      [],
      [
        { type: 'pressure', elementIds: [0], value: -1000 },
        { type: 'pressure', elementIds: [1], value: -1000 },
      ],
    )).rejects.toThrow(/Mesh validation failed[\s\S]*Elements 0 and 1[\s\S]*edge 0-2/i);
  });

  it('does not run orientation checks on malformed connectivity', () => {
    const malformed = [element(0, 'DKT', [0, 1, 99])];

    const result = validateMesh(nodes, malformed);

    expect(result.valid).toBe(false);
    expect(result.errors.some((error) => error.includes('non-existent Node ID: 99'))).toBe(true);
    expect(result.errors.some((error) => error.includes('element winding'))).toBe(false);
  });

  it('accepts a consistently wound folded shell', () => {
    const foldedNodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 0, y: 1, z: 0 },
      { id: 3, x: 0, y: 0, z: 1 },
    ];
    const foldedElements = [
      element(0, 'DKT', [0, 1, 2]),
      element(1, 'DKT', [0, 3, 1]),
    ];

    const result = validateMesh(foldedNodes, foldedElements);

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('rejects reversed DKT neighbors whose nodes are contained by a MITC4', () => {
    const result = validateMesh(nodes, [
      element(0, 'MITC4', [0, 1, 2, 3]),
      element(1, 'DKT', [0, 1, 2]),
      element(2, 'DKT', [3, 2, 0]),
    ]);

    expect(result.valid).toBe(false);
    expect(result.errors.some((error) =>
      /Elements 1 and 2.*edge 0-2.*same direction/i.test(error)
    )).toBe(true);
  });
});
