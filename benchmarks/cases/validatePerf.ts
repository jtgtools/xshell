import { generateRectMesh, validateMesh } from '../../core/mesh.js';
import { Material } from '../../core/types.js';
import { BenchmarkResult } from '../utils/report.js';

const MAT: Material = { E: 30e9, nu: 0.2 };

export function medianOfThree(samples: readonly [number, number, number]): number {
  return [...samples].sort((a, b) => a - b)[1];
}

function timeValidate(n: number): number {
  const { nodes, elements } = generateRectMesh(10, 10, n, n, 'MITC4', MAT, 0.2);
  const t0 = performance.now();
  const v = validateMesh(nodes, elements);
  const t1 = performance.now();
  if (!v.valid || v.warnings.length > 0) {
    throw new Error(
      `validatePerf: healthy ${n}x${n} mesh reported ` +
      `${v.errors.length} error(s) and ${v.warnings.length} warning(s)`,
    );
  }
  return t1 - t0;
}

/**
 * Guards the O(N) validation paths (roadmap items 10 and 14): spatial-hash
 * coincidence detection plus shared-edge orientation topology.
 * 1. absolute budget at 316x316 (approximately 100k nodes);
 * 2. near-linear scaling: 10x the nodes may cost at most 20x the time.
 * Each verdict uses the median of three measurements after a size-specific
 * warmup so a single GC or host-scheduling outlier cannot decide the gate.
 */
export async function runValidatePerf(): Promise<BenchmarkResult> {
  timeValidate(100); // Size-specific JIT/data-path warmup
  const t10kSamples = [timeValidate(100), timeValidate(100), timeValidate(100)] as const;
  timeValidate(316); // Size-specific JIT/data-path warmup
  const t100kSamples = [timeValidate(316), timeValidate(316), timeValidate(316)] as const;
  const t10k = medianOfThree(t10kSamples);     // 10 201 nodes
  const t100k = medianOfThree(t100kSamples);   // 100 489 nodes
  const scalingRatio = t100k / t10k;

  // Post-orientation measurements are typically 440-590 ms at 100k nodes;
  // retain headroom for in-process heap pressure and CI hardware.
  const BUDGET_MS = 1000;
  const MAX_SCALING = 20;

  const errors: string[] = [];
  if (t100k > BUDGET_MS) {
    errors.push(`100k-node validateMesh median of 3 samples took ${t100k.toFixed(0)} ms (budget ${BUDGET_MS} ms)`);
  }
  if (scalingRatio > MAX_SCALING) {
    errors.push(`10k->100k median scaling is ${scalingRatio.toFixed(1)}x for 10x nodes (max ${MAX_SCALING}x - O(N) validation regression?)`);
  }

  console.error(
    'validateMesh timing samples (ms): ' +
    `10k=[${t10kSamples.map(sample => sample.toFixed(2)).join(', ')}], ` +
    `100k=[${t100kSamples.map(sample => sample.toFixed(2)).join(', ')}]; ` +
    `medians=${t10k.toFixed(2)}/${t100k.toFixed(2)}`,
  );

  return {
    name: 'validateMesh perf',
    elementType: 'MITC4',
    meshSize: '316×316',
    passed: errors.length === 0,
    metrics: [
      { key: 'validate_ms', value: t100k, reference: BUDGET_MS, ratio: t100k / BUDGET_MS },
      { key: 'scaling_10kto100k', value: scalingRatio, reference: MAX_SCALING, ratio: scalingRatio / MAX_SCALING },
    ],
    errors,
  };
}
