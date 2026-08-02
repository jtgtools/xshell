# XShell Stage 0 Baseline and Change-Control Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Establish a reproducible, traceable, and CI-enforced baseline before any numerical or public-contract behavior changes.

**Architecture:** Stage 0 changes repository controls and evidence infrastructure only. It creates an immutable audited baseline, normalizes source representation, pins the toolchain, records fixture and benchmark provenance, validates traceability, and installs blocking CI/release gates. No production TypeScript behavior may change in this stage.

**Tech Stack:** Git, Node.js 22.x, npm 10.x, TypeScript, Vitest, GitHub Actions, SHA-256 manifests, Markdown and CSV traceability files.

## Global Constraints

- Baseline source commit is `b331208` unless repository history proves that commit is unavailable; never silently substitute another commit.
- Production source behavior must remain byte-for-byte equivalent after LF normalization.
- All text files committed by Stage 0 use LF line endings and UTF-8 without BOM.
- Tool versions are pinned, not expressed as floating major ranges.
- CI must execute from a clean checkout and must not depend on globally installed packages.
- Existing reference JSON files and benchmark model inputs are immutable during Stage 0.
- Every Stage 0 commit cites one or more requirement IDs in its body.
- No release claim stronger than “audited baseline” is permitted.
- Requirements: `VNV-001`, `VNV-002`, `PERF-001`, `REL-001`, `REL-002`, `REL-003`, `REL-004`.
- Blocking gates: `G0-01` through `G0-06` in `docs/superpowers/traceability/release-gates.csv`.

## Binding Per-Task Red/Green Protocol

The following sequence is a blocking part of every task, even when a numbered step does not repeat it:

```text
1. Create or modify the focused contract/regression test before production code or controlled evidence generation.
2. Run the exact focused test command and retain output proving the intended assertion fails for the intended missing behavior.
3. Reject compile errors, missing dependencies, syntax errors, and infrastructure errors as invalid red evidence.
4. Implement only the behavior owned by the task.
5. Rerun the focused test, neighboring tests named by the task, and typecheck; all must pass.
6. Review the diff against the task file list and requirement IDs before committing.
```

Evidence-only and documentation tasks follow the same rule using a completeness, schema, provenance, or reproducibility contract test. A task may not be marked complete from manual inspection alone.

## Execution Order and Stop Conditions

Execute tasks in order. Stop immediately when any of these conditions occurs:

1. The current repository cannot identify commit `b331208`.
2. LF normalization changes non-whitespace content.
3. `npm ci` cannot reproduce `package-lock.json` on the pinned Node/npm versions.
4. A fixture checksum changes without an approved numerical-change record.
5. Traceability validation reports an orphan audit finding, requirement, verification item, or gate.
6. Baseline tests fail for reasons not already recorded in the baseline evidence report.

Do not “fix” baseline numerical failures in Stage 0. Record them exactly and defer correction to the stage that owns the requirement.

---

### Task 1: Record and Protect the Audited Baseline

**Requirements:** `REL-001`, `REL-004`, `VNV-002`

**Files:**
- Create: `docs/baseline/AUDITED_BASELINE.md`
- Create: `docs/baseline/source-manifest.json`
- Create: `scripts/capture-source-manifest.mjs`
- Modify: `.gitignore`
- Test: `test/repository_baseline.test.ts`

**Interfaces:**
- Consumes: Git repository containing commit `b331208`.
- Produces: `captureSourceManifest(rootDir, commit)` behavior exposed through the CLI `node scripts/capture-source-manifest.mjs --commit b331208 --output docs/baseline/source-manifest.json`.
- Produces: immutable Git tag `xshell-audited-baseline-2026-08-02` pointing exactly to `b331208`.

- [ ] **Step 1: Verify the audited commit exists and capture its identity**

Run:

```bash
git cat-file -e b331208^{commit}
git show -s --format='%H%n%T%n%P%n%an%n%ae%n%aI%n%s' b331208
```

Expected:

- first command exits `0`;
- full commit hash and metadata are printed;
- no tag is created yet.

- [ ] **Step 2: Write the failing baseline-manifest test**

Create `test/repository_baseline.test.ts`:

```ts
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
```

- [ ] **Step 3: Run the test and verify the expected failure**

Run:

```bash
npx vitest run test/repository_baseline.test.ts
```

Expected: FAIL because `docs/baseline/source-manifest.json` does not exist.

- [ ] **Step 4: Implement the source-manifest script**

