import { describe, it, expect } from 'vitest';
import { Node, Element, BoundaryCondition, Material } from '../core/types.js';
import { generateRectMesh } from '../core/mesh.js';
import { buildSparsityPattern, CSRMatrix } from '../assembly/sparsity.js';
import { assembleGlobalStiffness } from '../assembly/assembler.js';
import { applyBoundaryConditions } from '../assembly/boundary.js';
import { solve, selectSolver, computeFillReducingPermutation } from '../solver/index.js';
import {
  FlatGraph, buildDofGraphFromCSR, buildNodeGraphFromCSR, computeRCM, expandNodePermToDofs,
} from '../solver/ordering.js';
import { computeAMD } from '../solver/amd.js';
import { analyzeSparseLDLT, factorSparseLDLT } from '../solver/sparseLDLT.js';
import {
  convertToSkyline, factorSkylineCholesky, solveSkyline, unreorderSolution,
} from '../solver/skyline.js';
import { SingularityError } from '../core/errors.js';

const MAT: Material = { E: 30e9, nu: 0.2 };

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- helpers: graphs ----------

function randomAdjacency(rng: () => number, n: number, edgeProb: number): number[][] {
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (rng() < edgeProb) {
        adj[i].push(j);
        adj[j].push(i);
      }
    }
  }
  return adj;
}

function toFlatGraph(adj: number[][]): FlatGraph {
  const n = adj.length;
  const ptr = new Int32Array(n + 1);
  for (let v = 0; v < n; v++) ptr[v + 1] = ptr[v] + adj[v].length;
  const flat = new Int32Array(ptr[n]);
  let q = 0;
  for (let v = 0; v < n; v++) for (const w of adj[v]) flat[q++] = w;
  return { n, ptr, adj: flat };
}

function expectValidPermutation(perm: Int32Array, n: number): void {
  expect(perm.length).toBe(n);
  const seen = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    expect(perm[i]).toBeGreaterThanOrEqual(0);
    expect(perm[i]).toBeLessThan(n);
    expect(seen[perm[i]]).toBe(0);
    seen[perm[i]] = 1;
  }
}

// ---------- helpers: naive reference Cuthill–McKee (same tie-breaks) ----------

function refBfsLevels(adj: number[][], root: number): number[][] {
  const level = new Map<number, number>([[root, 0]]);
  const q = [root];
  const levels: number[][] = [[root]];
  while (q.length > 0) {
    const v = q.shift()!;
    const lv = level.get(v)!;
    for (const w of adj[v]) {
      if (!level.has(w)) {
        level.set(w, lv + 1);
        if (!levels[lv + 1]) levels[lv + 1] = [];
        levels[lv + 1].push(w);
        q.push(w);
      }
    }
  }
  return levels;
}

function refPseudoPeripheral(adj: number[][], start: number): number {
  const deg = adj.map(a => a.length);
  let r = start;
  let levels = refBfsLevels(adj, r);
  for (;;) {
    const lastLevel = levels[levels.length - 1];
    let x = lastLevel[0];
    for (const c of lastLevel) {
      if (deg[c] < deg[x] || (deg[c] === deg[x] && c < x)) x = c;
    }
    if (x === r) return r;
    const levels2 = refBfsLevels(adj, x);
    if (levels2.length > levels.length) { r = x; levels = levels2; continue; }
    return x;
  }
}

function referenceRCM(adj: number[][]): number[] {
  const n = adj.length;
  const deg = adj.map(a => a.length);
  const visited = new Array<boolean>(n).fill(false);
  const order: number[] = [];
  for (let s = 0; s < n; s++) {
    if (visited[s]) continue;
    const root = refPseudoPeripheral(adj, s);
    visited[root] = true;
    const q = [root];
    while (q.length > 0) {
      const v = q.shift()!;
      order.push(v);
      const nbrs = adj[v].filter(w => !visited[w]).sort((a, b) => (deg[a] - deg[b]) || (a - b));
      for (const w of nbrs) { visited[w] = true; q.push(w); }
    }
  }
  return order.reverse();
}

// ---------- helpers: FEA systems ----------

interface FEASystem {
  csr: CSRMatrix;
  F: Float64Array;
  nDof: number;
}

