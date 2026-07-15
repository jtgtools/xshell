import { SolverError } from '../core/errors.js';
import { CSRMatrix } from '../assembly/sparsity.js';

/**
 * Compact undirected graph in CSR-style flat arrays: neighbors of vertex v are
 * adj[ptr[v] .. ptr[v+1]-1]. No self-loops; adjacency must be symmetric.
 */
export interface FlatGraph {
  n: number;
  ptr: Int32Array;
  adj: Int32Array;
}

/**
 * DOF-level graph from a CSR stiffness pattern (off-diagonal entries only).
 * The pattern is structurally symmetric by construction (FE assembly; BC
 * elimination zeroes values but keeps the pattern).
 */
export function buildDofGraphFromCSR(csr: CSRMatrix): FlatGraph {
  const n = csr.nrows;
  const ptr = new Int32Array(n + 1);
  for (let r = 0; r < n; r++) {
    let cnt = 0;
    for (let p = csr.indptr[r]; p < csr.indptr[r + 1]; p++) {
      if (csr.indices[p] !== r) cnt++;
    }
    ptr[r + 1] = cnt;
  }
  for (let r = 0; r < n; r++) ptr[r + 1] += ptr[r];
  const adj = new Int32Array(ptr[n]);
  for (let r = 0; r < n; r++) {
    let q = ptr[r];
    for (let p = csr.indptr[r]; p < csr.indptr[r + 1]; p++) {
      const c = csr.indices[p];
      if (c !== r) adj[q++] = c;
    }
  }
  return { n, ptr, adj };
}

/**
 * Node-level graph from a DOF-level CSR pattern (6 DOFs per node, ids dense).
 * Ordering the node graph instead of the DOF graph is ~36× cheaper and gives
 * the same fill: the 6 DOFs of a node are indistinguishable in the pattern.
 */
export function buildNodeGraphFromCSR(csr: CSRMatrix): FlatGraph {
  const nDof = csr.nrows;
  if (nDof % 6 !== 0) {
    throw new SolverError(`buildNodeGraphFromCSR: nrows ${nDof} is not a multiple of 6`);
  }
  const n = nDof / 6;
  const stamp = new Int32Array(n).fill(-1);
  const ptr = new Int32Array(n + 1);
  for (let u = 0; u < n; u++) {
    let cnt = 0;
    for (let r = 6 * u; r < 6 * u + 6; r++) {
      for (let p = csr.indptr[r]; p < csr.indptr[r + 1]; p++) {
        const v = (csr.indices[p] / 6) | 0;
        if (v !== u && stamp[v] !== u) { stamp[v] = u; cnt++; }
      }
    }
    ptr[u + 1] = cnt;
  }
  for (let u = 0; u < n; u++) ptr[u + 1] += ptr[u];
  const adj = new Int32Array(ptr[n]);
  stamp.fill(-1);
  for (let u = 0; u < n; u++) {
    let q = ptr[u];
    for (let r = 6 * u; r < 6 * u + 6; r++) {
      for (let p = csr.indptr[r]; p < csr.indptr[r + 1]; p++) {
        const v = (csr.indices[p] / 6) | 0;
        if (v !== u && stamp[v] !== u) { stamp[v] = u; adj[q++] = v; }
      }
    }
  }
  return { n, ptr, adj };
}

/**
 * Expand a node-level permutation (new node position → old node id) to the
 * DOF-level permutation, keeping each node's 6 DOFs consecutive and in order.
 */
export function expandNodePermToDofs(nodePerm: Int32Array): Int32Array {
  const perm = new Int32Array(6 * nodePerm.length);
  for (let i = 0; i < nodePerm.length; i++) {
    for (let d = 0; d < 6; d++) perm[6 * i + d] = 6 * nodePerm[i] + d;
  }
  return perm;
}

interface BFSLevels {
  count: number;      // vertices reached (component size)
  ecc: number;        // eccentricity of the root (max level)
  lastStart: number;  // queue index where the deepest level begins
}

/**
 * BFS from root recording levels. `level` must be -1 for all untouched
 * vertices; the caller resets the entries of queue[0..count-1] afterwards.
 */
function bfsLevels(g: FlatGraph, root: number, queue: Int32Array, level: Int32Array): BFSLevels {
  const { ptr, adj } = g;
  let head = 0, tail = 0;
  queue[tail++] = root;
  level[root] = 0;
  let ecc = 0, lastStart = 0;
  while (head < tail) {
    const v = queue[head++];
    const lv = level[v];
    if (lv > ecc) { ecc = lv; lastStart = head - 1; }
    for (let p = ptr[v]; p < ptr[v + 1]; p++) {
      const w = adj[p];
      if (level[w] < 0) { level[w] = lv + 1; queue[tail++] = w; }
    }
  }
  return { count: tail, ecc, lastStart };
}

/**
 * George–Liu pseudo-peripheral vertex: repeat BFS from a min-degree vertex of
 * the deepest level while the eccentricity strictly increases. Ties break by
 * lower vertex id (deterministic).
 */
function pseudoPeripheralRoot(
  g: FlatGraph, start: number, degree: Int32Array,
  queue: Int32Array, level: Int32Array
): number {
  let r = start;
  let res = bfsLevels(g, r, queue, level);
  for (;;) {
    let x = queue[res.lastStart];
    for (let i = res.lastStart + 1; i < res.count; i++) {
      const c = queue[i];
      if (degree[c] < degree[x] || (degree[c] === degree[x] && c < x)) x = c;
    }
    for (let i = 0; i < res.count; i++) level[queue[i]] = -1;
    if (x === r) return r;
    const res2 = bfsLevels(g, x, queue, level);
    if (res2.ecc > res.ecc) { r = x; res = res2; continue; }
    for (let i = 0; i < res2.count; i++) level[queue[i]] = -1;
    return x;
  }
}

/**
 * Reverse Cuthill–McKee: proper CM (FIFO queue; unvisited neighbors appended
 * sorted by degree, ties by id; pseudo-peripheral start per component),
 * reversed at the end. Returns perm with perm[newPosition] = oldVertex.
 */
export function computeRCM(g: FlatGraph): Int32Array {
  const { n, ptr, adj } = g;
  const degree = new Int32Array(n);
  for (let v = 0; v < n; v++) degree[v] = ptr[v + 1] - ptr[v];
  const visited = new Uint8Array(n);
  const perm = new Int32Array(n);
  const queue = new Int32Array(n);
  const level = new Int32Array(n).fill(-1);
  const nbrs: number[] = [];
  let next = 0;
  for (let s = 0; s < n; s++) {
    if (visited[s]) continue;
    const root = pseudoPeripheralRoot(g, s, degree, queue, level);
    let head = 0, tail = 0;
    visited[root] = 1;
    queue[tail++] = root;
    while (head < tail) {
      const v = queue[head++];
      perm[next++] = v;
      nbrs.length = 0;
      for (let p = ptr[v]; p < ptr[v + 1]; p++) {
        const w = adj[p];
        if (!visited[w]) { visited[w] = 1; nbrs.push(w); }
      }
      nbrs.sort((a, b) => (degree[a] - degree[b]) || (a - b));
      for (let i = 0; i < nbrs.length; i++) queue[tail++] = nbrs[i];
    }
  }
  perm.reverse();
  return perm;
}
