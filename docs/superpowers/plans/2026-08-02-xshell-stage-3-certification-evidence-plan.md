# XShell Stage 3 Certification-Grade Evidence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an independently reproducible assurance bundle showing that every supported numerical, solver, contact, result, performance, and public-contract claim is backed by controlled evidence suitable for external technical assessment.

**Architecture:** Stage 3 does not add broad new analysis features. It freezes the professional v1.0 scope, regenerates independent references with a pinned CalculiX binary, adds a second independent evidence source for every major claim, proves release gates detect seeded defects, expands contact/equilibrium/performance qualification, quantifies platform variation, and produces a reproducible evidence bundle for independent review. “Certification-grade candidate” describes evidence maturity only; it is not a certification claim.

**Tech Stack:** TypeScript, Node.js, npm, Vitest, CalculiX 2.23, external analytical/published reference data, mutation runners, containerized or otherwise pinned build environments, SHA-256 manifests, JSON/CSV/Markdown evidence.

## Global Constraints

- Begin from the exact approved `v1.0.0` tag with all Stage 0–2 gates passing.
- Supported functional scope is frozen. New element families, material nonlinearities, geometric nonlinearity, dynamics, and design-code checks are excluded.
- All external executables and reference sources require provenance, version, checksum, license/usage notes, and exact invocation.
- Reference generation and XShell comparison must be separate commands and separate artifacts.
- Verification code that claims independence may not import production formulation/recovery helpers.
- Every evidence item records source commit, toolchain, environment, input hash, output hash, acceptance rule, and status.
- Mutation success means the seeded defect is detected by a required gate; a mutation that survives blocks certification-grade closure.
- Platform variation must be measured, not assumed deterministic.
- Independent reviewers must not be the author of the critical code under review.
- The words “certified,” “approved by,” or equivalent remain prohibited until a named external body/process has completed assessment.
- Requirements: `SAF-015`, `API-014`, `NUM-013`, `NUM-014`, `SOL-013`, `SOL-014`, `CNT-009`, `RES-010`, `VNV-014`–`VNV-017`, `PERF-007`, `REL-011`–`REL-014`, `DOC-006`.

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

## External Prerequisites

Before Task 2 execution, obtain a legally distributable or locally installed CalculiX 2.23 executable for each intended reference platform. The implementation agent must not download an unverified binary from an arbitrary mirror. Acceptable acquisition sources and checksum approval are recorded by the project owner. If CalculiX 2.23 is unavailable, stop and open a deviation proposing an approved replacement version; do not silently use another version.

---

### Task 1: Create the Certification Evidence Data Model and Archive Schemas

**Requirements:** `API-014`, `REL-011`, `VNV-017`

**Files:**
- Create: `evidence/schemas/evidence-item-v1.schema.json`
- Create: `evidence/schemas/campaign-v1.schema.json`
- Create: `evidence/schemas/tool-provenance-v1.schema.json`
- Copy/freeze: `schemas/analysis-request-v1.schema.json`
- Copy/freeze: `schemas/analysis-result-v2.schema.json`
- Create: `scripts/check-evidence-schema.mjs`
- Create: `test/stage3_evidence_schema.test.ts`

**Interfaces:**
- Consumes: the passed professional-v1.0 gate, approved specifications, and all machine-readable traceability files.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 1.

```ts
interface EvidenceItemV1 {
  schemaVersion: 1;
  evidenceId: string;
  requirementIds: string[];
  verificationIds: string[];
  sourceCommit: string;
  inputArtifacts: ArtifactDigest[];
  outputArtifacts: ArtifactDigest[];
  tools: ToolProvenance[];
  environment: EnvironmentRecord;
  method: string;
  acceptance: string;
  status: 'pass'|'fail'|'timeout'|'resourceLimit'|'infrastructureFailure'|'notRun';
  deviations: string[];
}
```

- [ ] **Step 1: Write schema validation tests**

Test valid evidence, missing requirement IDs, unknown status, malformed digest, unsafe schema version, and unrecognized properties. Require `additionalProperties: false` at every controlled record.

- [ ] **Step 2: Implement a zero-dependency JSON-schema subset checker or use build-only tooling**

Runtime package dependencies must remain empty. A development-only schema validator may be pinned if approved, but evidence validation must be reproducible. Prefer a project-owned checker supporting the exact schema features used.

- [ ] **Step 3: Archive public schemas immutably**

Store schema hashes and a manifest. Future changes create new versioned files; never rewrite archived schemas.

- [ ] **Step 4: Add evidence index rules**

Every evidence directory contains `evidence.json` validated by the schema and referenced from `evidence/index.csv`.

- [ ] **Step 5: Run and commit**

```bash
npx vitest run test/stage3_evidence_schema.test.ts
node scripts/check-evidence-schema.mjs --all
git add evidence/schemas schemas scripts/check-evidence-schema.mjs \
  test/stage3_evidence_schema.test.ts
git commit -m "feat(assurance): define immutable evidence schemas" \
  -m "Requirements: API-014, REL-011, VNV-017"
```

---

