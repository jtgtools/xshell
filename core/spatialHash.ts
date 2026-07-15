import { ValidationError } from './errors.js';
/**
 * Uniform-grid spatial hash for neighborhood queries over point sets
 * (roadmap item 10). Cells are anchored at the bounding-box minimum and
 * indexed per axis, so cell indices — and therefore packed keys — are bounded
 * by the grid dimensions regardless of absolute coordinates (survey offsets
 * in the millions of meters are safe by construction).
 *
 * Guarantee: any two points closer than `minCellSize` (in any single axis and
 * therefore in distance) land in the same or in adjacent cells, so the
 * ±1-cell neighborhood sweep never misses a close pair.
 */

export interface PointLike {
  x: number;
  y: number;
  z: number;
}

/** Per-axis cap keeps nx·ny·nz (and packed keys) far below 2^53. */
const MAX_CELLS_PER_AXIS = 1 << 17;

/** Forward half-neighborhood (13 of the 26 offsets): together with the
 *  same-cell pass, every adjacent cell pair is visited exactly once. */
const FORWARD_OFFSETS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0], [0, 1, 0], [1, 1, 0], [-1, 1, 0],
  [0, 0, 1], [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, 1], [-1, 1, 1], [1, -1, 1], [-1, -1, 1],
];

export class SpatialHash {
  private readonly cells = new Map<number, number[]>();
  private readonly minX: number;
  private readonly minY: number;
  private readonly minZ: number;
  private readonly hx: number;
  private readonly hy: number;
  private readonly hz: number;
  private readonly nx: number;
  private readonly ny: number;
  private readonly nz: number;
  private readonly points: PointLike[];

  /**
   * @param points      the point set; indices into this array are what queries return
   * @param minCellSize lower bound on the cell size (the query radius the
   *                    ±1-cell sweep must cover, e.g. the coincidence tolerance)
   */
  constructor(points: PointLike[], minCellSize: number) {
    if (!(minCellSize > 0)) {
      throw new ValidationError(`SpatialHash: minCellSize must be > 0, got ${minCellSize}`);
    }
    this.points = points;

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.z < minZ) minZ = p.z;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
      if (p.z > maxZ) maxZ = p.z;
    }
    this.minX = minX;
    this.minY = minY;
    this.minZ = minZ;

    // Cell count per axis: floor(extent/h) keeps the actual cell size ≥ h
    // (extent/n ≥ h when n ≤ extent/h); capped to bound the packed keys.
    const axis = (extent: number): { n: number; h: number } => {
      if (!(extent > 0)) return { n: 1, h: minCellSize };
      const n = Math.min(Math.max(1, Math.floor(extent / minCellSize)), MAX_CELLS_PER_AXIS);
      return { n, h: extent / n };
    };
    const ax = axis(maxX - minX);
    const ay = axis(maxY - minY);
    const az = axis(maxZ - minZ);
    this.nx = ax.n; this.hx = ax.h;
    this.ny = ay.n; this.hy = ay.h;
    this.nz = az.n; this.hz = az.h;

    for (let i = 0; i < points.length; i++) {
      const key = this.keyOf(points[i].x, points[i].y, points[i].z);
      const bucket = this.cells.get(key);
      if (bucket) bucket.push(i);
      else this.cells.set(key, [i]);
    }
  }

  private cellCoord(v: number, min: number, h: number, n: number): number {
    const c = Math.floor((v - min) / h);
    return c < 0 ? 0 : c >= n ? n - 1 : c;
  }

  private keyOf(x: number, y: number, z: number): number {
    const cx = this.cellCoord(x, this.minX, this.hx, this.nx);
    const cy = this.cellCoord(y, this.minY, this.hy, this.ny);
    const cz = this.cellCoord(z, this.minZ, this.hz, this.nz);
    return (cz * this.ny + cy) * this.nx + cx;
  }

  /**
   * Indices of all points in the 27-cell neighborhood of (x, y, z) —
   * a superset of all points within `minCellSize` of it.
   */
  query(x: number, y: number, z: number): number[] {
    const cx = this.cellCoord(x, this.minX, this.hx, this.nx);
    const cy = this.cellCoord(y, this.minY, this.hy, this.ny);
    const cz = this.cellCoord(z, this.minZ, this.hz, this.nz);
    const result: number[] = [];
    for (let dz = -1; dz <= 1; dz++) {
      const czn = cz + dz;
      if (czn < 0 || czn >= this.nz) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const cyn = cy + dy;
        if (cyn < 0 || cyn >= this.ny) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const cxn = cx + dx;
          if (cxn < 0 || cxn >= this.nx) continue;
          const bucket = this.cells.get((czn * this.ny + cyn) * this.nx + cxn);
          if (bucket) result.push(...bucket);
        }
      }
    }
    return result;
  }

  /**
   * Invokes `cb` once per unordered candidate pair (i < j) of points in the
   * same or adjacent cells — a superset of all pairs closer than
   * `minCellSize`. Return `true` from `cb` to stop the enumeration.
   */
  forEachNeighborPair(cb: (i: number, j: number) => boolean | void): void {
    for (const [key, bucket] of this.cells) {
      // Pairs within the cell
      for (let a = 0; a < bucket.length; a++) {
        for (let b = a + 1; b < bucket.length; b++) {
          const i = bucket[a] < bucket[b] ? bucket[a] : bucket[b];
          const j = bucket[a] < bucket[b] ? bucket[b] : bucket[a];
          if (cb(i, j)) return;
        }
      }

      // Pairs with forward-neighbor cells
      const cx = key % this.nx;
      const rest = (key - cx) / this.nx;
      const cy = rest % this.ny;
      const cz = (rest - cy) / this.ny;

      for (const [dx, dy, dz] of FORWARD_OFFSETS) {
        const cxn = cx + dx, cyn = cy + dy, czn = cz + dz;
        if (cxn < 0 || cxn >= this.nx || cyn < 0 || cyn >= this.ny || czn < 0 || czn >= this.nz) continue;
        const other = this.cells.get((czn * this.ny + cyn) * this.nx + cxn);
        if (!other) continue;
        for (const p of bucket) {
          for (const q of other) {
            const i = p < q ? p : q;
            const j = p < q ? q : p;
            if (cb(i, j)) return;
          }
        }
      }
    }
  }
}