Create `scripts/capture-source-manifest.mjs` with this exact contract:

```js
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { execFileSync } from 'node:child_process';

function arg(name) {
  const i = process.argv.indexOf(name);
  if (i < 0 || i + 1 >= process.argv.length) throw new Error(`Missing ${name}`);
  return process.argv[i + 1];
}

const commitInput = arg('--commit');
const output = arg('--output');
const commit = execFileSync('git', ['rev-parse', `${commitInput}^{commit}`], { encoding: 'utf8' }).trim();
const tree = execFileSync('git', ['rev-parse', `${commit}^{tree}`], { encoding: 'utf8' }).trim();
const paths = execFileSync('git', ['ls-tree', '-r', '--name-only', '-z', commit], { encoding: 'buffer' })
  .toString('utf8')
  .split('\0')
  .filter(Boolean)
  .sort();

const files = paths.map(path => {
  const bytes = execFileSync('git', ['show', `${commit}:${path}`], { encoding: 'buffer' });
  return {
    path,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length,
  };
});

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify({ schemaVersion: 1, auditedCommit: commit, tree, files }, null, 2)}\n`);
```

Do not hash `.git`, the current working tree, generated `dist`, or `node_modules`. The manifest must describe the Git object at the approved commit.

- [ ] **Step 5: Generate the manifest and baseline note**

Run:

```bash
node scripts/capture-source-manifest.mjs \
  --commit b331208 \
  --output docs/baseline/source-manifest.json
```

Generate `docs/baseline/AUDITED_BASELINE.md` with the exact Git hash by running:

```bash
BASELINE_COMMIT=$(git rev-parse b331208^{commit})
cat > docs/baseline/AUDITED_BASELINE.md <<EOF_BASELINE
# Audited Baseline

- Approved source commit: $BASELINE_COMMIT
- Immutable tag: `xshell-audited-baseline-2026-08-02`
- Audit date: `2026-08-02`
- Source manifest: `docs/baseline/source-manifest.json`
- Behavioral status: audited experimental baseline; not production-safe and not professional/design-grade.

The baseline contains known critical defects documented in
`docs/superpowers/traceability/audit-findings-map.csv`. No passing benchmark or
reference fixture overrides those findings.
EOF_BASELINE
```

- [ ] **Step 6: Run the baseline test**

Run:

```bash
npx vitest run test/repository_baseline.test.ts
```

Expected: PASS.

- [ ] **Step 7: Create the immutable annotated tag**

Run:

```bash
test "$(git rev-parse b331208^{commit})" = "$(git rev-parse b331208)"
git tag -a xshell-audited-baseline-2026-08-02 b331208 \
  -m "Audited xshell baseline before staged hardening"
test "$(git rev-list -n 1 xshell-audited-baseline-2026-08-02)" = "$(git rev-parse b331208^{commit})"
```

If the tag already exists, verify it points to the exact commit. Do not move or recreate it.

- [ ] **Step 8: Commit the baseline record**

```bash
git add docs/baseline/AUDITED_BASELINE.md docs/baseline/source-manifest.json \
  scripts/capture-source-manifest.mjs test/repository_baseline.test.ts
git commit -m "chore(baseline): record audited source snapshot" \
  -m "Requirements: REL-001, REL-004, VNV-002"
```

**Rollback point:** Delete only the new files and the local tag if the manifest describes the wrong commit. Never alter `b331208`.

**Reviewer checklist:**

- Tag resolves to `b331208`.
- Manifest hashes Git blobs, not working-tree files.
- Paths are sorted and unique.
- Baseline note contains no production-safety claim.

---

### Task 2: Normalize Line Endings Without Behavioral Changes

**Requirements:** `REL-001`

**Files:**
- Create: `.gitattributes`
- Create: `scripts/check-line-endings.mjs`
- Test: `test/line_endings.test.ts`
- Modify: all tracked text files only through Git renormalization

**Interfaces:**
- Consumes: Task 1 source baseline, immutable tag policy, and source-manifest conventions.
- Produces: repository policy `* text=auto eol=lf` with explicit binary exclusions.
- Produces: CLI `node scripts/check-line-endings.mjs` returning exit `0` only when tracked text files contain no CRLF or BOM.

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/line_endings.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/line_endings.test.ts
```

Expected: FAIL because the repository has no enforced `.gitattributes`/line-ending checker contract. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **Step 1: Create the line-ending policy**

Create `.gitattributes`:

