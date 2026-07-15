import { generateRectMesh } from '../../core/mesh.js';
import { buildSparsityPattern } from '../../assembly/sparsity.js';
import { assembleGlobalStiffness } from '../../assembly/assembler.js';
import { assembleLoadVector } from '../../assembly/loads.js';
import { Load, Material } from '../../core/types.js';
import { BenchmarkResult } from '../utils/report.js';

const MAT: Material = { E: 30e9, nu: 0.2 };

/** Wall time [ms] for stiffness + load assembly (excluding sparsity build). */
function timeAssembly(n: number): { stiffnessMs: number; loadsMs: number } {
  const { nodes, elements } = generateRectMesh(10, 10, n, n, 'MITC4', MAT, 0.2);
  const { csr, elementMaps } = buildSparsityPattern(nodes, elements);
  const loads: Load[] = [{ type: 'pressure', elementIds: elements.map(el => el.id), value: -10e3 }];

  const t0 = performance.now();
  assembleGlobalStiffness(nodes, elements, csr, elementMaps);
  const t1 = performance.now();
  assembleLoadVector(nodes, elements, loads);
  const t2 = performance.now();
  return { stiffnessMs: t1 - t0, loadsMs: t2 - t1 };
}

/**
 * Guards the O(1)-lookup assembly path (roadmap item 09) against regressions:
 * 1. absolute budget at 128×128 (16 384 elements, ≈100k DOFs) — the pre-item-09
 *    baseline was ~11 000 ms (stiffness 7 126 + loads 3 951);
 * 2. O(N) scaling — 4× the elements may cost at most ~8× the time (2× slack
 *    over linear for cache/GC effects); the O(N²) code was ~15×.
 */
export async function runAssemblyPerf(): Promise<BenchmarkResult> {
  timeAssembly(16); // JIT warmup
  const t64 = timeAssembly(64);
  const t128 = timeAssembly(128);

  const total64 = t64.stiffnessMs + t64.loadsMs;
  const total128 = t128.stiffnessMs + t128.loadsMs;
  const scalingRatio = total128 / total64;

  // Measured ~600 ms standalone, ~2 600 ms when run after the full benchmark
  // suite (heap pressure); pre-item-09 baseline was ~11 000 ms.
  const BUDGET_MS = 4000;
  const MAX_SCALING = 8;

  const errors: string[] = [];
  if (total128 > BUDGET_MS) {
    errors.push(`128×128 assembly took ${total128.toFixed(0)} ms (budget ${BUDGET_MS} ms)`);
  }
  if (scalingRatio > MAX_SCALING) {
    errors.push(`64→128 scaling is ${scalingRatio.toFixed(1)}× for 4× elements (max ${MAX_SCALING}× — O(N²) lookup regression?)`);
  }

  return {
    name: 'Assembly perf',
    elementType: 'MITC4',
    meshSize: '128×128',
    passed: errors.length === 0,
    metrics: [
      { key: 'assembly_ms', value: total128, reference: BUDGET_MS, ratio: total128 / BUDGET_MS },
      { key: 'scaling_64to128', value: scalingRatio, reference: MAX_SCALING, ratio: scalingRatio / MAX_SCALING },
    ],
    errors,
  };
}
