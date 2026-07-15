import { Node, Element, BoundaryCondition } from '../core/types.js';
import { prepareModel } from '../core/model.js';
import { computeLocalBasis } from '../core/transform.js';
import { isSpringBC, isLineSpringBC } from './boundary.js';

/**
 * Active-set state for compression-/tension-only supports (roadmap item 05).
 * `springActive` is indexed by position in the original `bcs` array (only
 * meaningful for `type: 'spring'` entries with a non-bilateral `behavior`).
 * `foundationGaussActive` maps elementId -> per-Gauss-point active flags,
 * present only for elements whose `foundation.behavior === 'compressionOnly'`.
 * `lineSpringNodeActive` maps bcs-array position -> a flat per-(chain node,
 * direction) active array (length `3 * nodeIds.length`, indexed
 * `3*chainPos + direction`), present only for lineSprings with
 * `behavior === 'compressionOnly'` (translational k only — kRotAxis + that
 * behavior is rejected earlier, in `applyLineSprings`).
 */
export interface ActiveSet {
  springActive: boolean[];
  foundationGaussActive: Map<number, boolean[]>;
  lineSpringNodeActive: Map<number, boolean[]>;
}

export function foundationGaussPointCount(el: Element): number {
  return el.type === 'MITC4' ? 4 : 3;
}

/** True if the model has any support whose activation depends on the solution. */
export function hasUnilateralSupports(elements: Element[], bcs: BoundaryCondition[]): boolean {
  for (const el of elements) {
    if (el.foundation?.behavior === 'compressionOnly') return true;
  }
  for (const bc of bcs) {
    if (isSpringBC(bc) && bc.behavior && bc.behavior !== 'bilateral') return true;
    if (isLineSpringBC(bc) && bc.behavior === 'compressionOnly') return true;
  }
  return false;
}

/** All-active starting point for the fixed-point iteration. */
export function initialActiveSet(elements: Element[], bcs: BoundaryCondition[]): ActiveSet {
  const springActive = bcs.map(() => true);
  const foundationGaussActive = new Map<number, boolean[]>();
  for (const el of elements) {
    if (el.foundation?.behavior === 'compressionOnly') {
      foundationGaussActive.set(el.id, new Array(foundationGaussPointCount(el)).fill(true));
    }
  }
  const lineSpringNodeActive = new Map<number, boolean[]>();
  bcs.forEach((bc, i) => {
    if (isLineSpringBC(bc) && bc.behavior === 'compressionOnly') {
      lineSpringNodeActive.set(i, new Array(3 * bc.nodeIds.length).fill(true));
    }
  });
  return { springActive, foundationGaussActive, lineSpringNodeActive };
}

/**
 * Local transverse (uz) displacement at each Winkler foundation Gauss point,
 * for compressionOnly foundation elements only. Point order and shape
 * functions MUST match assembly/assembler.ts::addWinklerFoundation exactly —
 * these are the same physical evaluation points, read back after a solve.
 */
export function evaluateFoundationGaussDisplacements(
  nodes: Node[],
  elements: Element[],
  displacements: Float64Array
): Map<number, number[]> {
  const model = prepareModel(nodes, elements);
  const result = new Map<number, number[]>();

  for (const el of elements) {
    if (el.foundation?.behavior !== 'compressionOnly') continue;
    const coords = model.getElementCoords(el);
    const basis = computeLocalBasis(coords, el);

    const dLocalZ = el.nodeIds.map((nid) => {
      const ux = displacements[6 * nid + 0];
      const uy = displacements[6 * nid + 1];
      const uz = displacements[6 * nid + 2];
      return basis.e3[0] * ux + basis.e3[1] * uy + basis.e3[2] * uz;
    });

    const wLocal: number[] = [];
    if (el.type === 'MITC4') {
      const gp = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
      const xiSigns = [-1, 1, 1, -1];
      const etaSigns = [-1, -1, 1, 1];
      for (const xi of gp) {
        for (const eta of gp) {
          let w = 0;
          for (let i = 0; i < 4; i++) {
            const N = ((1 + xi * xiSigns[i]) * (1 + eta * etaSigns[i])) / 4;
            w += N * dLocalZ[i];
          }
          wLocal.push(w);
        }
      }
    } else {
      const pts: [number, number, number][] = [
        [2 / 3, 1 / 6, 1 / 6],
        [1 / 6, 2 / 3, 1 / 6],
        [1 / 6, 1 / 6, 2 / 3],
      ];
      for (const [L1, L2, L3] of pts) {
        wLocal.push(L1 * dLocalZ[0] + L2 * dLocalZ[1] + L3 * dLocalZ[2]);
      }
    }
    result.set(el.id, wLocal);
  }
  return result;
}