### Task 2: Pin and Verify CalculiX 2.23

**Requirements:** `VNV-014`, `REL-011`, `VNV-017`

**Files:**
- Create: `tools/reference/calculix/README.md`
- Create: `tools/reference/calculix/tool-provenance.json`
- Create: `scripts/verify-calculix.mjs`
- Create: `test/stage3_calculix_provenance.test.ts`
- Do not commit proprietary/restricted binary unless license and repository policy explicitly permit it.

**Interfaces:**
- Consumes: Task 1 evidence schemas plus a locally supplied CalculiX 2.23 executable and its distribution provenance.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 2.
- Environment variable: `XSHELL_CCX_PATH` points to the approved executable.
- CLI: `node scripts/verify-calculix.mjs --path "$XSHELL_CCX_PATH"`.
- Required version output contains approved `2.23` identity.

- [ ] **Step 1: Record approved acquisition source**

Generate `tool-provenance.json` from verified execution data. Before running the generator, set `XSHELL_CCX_PATH`, `XSHELL_CCX_APPROVED_SOURCE`, and `XSHELL_CCX_LICENSE_NOTE` to values approved by the project owner. The generator must write schema version `1`, tool name `CalculiX ccx`, version `2.23`, the actual `process.platform`/`process.arch`, the approved source description, verified license note, raw-binary SHA-256, and the exact version command using the resolved executable path. It must refuse empty environment values and must not accept a caller-supplied checksum; the checksum is computed from the executable.

- [ ] **Step 2: Write failing provenance tests**

Tests reject wrong version, wrong checksum, missing executable, executable path that is a directory, and version-command failure.

- [ ] **Step 3: Implement executable verification**

The script:

1. resolves a real file;
2. hashes raw bytes;
3. compares approved SHA-256;
4. invokes version command with timeout;
5. records stdout/stderr;
6. exits nonzero on any mismatch.

- [ ] **Step 4: Verify on every reference-generation platform**

Each platform receives a separate provenance record and hash. Do not assume Windows and Linux binaries are byte-identical.

- [ ] **Step 5: Commit provenance, not an unapproved binary**

```bash
git add tools/reference/calculix scripts/verify-calculix.mjs \
  test/stage3_calculix_provenance.test.ts
git commit -m "chore(reference): pin CalculiX 2.23 provenance" \
  -m "Requirements: VNV-014, REL-011, VNV-017"
```

**Stop condition:** If a verified binary is not available, stop Stage 3 implementation after this task’s documentation scaffolding and request the binary/provenance from the project owner.

---

### Task 3: Regenerate All CalculiX References From Controlled Inputs

**Requirements:** `VNV-014`, `VNV-017`, `REL-011`, `REL-013`

**Files:**
- Modify: `tools/reference/generateAll.ts`
- Modify: `tools/reference/cases/generateCase.ts`
- Create: `tools/reference/runCalculix.ts`
- Create: `tools/reference/referenceManifest.ts`
- Create: `test/stage3_reference_regeneration.test.ts`
- Generate: one campaign directory under `evidence/references/calculix-2.23/`, named by UTC basic timestamp plus the first 12 source-commit characters
- Do not overwrite `benchmarks/reference/*.json` until comparison and review pass.

- Modify: `package.json`

**Interfaces:**
- Consumes: Task 2 verified CalculiX tool record and the controlled input decks/fixture manifest.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 3.

```ts
interface ReferenceGenerationRecord {
  caseId: string;
  inputDeckSha256: string;
  rawOutputSha256: Record<string, string>;
  normalizedFixtureSha256: string;
  calculixProvenanceSha256: string;
  generatorCommit: string;
  parserVersion: string;
  status: CaseStatus;
}
```

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/stage3_reference_regeneration.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/stage3_reference_regeneration.test.ts
```

Expected: FAIL because controlled deck generation, raw-output retention, provenance records, and atomic fixture comparison are not implemented. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **TDD precondition C: Register exact reference-pipeline commands**

Add these scripts before executing the pipeline:

```json
"reference:decks": "tsx tools/reference/generateAll.ts",
"reference:execute": "tsx tools/reference/runCalculix.ts",
"reference:normalize": "tsx tools/reference/referenceManifest.ts normalize",
"reference:compare-existing": "tsx tools/reference/referenceManifest.ts compare"
```

`generateAll.ts`, `runCalculix.ts`, and `referenceManifest.ts` must parse the argument forms used later in this task and exit nonzero on unknown/missing arguments.

- [ ] **Step 1: Make deck generation deterministic**

Generate each `.inp` twice and assert byte equality. Remove timestamps, random temporary names, locale-dependent numeric formatting, and platform-specific line endings.

- [ ] **Step 2: Separate generation, execution, parsing, and normalization**

Commands:

```bash
CAMPAIGN_DIR="evidence/references/calculix-2.23/$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short=12 HEAD)"
DECK_DIR="$CAMPAIGN_DIR/decks"
RAW_DIR="$CAMPAIGN_DIR/raw"
NORMALIZED_DIR="$CAMPAIGN_DIR/normalized"
npm run reference:decks -- --output "$DECK_DIR"
npm run reference:execute -- --decks "$DECK_DIR" --output "$RAW_DIR" --ccx "$XSHELL_CCX_PATH"
npm run reference:normalize -- --raw "$RAW_DIR" --output "$NORMALIZED_DIR"
npm run reference:compare-existing -- --generated "$NORMALIZED_DIR" --committed benchmarks/reference
```

A later step may not run if an earlier artifact is absent or checksum-mismatched.

- [ ] **Step 3: Retain complete raw outputs**

Keep deck, `.dat`, `.frd`, stdout, stderr, exit status, command, and environment. Parser tests use retained raw output.

- [ ] **Step 4: Compare generated versus committed fixtures**

Report every quantity delta. Differences require classification:

```text
identical
format-only normalization
approved correction
unexpected difference
```

Unexpected differences block fixture replacement.

- [ ] **Step 5: Review and update committed fixtures atomically**

Only after independent reviewer approval, replace all approved fixtures in one dedicated commit with manifest and comparison report. Do not mix engine source changes.

- [ ] **Step 6: Run strict XShell comparison against regenerated fixtures**

```bash
npm run crossval:strict -- --fixture-dir "$NORMALIZED_DIR"
```

- [ ] **Step 7: Commit evidence and approved fixture update**

```bash
git add tools/reference test/stage3_reference_regeneration.test.ts evidence/references \
  benchmarks/reference
