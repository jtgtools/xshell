import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('hardening traceability', () => {
  it('contains no orphan or unknown IDs', () => {
    expect(() => execFileSync(process.execPath, ['scripts/check-traceability.mjs']))
      .not.toThrow();
  });
});