function deadbandOf(values: number[], deadbandFraction: number): number {
  let maxAbs = 0;
  for (const v of values) {
    const a = Math.abs(v);
    if (a > maxAbs) maxAbs = a;
  }
  return deadbandFraction * maxAbs;
}

/**
 * Only flip state when the force clearly (beyond `deadband`) indicates the
 * wrong sign for the requested behavior; otherwise keep the previous state.
 * This hysteresis prevents chatter when a support sits almost exactly at the
 * activation boundary (roadmap item 05 landmine).
 */
function decideActive(
  prevActive: boolean,
  force: number,
  deadband: number,
  activeRequiresNonNegativeForce: boolean
): boolean {
  const signed = activeRequiresNonNegativeForce ? force : -force;
  if (signed < -deadband) return false;
  if (signed > deadband) return true;
  return prevActive;
}

/**
 * Recompute the active set from the current displacement solution.
 * Force convention throughout: force = −stiffness · d (springs and
 * lineSprings — same units [N], pooled into one deadband) or
 * −kNormal · w_local (foundation, [Pa], its own deadband) — the same sign
 * rule already documented on `BoundaryCondition`'s spring variant and
 * `Element.foundation`. A lineSpring's per-(node, direction) force uses only
 * that node's own displacement (ignoring the segment's coupling term): the
 * activation criterion is fundamentally a displacement-sign check (multiplying
 * by the positive stiffness k[d] cannot change the sign), exactly as for a
 * nodal spring — coupling only affects how much stiffness an active pair
 * transmits, not whether either end individually is in compression or tension.
 *
 * `deadbandFraction` (typically `AnalysisOptions.contactTolerance`, default
 * 1e-8) scales the hysteresis deadband relative to the largest force seen
 * this iteration, separately for {springs, lineSprings} and for foundation
 * Gauss points (different physical units — force [N] vs. kNormal·w [Pa] —
 * so they must not share one absolute epsilon).
 */