```gitattributes
* text=auto eol=lf

*.png binary
*.jpg binary
*.jpeg binary
*.gif binary
*.webp binary
*.pdf binary
*.zip binary
*.tgz binary
*.gz binary
*.wasm binary
```

- [ ] **Step 2: Write the failing line-ending checker test**

Create `test/line_endings.test.ts`:

```ts
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('repository line endings', () => {
  it('uses LF without UTF-8 BOM in tracked text files', () => {
    expect(() => execFileSync(process.execPath, ['scripts/check-line-endings.mjs'], {
      stdio: 'pipe',
    })).not.toThrow();
  });
});
```

- [ ] **Step 3: Implement the checker**

Create `scripts/check-line-endings.mjs`:

```js
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const binaryExtensions = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.pdf', '.zip', '.tgz', '.gz', '.wasm',
]);
const paths = execFileSync('git', ['ls-files', '-z'], { encoding: 'buffer' })
  .toString('utf8').split('\0').filter(Boolean);
const failures = [];
for (const path of paths) {
  const dot = path.lastIndexOf('.');
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : '';
  if (binaryExtensions.has(ext)) continue;
  const data = readFileSync(path);
  if (data.length >= 3 && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) {
    failures.push(`${path}: UTF-8 BOM`);
  }
  if (data.includes(Buffer.from('\r\n'))) failures.push(`${path}: CRLF`);
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
```

- [ ] **Step 4: Renormalize and inspect the diff**

Run:

```bash
git add --renormalize .
git diff --cached --numstat
git diff --cached --ignore-space-at-eol --exit-code
```

Expected:

- first diff may show broad line-count changes;
- second command exits `0`, proving no non-EOL content changed.

If the second command does not exit `0`, reset and inspect every substantive difference before proceeding:

```bash
git reset
git restore .
```

- [ ] **Step 5: Run line-ending and full baseline checks**

```bash
node scripts/check-line-endings.mjs
npm run typecheck
npm test
npm run benchmark:accuracy
```

Expected: all commands exit `0`, or any pre-existing baseline failure is documented before proceeding.

- [ ] **Step 6: Commit normalization separately**

```bash
git add .gitattributes scripts/check-line-endings.mjs test/line_endings.test.ts
git add --renormalize .
git commit -m "chore(repo): normalize tracked text to LF" \
  -m "Requirement: REL-001"
```

**Rollback point:** Revert this commit wholesale if any substantive content changed.

**Reviewer checklist:**

- `git show --ignore-space-at-eol` contains only the three intentional new files.
- Binary files are not modified.
- Clean checkout on Linux and Windows reports no line-ending churn.

---

### Task 3: Pin and Verify the Toolchain

**Requirements:** `REL-002`

**Files:**
- Create: `.nvmrc`
- Create: `.npmrc`
- Create: `docs/baseline/toolchain.json`
- Create: `scripts/check-toolchain.mjs`
- Modify: `package.json`
- Modify: `package-lock.json`
- Test: `test/toolchain_policy.test.ts`

**Interfaces:**
- Consumes: Task 1 baseline identity plus the repository `package.json` and `package-lock.json`.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 3.
- Node runtime: exact major/minor line `22.18.0` unless an available Node 22 LTS patch is explicitly approved before implementation.
- npm package manager: exact `npm@10.9.3` unless paired Node distribution requires another approved 10.x patch.
- Produces CLI `node scripts/check-toolchain.mjs` that validates Node major, package-manager declaration, and exact devDependency versions.

- [ ] **Step 1: Determine available versions without editing files**

Run:

```bash
node --version
npm --version
npm view typescript version
npm view vitest version
npm view vite version
npm view playwright version
npm view tsx version
```

Record the exact selected versions in the task notes. Do not use caret (`^`) or tilde (`~`) ranges for pinned development tools.

- [ ] **Step 2: Write the failing policy test**

Create `test/toolchain_policy.test.ts`:

```ts
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
  packageManager?: string;
  engines?: { node?: string };
  devDependencies?: Record<string, string>;
};

describe('toolchain policy', () => {
  it('pins package manager and build/test tools exactly', () => {
    expect(pkg.packageManager).toMatch(/^npm@\d+\.\d+\.\d+$/);
    expect(pkg.engines?.node).toMatch(/^>=22\.\d+\.\d+ <23$/);
    for (const name of ['typescript', 'vitest', 'vite', 'playwright', 'tsx', '@types/node']) {
      expect(pkg.devDependencies?.[name], name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });
});
```

