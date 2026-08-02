import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

const nodeMajor = Number(process.versions.node.split('.')[0]);
const nodeRange = pkg.engines?.node ?? '';
const npmVersion = process.env.npm_version
  ?? execFileSync(process.platform === 'win32' ? 'npm.cmd --version' : 'npm --version', {
    shell: true,
    encoding: 'utf8',
  }).trim();
const npmRange = pkg.engines?.npm ?? '';

function inRange(version, range) {
  const major = Number(version.split('.')[0]);
  const bounds = range.match(/>=(\d+)(?:\s*<(\d+))?/);
  if (!bounds) throw new Error(`unsupported engines range: ${range}`);
  const lo = Number(bounds[1]);
  const hi = bounds[2] === undefined ? Infinity : Number(bounds[2]);
  return major >= lo && major < hi;
}

const failures = [];
if (!inRange(process.versions.node, nodeRange)) {
  failures.push(`node ${process.version} does not satisfy engines ${nodeRange}`);
}
if (!inRange(npmVersion, npmRange)) {
  failures.push(`npm ${npmVersion} does not satisfy engines ${npmRange}`);
}
for (const [name, pinned] of Object.entries(pkg.devDependencies ?? {})) {
  if (/^[~^]/.test(pinned)) failures.push(`${name}: range ${pinned}`);
  const installed = require(`${name}/package.json`).version;
  if (installed !== pinned) failures.push(`${name}: installed ${installed} !== pinned ${pinned}`);
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
mkdirSync('docs/baseline', { recursive: true });
writeFileSync('docs/baseline/toolchain.json', `${JSON.stringify({
  schemaVersion: 1,
  nodeRequired: pkg.engines.node,
  packageManager: pkg.packageManager,
  tools: Object.fromEntries(Object.entries(pkg.devDependencies)),
}, null, 2)}\n`);
console.log(`toolchain OK: node ${process.version}, npm ${npmVersion}`);
