import { generateRectMesh } from '../../core/mesh.js';
import { buildSparsityPattern } from '../../assembly/sparsity.js';
import { assembleGlobalStiffness } from '../../assembly/assembler.js';
import { analyzeSingle as solveInline } from '../utils/analyzeSingle.js';
import { BoundaryCondition, Load, Material } from '../../core/types.js';
import {
  buildNodeGraphFromCSR, computeRCM, expandNodePermToDofs,
} from '../../solver/ordering.js';
import { computeAMD } from '../../solver/amd.js';
import { analyzeSparseLDLT } from '../../solver/sparseLDLT.js';
import { BenchmarkResult } from '../utils/report.js';

const MAT: Material = { E: 30e9, nu: 0.2 };
const K_WINKLER = 5e6;   // [N/m³]
const PRESSURE = -50e3;  // [Pa]

function buildMat(n: number) {
  const { nodes, elements } = generateRectMesh(10, 10, n, n, 'MITC4', MAT, 0.4);
  for (const el of elements) el.foundation = { kNormal: K_WINKLER };
  const loads: Load[] = [{ type: 'pressure', elementIds: elements.map(el => el.id), value: PRESSURE }];
  const bcs: BoundaryCondition[] = [
    { nodeId: 0, dof: 0, value: 0 },
    { nodeId: 0, dof: 1, value: 0 },
    { nodeId: n, dof: 1, value: 0 },
    { type: 'spring', nodeId: n * (n + 1), dof: 0, stiffness: 1e6 },
    { type: 'spring', nodeId: n * (n + 1), dof: 1, stiffness: 1e6 },
  ];
  return { nodes, elements, bcs, loads };
}

/**
 * Guards the scalable direct solver (roadmap item 11):
 * 1. a 129×129 MITC4 mat on a Winkler foundation (≈101k DOFs, springs +
 *    pressure) must run END-TO-END (validate → assemble → factor → solve →
 *    stress recovery) on the DIRECT path within the budget — the skyline
 *    predecessor was capped at 3k DOFs outright;
 * 2. the solution must satisfy the Winkler identity w = p/k;
 * 3. AMD must produce no more fill than RCM (nnz(L) comparison at 64×64).
 */
export async function runSolverPerf(): Promise<BenchmarkResult> {
  const errors: string[] = [];

  // --- AMD vs RCM fill comparison (64×64, ≈25k DOFs) ---
  const small = buildMat(64);
  const smallPat = buildSparsityPattern(small.nodes, small.elements);
  assembleGlobalStiffness(small.nodes, small.elements, smallPat.csr, smallPat.elementMaps);
  const nodeGraph = buildNodeGraphFromCSR(smallPat.csr);
  const amdNnz = analyzeSparseLDLT(smallPat.csr, expandNodePermToDofs(computeAMD(nodeGraph))).nnzL;
  const rcmNnz = analyzeSparseLDLT(smallPat.csr, expandNodePermToDofs(computeRCM(nodeGraph))).nnzL;
  if (amdNnz > rcmNnz) {
    errors.push(`AMD fill nnz(L)=${amdNnz} exceeds RCM nnz(L)=${rcmNnz} — AMD ordering regression?`);
  }

  // --- 100k-DOF mat, end-to-end on the direct path ---
  const n = 129; // 130×130 nodes → 101 400 DOFs
  const { nodes, elements, bcs, loads } = buildMat(n);
  const t0 = performance.now();
  const result = await solveInline(nodes, elements, bcs, loads, { solver: 'direct' });
  const endToEndMs = performance.now() - t0;

  // Measured ~9 s standalone (validate+assemble ~1.5 s, ordering+symbolic+
  // factor+solve the rest); generous headroom for CI hardware / heap pressure.
  const BUDGET_MS = 30_000;

  if (result.metadata.solverUsed !== 'direct') {
    errors.push(`100k-DOF mat did not run on the direct path (used ${result.metadata.solverUsed})`);
  }
  if (endToEndMs > BUDGET_MS) {
    errors.push(`100k-DOF mat end-to-end took ${endToEndMs.toFixed(0)} ms (budget ${BUDGET_MS} ms)`);
  }

  // Winkler identity at an interior node: w = p/k
  const wExpected = PRESSURE / K_WINKLER;
  const midNode = Math.floor(nodes.length / 2);
  const w = result.displacements[6 * midNode + 2];
  const wErr = Math.abs(w / wExpected - 1);
  if (wErr > 1e-6) {
    errors.push(`Winkler identity violated: w=${w} vs p/k=${wExpected} (rel err ${wErr.toExponential(2)})`);
  }

  return {
    name: 'Direct solver perf',
    elementType: 'MITC4',
    meshSize: '129×129',
    passed: errors.length === 0,
    metrics: [
      { key: 'endToEnd_ms', value: endToEndMs, reference: BUDGET_MS, ratio: endToEndMs / BUDGET_MS },
      { key: 'amd_vs_rcm_nnzL', value: amdNnz, reference: rcmNnz, ratio: amdNnz / rcmNnz },
      { key: 'winkler_w_relerr', value: wErr, reference: 1e-6, ratio: wErr / 1e-6 },
    ],
    errors,
  };
}
