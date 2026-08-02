import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('CI contract', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
    scripts?: Record<string, string>;
    packageManager?: string;
  };

  it('declares deterministic local CI scripts', () => {
    expect(pkg.scripts?.['verify:static']).toContain('check:traceability');
    expect(pkg.scripts?.['verify:static']).toContain('check-line-endings');
    expect(pkg.scripts?.['verify:static']).toContain('check:errors');
    expect(pkg.scripts?.['verify:static']).toContain('typecheck');
    expect(pkg.scripts?.['verify:static']).toContain('build');
    expect(pkg.scripts?.['verify:pr']).toContain('verify:static');
    expect(pkg.scripts?.['verify:pr']).toContain('test');
    expect(pkg.scripts?.['verify:pr']).toContain('benchmark:accuracy');
    expect(pkg.scripts?.['verify:pr']).toContain('smoke:package');
    expect(pkg.scripts?.['verify:pr']).not.toContain('benchmark:assert');
  });

  it('declares the pinned package manager', () => {
    expect(pkg.packageManager).toMatch(/^npm@\d+\.\d+\.\d+$/);
  });

  it('pins the exact Node version for CI', () => {
    expect(readFileSync('.nvmrc', 'utf8').trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('requires the four fast CI jobs in ci.yml', () => {
    const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
    for (const job of ['static', 'unit', 'accuracy', 'package-smoke']) {
      expect(ci).toMatch(new RegExp(`^  ${job}:`, 'm'));
    }
    expect(ci).toContain('node-version-file: .nvmrc');
  });

  it('declares heavy evidence jobs and artifact upload on failure', () => {
    const evidence = readFileSync('.github/workflows/evidence.yml', 'utf8');
    for (const job of ['performance', 'crossval', 'browser-smoke']) {
      expect(evidence).toMatch(new RegExp(`^  ${job}:`, 'm'));
    }
    expect(evidence).toContain('upload-artifact');
    expect(evidence).toContain('if: always()');
    expect(evidence).toContain('workflow_dispatch');
  });

  it('documents branch protection without invented handles', () => {
    const doc = readFileSync('docs/governance/branch-protection.md', 'utf8');
    expect(doc).toContain('require pull request');
    expect(doc).toContain('dismiss stale approvals');
    expect(doc).not.toMatch(/@\w+/);
  });

  it('does not activate CODEOWNERS without confirmed handles', () => {
    expect(readFileSync('.github/CODEOWNERS', 'utf8').trim()).toContain(
      'not activated',
    );
  });
});
