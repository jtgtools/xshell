import { describe, it, expect } from 'vitest';
import { Node, Element } from '../core/types.js';
import { SpatialHash } from '../core/spatialHash.js';
import { validateMesh, generateRectMesh } from '../core/mesh.js';

const mat = { E: 2e11, nu: 0.3 };

/** Deterministic RNG (mulberry32) for the property test. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Phase 9: SpatialHash (roadmap item 10)', () => {
  it('query returns all points within the cell size, including across cell boundaries', () => {
    const pts = [
      { x: 0.0, y: 0, z: 0 },
      { x: 0.999, y: 0, z: 0 },  // just left of a cell boundary at 1.0
      { x: 1.001, y: 0, z: 0 },  // just right of it — adjacent cell
      { x: 5.0, y: 5, z: 5 },    // far away
    ];
    const hash = new SpatialHash(pts, 1.0);
    const near = hash.query(1.0, 0, 0);
    expect(near).toContain(1);
    expect(near).toContain(2);
    expect(near).not.toContain(3);
  });

  it('forEachNeighborPair visits boundary-straddling pairs exactly once', () => {
    const pts = [
      { x: 0.999, y: 0.999, z: 0 },
      { x: 1.001, y: 1.001, z: 0 }, // diagonal-neighbor cell, distance ~0.003
      { x: 9, y: 9, z: 0 },
    ];
    const hash = new SpatialHash(pts, 0.01);
    const seen: string[] = [];
    hash.forEachNeighborPair((i, j) => {
      seen.push(`${i}-${j}`);
    });
    expect(seen.filter((s) => s === '0-1').length).toBe(1);
  });

  it('handles far-offset survey coordinates without key overflow', () => {
    // Mesh ~10 m wide sitting at survey coordinates in the millions of meters
    const X0 = 5_432_100, Y0 = 1_234_567;
    const pts = [
      { x: X0 + 0, y: Y0 + 0, z: 100 },
      { x: X0 + 10, y: Y0 + 10, z: 100 },
      { x: X0 + 5, y: Y0 + 5, z: 100 },
      { x: X0 + 5 + 1e-9, y: Y0 + 5, z: 100 }, // coincident with previous
    ];
    const hash = new SpatialHash(pts, 1e-6);
    const found: [number, number][] = [];
    hash.forEachNeighborPair((i, j) => {
      found.push([i, j]);
    });
    expect(found).toContainEqual([2, 3]);
  });

  it('property: a duplicated node is always found (1000 seeds)', () => {
    for (let seed = 0; seed < 1000; seed++) {
      const rand = rng(seed);
      const n = 30 + Math.floor(rand() * 70);
      const pts = Array.from({ length: n }, () => ({
        x: rand() * 100, y: rand() * 100, z: rand() * 10,
      }));
      const src = Math.floor(rand() * n);
      const insertAt = Math.floor(rand() * (n + 1));
      pts.splice(insertAt, 0, { ...pts[src] });

      const cellSize = Math.max(1e-9, Math.sqrt(100 ** 2 + 100 ** 2 + 10 ** 2) / Math.cbrt(pts.length));
      const hash = new SpatialHash(pts, cellSize);
      let found = false;
      hash.forEachNeighborPair((i, j) => {
        const a = pts[i], b = pts[j];
        if (a.x === b.x && a.y === b.y && a.z === b.z) {
          found = true;
          return true;
        }
        return false;
      });
      if (!found) {
        expect.fail(`Duplicated node not found for seed ${seed}`);
      }
    }
  });
});

describe('Phase 9: validateMesh new checks (roadmap item 10)', () => {
  it('existing meshes keep identical verdicts (valid, no warnings)', () => {
    const { nodes, elements } = generateRectMesh(2, 2, 8, 8, 'MITC4', mat, 0.01);
    const v = validateMesh(nodes, elements);
    expect(v.valid).toBe(true);
    expect(v.errors.length).toBe(0);
    expect(v.warnings.length).toBe(0);
  });

  it('coincidence tolerance is relative to model scale', () => {
    // 1000 m mesh: two nodes 1e-7 m apart are physically coincident but pass
    // the old absolute 1e-12 m check. tol = 1e-9 · bboxDiag ≈ 1.4e-6 m.
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1000, y: 0, z: 0 },
      { id: 2, x: 500, y: 1000, z: 0 },
      { id: 3, x: 500, y: 1000 + 1e-7, z: 0 },
    ];
    const v = validateMesh(nodes, []);
    expect(v.errors.some((e) => e.includes('Coincident nodes') && e.includes('Node 2') && e.includes('Node 3'))).toBe(true);
  });

  it('caps coincident-node reports at 100', () => {
    // 120 nodes at the same location → 7140 coincident pairs
    const nodes: Node[] = Array.from({ length: 120 }, (_, i) => ({ id: i, x: 1, y: 2, z: 3 }));
    const v = validateMesh(nodes, []);
    const coincident = v.errors.filter((e) => e.includes('Coincident nodes'));
    expect(coincident.length).toBe(100);
    expect(v.errors.some((e) => e.includes('suppressed'))).toBe(true);
  });

  it('rejects duplicate elements with permuted connectivity', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 0, y: 1, z: 0 },
    ];
    const elements: Element[] = [
      { id: 0, type: 'DKT', nodeIds: [0, 1, 2], material: mat, thickness: 0.01 },
      { id: 1, type: 'DKT', nodeIds: [1, 2, 0], material: mat, thickness: 0.01 },
    ];
    const v = validateMesh(nodes, elements);
    expect(v.valid).toBe(false);
    expect(v.errors.some((e) => e.includes('Duplicate elements') && e.includes('Element 1') && e.includes('Element 0'))).toBe(true);
  });

  it('warns (not errors) on free nodes', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 0, y: 1, z: 0 },
      { id: 3, x: 5, y: 5, z: 0 }, // referenced by nothing
    ];
    const elements: Element[] = [
      { id: 0, type: 'DKT', nodeIds: [0, 1, 2], material: mat, thickness: 0.01 },
    ];
    const v = validateMesh(nodes, elements);
    expect(v.valid).toBe(true);
    expect(v.warnings.some((w) => w.includes('no element') && w.includes('3'))).toBe(true);
  });

  it('rejects non-dense node ids', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 2, x: 1, y: 0, z: 0 }, // id 2 with only 2 nodes
    ];
    const v = validateMesh(nodes, []);
    expect(v.valid).toBe(false);
    expect(v.errors.some((e) => e.includes('dense'))).toBe(true);
  });
});