git commit -m "test(reference): regenerate fixtures with pinned CalculiX 2.23" \
  -m "Requirements: VNV-014, VNV-017, REL-011, REL-013"
```

---

### Task 4: Add a Second Independent Evidence Source for Every Major Claim

**Requirements:** `VNV-015`, `NUM-014`, `SOL-013`, `DOC-006`

**Files:**
- Create: `docs/verification/external-reference-register.csv`
- Create: `benchmarks/external/*.ts`
- Create: one directory per registered source under `evidence/references/external/`, using the exact `Source ID` from `external-reference-register.csv`
- Create: `test/stage3_external_reference.test.ts`

**Interfaces:**
- Consumes: Task 1 evidence model, Stage 2 supported-claim register, and approved independent external sources.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 4.
- Major claim categories: MITC4 membrane, MITC4 bending/shear, DKT bending, orthotropic transformation, thermal action, direct solver, PCG, elastic foundation, line spring, unilateral contact, equilibrium.
- Each category requires at least one source beyond CalculiX: published benchmark, closed-form solution, independently coded calculation, or another approved solver.

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/stage3_external_reference.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/stage3_external_reference.test.ts
```

Expected: FAIL because the external-reference register lacks complete second-source coverage and executable comparisons. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **Step 1: Build the reference register**

Columns:

```text
Source ID,Claim category,Citation/identifier,Exact problem,Reference values,
Units,License/use note,Independence statement,Implementation file,Tolerance rationale,Reviewer
```

Use primary papers, recognized texts, or official software documentation. Record exact edition/page/equation where applicable.

- [ ] **Step 2: Implement independent benchmark calculations**

Independent scripts must not import production element, constitutive, recovery, solver, or support-force helpers. Shared primitive arithmetic is allowed only if it cannot encode the claim being checked.

- [ ] **Step 3: Add provenance and tolerance records**

Each reference value includes source transformation, unit conversion, interpolation/extraction method, and uncertainty. Do not transcribe chart values without documenting digitization uncertainty.

- [ ] **Step 4: Run tests and complete coverage check**

The test fails if any major claim category lacks a second source.

- [ ] **Step 5: Commit**

```bash
npx vitest run test/stage3_external_reference.test.ts
git add docs/verification/external-reference-register.csv benchmarks/external \
  evidence/references/external test/stage3_external_reference.test.ts
git commit -m "test(assurance): add second-source numerical evidence" \
  -m "Requirements: VNV-015, NUM-014, SOL-013, DOC-006"
```

---

### Task 5: Document Every Formulation and Numerical Assumption

**Requirements:** `NUM-013`, `NUM-014`, `DOC-006`

**Files:**
- Create: `docs/validation-manual/formulations/mitc4.md`
- Create: `docs/validation-manual/formulations/dkt.md`
- Create: `docs/validation-manual/formulations/materials-thermal.md`
- Create: `docs/validation-manual/formulations/supports-contact.md`
- Create: `docs/validation-manual/formulations/solvers.md`
- Create: `docs/validation-manual/formulations/results-equilibrium.md`
- Test: `test/stage3_formulation_docs.test.ts`

**Interfaces:**
- Consumes: Task 1 archive schemas, approved numerical specifications, production source, and verification IDs.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 5.
- Each document contains sections: scope, DOFs/signs, interpolation, integration, constitutive assumptions, coordinate transforms, stabilization, loads, recovery, limitations, requirements, verification IDs, references.

- [ ] **Step 1: Write a documentation completeness test**

The test checks required headings, requirement IDs, verification IDs, and links to source files. It also rejects unresolved placeholders.

- [ ] **Step 2: Document MITC4 and DKT literally**

Include equations and exact code mapping. State DKT transverse shear remains unsupported. Any future DKT shear requires a separate approved specification, equilibrium derivation, and validation campaign; do not include speculative implementation steps here.

- [ ] **Step 3: Document solver mathematical conditions**

State matrix symmetry/SPD assumptions, IC(0) conditions, PCG termination, direct factorization, resource selection, and known conditioning limits.

- [ ] **Step 4: Cross-review source versus documents**

Numerical reviewer signs mapping of equations to implementation functions. Differences block closure.

- [ ] **Step 5: Commit**

```bash
npx vitest run test/stage3_formulation_docs.test.ts
git add docs/validation-manual/formulations test/stage3_formulation_docs.test.ts
git commit -m "docs(assurance): document implemented numerical formulations" \
  -m "Requirements: NUM-013, NUM-014, DOC-006"
```

---

### Task 6: Build a Seeded-Defect and Mutation Detection Campaign

**Requirements:** `SAF-015`, `VNV-016`, `REL-011`

**Files:**
- Create: `tools/mutation/mutations.ts`
- Create: `tools/mutation/applyMutation.ts`
- Create: `tools/mutation/runner.ts`
- Create: `tools/mutation/types.ts`
- Create: `test/stage3_mutation_runner.test.ts`
- Generate: one campaign directory under `evidence/mutations/`, named by UTC basic timestamp plus the first 12 source-commit characters

- Modify: `package.json`

**Interfaces:**
- Consumes: Task 1 evidence schemas and the complete Stage 2 automated verification suite.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 6.

```ts
interface MutationDefinition {
  id: string;
  category: 'sign'|'rotation'|'indexing'|'stiffness'|'load'|'recovery'|'contact'|'solver'|'validation';
  targetFile: string;
  apply(source: string): string;
  expectedDetectingGates: string[];
}
```

- [ ] **Step 1: Test mutation runner isolation**

The runner creates a temporary Git worktree or clean copy per mutation, applies exactly one mutation, runs named gates, records results, and removes the workspace. It must never alter the main working tree.

- [ ] **Step 1A: Register the mutation campaign command**

Add exactly:

```json
"mutation:campaign": "tsx tools/mutation/runner.ts"
```

The runner must support the output-directory and source-commit controls defined by this task and must never mutate the primary worktree in place.

- [ ] **Step 2: Define mandatory mutations**

At minimum:

```text
flip MITC4 curvature sign
remove compatible-spin ux coupling
swap DKT rx/ry mapping
allow DOF 6
remove NaN validation for one field
truncate element ID to Int32
omit foundation force from equilibrium
return stale contact solution
replace IC(0) with indefinite ILU path
relax PCG convergence to iteration-only
reverse pressure sign
omit thermal recovery correction
```

- [ ] **Step 3: Predeclare expected gate detection**

Do not choose detecting gates after seeing results. Every mutation lists at least one specific unit/benchmark/crossval/release gate expected to fail.

- [ ] **Step 4: Execute campaign and classify survivors**

A mutation survives when all expected gates pass. Every survivor blocks Stage 3 and requires a new/improved test, then rerun the complete campaign.

- [ ] **Step 5: Commit framework and final passing campaign**

```bash
npx vitest run test/stage3_mutation_runner.test.ts
npm run mutation:campaign
git add tools/mutation test/stage3_mutation_runner.test.ts evidence/mutations package.json
git commit -m "test(assurance): prove gates detect seeded numerical defects" \
  -m "Requirements: SAF-015, VNV-016, REL-011"
```

---

### Task 7: Execute the Extended Contact Qualification Campaign

**Requirements:** `CNT-009`, `PERF-007`, `VNV-015`

**Files:**
- Create: `benchmarks/contact/uplift.ts`
- Create: `benchmarks/contact/partialContact.ts`
- Create: `benchmarks/contact/recontact.ts`
- Create: `benchmarks/contact/symmetry.ts`
- Create: `benchmarks/contact/difficultActiveSet.ts`
- Create: `docs/validation-manual/contact-validation.md`
- Generate: one campaign directory under `evidence/contact/`, named by UTC basic timestamp plus the first 12 source-commit characters

- Test: `test/stage3_contact_campaign.test.ts`

- Create: `benchmarks/contact/run.ts`

- Modify: `package.json`

**Interfaces:**
- Consumes: Task 1 campaign schema plus the Stage 2 contact driver, diagnostics, and qualification cases.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 7.
- Required dimensions: support family, mesh, load level/path, solver, active-set history, active counts, violation norm, resultant, displacement, symmetry metric, status.

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/stage3_contact_campaign.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/stage3_contact_campaign.test.ts
```

Expected: FAIL because the required contact cases, independent comparisons, sensitivity dimensions, and classified outputs are not implemented. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **TDD precondition C: Register the contact qualification command**

Add exactly:

```json
"benchmark:contact-certification": "tsx benchmarks/contact/run.ts"
```

`run.ts` must discover only the five case modules listed in this task, execute them in deterministic ID order, write the Stage 3 campaign schema, and return nonzero for any non-pass required case.

- [ ] **Step 1: Define cases and acceptance before execution**

Include:

- full uplift with proper mechanism classification;
- partial foundation contact;
- nodal spring release;
- line-spring contact refinement;
- symmetric model/load preserving symmetric active state;
- unload/reload modeled as independent linear load states where method permits;
- known active-set cycle/stagnation challenge;
- rotated foundation/support orientation.

- [ ] **Step 2: Add independent comparison**

For each case use analytical contact bounds, CalculiX contact/support model when technically comparable, another approved solver, or independently integrated support resultants. Document model differences.

- [ ] **Step 3: Run mesh/load sensitivity**

Report whether result and active region stabilize with refinement. Do not treat one mesh as certification evidence.

- [ ] **Step 4: Run long/difficult cases under resource controls**

Verify typed cycle/stagnation/limit outcomes and no stale result.

- [ ] **Step 5: Commit campaign and manual chapter**

```bash
npm run benchmark:contact-certification
git add benchmarks/contact docs/validation-manual/contact-validation.md evidence/contact
git commit -m "test(contact): qualify uplift and difficult active sets" \
  -m "Requirements: CNT-009, PERF-007, VNV-015"
```

---

### Task 8: Perform Independent Equilibrium Reconciliation

**Requirements:** `RES-010`, `VNV-015`, `DOC-006`

**Files:**
- Create: `tools/equilibrium-independent/index.ts`
- Create: `tools/equilibrium-independent/modelReaders.ts`
- Create: `tools/equilibrium-independent/resultReaders.ts`
- Create: `test/stage3_equilibrium_independence.test.ts`
- Create: `docs/validation-manual/equilibrium-validation.md`
- Generate: one campaign directory under `evidence/equilibrium/`, named by UTC basic timestamp plus the first 12 source-commit characters

- Modify: `package.json`

**Interfaces:**
- Consumes: Task 1 evidence schema and schema-v2 public request/result JSON only.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 8.
- Independent tool reads serialized public request/result JSON only.
- It may not import `assembly/loads.ts`, `postprocess/equilibrium.ts`, `postprocess/supportForces.ts`, or production formulation helpers.

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/stage3_equilibrium_independence.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/stage3_equilibrium_independence.test.ts
```

Expected: FAIL because the independent JSON-only equilibrium reconciler and production-import guard are not implemented. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **TDD precondition C: Register the independent-equilibrium command**

Add exactly:

```json
"evidence:equilibrium": "tsx tools/equilibrium-independent/index.ts"
```

The CLI accepts `--requests`, `--results`, and `--output` directories, validates schema versions, and exits nonzero for missing cases, forbidden production imports, or residuals outside the declared thresholds.

- [ ] **Step 1: Serialize representative public cases**

Cover every load/support/constraint family and mixed cases. Include origin, units, and exact public IDs.

- [ ] **Step 2: Independently recompute resultants**

Use documented geometry/integration data from schema-v2 results. For applied distributed loads, either independently integrate from request geometry or compare against retained load contribution records. Implement equations separately.

- [ ] **Step 3: Compare force and moment summaries**

Require agreement within tighter of documented numerical uncertainty or release equilibrium tolerance. Report component-by-component and normalized residual.

- [ ] **Step 4: Add independence guard**

Static test rejects imports from prohibited production modules.

- [ ] **Step 5: Commit**

```bash
npx vitest run test/stage3_equilibrium_independence.test.ts
npm run evidence:equilibrium
git add tools/equilibrium-independent test/stage3_equilibrium_independence.test.ts \
  docs/validation-manual/equilibrium-validation.md evidence/equilibrium
git commit -m "test(results): independently reconcile equilibrium" \
  -m "Requirements: RES-010, VNV-015, DOC-006"
```

---

### Task 9: Quantify Cross-Platform Determinism and Floating-Point Variation

**Requirements:** `SOL-014`, `REL-013`, `VNV-017`

**Files:**
- Create: `scripts/determinism-capture.mjs`
- Create: `scripts/determinism-compare.mjs`
- Create: `.github/workflows/determinism.yml`
- Create: `docs/validation-manual/determinism.md`
- Generate: one campaign directory under `evidence/determinism/`, named by UTC basic timestamp plus the first 12 source-commit characters
- Test: `test/stage3_determinism_compare.test.ts`

**Interfaces:**
- Consumes: Task 1 evidence schema plus Stage 2 direct, IC(0)-PCG, fallback, worker, and contact paths.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 9.
- Platforms: at least Linux x64 and Windows x64; add macOS arm64/x64 when supported for release claims.
- Paths: direct, iterative IC(0), iterative Jacobi fallback, contact.

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/stage3_determinism_compare.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/stage3_determinism_compare.test.ts
```

Expected: FAIL because canonical numerical serialization and platform-variation classification are not implemented. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **Step 1: Define canonical result serialization**

Serialize typed arrays as exact IEEE-754 hex or base64 plus semantic summaries. Sort object keys and identifier arrays. Exclude wall time and platform-specific stack paths from numerical comparisons.

- [ ] **Step 2: Define comparison classifications**

```text
bitwiseEqual
withinDeclaredTolerance
outsideTolerance
schemaMismatch
```

Tolerance is quantity-specific and predeclared. Do not use one blanket relative tolerance.

- [ ] **Step 3: Capture repeated runs per platform**

At least three clean-process runs per case/path. Separate within-platform repeatability from cross-platform variation.

- [ ] **Step 4: Publish supported determinism statement**

State which outputs are bitwise deterministic and which are numerically bounded. Include governing-source envelope tie behavior.

- [ ] **Step 5: Commit**

```bash
npx vitest run test/stage3_determinism_compare.test.ts
git add scripts/determinism-* .github/workflows/determinism.yml \
  docs/validation-manual/determinism.md evidence/determinism \
  test/stage3_determinism_compare.test.ts
git commit -m "test(solver): quantify supported-platform variation" \
  -m "Requirements: SOL-014, REL-013, VNV-017"
```

---

### Task 10: Run Long-Duration and Difficult-Conditioning Qualification

**Requirements:** `PERF-007`, `SOL-013`, `SAF-015`

**Files:**
- Create: `benchmarks/stress/cases.ts`
- Create: `scripts/run-stress-campaign.mjs`
- Create: `docs/validation-manual/performance-stress.md`
- Generate: one campaign directory under `evidence/performance/stress/`, named by UTC basic timestamp plus the first 12 source-commit characters
- Test: `test/stage3_stress_runner.test.ts`

- Modify: `package.json`

**Interfaces:**
- Consumes: Task 1 evidence schema plus Stage 2 resource controls, performance cases, and tested envelopes.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 10.
- Cases classify topology, fill, constraints, contact, element thickness ratio, support stiffness contrast, settlement magnitude, and conditioning indicators.

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/stage3_stress_runner.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/stage3_stress_runner.test.ts
```

Expected: FAIL because stress-case classification, stop limits, and integrity-preserving campaign output are not implemented. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **TDD precondition C: Register the stress campaign command**

Add exactly:

```json
"stress:campaign": "node scripts/run-stress-campaign.mjs"
```

The CLI must require explicit output, timeout, memory, and case-selection arguments or read approved defaults from one committed configuration file; implicit unbounded execution is prohibited.

- [ ] **Step 1: Define stress cases**

Include:

- thin and thick elements;
- severe but valid distorted meshes;
- high stiffness contrast;
- settlement cases;
- MPC-reduced systems;
- large direct and iterative models;
- contact cases with several refactorizations;
- long repeated RHS batches;
- near-singular but valid restrained systems.

- [ ] **Step 2: Predefine stop limits**

Every case has hard memory, wall time, iteration, and output-size limits. Resource-limit status is not pass.

- [ ] **Step 3: Require numerical integrity during stress runs**

Every completed case must pass finite, convergence, contact, and equilibrium integrity. A fast wrong answer is failure.

- [ ] **Step 4: Publish class-based envelopes**

Report supported observations by topology/fill/constraints/contact/conditioning, not only DOF count.

- [ ] **Step 5: Commit**

```bash
npx vitest run test/stage3_stress_runner.test.ts
npm run stress:campaign
git add benchmarks/stress scripts/run-stress-campaign.mjs \
  docs/validation-manual/performance-stress.md evidence/performance/stress \
  test/stage3_stress_runner.test.ts
git commit -m "perf(assurance): qualify difficult and long-running models" \
  -m "Requirements: PERF-007, SOL-013, SAF-015"
```

---

### Task 11: Make Release Artifacts Reproducible From a Clean Tag

**Requirements:** `REL-013`, `VNV-017`, `REL-011`

**Files:**
- Create: `containers/release/Dockerfile`
- Create: `containers/release/README.md`
- Create: `scripts/reproducible-build.mjs`
- Create: `.github/workflows/reproducible-release.yml`
- Create: `test/stage3_reproducible_build.test.ts`
- Generate: one campaign directory under `evidence/reproducibility/`, named by UTC basic timestamp plus the first 12 source-commit characters

- Modify: `package.json`

**Interfaces:**
- Consumes: Task 1 archive schema, Stage 2 release process, and pinned toolchain/package inputs.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 11.
- Input: annotated source tag and pinned toolchain/container digest.
- Output: package tarball, source archive, schemas, evidence index, and SHA-256 manifest.

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/stage3_reproducible_build.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/stage3_reproducible_build.test.ts
```

Expected: FAIL because two clean builds cannot yet prove controlled artifact reproducibility. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **TDD precondition C: Register the reproducible-build command**

Add exactly:

```json
"release:reproduce": "node scripts/reproducible-build.mjs"
```

The command requires a source tag and output directory, creates two independent clean workspaces, and emits a machine-readable comparison report even when hashes differ.

- [ ] **Step 1: Pin build environment**

Pin base image by digest, not tag alone. Install only declared tools. Use `npm ci --ignore-scripts` where safe, then explicit approved scripts.

- [ ] **Step 2: Remove nondeterminism from package contents**

Normalize file order, modes, mtimes where npm permits, source maps, and generated docs. Compare tarball contents separately from gzip header metadata if npm packaging embeds unavoidable timestamps; document and control the remaining source.

- [ ] **Step 3: Perform two clean builds**

Build in separate clean workspaces. Require matching hashes or a documented byte-level diff proving only approved nondeterministic metadata. The certification bundle itself should use deterministic archive construction owned by the project.

- [ ] **Step 4: Test source-tag reconstruction**

An independent script checks out the tag, builds, and compares manifest.

- [ ] **Step 5: Commit**

```bash
npx vitest run test/stage3_reproducible_build.test.ts
npm run release:reproduce
git add containers/release scripts/reproducible-build.mjs \
  .github/workflows/reproducible-release.yml evidence/reproducibility \
  test/stage3_reproducible_build.test.ts
git commit -m "build(assurance): reproduce release artifacts from clean tags" \
  -m "Requirements: REL-013, VNV-017, REL-011"
```

---

### Task 12: Conduct Independent Formulation and Critical-Code Reviews

**Requirements:** `REL-012`, `NUM-014`, `VNV-017`

**Files:**
- Create: `docs/reviews/formulation-review-template.md`
- Create: `docs/reviews/critical-code-review-template.md`
- Create: `docs/reviews/review-register.csv`
- Generate after each real review: one directory under `evidence/reviews/`, named with the exact review ID assigned in `review-register.csv`

- Test: `test/stage3_review_register.test.ts`

**Interfaces:**
- Consumes: evidence and documentation produced by Tasks 3–11 plus the independent-review scope in the approved governance specification.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 12.
- Formulation review scope: MITC4, DKT, material transforms, thermal, supports/contact, recovery/equilibrium.
- Critical code scope: public validation, DOF/indexing, element kernels, solver/preconditioner, contact driver, result integrity, verification runner.

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/stage3_review_register.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/stage3_review_register.test.ts
```

Expected: FAIL because the review register, frozen-commit rules, independence fields, and closure-evidence contract are not implemented. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **Step 1: Create review templates with objective questions**

Each finding has ID, severity, source/equation/code location, evidence, disposition, owner, due stage, and closure proof.

- [ ] **Step 2: Select independent reviewers**

Record qualifications and conflicts. Do not invent reviewer identities. The implementer cannot approve their own critical changes.

- [ ] **Step 3: Freeze review commit**

Reviews identify exact commit hash. Source changes after review require impact assessment and possible re-review.

- [ ] **Step 4: Resolve findings**

Critical/High findings block closure. Medium findings require closure or formally approved deviation outside supported claims.

- [ ] **Step 5: Commit templates/register; retain signed reviews according to privacy policy**

```bash
git add docs/reviews evidence/reviews
git commit -m "docs(assurance): control independent technical reviews" \
  -m "Requirements: REL-012, NUM-014, VNV-017"
```

---

### Task 13: Assemble the Validation Manual and Known-Limitations Record

**Requirements:** `DOC-006`, `REL-011`, `REL-014`, `API-014`

**Files:**
- Create: `docs/validation-manual/README.md`
- Create: `docs/validation-manual/requirements-and-traceability.md`
- Create: `docs/validation-manual/tolerances.md`
- Create: `docs/validation-manual/deviations.md`
- Create: `docs/validation-manual/known-limitations.md`
- Create: `docs/validation-manual/reproduction.md`
- Modify/link all chapters created by Tasks 5, 7–11
- Test: `test/stage3_validation_manual.test.ts`

**Interfaces:**
- Consumes: all traceability, formulation, campaign, reproducibility, and review outputs from Tasks 1–12.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 13.
- Manual maps every supported claim to requirement, method, evidence ID, tolerance, result, deviation, and limitation.

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/stage3_validation_manual.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/stage3_validation_manual.test.ts
```

Expected: FAIL because the validation manual cannot yet prove complete generated traceability, tolerance rationale, limitations, and reproduction instructions. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **Step 1: Generate a traceability appendix from machine-readable files**

Do not manually duplicate 121 requirements. Generate tables and verify they match CSV sources.

- [ ] **Step 2: Document tolerance rationale**

For every benchmark/crossval/equilibrium/determinism threshold, state formula, scale, source uncertainty, discretization/model-form effects, and approval.

- [ ] **Step 3: Publish known limitations adjacent to claims**

Include DKT shear unsupported, nodal stress visualization-grade, line-contact node approximation, linear elastic/small-rotation scope, solver resource dependence, model quality requirements, and absence of design-code/certification status.

- [ ] **Step 4: Write independent reproduction instructions**

From clean machine to tool verification, package build, reference generation, campaigns, and bundle verification. Commands must be copy-pasteable and version-pinned.

- [ ] **Step 5: Test completeness and commit**

```bash
npx vitest run test/stage3_validation_manual.test.ts
git add docs/validation-manual test/stage3_validation_manual.test.ts
git commit -m "docs(assurance): publish reproducible validation manual" \
  -m "Requirements: DOC-006, REL-011, REL-014, API-014"
```

---

### Task 14: Build and Pass the Certification-Grade Candidate Gate

**Requirements:** all Stage 3 requirements

**Files:**
- Modify: `scripts/check-release-gate.mjs`
- Create: `scripts/build-assurance-bundle.mjs`
- Create: `docs/releases/certification-grade-candidate-checklist.md`
- Generate: one directory under `evidence/releases/certification-candidate/`, named exactly `xshell-1.0-cert-candidate-1` for the first candidate and incrementing the final integer for later candidates
- Test: `test/stage3_release_gate.test.ts`

- Modify: `package.json`

**Interfaces:**
- Consumes: the passed professional-v1.0 gate and every Stage 3 artifact, review, manual, and evidence output from Tasks 1–13.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 14.
- npm command: `npm run gate:certification-candidate`.
- Bundle includes all requirement/risk/verification/gate matrices, external tool provenance, raw and normalized reference artifacts, mutation results, reviews, schemas, manuals, deviations, reproducibility outputs, and checksums.

- [ ] **Step 1: Write gate-negative tests**

Gate fails for:

- missing CalculiX binary checksum or wrong version;
- one unregenerated fixture;
- one major claim lacking second source;
- one surviving mutation;
- missing contact/equilibrium campaign;
- determinism result outside tolerance;
- unreproducible artifact;
- unresolved Critical/High review finding;
- use of prohibited “certified” claim;
- missing independent reviewer reproduction.

- [ ] **Step 1A: Register the certification-candidate gate command**

Add exactly:

```json
"gate:certification-candidate": "node scripts/check-release-gate.mjs --stage 3"
```

Run it before completing the gate implementation. Expected: a deterministic failure enumerating missing `G3-*` evidence, not an unknown npm script.

- [ ] **Step 2: Add claim-control scan**

Scan README, package metadata, docs, release notes, and bundle for prohibited certification wording. Allow only explicit negations such as “not certified” and the controlled phrase “certification-grade candidate.”

- [ ] **Step 3: Require independent reproduction record**

A reviewer outside the implementation team follows `reproduction.md`, signs a report, and records deviations. No self-reproduction substitutes for `VNV-017`.

- [ ] **Step 4: Run every prior and Stage 3 gate from clean source**

```bash
npm ci
npm run gate:stage0
npm run gate:stage1
npm run gate:v1
node scripts/verify-calculix.mjs --path "$XSHELL_CCX_PATH"
npm run crossval:strict
npm run mutation:campaign
npm run benchmark:contact-certification
npm run evidence:equilibrium
npm run stress:campaign
npm run release:reproduce
npm run gate:certification-candidate
```

- [ ] **Step 5: Build the assurance bundle**

```bash
node scripts/build-assurance-bundle.mjs \
  --candidate xshell-1.0-cert-candidate-1 \
  --output dist-assurance/xshell-1.0-cert-candidate-1
```

The bundle manifest is sorted and SHA-256 signed according to project signing policy. Do not invent cryptographic signer identity.

- [ ] **Step 6: Complete external-assessment handoff checklist**

State exact supported scope, unresolved deviations, limitations, evidence completeness, and that formal certification has not occurred.

- [ ] **Step 7: Commit and tag candidate**

```bash
git add scripts/check-release-gate.mjs scripts/build-assurance-bundle.mjs \
  test/stage3_release_gate.test.ts docs/releases \
  evidence/releases/certification-candidate
git commit -m "release(assurance): build certification-grade candidate evidence" \
  -m "Requirements: all Stage 3 requirements"
git tag -a xshell-1.0-cert-candidate-1 \
  -m "Certification-grade evidence candidate; not a certification claim"
```

---

## Stage 3 Requirement-to-Task Map

| Requirement | Owning task(s) |
|---|---|
| `SAF-015` | 6, 10, 14 |
| `API-014` | 1, 13–14 |
| `NUM-013` | 5 |
| `NUM-014` | 4–5, 12 |
| `SOL-013` | 4, 10 |
| `SOL-014` | 9 |
| `CNT-009` | 7 |
| `RES-010` | 8 |
| `VNV-014` | 2–3 |
| `VNV-015` | 4, 7–8 |
| `VNV-016` | 6 |
| `VNV-017` | 1–3, 9, 11–14 |
| `PERF-007` | 7, 10 |
| `REL-011` | 1–6, 11, 13–14 |
| `REL-012` | 12 |
| `REL-013` | 3, 9, 11 |
| `REL-014` | 13–14 |
| `DOC-006` | 4–5, 8, 13 |

## Final Candidate Evidence

The certification-grade candidate is complete only when:

1. every Stage 0–3 blocking gate passes from the exact candidate commit;
2. all 24 CalculiX fixtures are regenerated using approved 2.23 provenance;
3. every major claim has a second independent source;
4. no seeded mutation survives its expected gates;
5. independent formulation and critical-code reviews have no unresolved Critical/High finding;
6. an independent reviewer reproduces the bundle;
7. the bundle and all artifacts have verified checksums;
8. public claims state that formal certification has not occurred.
