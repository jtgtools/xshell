import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const roots = [
  'benchmarks/reference',
  'benchmarks/cases',
  'benchmarks/crossval',
  'benchmarks/utils',
  'benchmarks/runner.ts',
];
const paths = execFileSync('git', ['ls-files', '-z', ...roots], { encoding: 'buffer' })
  .toString('utf8').split('\0').filter(Boolean).sort();
const files = paths.map(path => ({
  path,
  sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
}));
process.stdout.write(`${JSON.stringify({ schemaVersion: 1, files }, null, 2)}\n`);
