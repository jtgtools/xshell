import { analyze } from '../../api.js';
import { generateRectMesh } from '../../core/mesh.js';
import {
  AnalysisRequest, AnalysisResult, BoundaryCondition, CaseResult,
} from '../../core/types.js';
import { BenchmarkResult } from '../utils/report.js';

const SAMPLE_PAIRS = 6;
const MAX_OVERHEAD = 0.05;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function timedAnalyze(request: AnalysisRequest): Promise<{
  elapsedMs: number;
  result: AnalysisResult;
}> {
  const started = performance.now();
  const result = await analyze(request);
  return { elapsedMs: performance.now() - started, result };
}

function compareResults(
  baseline: AnalysisResult,
  enabled: AnalysisResult,
  errors: Set<string>
): void {
  if (baseline.metadata.conditioning !== undefined) {
    errors.add(`Disabled path unexpectedly returned conditioning metadata`);
  }
  if (enabled.metadata.conditioning === undefined) {
    errors.add(`Enabled path did not return conditioning metadata`);
  }

  const baselineCase: CaseResult = baseline.loadCases.P;
  const enabledCase: CaseResult = enabled.loadCases.P;
  if (baselineCase.displacements.length !== enabledCase.displacements.length) {
    errors.add(`Conditioning changed the displacement-vector length`);
    return;
  }
  for (let i = 0; i < baselineCase.displacements.length; i++) {
    if (baselineCase.displacements[i] !== enabledCase.displacements[i]) {
      errors.add(`Conditioning changed displacement component ${i}`);
      return;
    }
  }
}

/** Guards the opt-in conditioning scan against happy-path overhead regressions. */
export async function runDiagnosticsPerf(): Promise<BenchmarkResult> {
  const mesh = generateRectMesh(10, 10, 32, 32, 'MITC4', { E: 30e9, nu: 0.2 }, 0.2);
  const boundaryConditions: BoundaryCondition[] = mesh.nodes
    .filter(node => node.x === 0)
    .flatMap(node => ([0, 1, 2, 3, 4, 5] as const)
      .map(dof => ({ nodeId: node.id, dof, value: 0 })));
  const baselineRequest: AnalysisRequest = {
    model: { ...mesh, boundaryConditions },
    loadCases: [{
      id: 'P',
      loads: [{
        type: 'pressure',
        elementIds: mesh.elements.map(element => element.id),
        value: -10e3,
      }],
    }],
    options: { worker: 'off', solver: 'direct', resultDetail: 'displacements' },
  };
  const enabledRequest: AnalysisRequest = {
    ...baselineRequest,
    options: {
      ...baselineRequest.options,
      report: { conditioning: true },
    },
  };
  const errors = new Set<string>();

  const baselineWarm = await analyze(baselineRequest);
  const enabledWarm = await analyze(enabledRequest);
  compareResults(baselineWarm, enabledWarm, errors);

  const baselineSamples: number[] = [];
  const enabledSamples: number[] = [];
  for (let pair = 0; pair < SAMPLE_PAIRS; pair++) {
    const baseline = await timedAnalyze(baselineRequest);
    const enabled = await timedAnalyze(enabledRequest);
    baselineSamples.push(baseline.elapsedMs);
    enabledSamples.push(enabled.elapsedMs);
    compareResults(baseline.result, enabled.result, errors);
  }

  const baselineMedian = median(baselineSamples.slice(1));
  const enabledMedian = median(enabledSamples.slice(1));
  const overhead = (enabledMedian - baselineMedian) / baselineMedian;
  if (overhead >= MAX_OVERHEAD) {
    errors.add(
      `Conditioning overhead was ${(100 * overhead).toFixed(2)}% ` +
      `(maximum ${(100 * MAX_OVERHEAD).toFixed(0)}%)`
    );
  }

  return {
    name: 'Conditioning diagnostics perf',
    elementType: 'MITC4',
    meshSize: '32x32',
    passed: errors.size === 0,
    metrics: [
      {
        key: 'conditioning_overhead',
        value: overhead,
        reference: MAX_OVERHEAD,
        ratio: overhead / MAX_OVERHEAD,
      },
      {
        key: 'baseline_median_ms',
        value: baselineMedian,
        reference: baselineMedian,
        ratio: 1,
      },
      {
        key: 'conditioning_median_ms',
        value: enabledMedian,
        reference: baselineMedian * (1 + MAX_OVERHEAD),
        ratio: enabledMedian / (baselineMedian * (1 + MAX_OVERHEAD)),
      },
    ],
    errors: [...errors],
  };
}
