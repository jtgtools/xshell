import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const npm = process.env.npm_execpath ? process.execPath : (process.platform === 'win32' ? 'npm.cmd' : 'npm');
const npmArgs = process.env.npm_execpath ? [process.env.npm_execpath] : [];
const temp = mkdtempSync(join(tmpdir(), 'xshell-package-smoke-'));
const packDir = join(temp, 'pack');
const consumerDir = join(temp, 'consumer');
mkdirSync(packDir);
mkdirSync(consumerDir);

function run(command, args, cwd, options = {}) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    timeout: 180_000,
    shell: process.platform === 'win32' && command.endsWith('.cmd'),
    ...options,
  });
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} failed (${result.status})\n${result.stdout ?? ''}${result.stderr ?? ''}`
    );
  }
  return result.stdout ?? '';
}

try {
  const packOutput = run(npm, [...npmArgs, 'pack', '--json', '--pack-destination', packDir], projectRoot);
  const packResult = JSON.parse(packOutput)[0];
  const tarball = join(packDir, basename(packResult.filename));
  const paths = packResult.files.map(file => file.path).sort();
  const unexpected = paths.filter(path =>
    path !== 'package.json' && path !== 'README.md' && path !== 'LICENSE' && !path.startsWith('dist/')
  );
  if (unexpected.length > 0) {
    throw new Error(`Tarball contains unexpected files: ${unexpected.join(', ')}`);
  }
  for (const required of ['package.json', 'README.md', 'LICENSE', 'dist/index.js', 'dist/index.d.ts', 'dist/solver/worker.js']) {
    if (!paths.includes(required)) throw new Error(`Tarball is missing ${required}`);
  }

  writeFileSync(join(consumerDir, 'package.json'), JSON.stringify({
    private: true,
    type: 'module',
  }, null, 2));
  run(npm, [...npmArgs, 'install', tarball, '--ignore-scripts', '--no-audit', '--no-fund'], consumerDir);

  const source = `
import { analyze, generateRectMesh } from '@jtgtools/xshell';
import type { AnalysisRequest, BoundaryCondition } from '@jtgtools/xshell';
const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', { E: 30e9, nu: 0.2 }, 0.1);
const boundaryConditions: BoundaryCondition[] = mesh.nodes.flatMap(node =>
  ([0, 1, 2, 3, 4, 5] as const).map(dof => ({ nodeId: node.id, dof, value: 0 }))
);
const request: AnalysisRequest = {
  model: { ...mesh, boundaryConditions },
  loadCases: [{ id: 'P', loads: [{ type: 'pressure', elementIds: [0], value: -1000 }] }],
  options: { worker: 'off', resultDetail: 'displacements' },
};
const result = await analyze(request);
if (result.metadata.schemaVersion !== 1 || result.metadata.executionMode !== 'inline') {
  throw new Error('Unexpected analysis metadata');
}
if (result.loadCases.P.displacements.length !== 24) throw new Error('Unexpected displacement layout');
console.log('consumer analysis passed');
`;
  writeFileSync(join(consumerDir, 'smoke.ts'), source);
  writeFileSync(join(consumerDir, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true,
      noEmit: true, skipLibCheck: true,
    },
    include: ['smoke.ts'],
  }, null, 2));
  const tsc = resolve(projectRoot, 'node_modules/typescript/bin/tsc');
  run(process.execPath, [tsc, '-p', 'tsconfig.json'], consumerDir);

  // Execute the same consumer against the emitted JavaScript package entry.
  writeFileSync(join(consumerDir, 'smoke.mjs'), source
    .replace("import type { AnalysisRequest, BoundaryCondition } from '@jtgtools/xshell';\n", '')
    .replace(': BoundaryCondition[]', '')
    .replace(' as const', '')
    .replace(': AnalysisRequest', ''));
  run(process.execPath, ['smoke.mjs'], consumerDir);
  console.log(`Package smoke passed (${paths.length} tarball files, ${packResult.size} bytes).`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