/** Simply-supported plate, uniform pressure-like nodal load, BC-eliminated. */
function buildPlateSystem(n: number): FEASystem {
  const { nodes, elements } = generateRectMesh(4, 4, n, n, 'MITC4', MAT, 0.2);
  const { csr, elementMaps } = buildSparsityPattern(nodes, elements);
  assembleGlobalStiffness(nodes, elements, csr, elementMaps, { drillingPenalty: 0.02 });
  const nDof = 6 * nodes.length;
  const F = new Float64Array(nDof);
  for (const nd of nodes) F[6 * nd.id + 2] = -100;
  const bcs: BoundaryCondition[] = [];
  const eps = 1e-9;
  for (const nd of nodes) {
    const onEdge = nd.x < eps || nd.y < eps || nd.x > 4 - eps || nd.y > 4 - eps;
    if (onEdge) {
      for (const d of [0, 1, 2] as const) bcs.push({ nodeId: nd.id, dof: d, value: 0 });
      bcs.push({ nodeId: nd.id, dof: 5, value: 0 });
    }
  }
  applyBoundaryConditions(csr, F, bcs);
  return { csr, F, nDof };
}

/** Mat on a Winkler foundation: uniform k, uniform pressure ⇒ w = p/k. */
function buildMatSystem(n: number, kNormal: number): FEASystem & { nodes: Node[] } {
  const { nodes, elements } = generateRectMesh(10, 10, n, n, 'MITC4', MAT, 0.4);
  for (const el of elements) el.foundation = { kNormal };
  const { csr, elementMaps } = buildSparsityPattern(nodes, elements);
  assembleGlobalStiffness(nodes, elements, csr, elementMaps, { drillingPenalty: 0.02 });
  const nDof = 6 * nodes.length;
  // Consistent nodal load for uniform pressure p over the mesh: p·(tributary area).
  const p = -50e3;
  const a = (10 / n) * (10 / n);
  const F = new Float64Array(nDof);
  for (const el of elements) {
    for (const nid of el.nodeIds) F[6 * nid + 2] += (p * a) / 4;
  }
  // In-plane restraint (Winkler only reacts along uz): pin membrane rigid modes.
  const bcs: BoundaryCondition[] = [
    { nodeId: 0, dof: 0, value: 0 },
    { nodeId: 0, dof: 1, value: 0 },
    { nodeId: n, dof: 1, value: 0 },
  ];
  applyBoundaryConditions(csr, F, bcs);
  return { csr, F, nDof, nodes };
}

function maxRelDiff(a: Float64Array, b: Float64Array): number {
  let maxAbs = 0;
  for (let i = 0; i < a.length; i++) maxAbs = Math.max(maxAbs, Math.abs(a[i]));
  let maxDiff = 0;
  for (let i = 0; i < a.length; i++) maxDiff = Math.max(maxDiff, Math.abs(a[i] - b[i]));
  return maxAbs === 0 ? maxDiff : maxDiff / maxAbs;
}

/** Random sparse SPD matrix (diagonally dominant), full-symmetric CSR. */
function randomSpdCSR(rng: () => number, n: number): CSRMatrix {
  const dense: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const stored: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const p = Math.min(0.5, 3 / n);
  for (let i = 0; i < n; i++) {
    stored[i][i] = true;
    for (let j = i + 1; j < n; j++) {
      if (rng() < p) {
        const v = 2 * rng() - 1;
        dense[i][j] = v; dense[j][i] = v;
        stored[i][j] = true; stored[j][i] = true;
      } else if (rng() < 0.05) {
        // explicitly stored zero (mimics BC-eliminated pattern entries)
        stored[i][j] = true; stored[j][i] = true;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    let rowSum = 0;
    for (let j = 0; j < n; j++) if (j !== i) rowSum += Math.abs(dense[i][j]);
    dense[i][i] = rowSum + 1 + rng();
  }
  const indptr = new Int32Array(n + 1);
  const idx: number[] = [];
  const val: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (stored[i][j]) { idx.push(j); val.push(dense[i][j]); }
    }
    indptr[i + 1] = idx.length;
  }
  return { nrows: n, data: Float64Array.from(val), indices: Int32Array.from(idx), indptr };
}

function denseFromCSR(csr: CSRMatrix): number[][] {
  const n = csr.nrows;
  const A: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let k = csr.indptr[i]; k < csr.indptr[i + 1]; k++) A[i][csr.indices[k]] = csr.data[k];
  }
  return A;
}

