import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('toolchain pinning', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

  it('pins exact devDependency versions (no ranges)', () => {
    const ranges = Object.entries(pkg.devDependencies ?? {}).filter(([, v]) => /^[~^]/.test(v as string));
    expect(ranges).toEqual([]);
  });

  it('declares node/npm engines', () => {
    expect(pkg.engines?.node).toBeTruthy();
    expect(pkg.engines?.npm).toBeTruthy();
  });

  it('installed toolchain matches the pin', () => {
    expect(() => execFileSync(process.execPath, ['scripts/check-toolchain.mjs'], {
      stdio: 'pipe',
    })).not.toThrow();
  });
});
