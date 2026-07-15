#!/usr/bin/env node
import { runPatchTests } from './cases/patch.js';
import { runSsPlateSuite } from './cases/ssPlate.js';
import { runCantilever } from './cases/cantilever.js';
import { runCooksMembrane } from './cases/cooksMembrane.js';
import { runAssemblyPerf } from './cases/assemblyPerf.js';
import { runValidatePerf } from './cases/validatePerf.js';
import { runSolverPerf } from './cases/solverPerf.js';
import { runDiagnosticsPerf } from './cases/diagnosticsPerf.js';
import { printBenchmarkTable, BenchmarkResult } from './utils/report.js';

async function main() {
  const all: BenchmarkResult[] = [];
  const assertMode = process.argv.includes('--assert');
  const skipPerformance = process.argv.includes('--skip-performance');
  const performanceCase = async (
    label: string,
    run: () => Promise<BenchmarkResult>
  ): Promise<BenchmarkResult> => {
    let result = await run();
    if (assertMode && !result.passed) {
      // Wall-clock gates can see transient CI/thermal noise. Require the
      // regression to reproduce in a fresh sample before failing the build.
      console.error(`${label} missed its gate; cooling down, then retrying once...`);
      await new Promise(resolve => setTimeout(resolve, 10_000));
      result = await run();
    }
    return result;
  };
  console.error('Running patch tests...');
  all.push(...await runPatchTests());
  for (const el of ['MITC4', 'DKT'] as const) {
    console.error(`Running SS plate (${el})...`);
    all.push(...await runSsPlateSuite(el));
    for (const mode of ['inPlane', 'outOfPlane'] as const) {
      console.error(`Running cantilever ${mode} (${el})...`);
      all.push(await runCantilever(el, mode));
    }
  }
  console.error("Running Cook's membrane...");
  all.push(await runCooksMembrane('MITC4'));
  all.push(await runCooksMembrane('DKT'));
  if (!skipPerformance) {
    console.error('Running assembly performance...');
    all.push(await performanceCase('Assembly performance', runAssemblyPerf));
    console.error('Running validateMesh performance...');
    all.push(await performanceCase('validateMesh performance', runValidatePerf));
    console.error('Running direct solver performance...');
    all.push(await performanceCase('Direct solver performance', runSolverPerf));
    console.error('Running conditioning diagnostics performance...');
    all.push(await performanceCase('Conditioning diagnostics performance', runDiagnosticsPerf));
  }
  printBenchmarkTable(all, { assert: assertMode });
}
main().catch(e => { console.error('Benchmark runner failed:', e); process.exit(1); });
