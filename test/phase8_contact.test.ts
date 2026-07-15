import { describe, it, expect } from 'vitest';
import { Node, Element, BoundaryCondition, Load } from '../core/types.js';
import { generateRectMesh } from '../core/mesh.js';
import { analyzeSingle as solve } from './helpers/analyzeSingle.js';
import { buildSparsityPattern, CSRMatrix } from '../assembly/sparsity.js';
import { applyLineSprings } from '../assembly/boundary.js';
import {
  hasUnilateralSupports, initialActiveSet, updateActiveSet,
  evaluateFoundationGaussDisplacements, computeLiftedNodeIds, foundationGaussPointCount,
} from '../assembly/contact.js';

const concrete = { E: 30e9, nu: 0.2 };

describe('Phase 8: compression-/tension-only supports (roadmap item 05)', () => {
  describe('active-set unit mechanics', () => {
    it('hasUnilateralSupports / initialActiveSet detect springs and foundations correctly', () => {
      const nodes: Node[] = [
        { id: 0, x: 0, y: 0, z: 0 }, { id: 1, x: 1, y: 0, z: 0 },
        { id: 2, x: 1, y: 1, z: 0 }, { id: 3, x: 0, y: 1, z: 0 },
      ];
      const bilateralEl: Element = { id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: concrete, thickness: 0.1 };
      const bilateralBcs: BoundaryCondition[] = [{ type: 'spring', nodeId: 0, dof: 2, stiffness: 1e6 }];
      expect(hasUnilateralSupports([bilateralEl], bilateralBcs)).toBe(false);
      expect(initialActiveSet([bilateralEl], bilateralBcs).foundationGaussActive.size).toBe(0);

      const compEl: Element = { ...bilateralEl, foundation: { kNormal: 1e6, behavior: 'compressionOnly' } };
      expect(hasUnilateralSupports([compEl], bilateralBcs)).toBe(true);
      const set = initialActiveSet([compEl], bilateralBcs);
      expect(set.foundationGaussActive.get(0)).toEqual([true, true, true, true]);
      expect(foundationGaussPointCount(compEl)).toBe(4);

      const dktEl: Element = { id: 1, type: 'DKT', nodeIds: [0, 1, 2], material: concrete, thickness: 0.1, foundation: { kNormal: 1, behavior: 'compressionOnly' } };
      expect(foundationGaussPointCount(dktEl)).toBe(3);

      const tensionBcs: BoundaryCondition[] = [{ type: 'spring', nodeId: 0, dof: 2, stiffness: 1e6, behavior: 'tensionOnly' }];
      expect(hasUnilateralSupports([bilateralEl], tensionBcs)).toBe(true);
    });

    it('evaluateFoundationGaussDisplacements recovers a uniform local field exactly (MITC4 and DKT)', () => {
      const nodes: Node[] = [
        { id: 0, x: 0, y: 0, z: 0 }, { id: 1, x: 2, y: 0, z: 0 },
        { id: 2, x: 2, y: 3, z: 0 }, { id: 3, x: 0, y: 3, z: 0 },
      ];
      const mitc4: Element = { id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: concrete, thickness: 0.1, foundation: { kNormal: 1e6, behavior: 'compressionOnly' } };
      const dkt: Element = { id: 1, type: 'DKT', nodeIds: [0, 1, 2], material: concrete, thickness: 0.1, foundation: { kNormal: 1e6, behavior: 'compressionOnly' } };

      const w0 = -0.0037;
      const d = new Float64Array(6 * 4);
      for (let n = 0; n < 4; n++) d[6 * n + 2] = w0; // uniform uz, flat element => local w = w0 everywhere

      const wMap = evaluateFoundationGaussDisplacements(nodes, [mitc4, dkt], d);
      for (const w of wMap.get(0)!) expect(w).toBeCloseTo(w0, 12);
      for (const w of wMap.get(1)!) expect(w).toBeCloseTo(w0, 12);
    });

    it('updateActiveSet applies a deadband: forces within the deadband do not flip state (no chatter)', () => {
      const nodes: Node[] = [
        { id: 0, x: 0, y: 0, z: 0 }, { id: 1, x: 1, y: 0, z: 0 },
        { id: 2, x: 1, y: 1, z: 0 }, { id: 3, x: 0, y: 1, z: 0 },
      ];
      const elements: Element[] = [{ id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: concrete, thickness: 0.1 }];
      const stiffness = 1000;
      const bcs: BoundaryCondition[] = [
        { type: 'spring', nodeId: 0, dof: 2, stiffness, behavior: 'compressionOnly' },
      ];
      const prev = initialActiveSet(elements, bcs); // active = true

      // A clearly-uplifted displacement (force well beyond any reasonable deadband) must deactivate.
      const dUp = new Float64Array(24);
      dUp[6 * 0 + 2] = 1.0; // force = -1000*1.0 = -1000 << 0
      const { next: n1, changed: c1 } = updateActiveSet(nodes, elements, bcs, dUp, prev, 1e-8);
      expect(c1).toBe(true);
      expect(n1.springActive[0]).toBe(false);

      // A tiny displacement (force within the deadband fraction of the scale) must NOT flip
      // the state back from its current (now inactive) value — hysteresis holds the prior state.
      const dTiny = new Float64Array(24);
      dTiny[6 * 0 + 2] = 1e-13; // force = -1000*1e-13 = -1e-10, negligible vs scale
      const { next: n2, changed: c2 } = updateActiveSet(nodes, elements, bcs, dTiny, n1, 1e-8);
      expect(c2).toBe(false);
      expect(n2.springActive[0]).toBe(false);
    });

    it('computeLiftedNodeIds reports inactive springs and fully-lifted foundation elements', () => {
      const nodes: Node[] = [
        { id: 0, x: 0, y: 0, z: 0 }, { id: 1, x: 1, y: 0, z: 0 },
        { id: 2, x: 1, y: 1, z: 0 }, { id: 3, x: 0, y: 1, z: 0 },
      ];
      const el: Element = { id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: concrete, thickness: 0.1, foundation: { kNormal: 1, behavior: 'compressionOnly' } };
      const bcs: BoundaryCondition[] = [{ type: 'spring', nodeId: 2, dof: 2, stiffness: 1, behavior: 'compressionOnly' }];
      const active = initialActiveSet([el], bcs);
      active.springActive[0] = false;
      active.foundationGaussActive.set(0, [false, false, false, false]);
      expect(computeLiftedNodeIds([el], bcs, active).sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);
    });
  });

  it('symmetric sanity: centric compression matches the bilateral solution exactly, contactIterations === 1', async () => {
    const nx = 4, ny = 4;
    const kNormal = 5e7;
    const p = -1e4; // compression: pushes into the soil (−e₃), matching the compressionOnly convention

    const { nodes, elements } = generateRectMesh(1, 1, nx, ny, 'MITC4', concrete, 0.05);
    for (const el of elements) el.foundation = { kNormal, behavior: 'compressionOnly' };
    const bcs: BoundaryCondition[] = [
      { nodeId: 0, dof: 0, value: 0 },
      { nodeId: 0, dof: 1, value: 0 },
      { nodeId: nx, dof: 1, value: 0 },
    ];
    const loads: Load[] = [{ type: 'pressure', elementIds: elements.map(e => e.id), value: p }];
    const result = await solve(nodes, elements, bcs, loads, { pcgTolerance: 1e-12 });

    expect(result.metadata.contactIterations).toBe(1);
    expect(result.metadata.contactConverged).toBe(true);
    expect(result.metadata.liftedNodeIds).toEqual([]);

    const wExact = p / kNormal;
    for (const n of nodes) {
      expect(result.displacements[6 * n.id + 2]).toBeCloseTo(wExact, 12);
    }
  });

  it('rigid-block eccentric uplift matches the closed-form triangular pressure block within 2%', async () => {
    // Rigid strip footing (beta*L ~ 0.6) on a compression-only Winkler bed,
    // loaded by an eccentric line load (uniform across width => 1D beam-like).
    // Kern limit for a rectangular footing is L/6; e=L/4 is well beyond it,
    // giving a closed-form partial-contact triangular pressure block:
    //   contact length c = 3*(L/2 - e), max pressure p0 = 2P/(c*B).
    const E = 2e11, t = 1.0, nu = 0.2;
    const D = (E * t ** 3) / (12 * (1 - nu * nu));
    const kNormal = 1e6;
    const L = 10, B = 1, nx = 32, ny = 2;
    const e = L / 4;
    const P = 1e7;

    const mat = { E, nu };
    const { nodes, elements } = generateRectMesh(L, B, nx, ny, 'MITC4', mat, t);
    for (const el of elements) el.foundation = { kNormal, behavior: 'compressionOnly' };

    const bcs: BoundaryCondition[] = [
      { nodeId: 0, dof: 0, value: 0 },
      { nodeId: 0, dof: 1, value: 0 },
      { nodeId: nx, dof: 1, value: 0 },
    ];

    const xLoad = L / 2 + e;
    const iLoad = Math.round((xLoad / L) * nx);
    const pLine = P / B; // force per unit width, compressive (−z)
    const loads: Load[] = [{
      type: 'line',
      nodeIds: Array.from({ length: ny + 1 }, (_, j) => j * (nx + 1) + iLoad),
      forcePerLength: [0, 0, -pLine],
    }];

    const result = await solve(nodes, elements, bcs, loads, { pcgTolerance: 1e-12, contactMaxIter: 60 });
    expect(result.metadata.contactConverged).toBe(true);

    // Contact length: linear interpolation of the uz zero-crossing along y=0
    const row = nodes.filter(n => n.y === 0).sort((a, b) => a.x - b.x);
    let xZero = 0;
    for (let i = 0; i < row.length - 1; i++) {
      const w1 = result.displacements[6 * row[i].id + 2];
      const w2 = result.displacements[6 * row[i + 1].id + 2];
      if (w1 > 0 && w2 <= 0) {
        const frac = w1 / (w1 - w2);
        xZero = row[i].x + frac * (row[i + 1].x - row[i].x);
        break;
      }
    }
    const cComputed = L - xZero;
    const cExact = 3 * (L / 2 - e);
    expect(Math.abs(cComputed / cExact - 1)).toBeLessThan(0.02);

    // Pressure resultant equilibrium: integrate kNormal*max(-w,0) over the
    // SAME 2x2 quadrature the assembler uses, and check it balances P.
    const gp = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
    const xiSigns = [-1, 1, 1, -1], etaSigns = [-1, -1, 1, 1];
    let totalReaction = 0;
    for (const el of elements) {
      const coords = el.nodeIds.map(nid => nodes[nid]);
      const dz = el.nodeIds.map(nid => result.displacements[6 * nid + 2]);
      for (const xi of gp) {
        for (const eta of gp) {
          const N = new Array<number>(4);
          let dxDxi = 0, dyDxi = 0, dxDeta = 0, dyDeta = 0;
          for (let i = 0; i < 4; i++) {
            N[i] = ((1 + xi * xiSigns[i]) * (1 + eta * etaSigns[i])) / 4;
            const dNdxi = (xiSigns[i] * (1 + eta * etaSigns[i])) / 4;
            const dNdeta = (etaSigns[i] * (1 + xi * xiSigns[i])) / 4;
            dxDxi += dNdxi * coords[i].x; dyDxi += dNdxi * coords[i].y;
            dxDeta += dNdeta * coords[i].x; dyDeta += dNdeta * coords[i].y;
          }
          const detJ = dxDxi * dyDeta - dxDeta * dyDxi;
          let w = 0;
          for (let i = 0; i < 4; i++) w += N[i] * dz[i];
          if (w < 0) totalReaction += kNormal * -w * detJ;
        }
      }
    }
    expect(Math.abs(totalReaction / P - 1)).toBeLessThan(0.02);
  });

  it('two-span beam: uplift load lifts the middle compressionOnly spring exactly, matching the middle-removed reference', async () => {
    const mat = { E: 2e10, nu: 0.2 };
    const nx = 8, ny = 1, L = 4, B = 0.5, t = 0.2;
    const { nodes, elements } = generateRectMesh(L, B, nx, ny, 'MITC4', mat, t);
    const kSpring = 1e9;
    const leftId = 0, midId = nx / 2, rightId = nx, j2 = nx + 1;

    const inPlane: BoundaryCondition[] = [
      { nodeId: 0, dof: 0, value: 0 },
      { nodeId: 0, dof: 1, value: 0 },
      { nodeId: nx, dof: 1, value: 0 },
    ];
    // Uniform-across-width upward point loads inside each span (near, not at,
    // each end support) — this pattern pulls the middle support into tension
    // in the bilateral solution (verified numerically before fixing the test).
    const loads: Load[] = [];
    for (const j of [0, 1]) {
      loads.push({ type: 'nodal', nodeId: 1 + j * j2, force: [0, 0, 1e4] });
      loads.push({ type: 'nodal', nodeId: (nx - 1) + j * j2, force: [0, 0, 1e4] });
    }

    const bcsCompressionOnly: BoundaryCondition[] = [...inPlane];
    for (const j of [0, 1]) {
      bcsCompressionOnly.push({ type: 'spring', nodeId: leftId + j * j2, dof: 2, stiffness: kSpring });
      bcsCompressionOnly.push({ type: 'spring', nodeId: midId + j * j2, dof: 2, stiffness: kSpring, behavior: 'compressionOnly' });
      bcsCompressionOnly.push({ type: 'spring', nodeId: rightId + j * j2, dof: 2, stiffness: kSpring });
    }
    const result = await solve(nodes, elements, bcsCompressionOnly, loads, { pcgTolerance: 1e-12, contactMaxIter: 60 });

    expect(result.metadata.contactConverged).toBe(true);
    expect(result.metadata.liftedNodeIds).toEqual([midId, midId + j2].sort((a, b) => a - b));

    // Reference: the middle support removed entirely (single span on 2 end springs)
    const bcsNoMiddle: BoundaryCondition[] = [...inPlane];
    for (const j of [0, 1]) {
      bcsNoMiddle.push({ type: 'spring', nodeId: leftId + j * j2, dof: 2, stiffness: kSpring });
      bcsNoMiddle.push({ type: 'spring', nodeId: rightId + j * j2, dof: 2, stiffness: kSpring });
    }
    const reference = await solve(nodes, elements, bcsNoMiddle, loads, { pcgTolerance: 1e-12 });

    let maxAbsRef = 0;
    for (const v of reference.displacements) maxAbsRef = Math.max(maxAbsRef, Math.abs(v));
    for (let i = 0; i < result.displacements.length; i++) {
      expect(Math.abs(result.displacements[i] - reference.displacements[i]) / maxAbsRef).toBeLessThan(1e-8);
    }

    // Equilibrium: sum(active spring forces) + sum(applied) = 0. The lifted
    // middle spring contributes exactly zero (excluded from K, not −k·d).
    let totalApplied = 0;
    for (const load of loads) if (load.type === 'nodal') totalApplied += load.force?.[2] ?? 0;
    let totalActiveSpringForce = 0;
    for (const j of [0, 1]) {
      totalActiveSpringForce += -kSpring * result.displacements[6 * (leftId + j * j2) + 2];
      totalActiveSpringForce += -kSpring * result.displacements[6 * (rightId + j * j2) + 2];
    }
    expect(Math.abs(totalApplied + totalActiveSpringForce)).toBeLessThan(1e-6 * Math.abs(totalApplied));
  });

  it('mechanism detection: net uplift with no bilateral restraint throws an explicit, actionable error', async () => {
    const nx = 4, ny = 4;
    const kNormal = 5e7;
    const p = 1e4; // uplift direction: the whole foundation releases everywhere -> mechanism

    const { nodes, elements } = generateRectMesh(1, 1, nx, ny, 'MITC4', concrete, 0.05);
    for (const el of elements) el.foundation = { kNormal, behavior: 'compressionOnly' };
    const bcs: BoundaryCondition[] = [
      { nodeId: 0, dof: 0, value: 0 },
      { nodeId: 0, dof: 1, value: 0 },
      { nodeId: nx, dof: 1, value: 0 },
    ];
    const loads: Load[] = [{ type: 'pressure', elementIds: elements.map(e => e.id), value: p }];

    await expect(solve(nodes, elements, bcs, loads, { pcgTolerance: 1e-12 }))
      .rejects.toThrow(/becomes a mechanism/);
  });

  it('tensionOnly spring is the mirror image of compressionOnly for the same displacement', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 }, { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 1, y: 1, z: 0 }, { id: 3, x: 0, y: 1, z: 0 },
    ];
    const elements: Element[] = [{ id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: concrete, thickness: 0.1 }];
    const bcsComp: BoundaryCondition[] = [{ type: 'spring', nodeId: 0, dof: 2, stiffness: 1000, behavior: 'compressionOnly' }];
    const bcsTens: BoundaryCondition[] = [{ type: 'spring', nodeId: 0, dof: 2, stiffness: 1000, behavior: 'tensionOnly' }];

    const d = new Float64Array(24);
    d[6 * 0 + 2] = 1.0; // uplift (uz > 0): force = -k*d < 0

    const compResult = updateActiveSet(nodes, elements, bcsComp, d, initialActiveSet(elements, bcsComp), 1e-8);
    const tensResult = updateActiveSet(nodes, elements, bcsTens, d, initialActiveSet(elements, bcsTens), 1e-8);

    expect(compResult.next.springActive[0]).toBe(false); // force < 0: compressionOnly releases
    expect(tensResult.next.springActive[0]).toBe(true);   // force < 0: tensionOnly stays engaged
  });

  describe('lineSpring compressionOnly (per-node, per-direction, translational only)', () => {
    function K(csr: CSRMatrix, row: number, col: number): number {
      for (let p = csr.indptr[row]; p < csr.indptr[row + 1]; p++) {
        if (csr.indices[p] === col) return csr.data[p];
      }
      return 0;
    }

    it('masks per (chain node, direction): inactive node drops its own diagonal AND coupling; an active neighbor keeps its own uncoupled diagonal', () => {
      // 3-node chain (row-major ids 0,1,2 on a 2x1 mesh), unit segment length.
      const { nodes, elements } = generateRectMesh(2, 1, 2, 1, 'MITC4', concrete, 0.1);
      const k = 12;
      const bc: BoundaryCondition = { type: 'lineSpring', nodeIds: [0, 1, 2], k: [0, 0, k], behavior: 'compressionOnly' };

      const mask = new Array(9).fill(true);
      mask[3 * 2 + 2] = false; // chain position 2 (node id 2), direction z: inactive

      const { csr } = buildSparsityPattern(nodes, elements);
      csr.data.fill(0);
      applyLineSprings(csr, [bc], nodes, new Map([[0, mask]]));

      const L = 1, c = (k * L) / 6;
      expect(K(csr, 6 * 0 + 2, 6 * 0 + 2)).toBeCloseTo(2 * c, 12);         // seg(0,1) only, both active
      expect(K(csr, 6 * 1 + 2, 6 * 1 + 2)).toBeCloseTo(2 * c + 2 * c, 12); // both segments' own-diagonal (node1 active regardless of node2)
      expect(K(csr, 6 * 0 + 2, 6 * 1 + 2)).toBeCloseTo(c, 12);             // seg(0,1) coupling, both active
      expect(K(csr, 6 * 2 + 2, 6 * 2 + 2)).toBe(0);                       // node2 inactive: its own diagonal dropped
      expect(K(csr, 6 * 1 + 2, 6 * 2 + 2)).toBe(0);                       // seg(1,2) coupling: node2 inactive -> dropped
      expect(K(csr, 6 * 2 + 2, 6 * 1 + 2)).toBe(0);                       // symmetric
    });

    it('updateActiveSet evaluates per-node displacement sign, pooled into the same deadband as nodal springs', () => {
      const { nodes, elements } = generateRectMesh(2, 1, 2, 1, 'MITC4', concrete, 0.1);
      const bcs: BoundaryCondition[] = [
        { type: 'lineSpring', nodeIds: [0, 1, 2], k: [0, 0, 1000], behavior: 'compressionOnly' },
      ];
      expect(hasUnilateralSupports(elements, bcs)).toBe(true);
      const initial = initialActiveSet(elements, bcs);
      expect(initial.lineSpringNodeActive.get(0)).toEqual(new Array(9).fill(true));

      const d = new Float64Array(6 * nodes.length);
      d[6 * 0 + 2] = 1.0;   // node0: uplift -> force = -1000*1 < 0 -> deactivate
      d[6 * 1 + 2] = -1.0;  // node1: settles into the soil -> force > 0 -> stays active
      d[6 * 2 + 2] = 0;     // node2: no displacement -> stays active (force = 0, not beyond deadband)

      const { next, changed } = updateActiveSet(nodes, elements, bcs, d, initial, 1e-8);
      expect(changed).toBe(true);
      const mask = next.lineSpringNodeActive.get(0)!;
      expect(mask[3 * 0 + 2]).toBe(false); // node0, z: inactive
      expect(mask[3 * 1 + 2]).toBe(true);  // node1, z: active
      expect(mask[3 * 2 + 2]).toBe(true);  // node2, z: active
      expect(mask[3 * 0 + 0]).toBe(true);  // untouched direction (k=0) never flips

      const lifted = computeLiftedNodeIds(elements, bcs, next);
      expect(lifted).toEqual([0]);
    });

    it('combining compressionOnly with a nonzero kRotAxis throws (not implemented)', () => {
      const { nodes, elements } = generateRectMesh(2, 1, 2, 1, 'MITC4', concrete, 0.1);
      const { csr } = buildSparsityPattern(nodes, elements);
      const bc: BoundaryCondition = {
        type: 'lineSpring', nodeIds: [0, 1], k: [0, 0, 100], kRotAxis: 50, behavior: 'compressionOnly',
      };
      expect(() => applyLineSprings(csr, [bc], nodes)).toThrow(/combined with kRotAxis is not supported/);
    });

    it('a compression-only "wall" line spring across a two-span beam lifts exactly, matching the middle-removed reference', async () => {
      const mat = { E: 2e10, nu: 0.2 };
      const nx = 8, ny = 1, L = 4, B = 0.5, t = 0.2;
      const { nodes, elements } = generateRectMesh(L, B, nx, ny, 'MITC4', mat, t);
      const kSpring = 1e9;
      const leftId = 0, midId = nx / 2, rightId = nx, j2 = nx + 1;
      // Consistent-segment K_ii = k*L/3 (L=B here); pick k so each of the 2 wall
      // nodes gets the SAME own-diagonal stiffness as the point-spring case.
      const kLine = (3 * kSpring) / B;

      const inPlane: BoundaryCondition[] = [
        { nodeId: 0, dof: 0, value: 0 },
        { nodeId: 0, dof: 1, value: 0 },
        { nodeId: nx, dof: 1, value: 0 },
      ];
      const endSprings: BoundaryCondition[] = [
        { type: 'spring', nodeId: leftId, dof: 2, stiffness: kSpring },
        { type: 'spring', nodeId: leftId + j2, dof: 2, stiffness: kSpring },
        { type: 'spring', nodeId: rightId, dof: 2, stiffness: kSpring },
        { type: 'spring', nodeId: rightId + j2, dof: 2, stiffness: kSpring },
      ];
      const loads: Load[] = [];
      for (const j of [0, 1]) {
        loads.push({ type: 'nodal', nodeId: 1 + j * j2, force: [0, 0, 1e4] });
        loads.push({ type: 'nodal', nodeId: (nx - 1) + j * j2, force: [0, 0, 1e4] });
      }

      const bcsWall: BoundaryCondition[] = [
        ...inPlane, ...endSprings,
        { type: 'lineSpring', nodeIds: [midId, midId + j2], k: [0, 0, kLine], behavior: 'compressionOnly' },
      ];
      const result = await solve(nodes, elements, bcsWall, loads, { pcgTolerance: 1e-12, contactMaxIter: 60 });
      expect(result.metadata.contactConverged).toBe(true);
      expect(result.metadata.liftedNodeIds).toEqual([midId, midId + j2].sort((a, b) => a - b));

      const reference = await solve(nodes, elements, [...inPlane, ...endSprings], loads, { pcgTolerance: 1e-12 });
      let maxAbsRef = 0;
      for (const v of reference.displacements) maxAbsRef = Math.max(maxAbsRef, Math.abs(v));
      for (let i = 0; i < result.displacements.length; i++) {
        expect(Math.abs(result.displacements[i] - reference.displacements[i]) / maxAbsRef).toBeLessThan(1e-8);
      }
    });
  });
});
