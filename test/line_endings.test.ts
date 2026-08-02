import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('repository line endings', () => {
  it('uses LF without UTF-8 BOM in tracked text files', () => {
    expect(() => execFileSync(process.execPath, ['scripts/check-line-endings.mjs'], {
      stdio: 'pipe',
    })).not.toThrow();
  });
});