export function updateActiveSet(
  nodes: Node[],
  elements: Element[],
  bcs: BoundaryCondition[],
  displacements: Float64Array,
  prev: ActiveSet,
  deadbandFraction: number
): { next: ActiveSet; changed: boolean } {
  let changed = false;
  const model = prepareModel(nodes, elements);

  // --- nodal springs + lineSpring (node, direction) pairs: pooled, same units [N] ---
  const unilateral: number[] = [];
  bcs.forEach((bc, i) => {
    if (isSpringBC(bc) && bc.behavior && bc.behavior !== 'bilateral') unilateral.push(i);
  });
  const springForces = unilateral.map((i) => {
    const bc = bcs[i] as Extract<BoundaryCondition, { type: 'spring' }>;
    return -bc.stiffness * displacements[6 * bc.nodeId + bc.dof];
  });

  const lineSpringForces: number[] = [];
  bcs.forEach((bc) => {
    if (!isLineSpringBC(bc) || bc.behavior !== 'compressionOnly') return;
    for (let n = 0; n < bc.nodeIds.length; n++) {
      for (let d = 0; d < 3; d++) {
        if (bc.k[d] === 0) continue;
        lineSpringForces.push(-bc.k[d] * displacements[6 * bc.nodeIds[n] + d]);
      }
    }
  });

  const springDeadband = deadbandOf([...springForces, ...lineSpringForces], deadbandFraction);

  const springActive = prev.springActive.slice();
  unilateral.forEach((i, k) => {
    const bc = bcs[i] as Extract<BoundaryCondition, { type: 'spring' }>;
    const activeRequiresNonNegative = bc.behavior === 'compressionOnly';
    const active = decideActive(prev.springActive[i], springForces[k], springDeadband, activeRequiresNonNegative);
    if (active !== prev.springActive[i]) changed = true;
    springActive[i] = active;
  });

  const lineSpringNodeActive = new Map<number, boolean[]>();
  bcs.forEach((bc, i) => {
    if (!isLineSpringBC(bc) || bc.behavior !== 'compressionOnly') return;
    const prevMask = prev.lineSpringNodeActive.get(i)!;
    const nextMask = prevMask.slice();
    for (let n = 0; n < bc.nodeIds.length; n++) {
      for (let d = 0; d < 3; d++) {
        if (bc.k[d] === 0) continue;
        const idx = 3 * n + d;
        const force = -bc.k[d] * displacements[6 * bc.nodeIds[n] + d];
        const active = decideActive(prevMask[idx], force, springDeadband, true);
        if (active !== prevMask[idx]) changed = true;
        nextMask[idx] = active;
      }
    }
    lineSpringNodeActive.set(i, nextMask);
  });

  // --- foundation Gauss points ---
  const wMap = evaluateFoundationGaussDisplacements(nodes, elements, displacements);
  const foundationForces: number[] = [];
  for (const [elId, ws] of wMap) {
    const el = model.getElement(elId)!;
    for (const w of ws) foundationForces.push(-el.foundation!.kNormal * w);
  }
  const foundationDeadband = deadbandOf(foundationForces, deadbandFraction);

  const foundationGaussActive = new Map<number, boolean[]>();
  for (const [elId, ws] of wMap) {
    const el = model.getElement(elId)!;
    const prevMask = prev.foundationGaussActive.get(elId)!;
    const nextMask = ws.map((w, gp) => {
      const force = -el.foundation!.kNormal * w;
      const active = decideActive(prevMask[gp], force, foundationDeadband, true);
      if (active !== prevMask[gp]) changed = true;
      return active;
    });
    foundationGaussActive.set(elId, nextMask);
  }

  return { next: { springActive, foundationGaussActive, lineSpringNodeActive }, changed };
}

/**
 * Nodes whose unilateral support is inactive at the final active set: nodes
 * of fully-lifted foundation elements (every Gauss point inactive), inactive
 * nodal springs, and lineSpring chain nodes with at least one inactive
 * direction. Partially-lifted elements are not represented at node
 * granularity here — see elementResults for sub-element detail.
 */
export function computeLiftedNodeIds(
  elements: Element[],
  bcs: BoundaryCondition[],
  activeSet: ActiveSet
): number[] {
  const lifted = new Set<number>();
  bcs.forEach((bc, i) => {
    if (isSpringBC(bc) && bc.behavior && bc.behavior !== 'bilateral' && !activeSet.springActive[i]) {
      lifted.add(bc.nodeId);
    }
    if (isLineSpringBC(bc) && bc.behavior === 'compressionOnly') {
      const mask = activeSet.lineSpringNodeActive.get(i)!;
      for (let n = 0; n < bc.nodeIds.length; n++) {
        for (let d = 0; d < 3; d++) {
          if (!mask[3 * n + d]) { lifted.add(bc.nodeIds[n]); break; }
        }
      }
    }
  });
  for (const el of elements) {
    const mask = activeSet.foundationGaussActive.get(el.id);
    if (mask && mask.every((a) => !a)) {
      for (const nid of el.nodeIds) lifted.add(nid);
    }
  }
  return Array.from(lifted).sort((a, b) => a - b);
}
