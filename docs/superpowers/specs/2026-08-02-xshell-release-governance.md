# XShell Release, Configuration, and Assurance Governance

**Status:** Approved 2026-08-02
**Date:** 2026-08-02
**Applies to:** all remediation and release work after audited baseline `b331208`

## 1. Purpose

This document defines how XShell source, numerical changes, evidence, versions, and public claims are controlled. It prevents a technically promising engine from being released on the basis of incomplete or nonreproducible checks.

## 2. Release classes

### 2.1 Baseline snapshot

A non-production tag preserving the audited state. It exists for red/green regression and evidence comparison. It shall not be published as a safe release.

Recommended tag:

```text
audit-baseline-2026-08-02
```

### 2.2 Safety prerelease

Contains Stage 1 stop-ship remediation. It is for controlled evaluation. It shall use a prerelease version and shall not be described as professional, certified, validated for design, or generally production-ready.

Example:

```text
1.0.0-alpha.1
```

### 2.3 Professional v1.0

Contains all Stage 2 requirements and mandatory evidence. It may be released for the explicitly documented supported scope. It remains design-code agnostic and requires professional engineering judgment by consumers.

### 2.4 Certification-grade candidate

Contains Stage 3 assurance artifacts and is suitable for submission to an external assessment. It shall be labeled a candidate until the external process is complete.

## 3. Branch and worktree policy

- `main` or the designated protected default branch contains releasable integrated work.
- Each stage and significant work package uses a dedicated branch or isolated worktree.
- Numerical changes shall not be developed directly on the protected branch.
- Documentation-only changes may use dedicated documentation branches.
- Worktree directories shall be ignored and never committed.
- A branch shall begin from a clean, identified commit.
- Merge commits or squash policy shall be consistent and preserve requirement/test references in final history.

Recommended branch pattern:

```text
stage0/baseline-governance
stage1/validation-boundary
stage1/mitc4-drilling
stage1/contact-contract
stage2/result-schema-v2
stage2/solver-integrity
stage2/release-gates
stage3/reference-regeneration
```

## 4. Source normalization and provenance

Stage 0 shall add `.gitattributes` defining LF text normalization. The repository shall be checked out cleanly on Linux and Windows. Source distribution shall use `git archive`, npm packaging, or another provenance-preserving process, not an arbitrary ZIP tool that rewrites line endings.

The following shall be recorded for every release:

- commit hash;
- tag;
- dirty status (must be clean);
- submodule state, if any;
- Node/npm/TypeScript versions;
- lockfile checksum;
- generated package checksum;
- reference fixture manifest checksum.

## 5. Semantic versioning and schema versioning

### 5.1 Package version

Semantic versioning rules:

- patch: defect correction without public type/schema break;
- minor: backward-compatible feature or optional API extension;
- major: public request/result/error behavior that requires consumer changes.

Correcting acceptance of malformed input is not considered a compatibility break that must be deferred. Result schema changes, optionality changes, and identifier-layout changes are major-version concerns.

### 5.2 Result schema

The professional release uses `schemaVersion: 2`. Schema version is independent of package patch/minor versions. A patch release shall not change the meaning or required shape of an existing schema version.

Archived schema documents shall be included in the release evidence.

## 6. Change classification

Every change shall be classified:

### Class A — Numerical formulation

Examples: element stiffness, interpolation, integration, constitutive transformations, recovery, drilling stabilization.

Required:

- approved design/spec requirement;
- derivation or source;
- red/green tests;
- invariance and patch tests;
- benchmark and cross-validation impact report;
- independent numerical reviewer.

### Class B — Solver/contact algorithm

Examples: factorization, ordering, preconditioner, convergence, active-set update.

Required:

- algorithm contract;
- termination and failure tests;
- direct/reference agreement;
- conditioning/performance report;
- independent reviewer.

### Class C — Public contract

Examples: validation, errors, result schema, identifiers, options.

Required:

- migration impact;
- runtime/type parity tests;
- inline/worker tests;
- consumer smoke tests;
- documentation update.

### Class D — Verification infrastructure

Examples: benchmark runner, CalculiX parser, tolerance, CI.

Required:

- demonstration that seeded failures are detected;
- no weakening of mandatory gates;
- fixture/version provenance;
- review by someone other than the production-code author when independence is claimed.

### Class E — Documentation/release only

Required:

- consistency with current code and evidence;
- no unsupported claim;
- links and version references verified.

## 7. Pull-request requirements

Every pull request shall include:

- purpose and scope;
- requirement IDs;
- audit finding IDs where applicable;
- files/components changed;
- tests added or changed;
- exact verification commands and outputs;
- numerical/reference impact;
- API/migration impact;
- performance/resource impact;
- known limitations;
- rollback method;
- reviewer class required.

A numerical PR without a failing pre-fix regression is incomplete unless the work is purely refactoring and equivalence has been demonstrated.

## 8. Review requirements

### 8.1 Minimum review

- documentation-only: one reviewer;
- public API/validation: one reviewer familiar with TypeScript runtime contracts;
- numerical/solver/contact: one independent reviewer not authoring the change;
- certification evidence: independent formulation reviewer and independent implementation reviewer.

### 8.2 Reviewer checklist

Reviewers shall verify:

- requirement and design alignment;
- no hidden scope expansion;
- no tolerance loosening without justification;
- no false-zero/NaN sentinel;
- no use of bitwise ID coercion;
- no public native-error leakage;
- all failure paths typed;
- test independence claims are accurate;
- performance claims include environment;
- documentation matches behavior.

## 9. CI and branch protection