/** Dense Gaussian elimination with partial pivoting (reference solver). */
function denseSolve(A0: number[][], b0: Float64Array): Float64Array {
  const n = A0.length;
  const A = A0.map(r => r.slice());
  const b = Float64Array.from(b0);
  for (let k = 0; k < n; k++) {
    let piv = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(A[i][k]) > Math.abs(A[piv][k])) piv = i;
    if (piv !== k) { [A[k], A[piv]] = [A[piv], A[k]]; const t = b[k]; b[k] = b[piv]; b[piv] = t; }
    for (let i = k + 1; i < n; i++) {
      const f = A[i][k] / A[k][k];
      if (f === 0) continue;
      for (let j = k; j < n; j++) A[i][j] -= f * A[k][j];
      b[i] -= f * b[k];
    }
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j];
    x[i] = s / A[i][i];
  }
  return x;
}

function randomPermutation(rng: () => number, n: number): Int32Array {
  const p = new Int32Array(n);
  for (let i = 0; i < n; i++) p[i] = i;
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = p[i]; p[i] = p[j]; p[j] = t;
  }
  return p;
}

function profileOf(csr: CSRMatrix, perm: Int32Array): number {
  // perm: newPos → old. Profile = Σ_r (r − minCol(r)) in the new numbering.
  const n = csr.nrows;
  const pinv = new Int32Array(n);
  for (let i = 0; i < n; i++) pinv[perm[i]] = i;
  let profile = 0;
  for (let r = 0; r < n; r++) {
    const oldR = perm[r];
    let minCol = r;
    for (let k = csr.indptr[oldR]; k < csr.indptr[oldR + 1]; k++) {
      const c = pinv[csr.indices[k]];
      if (c < minCol) minCol = c;
    }
    profile += r - minCol;
  }
  return profile;
}

// ---------- the old (replaced) RCM, kept here as the Tier-1 acceptance baseline ----------

function oldRCMPermutation(adjacency: number[][]): Int32Array {
  const n = adjacency.length;
  const degree = adjacency.map(a => a.length);
  const visited = new Uint8Array(n);
  const perm = new Int32Array(n);
  let next = 0;
  for (let start = 0; start < n; start++) {
    if (visited[start]) continue;
    const queue: number[] = [start];
    visited[start] = 1;
    while (queue.length > 0) {
      queue.sort((a, b) => degree[a] - degree[b]);
      const v = queue.shift()!;
      perm[next++] = v;
      const sortedNbrs = adjacency[v].slice().sort((a, b) => degree[a] - degree[b]);
      for (const nb of sortedNbrs) {
        if (!visited[nb]) { visited[nb] = 1; queue.push(nb); }
      }
    }
  }
  const rcm = new Int32Array(n);
  for (let i = 0; i < n; i++) rcm[i] = perm[n - 1 - i];
  return rcm;
}

function adjacencyFromCSR(csr: CSRMatrix): number[][] {
  const n = csr.nrows;
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (let r = 0; r < n; r++) {
    for (let k = csr.indptr[r]; k < csr.indptr[r + 1]; k++) {
      const c = csr.indices[k];
      if (c !== r) adj[r].push(c);
    }
  }
  return adj;
}

// =====================================================================

describe('Phase 10: orderings (Tier 1 — proper Cuthill–McKee)', () => {
  it('matches a naive reference CM implementation on 500 random graphs', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const rng = mulberry32(seed);
      const n = 2 + Math.floor(rng() * 23);
      const adj = randomAdjacency(rng, n, Math.min(0.6, 2.5 / n));
      const got = computeRCM(toFlatGraph(adj));
      const want = referenceRCM(adj);
      expect(Array.from(got), `seed ${seed}`).toEqual(want);
    }
  });

  it('produces a profile on the 32×32 plate no worse than the old implementation', () => {
    const sys = buildPlateSystem(32);
    const adj = adjacencyFromCSR(sys.csr);
    const oldPerm = oldRCMPermutation(adj);
    const newPerm = computeRCM(buildDofGraphFromCSR(sys.csr));
    expectValidPermutation(newPerm, sys.nDof);
    const oldProfile = profileOf(sys.csr, oldPerm);
    const newProfile = profileOf(sys.csr, newPerm);
    expect(newProfile).toBeLessThanOrEqual(oldProfile);
  });
});

