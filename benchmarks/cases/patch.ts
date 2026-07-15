import { Node, Element, BoundaryCondition } from '../../core/types.js';
import { analyzeSingle as solve } from '../utils/analyzeSingle.js';
import { BenchmarkResult, BenchmarkMetric } from '../utils/report.js';

const E = 2e11;
const nu = 0.3;
const G = E / (2 * (1 + nu));
const thickness = 0.1;
const mat = { E, nu };

// --- Reference displacement fields ---

function sigmaXRef(n: { x: number; y: number }): number[] {
  const ex = 1e6 / E;
  const ey = -nu * ex;
  return [ex * n.x, ey * n.y, 0, 0, 0, 0];
}

function sigmaYRef(n: { x: number; y: number }): number[] {
  const ey = 1e6 / E;
  const ex = -nu * ey;
  return [ex * n.x, ey * n.y, 0, 0, 0, 0];
}

function tauXYRef(n: { x: number; y: number }): number[] {
  const gxy = 1e6 / G;
  return [gxy * n.y / 2, gxy * n.x / 2, 0, 0, 0, 0];
}

// Right-hand-rule Kirchhoff fields: ry = -∂w/∂x, rx = +∂w/∂y.
// Element curvatures: κ_x = ∂ry/∂x, κ_y = -∂rx/∂y, κ_xy = ∂ry/∂y - ∂rx/∂x.
// w is concave DOWN for positive M (tension on the +z face).

function bendingMxRef(n: { x: number; y: number }): number[] {
  const D = E * thickness ** 3 / (12 * (1 - nu ** 2));
  const kx = 1 / (D * (1 - nu ** 2));
  const ky = -nu * kx;
  const w = -0.5 * (kx * n.x ** 2 + ky * n.y ** 2);
  const rx = -ky * n.y;
  const ry = kx * n.x;
  return [0, 0, w, rx, ry, 0];
}

function bendingMyRef(n: { x: number; y: number }): number[] {
  const D = E * thickness ** 3 / (12 * (1 - nu ** 2));
  const ky = 1 / (D * (1 - nu ** 2));
  const kx = -nu * ky;
  const w = -0.5 * (kx * n.x ** 2 + ky * n.y ** 2);
  const rx = -ky * n.y;
  const ry = kx * n.x;
  return [0, 0, w, rx, ry, 0];
}

function bendingMxyRef(n: { x: number; y: number }): number[] {
  const D = E * thickness ** 3 / (12 * (1 - nu ** 2));
  const kxy = 1 / (D * (1 - nu));
  const w = -kxy * n.x * n.y;
  const rx = -kxy * n.x;
  const ry = kxy * n.y;
  return [0, 0, w, rx, ry, 0];
}

// --- Reference stress expectations ---

interface StressExpectation {
  Nx: number; Ny: number; Nxy: number;
  Mx: number; My: number; Mxy: number;
  Qx: number; Qy: number;
}

const membraneXStress: StressExpectation = { Nx: 1e5, Ny: 0, Nxy: 0, Mx: 0, My: 0, Mxy: 0, Qx: 0, Qy: 0 };
const membraneYStress: StressExpectation = { Nx: 0, Ny: 1e5, Nxy: 0, Mx: 0, My: 0, Mxy: 0, Qx: 0, Qy: 0 };
const membraneXYStress: StressExpectation = { Nx: 0, Ny: 0, Nxy: 1e5, Mx: 0, My: 0, Mxy: 0, Qx: 0, Qy: 0 };
const bendingXStress: StressExpectation = { Nx: 0, Ny: 0, Nxy: 0, Mx: 1, My: 0, Mxy: 0, Qx: 0, Qy: 0 };
const bendingYStress: StressExpectation = { Nx: 0, Ny: 0, Nxy: 0, Mx: 0, My: 1, Mxy: 0, Qx: 0, Qy: 0 };
const bendingXYStress: StressExpectation = { Nx: 0, Ny: 0, Nxy: 0, Mx: 0, My: 0, Mxy: 1, Qx: 0, Qy: 0 };

// --- Test configurations ---

// Frame-invariant expectation for elements whose local axes are rotated
// relative to global (distorted quads): principal membrane forces and
// principal moments, sorted descending, plus |Q| ≈ 0.
interface PrincipalExpectation {
  N1: number; N2: number;
  M1: number; M2: number;
}

interface SubTestDef {
  name: string;
  elementType: 'MITC4' | 'DKT';
  nodes: Node[];
  refDisps: (n: { x: number; y: number }) => number[];
  expectedStress: StressExpectation;
  // When present, compare principal values instead of raw components
  expectedPrincipal?: PrincipalExpectation;
}

