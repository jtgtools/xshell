import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

interface SourceManifest {
  schemaVersion: 1;
  auditedCommit: string;
  tree: string;
  files: Array<{ path: string; sha256: string; bytes: number }>;
}

describe('audited source baseline', () => {
  it('records the approved commit and a sorted unique file list', () => {
    const manifest = JSON.parse(
      readFileSync('docs/baseline/source-manifest.json', 'utf8')
    ) as SourceManifest;
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.auditedCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(manifest.auditedCommit.startsWith('b331208')).toBe(true);
    const paths = manifest.files.map(file => file.path);
    expect(paths).toEqual([...paths].sort());
    expect(new Set(paths).size).toBe(paths.length);
    expect(manifest.files.every(file => /^[0-9a-f]{64}$/.test(file.sha256))).toBe(true);
  });
});
