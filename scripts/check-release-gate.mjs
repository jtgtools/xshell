import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const stageArg = args.indexOf('--stage');
const stage = stageArg >= 0 ? args[stageArg + 1] : '0';
const repoArg = args.indexOf('--repo');
const repo = repoArg >= 0 ? args[repoArg + 1] : process.cwd();
const jsonArg = args.indexOf('--json');
const jsonPath = jsonArg >= 0 ? args[jsonArg + 1] : process.env.OUTPUT_PATH;
const approvedArg = args.indexOf('--approved-commit');
const tagArg = args.indexOf('--tag');

const APPROVED_COMMIT = approvedArg >= 0 ? args[approvedArg + 1] : 'b3312083b43f689fa85773b60a0e7c9cbf98145a';
const TAG = tagArg >= 0 ? args[tagArg + 1] : 'xshell-audited-baseline-2026-08-02';
const GATES = [
  {
    id: 'G0-01',
    name: 'baseline tag resolves to approved commit',
    check: () => {
      const resolved = execFileSync('git', ['-C', repo, 'rev-list', '-n', '1', TAG], { encoding: 'utf8' }).trim();
      return resolved === APPROVED_COMMIT;
    },
  },
  {
    id: 'G0-02',
    name: 'line-ending checker passes',
    check: () => {
      if (!existsSync(join(repo, 'scripts', 'check-line-endings.mjs'))) return false;
      execFileSync(process.execPath, ['scripts/check-line-endings.mjs'], { cwd: repo, stdio: 'pipe' });
      return true;
    },
  },
  {
    id: 'G0-03',
    name: 'toolchain checker passes',
    check: () => {
      if (!existsSync(join(repo, 'scripts', 'check-toolchain.mjs'))) return false;
      execFileSync(process.execPath, ['scripts/check-toolchain.mjs'], { cwd: repo, stdio: 'pipe' });
      return true;
    },
  },
  {
    id: 'G0-04',
    name: 'evidence manifest checker passes',
    check: () => {
      const manifestPath = join(repo, 'benchmarks', 'baseline', 'fixture-manifest.json');
      if (!existsSync(manifestPath)) return false;
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.files)) return false;
      for (const file of manifest.files) {
        const actual = join(repo, file.path);
        if (!existsSync(actual)) return false;
        const digest = createHash('sha256').update(readFileSync(actual)).digest('hex');
        if (digest !== file.sha256) return false;
      }
      return true;
    },
  },
  {
    id: 'G0-05',
    name: 'traceability checker passes',
    check: () => {
      if (!existsSync(join(repo, 'scripts', 'check-traceability.mjs'))) return false;
      execFileSync(process.execPath, ['scripts/check-traceability.mjs'], { cwd: repo, stdio: 'pipe' });
      return true;
    },
  },
  {
    id: 'G0-06',
    name: 'required CI workflow/job names exist',
    check: () => {
      const ciPath = join(repo, '.github', 'workflows', 'ci.yml');
      const evidencePath = join(repo, '.github', 'workflows', 'evidence.yml');
      const protectionPath = join(repo, 'docs', 'governance', 'branch-protection.md');
      if (!existsSync(ciPath) || !existsSync(evidencePath) || !existsSync(protectionPath)) return false;
      const ci = readFileSync(ciPath, 'utf8');
      const evidence = readFileSync(evidencePath, 'utf8');
      const required = ['static', 'unit', 'accuracy', 'package-smoke'];
      for (const job of required) {
        if (!new RegExp(`^  ${job}:`, 'm').test(ci)) return false;
      }
      for (const job of ['performance', 'crossval', 'browser-smoke']) {
        if (!new RegExp(`^  ${job}:`, 'm').test(evidence)) return false;
      }
      return readFileSync(protectionPath, 'utf8').length > 0;
    },
  },
  {
    id: 'G0-07',
    name: 'baseline summary exists and classifies every command',
    check: () => {
      const resultsDir = join(repo, 'docs', 'baseline', 'results');
      if (!existsSync(resultsDir)) return false;
      const entries = execFileSync('git', ['-C', repo, 'ls-files', '-z', 'docs/baseline/results'], {
        encoding: 'buffer',
      }).toString('utf8').split('\0').filter(Boolean);
      const summaries = entries.filter(p => p.endsWith('summary.json')).sort();
      if (summaries.length === 0) return false;
      const summary = JSON.parse(readFileSync(join(repo, summaries[summaries.length - 1]), 'utf8'));
      if (summary.schemaVersion !== 1 || !Array.isArray(summary.commands)) return false;
      return summary.commands.length > 0 && summary.commands.every(c => typeof c.status === 'string');
    },
  },
];

const results = [];
let allPass = true;
if (stage !== '0') {
  console.error(`Unsupported stage: ${stage}`);
  process.exit(2);
}
for (const gate of GATES) {
  let ok = false;
  let error = '';
  try {
    ok = gate.check();
  } catch (err) {
    error = String(err && err.message ? err.message : err);
  }
  if (!ok) allPass = false;
  results.push({ id: gate.id, name: gate.name, pass: ok, error });
}

const out = JSON.stringify({
  schemaVersion: 1,
  stage,
  pass: allPass,
  gates: results,
  generatedAt: new Date().toISOString(),
}, null, 2);

if (jsonPath) writeFileSync(jsonPath, out + '\n');

for (const r of results) {
  console.log(`${r.pass ? 'PASS' : 'FAIL'} ${r.id} ${r.name}${r.error ? ` (${r.error})` : ''}`);
}
if (allPass) {
  console.log('Stage 0 gate: ALL PASS');
} else {
  console.log('Stage 0 gate: BLOCKING FAILURES');
}
process.exit(allPass ? 0 : 1);