The protected branch shall require the jobs defined in the verification master plan. Administrators should not routinely bypass gates. Any emergency bypass shall create a recorded deviation and block release until the missing evidence is restored.

Performance jobs may run on controlled scheduled runners, but a release cannot proceed without a qualifying result tied to the exact release commit.

## 10. Release candidate process

1. Freeze feature scope.
2. Confirm all target-stage requirements have owners and closure evidence.
3. Create release-candidate branch/tag.
4. Run complete mandatory verification from a clean environment.
5. Resolve all failures; do not selectively rerun only failing subsets without a final complete run.
6. Build package from the tested commit.
7. Run package and browser smoke against the built artifact.
8. Generate evidence bundle and checksums.
9. Review known limitations and public claims.
10. Obtain required approvals.
11. Tag and publish.
12. Verify registry artifact checksum/content and installability.
13. Archive evidence.

## 11. Release artifact manifest

Professional v1.0 release bundle shall contain:

```text
release-manifest.json
source-commit.txt
package.tgz
package.sha256
source-archive.tar.gz
source-archive.sha256
CHANGELOG.md
MIGRATION.md
KNOWN_LIMITATIONS.md
SUPPORTED_SCOPE.md
SECURITY.md
verification-summary.md
verification-results.json
benchmark-results.json
crossval-results.json
performance-qualification.md
requirements.csv
verification-matrix.csv
risks.csv
release-gates.csv
fixture-manifest.json
toolchain-manifest.json
```

Certification-grade candidate adds:

```text
validation-manual.pdf or .md
calculix-binary-manifest.json
calculix-inputs/
calculix-raw-outputs/
reference-generation-logs/
independent-review-records/
mutation-report/
reproducibility-report/
deviations/
```

## 12. Public documentation and claims

### 12.1 Required wording principles

Public text shall state:

- exact supported analysis type;
- element formulations;
- unit system;
- solver/resource envelopes;
- result limitations;
- unilateral-support approximation limits;
- DKT transverse shear unavailability;
- nodal stress recovery grade;
- requirement for qualified engineering judgment.

### 12.2 Prohibited wording before external assessment

- certified;
- code-approved;
- guaranteed accurate;
- suitable for all structural design;
- validated for arbitrary shells/slabs/foundations;
- equivalent to commercial FEA generally.

The phrase “certification-grade candidate” shall be accompanied by an explanation that no formal certification is implied.

## 13. Known limitations management

Each limitation shall have:

- stable ID;
- affected feature/model class;
- consequence;
- detection/validation behavior;
- workaround where safe;
- planned resolution or explicit acceptance;
- release versions affected.

A limitation that can silently produce an invalid result is a defect, not merely documentation. It must be blocked by validation or fixed.

## 14. Deviation process

A deviation from a requirement or gate shall include:

- requirement/gate ID;
- reason;
- technical evidence;
- risk severity and likelihood;
- affected release/scope;
- compensating control;
- owner;
- reviewer/approver;
- expiry or reassessment date.

Critical and High numerical-integrity requirements in supported scope cannot be waived for professional v1.0. The only acceptable alternative is removing the affected capability from supported scope and enforcing that removal at runtime.

## 15. Incident and vulnerability handling

`SECURITY.md` shall define reporting for:

- silent numerical corruption;
- non-finite successful results;
- incorrect support/load mapping;
- solver false convergence;
- resource-exhaustion vulnerabilities;
- package/supply-chain issues.

Numerical integrity defects shall be triaged with the same urgency as security defects when they can cause authoritative-looking wrong results.

The response process shall include:

1. reproduce;
2. assess affected versions and model classes;
3. create failing regression;
4. determine whether to unpublish/deprecate or issue advisory;
5. fix and run complete relevant gates;
6. publish correction and impact statement.

## 16. Support policy

For professional v1.0, publish:

- supported Node versions;
- supported browser engines for worker use;
- supported package module format;
- supported result schema;
- maintenance duration;
- security/integrity reporting channel;
- definition of best-effort versus guaranteed support.

Unsupported environments may fail validation or package installation clearly; they shall not silently run with an unverified path.

## 17. Documentation change control

The following documents are release-controlled:

- system requirements;
- numerical contracts;
- API validation contract;
- verification master plan;
- release governance;
- supported scope;
- known limitations;
- migration guide;
- validation manual.

Changes to normative documents shall cite the reason and affected requirement IDs. A code change that changes normative behavior without updating the corresponding document is incomplete.

## 18. Stage gate authorities

### Stage 0

Approval: repository maintainer plus verification owner.

### Stage 1

Approval: maintainer, numerical reviewer for drilling/contact, API reviewer for validation/errors.

### Professional v1.0

Approval: maintainer, independent numerical reviewer, verification owner, release owner.

### Certification-grade candidate

Approval: all professional-v1 roles plus independent external or organizational assessment lead.

## 19. Rollback and release withdrawal

A release shall be withdrawn or marked unsafe when a confirmed defect can:

- silently alter model topology/DOF mapping;
- return non-finite success;
- falsely report convergence;
- omit forces in a way likely to be interpreted as complete equilibrium;
- violate rigid-body objectivity materially;
- corrupt public identifiers;
- produce environment-dependent error/result semantics that affect safety.

Rollback shall identify the last known safe version and affected capabilities. A warning-only patch is insufficient for a stop-ship defect unless runtime validation disables the affected capability.

## 20. Governance completion criteria

Governance is operational, not merely documented, when:

- protected-branch gates are active;
- PR templates require requirement/test evidence;
- release artifact generation is automated;
- traceability checks run in CI;
- a clean release dry run has been completed;
- the public claim review checklist has an owner;
- the evidence archive location and retention policy are established.