describe('Phase 10: AMD ordering', () => {
  it('returns a valid permutation on 1000 random graphs (incl. empty/dense rows)', () => {
    for (let seed = 1; seed <= 1000; seed++) {
      const rng = mulberry32(seed + 7919);
      const n = 1 + Math.floor(rng() * 40);
      // Mix sparse and near-dense graphs; isolated vertices happen naturally.
      const prob = rng() < 0.2 ? 0.8 : Math.min(0.5, 3 / n);
      const adj = randomAdjacency(rng, n, prob);
      const perm = computeAMD(toFlatGraph(adj));
      expectValidPermutation(perm, n);
    }
  });

  it('gives no more fill than RCM on the plate mesh (nnz(L) comparison)', () => {
    const sys = buildPlateSystem(32);
    const nodeGraph = buildNodeGraphFromCSR(sys.csr);
    const amdPerm = expandNodePermToDofs(computeAMD(nodeGraph));
    const rcmPerm = expandNodePermToDofs(computeRCM(nodeGraph));
    const amdNnz = analyzeSparseLDLT(sys.csr, amdPerm).nnzL;
    const rcmNnz = analyzeSparseLDLT(sys.csr, rcmPerm).nnzL;
    expect(amdNnz).toBeLessThanOrEqual(rcmNnz);
  });
});

describe('Phase 10: sparse LDLᵀ vs dense reference (property test)', () => {
  it('matches dense Gaussian elimination on 1000 random SPD systems', () => {
    for (let seed = 1; seed <= 1000; seed++) {
      const rng = mulberry32(seed + 104729);
      const n = 5 + Math.floor(rng() * 26);
      const csr = randomSpdCSR(rng, n);
      const b = new Float64Array(n);
      for (let i = 0; i < n; i++) b[i] = 2 * rng() - 1;
      const xRef = denseSolve(denseFromCSR(csr), b);

      // three orderings: identity, random, AMD
      const identity = new Int32Array(n);
      for (let i = 0; i < n; i++) identity[i] = i;
      const perms = [identity, randomPermutation(rng, n), computeAMD(buildDofGraphFromCSR(csr))];
      for (const perm of perms) {
        const sym = analyzeSparseLDLT(csr, perm);
        const x = factorSparseLDLT(csr, sym).solve(b);
        expect(maxRelDiff(x, xRef), `seed ${seed}`).toBeLessThan(1e-9);
      }
    }
  });
});

