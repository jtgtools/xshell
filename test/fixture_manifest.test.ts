import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const MANIFEST = 'benchmarks/baseline/fixture-manifest.json';
const roots = [
  'benchmarks/reference',
  'benchmarks/cases',
  'benchmarks/crossval',
  'benchmarks/utils',
  'benchmarks/runner.ts',
];

function current() {
  const paths = execFileSync('git', ['ls-files', '-z', ...roots], { encoding: 'buffer' })
    .toString('utf8').split('\0').filter(Boolean).sort();
  return paths.map(path => ({
    path,
    sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
  }));
}

describe('fixture and benchmark immutability', () => {
  it('freezes reference fixtures and benchmark inputs', () => {
    const baseline = JSON.parse(readFileSync(MANIFEST, 'utf8'));
    expect(baseline.schemaVersion).toBe(1);
    expect(baseline.files).toEqual(current());
  });
});