- [ ] **Step 3: Pin repository files**

Create `.nvmrc` with the approved exact Node version:

```text
22.18.0
```

Create `.npmrc`:

```ini
engine-strict=true
fund=false
audit=true
save-exact=true
```

Modify `package.json`:

```json
{
  "packageManager": "npm@10.9.3",
  "engines": {
    "node": ">=22.18.0 <23"
  }
}
```

Replace all six development dependency ranges with exact versions selected in Step 1. Run `npm install --package-lock-only` using the pinned Node/npm pair.

- [ ] **Step 4: Add the toolchain checker**

Create `scripts/check-toolchain.mjs`:

```js
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const requiredMajor = 22;
const actual = process.versions.node.split('.').map(Number);
if (actual[0] !== requiredMajor) {
  throw new Error(`Node ${requiredMajor}.x required; running ${process.versions.node}`);
}
if (!/^npm@\d+\.\d+\.\d+$/.test(pkg.packageManager ?? '')) {
  throw new Error('packageManager must pin an exact npm version');
}
for (const name of ['typescript', 'vitest', 'vite', 'playwright', 'tsx', '@types/node']) {
  const value = pkg.devDependencies?.[name];
  if (!/^\d+\.\d+\.\d+$/.test(value ?? '')) throw new Error(`${name} is not pinned exactly`);
}
mkdirSync('docs/baseline', { recursive: true });
writeFileSync('docs/baseline/toolchain.json', `${JSON.stringify({
  schemaVersion: 1,
  nodeRequired: pkg.engines.node,
  packageManager: pkg.packageManager,
  tools: Object.fromEntries(
    ['typescript', 'vitest', 'vite', 'playwright', 'tsx', '@types/node']
      .map(name => [name, pkg.devDependencies[name]])
  ),
}, null, 2)}\n`);
```

- [ ] **Step 5: Verify clean installation**

Run from a clean working tree:

```bash
rm -rf node_modules
npm ci
node scripts/check-toolchain.mjs
npm run typecheck
npm test
```

Expected: all commands exit `0`; `package-lock.json` remains unchanged after `npm ci`.

- [ ] **Step 6: Commit toolchain pinning**

```bash
git add .nvmrc .npmrc package.json package-lock.json \
  scripts/check-toolchain.mjs docs/baseline/toolchain.json test/toolchain_policy.test.ts
git commit -m "build: pin reproducible Node toolchain" \
  -m "Requirement: REL-002"
```

**Rollback point:** Restore the previous `package.json` and lockfile if clean `npm ci` cannot be reproduced.

**Reviewer checklist:**

- No caret or tilde remains for build/test dependencies.
- Node engine excludes Node 23+.
- `npm ci` does not rewrite the lockfile.
- `docs/baseline/toolchain.json` matches `package.json`.

---

### Task 4: Create Immutable Fixture and Benchmark Manifests

**Requirements:** `VNV-002`, `PERF-001`

**Files:**
- Create: `scripts/build-evidence-manifest.mjs`
- Create: `docs/baseline/reference-fixtures.sha256`
- Create: `docs/baseline/benchmark-inputs.sha256`
- Create: `docs/baseline/evidence-manifest.json`
- Test: `test/evidence_manifest.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3 baseline identity, normalized source tree, and pinned toolchain.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 4.
- CLI: `node scripts/build-evidence-manifest.mjs --write` writes deterministic manifests.
- CLI: `node scripts/build-evidence-manifest.mjs --check` exits nonzero on drift.
- Hash scope includes `benchmarks/reference/**/*.json`, `benchmarks/cases/**/*.ts`, `benchmarks/utils/**/*.ts`, `benchmarks/crossval/**/*.ts`, and `tools/reference/**/*.ts|md`.

- [ ] **Step 1: Write the failing manifest test**

```ts
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('baseline evidence manifest', () => {
  it('matches all controlled fixtures and benchmark inputs', () => {
    expect(() => execFileSync(process.execPath, [
      'scripts/build-evidence-manifest.mjs', '--check',
    ])).not.toThrow();
  });
});
```

Save as `test/evidence_manifest.test.ts` and run it. Expected: FAIL because the script is absent.

- [ ] **Step 2: Implement deterministic hashing**

The script must:

1. use `git ls-files` rather than recursive filesystem traversal;
2. hash raw bytes using SHA-256;
3. sort paths lexicographically;
4. write each line as the 64-character SHA-256 digest, two spaces, the repository-relative path, and a final newline;
5. store the current commit and manifest hashes in `evidence-manifest.json`;
6. make `--check` compare generated content in memory without rewriting files.

Use this core function:

```js
function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function manifestText(paths) {
  return paths.sort().map(path => `${sha256(readFileSync(path))}  ${path}`).join('\n') + '\n';
}
```

Do not normalize JSON, TypeScript, or Markdown before hashing.

- [ ] **Step 3: Generate and check manifests**

```bash
node scripts/build-evidence-manifest.mjs --write
node scripts/build-evidence-manifest.mjs --check
npx vitest run test/evidence_manifest.test.ts
```

Expected: all commands pass and a second `--write` produces no Git diff.

- [ ] **Step 4: Commit controlled evidence**

```bash
git add scripts/build-evidence-manifest.mjs test/evidence_manifest.test.ts \
  docs/baseline/reference-fixtures.sha256 \
  docs/baseline/benchmark-inputs.sha256 \
  docs/baseline/evidence-manifest.json
