import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = 'scripts/check-release-gate.mjs';
const dirs: string[] = [];

function mockDir() {
  const dir = mkdtempSync(join(tmpdir(), 'xshell-gate-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'docs', 'baseline'), { recursive: true });
  return dir;
}

function runGate(dir: string, extraArgs: string[] = []): { code: number; out: string } {
  try {
    const out = execFileSync(process.execPath, [SCRIPT, '--stage', '0', '--repo', dir, ...extraArgs], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return { code: 0, out };
  } catch (err) {
    return { code: (err as { status?: number }).status ?? -1, out: String((err as { stdout?: string }).stdout ?? '') };
  }
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('stage 0 release gate', () => {
  it('fails when the baseline manifest is missing', () => {
    const dir = mockDir();
    const { code, out } = runGate(dir);
    expect(code).toBe(1);
    expect(out).toContain('G0-01');
  });

  it('fails when a fixture checksum differs from its manifest', () => {
    const dir = mockDir();
    mkdirSync(join(dir, 'benchmarks', 'reference'), { recursive: true });
    mkdirSync(join(dir, 'docs', 'baseline'), { recursive: true });
    writeFileSync(join(dir, 'benchmarks', 'reference', 'patch.json'), '{"a":1}');
    writeFileSync(join(dir, 'docs', 'baseline', 'fixture-manifest.json'), JSON.stringify({
      schemaVersion: 1,
      files: [{ path: 'benchmarks/reference/patch.json', sha256: '0'.repeat(64) }],
    }));
    writeFileSync(join(dir, 'docs', 'baseline', 'source-manifest.json'), JSON.stringify({
      schemaVersion: 1, auditedCommit: 'a'.repeat(40), tree: 'b'.repeat(40), files: [],
    }));
    mkdirSync(join(dir, 'docs', 'superpowers', 'traceability'), { recursive: true });
    for (const f of ['audit-findings-map.csv', 'requirements.csv', 'verification-matrix.csv', 'release-gates.csv', 'risks.csv']) {
      writeFileSync(join(dir, 'docs', 'superpowers', 'traceability', f), f + '\n');
    }
    const { code, out } = runGate(dir);
    expect(code).toBe(1);
    expect(out).toContain('G0-04');
  });

  it('fails when traceability is inconsistent', () => {
    const dir = mockDir();
    mkdirSync(join(dir, 'docs', 'superpowers', 'traceability'), { recursive: true });
    const header = 'Requirement ID,Stage,Area,Normative requirement,Rationale,Verification method,Audit finding(s)\n';
    writeFileSync(join(dir, 'docs', 'superpowers', 'traceability', 'requirements.csv'), header + 'SAF-999,Stage 1,X,,,,\n');
    for (const f of ['audit-findings-map.csv', 'verification-matrix.csv', 'release-gates.csv', 'risks.csv']) {
      writeFileSync(join(dir, 'docs', 'superpowers', 'traceability', f), 'id\n');
    }
    const { code, out } = runGate(dir);
    expect(code).toBe(1);
    expect(out).toContain('G0-05');
  });

  it('passes when all valid evidence is present', () => {
    const dir = mockDir();
    execFileSync('git', ['init', '-q', '-b', 'main', dir]);
    execFileSync('git', ['-C', dir, 'config', 'user.email', 'gate@test']);
    execFileSync('git', ['-C', dir, 'config', 'user.name', 'Gate Test']);
    const scriptDir = join(dir, 'scripts');
    mkdirSync(scriptDir, { recursive: true });
    writeFileSync(join(scriptDir, 'check-line-endings.mjs'), 'process.exit(0);\n');
    writeFileSync(join(scriptDir, 'check-toolchain.mjs'), 'process.exit(0);\n');
    writeFileSync(join(scriptDir, 'check-traceability.mjs'), 'process.exit(0);\n');
    writeFileSync(join(dir, 'docs', 'baseline', 'source-manifest.json'), JSON.stringify({
      schemaVersion: 1, auditedCommit: 'a'.repeat(40), tree: 'b'.repeat(40), files: [],
    }));
    mkdirSync(join(dir, 'docs', 'superpowers', 'traceability'), { recursive: true });
    for (const f of ['audit-findings-map.csv', 'requirements.csv', 'verification-matrix.csv', 'release-gates.csv', 'risks.csv']) {
      writeFileSync(join(dir, 'docs', 'superpowers', 'traceability', f), f + '\n');
    }
    mkdirSync(join(dir, 'benchmarks', 'baseline'), { recursive: true });
    writeFileSync(join(dir, 'benchmarks', 'baseline', 'fixture-manifest.json'), JSON.stringify({
      schemaVersion: 1, files: [],
    }));
    mkdirSync(join(dir, 'docs', 'baseline', 'results', '20260802T000000-aaaaaaaaaaaa'), { recursive: true });
    writeFileSync(join(dir, 'docs', 'baseline', 'results', '20260802T000000-aaaaaaaaaaaa', 'summary.json'), JSON.stringify({
      schemaVersion: 1, commands: [{ id: 'tests', status: 'pass' }],
    }));
    mkdirSync(join(dir, '.github', 'workflows'), { recursive: true });
    mkdirSync(join(dir, 'docs', 'governance'), { recursive: true });
    writeFileSync(join(dir, '.github', 'workflows', 'ci.yml'), [
      'name: CI',
      'jobs:',
      '  static:',
      '  unit:',
      '  accuracy:',
      '  package-smoke:',
    ].join('\n'));
    writeFileSync(join(dir, '.github', 'workflows', 'evidence.yml'), [
      'name: Evidence',
      'jobs:',
      '  performance:',
      '  crossval:',
      '  browser-smoke:',
    ].join('\n'));
    writeFileSync(join(dir, 'docs', 'governance', 'branch-protection.md'), 'require pull request\n');
    execFileSync('git', ['-C', dir, 'add', '-A']);
    execFileSync('git', ['-C', dir, 'commit', '-q', '-m', 'mock evidence']);
    const commit = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    execFileSync('git', ['-C', dir, 'tag', 'xshell-audited-baseline-2026-08-02']);
    const { code, out } = runGate(dir, ['--approved-commit', commit]);
    expect(code).toBe(0);
    expect(out).toContain('G0-01');
  });
});