describe('Phase 10: direct solver integration', () => {
  it('reports the original matrix DOF for a permuted skyline pivot', () => {
    const csr: CSRMatrix = {
      nrows: 3,
      indptr: Int32Array.of(0, 1, 2, 3),
      indices: Int32Array.of(0, 1, 2),
      data: Float64Array.of(4, 5, 0),
    };
    const invPerm = Int32Array.of(2, 0, 1);
    const perm = Int32Array.of(1, 2, 0);
    const skyline = convertToSkyline(csr, perm, invPerm);
    let caught: unknown;
    try {
      factorSkylineCholesky(skyline);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(SingularityError);
    expect((caught as SingularityError).diagnostic?.matrixDof).toBe(2);
    expect((caught as Error).message).not.toMatch(/permuted/i);
  });

  it('agrees with the skyline reference solver at ~1.7k DOFs (≤1e-12 rel)', () => {
    const sys = buildPlateSystem(16);
    const direct = solve(sys.csr, Float64Array.from(sys.F), sys.nDof, { solver: 'direct' });
    expect(direct.solverUsed).toBe('direct');

    // independent reference: RCM-ordered skyline LDLᵀ
    const invPerm = computeRCM(buildDofGraphFromCSR(sys.csr));
    const n = sys.nDof;
    const perm = new Int32Array(n);
    for (let i = 0; i < n; i++) perm[invPerm[i]] = i;
    const sky = convertToSkyline(sys.csr, perm, invPerm);
    const bPerm = new Float64Array(n);
    for (let i = 0; i < n; i++) bPerm[i] = sys.F[invPerm[i]];
    const xSky = unreorderSolution(solveSkyline(sky, bPerm), invPerm);

    expect(maxRelDiff(direct.displacements, xSky)).toBeLessThan(1e-12);
  });

  it('direct and PCG agree on a 64×64 Winkler mat (~25k DOFs) and match w = p/k', { timeout: 120_000 }, () => {
    const sys = buildMatSystem(64, 5e6);
    const direct = solve(sys.csr, Float64Array.from(sys.F), sys.nDof, { solver: 'direct' });
    expect(direct.solverUsed).toBe('direct');
    const pcg = solve(sys.csr, Float64Array.from(sys.F), sys.nDof, {
      solver: 'iterative', pcgTolerance: 1e-10,
    });
    expect(pcg.converged).toBe(true);
    expect(maxRelDiff(direct.displacements, pcg.displacements)).toBeLessThan(1e-6);

    // Winkler sanity: uniform p on uniform k ⇒ w = p/k at an interior node
    const wExpected = -50e3 / 5e6;
    const mid = sys.nodes[Math.floor(sys.nodes.length / 2)];
    expect(direct.displacements[6 * mid.id + 2] / wExpected).toBeCloseTo(1.0, 6);
  });

  it('factors once and solves 10 load cases matching independent skyline solves', () => {
    const sys = buildPlateSystem(8);
    const n = sys.nDof;
    const { perm } = computeFillReducingPermutation(sys.csr);
    const factor = factorSparseLDLT(sys.csr, analyzeSparseLDLT(sys.csr, perm));

    const invPerm = computeRCM(buildDofGraphFromCSR(sys.csr));
    const skyPerm = new Int32Array(n);
    for (let i = 0; i < n; i++) skyPerm[invPerm[i]] = i;

    const rng = mulberry32(42);
    for (let lc = 0; lc < 10; lc++) {
      const b = new Float64Array(n);
      for (let i = 0; i < n; i++) b[i] = 2 * rng() - 1;
      const x = factor.solve(b);

      const sky = convertToSkyline(sys.csr, skyPerm, invPerm);
      const bPerm = new Float64Array(n);
      for (let i = 0; i < n; i++) bPerm[i] = b[invPerm[i]];
      const xSky = unreorderSolution(solveSkyline(sky, bPerm), invPerm);
      expect(maxRelDiff(x, xSky)).toBeLessThan(1e-10);
    }
  });

  it('refactorNumeric reuses the symbolic analysis (K → 2K halves the solution)', () => {
    const sys = buildPlateSystem(8);
    const { perm } = computeFillReducingPermutation(sys.csr);
    const factor = factorSparseLDLT(sys.csr, analyzeSparseLDLT(sys.csr, perm));
    const x1 = factor.solve(sys.F);

    const K2: CSRMatrix = {
      nrows: sys.csr.nrows,
      data: sys.csr.data.map(v => 2 * v),
      indices: sys.csr.indices,
      indptr: sys.csr.indptr,
    };
    factor.refactorNumeric(K2);
    const x2 = factor.solve(sys.F);
    for (let i = 0; i < sys.nDof; i++) {
      expect(x2[i]).toBeCloseTo(x1[i] / 2, 12);
    }
  });

  it('names the node and DOF of a zero pivot', () => {
    const sys = buildPlateSystem(8);
    // Sever node 40's uz row/column (values only — pattern intact): a mechanism.
    const r = 6 * 40 + 2;
    const csr = sys.csr;
    for (let k = csr.indptr[r]; k < csr.indptr[r + 1]; k++) csr.data[k] = 0;
    for (let row = 0; row < csr.nrows; row++) {
      for (let k = csr.indptr[row]; k < csr.indptr[row + 1]; k++) {
        if (csr.indices[k] === r) csr.data[k] = 0;
      }
    }
    const { perm } = computeFillReducingPermutation(csr);
    expect(() => factorSparseLDLT(csr, analyzeSparseLDLT(csr, perm)))
      .toThrow(/node 40, uz/);
  });

  it('falls back to PCG with a warning when the memory budget is exceeded', () => {
    const sys = buildPlateSystem(8);
    const result = solve(sys.csr, sys.F, sys.nDof, {
      solver: 'auto', directMemoryBudgetMB: 0.001, pcgTolerance: 1e-10,
    });
    expect(result.solverUsed).toBe('iterative');
    expect(result.converged).toBe(true);
    expect(result.warnings?.some(w => w.includes('exceeds budget'))).toBe(true);
  });

  it('selectSolver: direct up to 150k DOFs by default, override still works', () => {
    expect(selectSolver(100_000)).toBe('direct');
    expect(selectSolver(200_000)).toBe('iterative');
    expect(selectSolver(200_000, { solver: 'direct' })).toBe('direct');
    expect(selectSolver(10_000, { directThresholdDof: 5_000 })).toBe('iterative');
  });
});