git commit -m "test(evidence): freeze baseline fixtures and benchmarks" \
  -m "Requirements: VNV-002, PERF-001"
```

**Rollback point:** Regenerate only when an approved numerical-change record explicitly authorizes fixture/input changes.

**Reviewer checklist:**

- `--check` never writes files.
- Manifest includes all 24 reference JSON fixtures.
- Generated timestamps are excluded so output is deterministic.

---

### Task 5: Enforce Traceability Consistency

**Requirements:** `VNV-001`, `REL-004`

**Files:**
- Create: `scripts/check-traceability.mjs`
- Create: `test/traceability.test.ts`
- Modify: `package.json`
- Modify only if checker discovers a real documentation defect: `docs/superpowers/traceability/*.csv`

**Interfaces:**
- Consumes: the approved specifications and all CSV files under `docs/superpowers/traceability/`.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 5.
- CLI: `node scripts/check-traceability.mjs`.
- npm script: `npm run check:traceability`.
- The checker recognizes IDs matching `P[0-2]-\d{2}`, `[A-Z]+-\d{3,4}`, `G[0-3]-\d{2}`, and `R-\d{3}`.

- [ ] **Step 1: Write the failing traceability test**

```ts
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('hardening traceability', () => {
  it('contains no orphan or unknown IDs', () => {
    expect(() => execFileSync(process.execPath, ['scripts/check-traceability.mjs']))
      .not.toThrow();
  });
});
```

- [ ] **Step 2: Implement a strict CSV parser and relationship checks**

The script must reject malformed row lengths and duplicate primary IDs. It must verify:

```text
Every audit finding -> at least one requirement
Every requirement -> at least one verification item or release gate
Every verification item -> only known requirements
Every release gate -> only known requirements and known evidence IDs when an ID is cited
Every risk control -> only known requirements
Every Stage value -> Stage 0, Stage 1, Stage 2, or Stage 3
```

Do not split CSV with `line.split(',')`. Implement quoted-field parsing or add a zero-runtime-dependency parser in the script itself. Production package dependencies must remain empty.

The command must print a compact success summary:

```text
Traceability OK: 21 findings, 121 requirements, 64 verification items, 30 risks, 40 gates
```

- [ ] **Step 3: Add the npm script**

Add to `package.json`:

```json
"check:traceability": "node scripts/check-traceability.mjs"
```

- [ ] **Step 4: Run and fix documentation only**

```bash
node scripts/check-traceability.mjs
npx vitest run test/traceability.test.ts
```

If the checker fails, correct the traceability source. Do not weaken the checker to preserve invalid rows.

- [ ] **Step 5: Commit traceability enforcement**

```bash
git add scripts/check-traceability.mjs test/traceability.test.ts package.json \
  docs/superpowers/traceability
git commit -m "test(traceability): enforce requirement evidence links" \
  -m "Requirements: VNV-001, REL-004"
```

**Reviewer checklist:**

- Parser handles quoted commas and escaped quotes.
- Unknown IDs fail with file, row, and column.
- All audit findings remain covered.

---

### Task 6: Capture Baseline Verification and Performance Evidence

**Requirements:** `PERF-001`, `VNV-002`

**Files:**
- Create: `scripts/capture-baseline-evidence.mjs`
- Create: `docs/baseline/results/README.md`
- Create at execution time: one subdirectory under `docs/baseline/results/` named with the UTC basic timestamp followed by the first 12 characters of the source commit; place `summary.json` and command logs in that directory
- Modify: `package.json`
- Test: `test/baseline_evidence_runner.test.ts`

**Interfaces:**
- Consumes: Tasks 3–5 pinned commands, evidence manifests, and traceability checks.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 6.
- CLI: `npm run evidence:baseline`.
- Each command receives a separate log and status record.
- Status enum: `pass | fail | timeout | infrastructureError | notRun`.
- Performance values are observations tied to hardware/environment, never universal thresholds.

- [ ] **Step 1: Write the runner test using a temporary output directory**

The test must invoke the script with a fast injected command list:

```ts
const commands = JSON.stringify([
  { id: 'pass', command: process.execPath, args: ['-e', 'console.log("ok")'], timeoutMs: 5000 },
  { id: 'fail', command: process.execPath, args: ['-e', 'process.exit(3)'], timeoutMs: 5000 },
]);
```

Assert that the resulting `summary.json` records one `pass` and one `fail`, preserves exit code `3`, and retains both logs.

- [ ] **Step 2: Implement isolated command execution**

Default command inventory:

```js
const defaultCommands = [
  { id: 'typecheck', command: 'npm', args: ['run', 'typecheck'], timeoutMs: 300_000 },
  { id: 'build', command: 'npm', args: ['run', 'build'], timeoutMs: 300_000 },
  { id: 'tests', command: 'npm', args: ['test'], timeoutMs: 900_000 },
  { id: 'benchmark-accuracy', command: 'npm', args: ['run', 'benchmark:accuracy'], timeoutMs: 900_000 },
  { id: 'benchmark-assert', command: 'npm', args: ['run', 'benchmark:assert'], timeoutMs: 1_800_000 },
  { id: 'crossval', command: 'npm', args: ['run', 'crossval'], timeoutMs: 1_800_000 },
  { id: 'package-smoke', command: 'npm', args: ['run', 'smoke:package'], timeoutMs: 600_000 },
  { id: 'browser-smoke', command: 'npm', args: ['run', 'smoke:browser'], timeoutMs: 600_000 },
];
```

Record at minimum:

```ts
interface BaselineRunSummary {
  schemaVersion: 1;
  runId: string;
  sourceCommit: string;
  dirty: boolean;
  startedAt: string;
  endedAt: string;
  platform: NodeJS.Platform;
  arch: string;
  node: string;
  cpuModel: string;
  logicalCpuCount: number;
  totalMemoryBytes: number;
  commands: Array<{
    id: string;
    status: 'pass' | 'fail' | 'timeout' | 'infrastructureError' | 'notRun';
    exitCode?: number;
    signal?: string;
    wallTimeMs: number;
    stdoutLog: string;
    stderrLog: string;
  }>;
}
```

Use `spawn`, not `exec`, so output is streamed to files without an unbounded memory buffer.

- [ ] **Step 3: Add scripts and run baseline capture**

Add:

```json
"evidence:baseline": "node scripts/capture-baseline-evidence.mjs"
```

Run only on a clean checkout:

```bash
npm ci
npm run evidence:baseline
```

A failed or timed-out command is evidence and must remain in the report. The script itself should exit nonzero when any required command is not `pass`, but it must finish writing the summary first.

- [ ] **Step 4: Document interpretation**

Create `docs/baseline/results/README.md` explaining:

- hardware and toolchain are part of every performance observation;
- timeouts are not passes;
- missing Playwright/browser infrastructure is an infrastructure error;
- no baseline result implies production safety;
- generated run folders are retained as evidence, not routinely edited.

- [ ] **Step 5: Commit runner and the approved baseline run**

```bash
git add scripts/capture-baseline-evidence.mjs test/baseline_evidence_runner.test.ts \
  package.json docs/baseline/results
git commit -m "test(baseline): retain verification and timing evidence" \
  -m "Requirements: PERF-001, VNV-002"
```

**Reviewer checklist:**

- Each command runs in its own child process.
- Timeout kills the process tree.
- Partial progress survives later failures.
- Summary records dirty-tree state.

---

### Task 7: Install Blocking Continuous Integration

**Requirements:** `REL-003`, `REL-004`

**Files:**
- Create: `.github/workflows/ci.yml`
- Create: `.github/workflows/evidence.yml`
- Create: `.github/CODEOWNERS`
- Create: `docs/governance/branch-protection.md`
- Modify: `package.json`

- Test: `test/ci_contract.test.ts`

**Interfaces:**
- Consumes: Tasks 2–6 deterministic local commands and retained-evidence conventions.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 7.
- Required fast CI jobs: `static`, `unit`, `accuracy`, `package-smoke`.
- Scheduled/manual heavy jobs: `performance`, `crossval`, `browser-smoke`.
- CI artifacts retain logs and reports even when jobs fail.

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/ci_contract.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/ci_contract.test.ts
```

Expected: FAIL because the required CI workflows, required jobs, CODEOWNERS contract, and local-equivalent scripts do not all exist. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **Step 1: Add deterministic local CI scripts**

Add to `package.json`:

```json
"verify:static": "npm run check:traceability && node scripts/check-line-endings.mjs && npm run check:errors && npm run typecheck && npm run build",
"verify:pr": "npm run verify:static && npm test && npm run benchmark:accuracy && npm run smoke:package"
```

Do not include wall-clock performance assertions in `verify:pr`.

- [ ] **Step 2: Create `.github/workflows/ci.yml`**

Use this job structure:

```yaml
name: CI
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  static:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: npm
      - run: npm ci
      - run: npm run verify:static
  unit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version-file: .nvmrc, cache: npm }
      - run: npm ci
      - run: npm test
  accuracy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version-file: .nvmrc, cache: npm }
      - run: npm ci
      - run: npm run benchmark:accuracy
  package-smoke:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version-file: .nvmrc, cache: npm }
      - run: npm ci
      - run: npm run smoke:package
```

Pin third-party GitHub Actions to immutable commit SHAs before merging. The version tags above communicate intent only.

- [ ] **Step 3: Create `.github/workflows/evidence.yml`**

Trigger on `workflow_dispatch` and weekly schedule. Give each heavy command its own job and artifact upload. Use job timeouts:

```yaml
timeout-minutes: 45
```

Required jobs:

- `performance`: `npm run benchmark:assert`;
- `crossval`: `npm run crossval`;
- `browser-smoke`: install Playwright Chromium, then `npm run smoke:browser`.

- [ ] **Step 4: Add ownership and branch policy**

Before creating `.github/CODEOWNERS`, obtain confirmed GitHub user or team handles for the repository maintainer, numerical reviewer, solver reviewer, API reviewer, and quality reviewer. Stop this task if any required handle is unknown. Export them and generate the file without invented names:

```bash
: "${REPOSITORY_MAINTAINER:?confirmed GitHub handle required}"
: "${NUMERICAL_REVIEWER:?confirmed GitHub handle required}"
: "${SOLVER_REVIEWER:?confirmed GitHub handle required}"
: "${API_REVIEWER:?confirmed GitHub handle required}"
: "${QUALITY_REVIEWER:?confirmed GitHub handle required}"
cat > .github/CODEOWNERS <<EOF_CODEOWNERS
* $REPOSITORY_MAINTAINER
/elements/ $NUMERICAL_REVIEWER $REPOSITORY_MAINTAINER
/solver/ $SOLVER_REVIEWER $REPOSITORY_MAINTAINER
/assembly/contact.ts $NUMERICAL_REVIEWER $REPOSITORY_MAINTAINER
/core/types.ts $API_REVIEWER $REPOSITORY_MAINTAINER
/docs/superpowers/traceability/ $QUALITY_REVIEWER $REPOSITORY_MAINTAINER
EOF_CODEOWNERS
```

Verify every written handle resolves on GitHub before enabling required review.

Document exact branch-protection settings in `docs/governance/branch-protection.md`:

- require pull request;
- require one approval generally and independent numerical approval for Class A/B changes;
- dismiss stale approvals;
- require `static`, `unit`, `accuracy`, and `package-smoke`;
- require conversation resolution;
- prohibit force pushes and branch deletion;
- administrators do not bypass required checks for release branches.

- [ ] **Step 5: Validate workflow syntax and local equivalent**

Run:

```bash
npm run verify:pr
```

Then open a draft pull request and confirm all four required jobs start from a clean checkout.

- [ ] **Step 6: Commit CI controls**

```bash
git add .github package.json docs/governance/branch-protection.md
git commit -m "ci: enforce baseline verification and review gates" \
  -m "Requirements: REL-003, REL-004"
```

**Reviewer checklist:**

- Workflow permissions are read-only unless a specific write is justified.
- Third-party action references are SHA-pinned.
- Heavy jobs cannot block every PR because of hardware variance, but are mandatory before releases.
- CODEOWNERS names exist before branch protection is activated.

---

### Task 8: Implement the Stage 0 Gate and Close the Baseline Stage

**Requirements:** all Stage 0 requirements

**Files:**
- Create: `scripts/check-release-gate.mjs`
- Create: `docs/baseline/STAGE_0_CLOSURE.md`
- Modify: `package.json`
- Modify: `docs/superpowers/README.md`
- Modify: specification status lines in `docs/superpowers/specs/*.md`
- Test: `test/release_gate.test.ts`

**Interfaces:**
- Consumes: all outputs and evidence from Tasks 1–7 and Stage 0 gates `G0-01` through `G0-06`.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 8.
- CLI: `node scripts/check-release-gate.mjs --stage 0`.
- npm script: `npm run gate:stage0`.
- Output is machine-readable JSON when `OUTPUT_PATH` is set and the command is run as `node scripts/check-release-gate.mjs --stage 0 --json "$OUTPUT_PATH"`.

- [ ] **Step 1: Write the failing gate test**

The test must create a temporary mocked evidence directory and prove:

- a missing manifest causes failure;
- an altered fixture causes failure;
- a traceability error causes failure;
- all valid evidence produces a pass.

Use dependency injection through CLI options rather than editing real repository evidence.

- [ ] **Step 2: Implement Stage 0 gate checks**

For `--stage 0`, the script must execute and record:

```text
G0-01 baseline tag resolves to approved commit
G0-02 line-ending checker passes
G0-03 toolchain checker passes
G0-04 evidence manifest checker passes
G0-05 traceability checker passes
G0-06 required CI workflow/job names exist and branch-protection evidence confirms they are active
Supplementary evidence check: baseline summary exists and classifies every command
```

Return exit `1` if any blocking gate is not `pass`. Do not infer pass from a missing file.

- [ ] **Step 3: Add npm command and run the fresh gate**

Add:

```json
"gate:stage0": "node scripts/check-release-gate.mjs --stage 0"
```

Run:

```bash
npm ci
npm run gate:stage0
npm run verify:pr
```

- [ ] **Step 4: Verify approved-document metadata**

Run:

```bash
for file in docs/superpowers/specs/*.md; do
  grep -q '^\*\*Status:\*\* Approved 2026-08-02$' "$file" || {
    echo "approval metadata missing: $file" >&2
    exit 1
  }
done

grep -q '^All six specifications were approved on 2026-08-02\.$' docs/superpowers/README.md
```

Expected: exit `0`. Do not rewrite approval dates during implementation; approval metadata is part of the controlled specification baseline.

- [ ] **Step 5: Write the closure record**

Create `docs/baseline/STAGE_0_CLOSURE.md` with:

- source commit and closure commit;
- each gate ID and evidence path;
- baseline commands and statuses;
- known baseline defects explicitly carried into Stage 1;
- statement that no production numerical behavior changed;
- approver and reviewer fields using actual names or `Not yet signed`—never invent names.

- [ ] **Step 6: Commit Stage 0 closure**

```bash
git add scripts/check-release-gate.mjs test/release_gate.test.ts package.json \
  docs/baseline/STAGE_0_CLOSURE.md docs/superpowers
git commit -m "docs(stage0): close reproducible baseline gate" \
  -m "Requirements: VNV-001, VNV-002, PERF-001, REL-001, REL-002, REL-003, REL-004"
```

- [ ] **Step 7: Verify the final Stage 0 state**

```bash
git status --short
npm run gate:stage0
git diff xshell-audited-baseline-2026-08-02..HEAD -- api.ts core assembly elements solver postprocess index.ts
```

Expected:

- clean Git status;
- Stage 0 gate passes;
- no production source diff except line-ending normalization proven equivalent.

**Reviewer checklist:**

- Every G0 gate has retained evidence.
- Stage 1 defects remain open, not falsely closed.
- No functional source changes are hidden in the normalization commit.

---

## Stage 0 Completion Evidence

The implementing agent must attach:

1. `git rev-parse xshell-audited-baseline-2026-08-02^{commit}`;
2. output of `npm run gate:stage0`;
3. output of `npm run verify:pr`;
4. latest baseline `summary.json`;
5. `git diff --ignore-space-at-eol xshell-audited-baseline-2026-08-02..HEAD`;
6. pull-request URL and review approvals.

Stage 1 may begin only after every blocking Stage 0 gate is passed or a formally approved deviation identifies the gate, owner, expiry, and compensating control.
