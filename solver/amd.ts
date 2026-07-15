import { SolverError } from '../core/errors.js';
import { FlatGraph } from './ordering.js';

/**
 * Approximate Minimum Degree ordering (Amestoy, Davis & Duff 1996) on a
 * symmetric graph, using the quotient-graph model: eliminated vertices become
 * "elements", adjacency lists hold elements first then variables, absorbed
 * lists free their space, and the external degree of a variable is
 * approximated by  d(i) ≈ |A_i \ i| + |L_k \ i| + Σ_e |L_e \ L_k|  which is
 * cheap to maintain and never underestimates the true degree.
 *
 * Any valid permutation gives bit-correct LDLᵀ results — AMD quality only
 * affects fill-in, which the benchmark gate compares against RCM.
 *
 * Returns perm with perm[newPosition] = oldVertex (elimination order,
 * postordered along the assembly tree so children precede parents).
 */
export function computeAMD(g: FlatGraph): Int32Array {
  const n = g.n;
  if (n === 0) return new Int32Array(0);
  if (n === 1) return Int32Array.of(0);

  const cnz = g.ptr[n];
  // Quotient-graph workspace with elbow room; garbage-collected when full.
  let nzmax = cnz + Math.floor(cnz / 5) + 2 * n;
  const Ci = new Int32Array(nzmax);
  Ci.set(g.adj.subarray(0, cnz));

  // FLIP encodes "dead, absorbed into x" pointers: flip(x) = -x-2 (flip(-1) = -1).
  const flip = (x: number) => -x - 2;

  // Per-vertex state (index n is the sentinel element that absorbs dense rows):
  const Cp = new Int32Array(n + 1);     // start of list in Ci; flip(parent) when dead
  const len = new Int32Array(n + 1);    // list length (elements then variables)
  const nv = new Int32Array(n + 1);     // supervariable size; 0 = absorbed/nonprincipal
  const elen = new Int32Array(n + 1);   // #elements in list; -1 dead var, -2 element/empty
  const degree = new Int32Array(n + 1); // (approximate) external degree
  const w = new Int32Array(n + 1);      // work/mark array
  const head = new Int32Array(n + 1);   // degree-list heads
  const next = new Int32Array(n + 1);   // degree-list / hash-bucket forward links
  const last = new Int32Array(n + 1);   // degree-list back links; reused to store hash
  const hhead = new Int32Array(n + 1);  // hash-bucket heads

  for (let i = 0; i < n; i++) {
    Cp[i] = g.ptr[i];
    len[i] = g.ptr[i + 1] - g.ptr[i];
  }
  head.fill(-1); next.fill(-1); last.fill(-1); hhead.fill(-1);
  for (let i = 0; i <= n; i++) {
    nv[i] = 1; w[i] = 1; elen[i] = 0; degree[i] = len[i];
  }

  let mark = wclear(0, 0, w, n);
  let mindeg = 0;
  let lemax = 0;
  let nel = 0;         // number of vertices eliminated
  let cnzUsed = cnz;   // high-water mark of used space in Ci

  // Sentinel element n: dead root of the assembly tree.
  elen[n] = -2; Cp[n] = -1; w[n] = 0;

  // Rows denser than this are deferred to the end (absorbed into element n) —
  // they would otherwise poison the degree lists and slow everything down.
  const dense = Math.min(n - 2, Math.max(16, Math.floor(10 * Math.sqrt(n))));

  for (let i = 0; i < n; i++) {
    const d = degree[i];
    if (d === 0) {                       // empty row: eliminate immediately
      elen[i] = -2; nel++; Cp[i] = -1; w[i] = 0;
    } else if (d > dense) {              // dense row: absorb into sentinel
      nv[i] = 0; elen[i] = -1; nel++;
      Cp[i] = flip(n); nv[n]++;
    } else {
      if (head[d] !== -1) last[head[d]] = i;
      next[i] = head[d]; head[d] = i;
    }
  }

  while (nel < n) {
    // --- select pivot: minimum-degree supervariable ---
    let k = -1;
    let deg = mindeg;
    for (; deg < n; deg++) {
      k = head[deg];
      if (k !== -1) break;
    }
    if (k === -1) throw new SolverError('AMD internal error: empty degree lists before completion');
    mindeg = deg;
    if (next[k] !== -1) last[next[k]] = -1;
    head[deg] = next[k];

    const elenk = elen[k];
    let nvk = nv[k];
    nel += nvk;

    // --- garbage collection if the new element may not fit ---
    if (elenk > 0 && cnzUsed + mindeg >= nzmax) {
      for (let j = 0; j < n; j++) {
        const p = Cp[j];
        if (p >= 0) {           // live variable or element: stash first entry
          Cp[j] = Ci[p];
          Ci[p] = flip(j);
        }
      }
      let q = 0;
      for (let p = 0; p < cnzUsed; ) {
        const j = flip(Ci[p++]);
        if (j >= 0) {           // found object j: compact its list
          Ci[q] = Cp[j];
          Cp[j] = q++;
          for (let k3 = 0; k3 < len[j] - 1; k3++) Ci[q++] = Ci[p++];
        }
      }
      cnzUsed = q;
    }

    // --- construct new element Lk = (A_k ∪ ⋃_{e∈E_k} L_e) \ {k} ---
    let dk = 0;
    nv[k] = -nvk;               // flag k as being in Lk
    let p = Cp[k];
    const pk1 = (elenk === 0) ? p : cnzUsed;  // in place if no elements to merge
    let pk2 = pk1;
    for (let k1 = 1; k1 <= elenk + 1; k1++) {
      let e: number, pj: number, ln: number;
      if (k1 > elenk) {
        e = k; pj = p; ln = len[k] - elenk;      // k's own variable list
      } else {
        e = Ci[p++]; pj = Cp[e]; ln = len[e];    // variables of element e
      }
      for (let k2 = 1; k2 <= ln; k2++) {
        const i = Ci[pj++];
        const nvi = nv[i];
        if (nvi <= 0) continue;  // dead or already in Lk
        dk += nvi;
        nv[i] = -nvi;            // flag i as in Lk
        Ci[pk2++] = i;
        // remove i from its degree list
        if (next[i] !== -1) last[next[i]] = last[i];
        if (last[i] !== -1) next[last[i]] = next[i];
        else head[degree[i]] = next[i];
      }
      if (e !== k) {
        Cp[e] = flip(k);         // absorb element e into k
        w[e] = 0;
      }
    }
    if (elenk !== 0) cnzUsed = pk2;
    degree[k] = dk;
    Cp[k] = pk1;
    len[k] = pk2 - pk1;
    elen[k] = -2;                // k is now an element

    // --- find |L_e \ L_k| for all elements e adjacent to Lk ---
    mark = wclear(mark, lemax, w, n);
    for (let pk = pk1; pk < pk2; pk++) {
      const i = Ci[pk];
      const eln = elen[i];
      if (eln <= 0) continue;
      const nvi = -nv[i];        // nv[i] was negated above
      const wnvi = mark - nvi;
      for (let p2 = Cp[i]; p2 <= Cp[i] + eln - 1; p2++) {
        const e = Ci[p2];
        if (w[e] >= mark) {
          w[e] -= nvi;           // e seen before: subtract nvi from |L_e \ L_k|
        } else if (w[e] !== 0) { // e unabsorbed, first time seen
          w[e] = degree[e] + wnvi;
        }
      }
    }

    // --- approximate degree of each i in Lk; absorption; hashing ---
    for (let pk = pk1; pk < pk2; pk++) {
      const i = Ci[pk];
      const p1 = Cp[i];
      const p2 = p1 + elen[i] - 1;
      let pn = p1;
      let h = 0, d = 0;
      for (let p3 = p1; p3 <= p2; p3++) {   // scan i's element list
        const e = Ci[p3];
        if (w[e] === 0) continue;           // e absorbed
        const dext = w[e] - mark;           // |L_e \ L_k|
        if (dext > 0) {
          d += dext;
          Ci[pn++] = e;
          h += e;
        } else {
          Cp[e] = flip(k);                  // aggressive absorption: L_e ⊆ L_k
          w[e] = 0;
        }
      }
      elen[i] = pn - p1 + 1;                // +1 for element k, prepended below
      const p3 = pn;
      const p4 = p1 + len[i];
      for (let p5 = p2 + 1; p5 < p4; p5++) { // scan i's variable list
        const j = Ci[p5];
        const nvj = nv[j];
        if (nvj <= 0) continue;             // dead or in Lk
        d += nvj;
        Ci[pn++] = j;
        h += j;
      }
      if (d === 0) {                        // mass elimination: adj(i) ⊆ Lk ∪ {k}
        Cp[i] = flip(k);
        const nvi = -nv[i];
        dk -= nvi;
        nvk += nvi;
        nel += nvi;
        nv[i] = 0;
        elen[i] = -1;
      } else {
        degree[i] = Math.min(degree[i], d);
        Ci[pn] = Ci[p3];                    // move first variable to the end
        Ci[p3] = Ci[p1];                    // move first element after elements
        Ci[p1] = k;                         // element k is first in i's list
        len[i] = pn - p1 + 1;
        h = h % n;
        next[i] = hhead[h];                 // put i in hash bucket h
        hhead[h] = i;
        last[i] = h;                        // remember the hash of i
      }
    }
    degree[k] = dk;
    lemax = Math.max(lemax, dk);
    mark = wclear(mark + lemax, lemax, w, n);

    // --- supervariable detection: merge variables with identical lists ---
    for (let pk = pk1; pk < pk2; pk++) {
      let i = Ci[pk];
      if (nv[i] >= 0) continue;             // only live (still-flagged) variables
      const h = last[i];
      i = hhead[h];
      hhead[h] = -1;                        // empty the bucket
      for (; i !== -1 && next[i] !== -1; i = next[i], mark++) {
        const ln = len[i];
        const eln = elen[i];
        for (let p2 = Cp[i] + 1; p2 <= Cp[i] + ln - 1; p2++) w[Ci[p2]] = mark;
        let jlast = i;
        let j = next[i];
        while (j !== -1) {
          let ok = (len[j] === ln) && (elen[j] === eln);
          for (let p2 = Cp[j] + 1; ok && p2 <= Cp[j] + ln - 1; p2++) {
            if (w[Ci[p2]] !== mark) ok = false;
          }
          if (ok) {                         // j is identical to i: merge
            Cp[j] = flip(i);
            nv[i] += nv[j];                 // both negative here
            nv[j] = 0;
            elen[j] = -1;
            j = next[j];
            next[jlast] = j;
          } else {
            jlast = j;
            j = next[j];
          }
        }
      }
    }

    // --- finalize: restore flags, re-insert survivors into degree lists ---
    let pDst = pk1;
    for (let pk = pk1; pk < pk2; pk++) {
      const i = Ci[pk];
      const nvi = -nv[i];
      if (nvi <= 0) continue;               // absorbed/merged this round
      nv[i] = nvi;
      let d = degree[i] + dk - nvi;         // external degree of i
      d = Math.min(d, n - nel - nvi);
      if (head[d] !== -1) last[head[d]] = i;
      next[i] = head[d];
      last[i] = -1;
      head[d] = i;
      mindeg = Math.min(mindeg, d);
      degree[i] = d;
      Ci[pDst++] = i;                       // compact Lk
    }
    nv[k] = nvk;
    len[k] = pDst - pk1;
    if (len[k] === 0) {                     // element with no variables: tree root
      Cp[k] = -1;
      w[k] = 0;
    }
    if (elenk !== 0) cnzUsed = pDst;
  }

  // --- postorder the assembly tree ---
  for (let i = 0; i < n; i++) Cp[i] = flip(Cp[i]);  // Cp = parent (flip(-1) = -1)
  for (let j = 0; j <= n; j++) head[j] = -1;
  for (let j = n; j >= 0; j--) {            // absorbed variables first (children)
    if (nv[j] > 0) continue;
    next[j] = head[Cp[j]];
    head[Cp[j]] = j;
  }
  for (let e = n; e >= 0; e--) {            // then elements
    if (nv[e] <= 0) continue;
    if (Cp[e] !== -1) {
      next[e] = head[Cp[e]];
      head[Cp[e]] = e;
    }
  }
  const post = new Int32Array(n + 1);
  const stack = w;                          // reuse as DFS stack
  let nPost = 0;
  for (let i = 0; i <= n; i++) {
    if (Cp[i] !== -1) continue;             // roots only
    let top = 0;
    stack[0] = i;
    while (top >= 0) {
      const pNode = stack[top];
      const child = head[pNode];
      if (child === -1) {
        top--;
        post[nPost++] = pNode;
      } else {
        head[pNode] = next[child];
        stack[++top] = child;
      }
    }
  }

  // Drop the sentinel n; what remains is the permutation.
  const perm = new Int32Array(n);
  let q = 0;
  for (let i = 0; i < nPost; i++) {
    if (post[i] !== n) perm[q++] = post[i];
  }
  if (q !== n) throw new SolverError(`AMD internal error: postorder produced ${q} of ${n} vertices`);
  return perm;
}

/**
 * Clear the work array when the mark could collide with stored values.
 * Postcondition: w[0..n-1] < mark, and every value stored relative to mark
 * within one pivot step (≤ mark + n) fits in an Int32 without wrapping —
 * unlike C, a JS number never wraps negative, but the Int32Array stores do.
 */
function wclear(mark: number, lemax: number, w: Int32Array, n: number): number {
  if (mark < 2 || mark + lemax < 0 || mark > 2147483647 - 2 * (n + 1)) {
    for (let k = 0; k < n; k++) {
      if (w[k] !== 0) w[k] = 1;
    }
    mark = 2;
  }
  return mark;
}
