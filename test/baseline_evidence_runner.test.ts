import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('baseline evidence runner', () => {
  it('records pass/fail statuses, exit code, and both logs', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'xshell-evidence-'));
    try {
      const commands = JSON.stringify([
        { id: 'pass', command: process.execPath, args: ['-e', 'console.log("ok")'], timeoutMs: 5000 },
        { id: 'fail', command: process.execPath, args: ['-e', 'process.exit(3)'], timeoutMs: 5000 },
      ]);
      let exitCode = 0;
      try {
        execFileSync(process.execPath, [
          'scripts/capture-baseline-evidence.mjs',
          '--commands', commands,
          '--outdir', outDir,
        ], { encoding: 'utf8' });
      } catch (err) {
        exitCode = (err as { status?: number }).status ?? -1;
      }
      expect(exitCode).toBe(1);

      const summary = JSON.parse(readFileSync(join(outDir, 'summary.json'), 'utf8')) as {
        schemaVersion: number;
        commands: Array<{ id: string; status: string; exitCode?: number }>;
      };
      expect(summary.schemaVersion).toBe(1);
      expect(summary.commands).toHaveLength(2);
      const pass = summary.commands.find(c => c.id === 'pass');
      const fail = summary.commands.find(c => c.id === 'fail');
      expect(pass).toBeDefined();
      expect(fail).toBeDefined();
      expect(pass!.status).toBe('pass');
      expect(pass!.exitCode).toBeUndefined();
      expect(fail!.status).toBe('fail');
      expect(fail!.exitCode).toBe(3);
      expect(existsSync(join(outDir, 'pass.stdout.log'))).toBe(true);
      expect(existsSync(join(outDir, 'fail.stderr.log'))).toBe(true);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});