function irregularQuad(): Node[] {
  return [
    { id: 0, x: 0, y: 0, z: 0 },
    { id: 1, x: 1, y: 0.1, z: 0 },
    { id: 2, x: 0.9, y: 1, z: 0 },
    { id: 3, x: 0, y: 0.9, z: 0 },
  ];
}

function regularQuad(): Node[] {
  return [
    { id: 0, x: 0, y: 0, z: 0 },
    { id: 1, x: 1, y: 0, z: 0 },
    { id: 2, x: 1, y: 1, z: 0 },
    { id: 3, x: 0, y: 1, z: 0 },
  ];
}

// Right triangle with local basis aligned to global axes
function rightTriangle(): Node[] {
  return [
    { id: 0, x: 0, y: 0, z: 0 },
    { id: 1, x: 1, y: 0, z: 0 },
    { id: 2, x: 0, y: 1, z: 0 },
  ];
}

function buildElements(nodes: Node[], elType: 'MITC4' | 'DKT'): Element[] {
  if (elType === 'MITC4') {
    return [{ id: 0, type: 'MITC4', nodeIds: [0, 1, 2, 3], material: { ...mat }, thickness }];
  }
  if (nodes.length === 3) {
    return [{ id: 0, type: 'DKT', nodeIds: [0, 1, 2], material: { ...mat }, thickness }];
  }
  return [
    { id: 0, type: 'DKT', nodeIds: [0, 1, 2], material: { ...mat }, thickness },
    { id: 1, type: 'DKT', nodeIds: [0, 2, 3], material: { ...mat }, thickness },
  ];
}

function buildAllBCs(nodes: Node[], refDisp: number[]): BoundaryCondition[] {
  const bcs: BoundaryCondition[] = [];
  for (const node of nodes) {
    const idx = 6 * node.id;
    for (let d = 0; d < 6; d++) {
      bcs.push({ nodeId: node.id, dof: d as 0 | 1 | 2 | 3 | 4 | 5, value: refDisp[idx + d] });
    }
  }
  return bcs;
}

function checkStresses(
  elementResults: { gaussPoints: { Nx: number; Ny: number; Nxy: number; Mx: number; My: number; Mxy: number; Qx: number; Qy: number }[] }[],
  expected: StressExpectation,
): { maxRel: number; maxAbs: number } {
  let maxRel = 0;
  let maxAbs = 0;
  for (const el of elementResults) {
    for (const gp of el.gaussPoints) {
      const checks: [number, number][] = [
        [gp.Nx, expected.Nx],
        [gp.Ny, expected.Ny],
        [gp.Nxy, expected.Nxy],
        [gp.Mx, expected.Mx],
        [gp.My, expected.My],
        [gp.Mxy, expected.Mxy],
        [gp.Qx, expected.Qx],
        [gp.Qy, expected.Qy],
      ];
      for (const [val, ref] of checks) {
        const absErr = Math.abs(val - ref);
        if (absErr > maxAbs) maxAbs = absErr;
        const denom = Math.abs(ref) || 1;
        const relErr = absErr / denom;
        if (relErr > maxRel) maxRel = relErr;
      }
    }
  }
  return { maxRel, maxAbs };
}

function principal2(xx: number, yy: number, xy: number): [number, number] {
  const avg = (xx + yy) / 2;
  const r = Math.sqrt(((xx - yy) / 2) ** 2 + xy ** 2);
  return [avg + r, avg - r];
}

function checkPrincipal(
  elementResults: { gaussPoints: { Nx: number; Ny: number; Nxy: number; Mx: number; My: number; Mxy: number; Qx: number; Qy: number }[] }[],
  expected: PrincipalExpectation,
): { maxRel: number; maxAbs: number } {
  let maxRel = 0;
  let maxAbs = 0;
  for (const el of elementResults) {
    for (const gp of el.gaussPoints) {
      const [n1, n2] = principal2(gp.Nx, gp.Ny, gp.Nxy);
      const [m1, m2] = principal2(gp.Mx, gp.My, gp.Mxy);
      const qMag = Math.hypot(gp.Qx, gp.Qy);
      const checks: [number, number][] = [
        [n1, expected.N1], [n2, expected.N2],
        [m1, expected.M1], [m2, expected.M2],
        [qMag, 0],
      ];
      for (const [val, ref] of checks) {
        const absErr = Math.abs(val - ref);
        if (absErr > maxAbs) maxAbs = absErr;
        const relErr = absErr / (Math.abs(ref) || 1);
        if (relErr > maxRel) maxRel = relErr;
      }
    }
  }
  return { maxRel, maxAbs };
}

async function runSingleTest(def: SubTestDef): Promise<BenchmarkResult> {
  const errors: string[] = [];
  const metrics: BenchmarkMetric[] = [];

  try {
    const elements = buildElements(def.nodes, def.elementType);
    const refDisp = def.nodes.flatMap(n => def.refDisps(n));
    const bcs = buildAllBCs(def.nodes, refDisp);

    const result = await solve(def.nodes, elements, bcs, []);

    const { maxRel, maxAbs } = def.expectedPrincipal
      ? checkPrincipal(result.elementResults!, def.expectedPrincipal)
      : checkStresses(result.elementResults!, def.expectedStress);

    metrics.push({ key: 'max_rel_error', value: maxRel, reference: 1e-10, ratio: maxRel / 1e-10 });
    metrics.push({ key: 'max_abs_error', value: maxAbs, reference: 1e-12, ratio: maxAbs / 1e-12 });

    const passed = maxRel < 1e-10 || maxAbs < 1e-12;
    if (!passed) {
      errors.push(`maxRel=${maxRel.toExponential(4)}, maxAbs=${maxAbs.toExponential(4)}`);
    }

    return { name: def.name, elementType: def.elementType, meshSize: '1 element', passed, metrics, errors };
  } catch (e: any) {
    return { name: def.name, elementType: def.elementType, meshSize: '1 element', passed: false, metrics, errors: [e?.message ?? String(e)] };
  }
}

export async function runPatchTests(): Promise<BenchmarkResult[]> {
  const regQ = regularQuad();
  const irrQ = irregularQuad();
  const tri = rightTriangle();
  const results: BenchmarkResult[] = [];

  const regularTests: SubTestDef[] = [
    { name: 'σ_x membrane (MITC4)', elementType: 'MITC4', nodes: regQ, refDisps: sigmaXRef, expectedStress: membraneXStress },
    { name: 'σ_y membrane (MITC4)', elementType: 'MITC4', nodes: regQ, refDisps: sigmaYRef, expectedStress: membraneYStress },
    { name: 'τ_xy membrane (MITC4)', elementType: 'MITC4', nodes: regQ, refDisps: tauXYRef, expectedStress: membraneXYStress },
    { name: 'M_x bending (MITC4)', elementType: 'MITC4', nodes: regQ, refDisps: bendingMxRef, expectedStress: bendingXStress },
    { name: 'M_y bending (MITC4)', elementType: 'MITC4', nodes: regQ, refDisps: bendingMyRef, expectedStress: bendingYStress },
    { name: 'M_xy bending (MITC4)', elementType: 'MITC4', nodes: regQ, refDisps: bendingMxyRef, expectedStress: bendingXYStress },
    { name: 'σ_x membrane (DKT)', elementType: 'DKT', nodes: tri, refDisps: sigmaXRef, expectedStress: membraneXStress },
    { name: 'σ_y membrane (DKT)', elementType: 'DKT', nodes: tri, refDisps: sigmaYRef, expectedStress: membraneYStress },
    { name: 'τ_xy membrane (DKT)', elementType: 'DKT', nodes: tri, refDisps: tauXYRef, expectedStress: membraneXYStress },
    // DKT constant-curvature bending patches: for a consistent Kirchhoff field
    // the discrete Kirchhoff edge corrections vanish identically, so constant
    // moments must be reproduced to machine precision.
    { name: 'M_x bending (DKT)', elementType: 'DKT', nodes: tri, refDisps: bendingMxRef, expectedStress: bendingXStress },
    { name: 'M_y bending (DKT)', elementType: 'DKT', nodes: tri, refDisps: bendingMyRef, expectedStress: bendingYStress },
    { name: 'M_xy bending (DKT)', elementType: 'DKT', nodes: tri, refDisps: bendingMxyRef, expectedStress: bendingXYStress },
    // Distorted-quad patches: require the covariant MITC tying (§2.1.3);
    // the rectangle-only Cartesian simplification fails these. The element's
    // local axes are rotated relative to global, so compare frame invariants
    // (principal membrane forces / principal moments, |Q| = 0).
    { name: 'σ_x membrane (MITC4, distorted)', elementType: 'MITC4', nodes: irrQ, refDisps: sigmaXRef, expectedStress: membraneXStress, expectedPrincipal: { N1: 1e5, N2: 0, M1: 0, M2: 0 } },
    { name: 'M_x bending (MITC4, distorted)', elementType: 'MITC4', nodes: irrQ, refDisps: bendingMxRef, expectedStress: bendingXStress, expectedPrincipal: { N1: 0, N2: 0, M1: 1, M2: 0 } },
    { name: 'M_xy bending (MITC4, distorted)', elementType: 'MITC4', nodes: irrQ, refDisps: bendingMxyRef, expectedStress: bendingXYStress, expectedPrincipal: { N1: 0, N2: 0, M1: 1, M2: -1 } },
  ];

  for (const t of regularTests) results.push(await runSingleTest(t));

  return results;
}
