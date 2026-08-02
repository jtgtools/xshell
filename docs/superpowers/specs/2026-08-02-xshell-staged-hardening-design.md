# XShell Staged Hardening and Professionalization Design

**Status:** Approved 2026-08-02
**Date:** 2026-08-02
**Repository baseline:** `b331208` (`@jtgtools/xshell` 0.0.2)
**Program:** Numerical Integrity, Professionalization, and Certification Roadmap
**Source evidence:** `xshell Brutal Technical Assessment`, dated 2026-08-02

## 1. Purpose

This document defines the target architecture and staged remediation program for XShell. It converts the audit findings into an implementable engineering design that preserves the verified parts of the existing finite-element kernel while removing behaviors that can silently return invalid or incomplete structural results.

The program has three release targets:

1. **Production-safe remediation:** stop silent corruption, stale nonlinear results, non-objective formulation behavior, and inconsistent error handling.
2. **Professional v1.0:** establish a stable, documented, operationally dependable API and verification/release system for the supported analysis scope.
3. **Certification-grade candidate:** provide reproducible, traceable, independently reviewable evidence suitable for an external technical assessment. This stage does not itself constitute formal certification.

The implementation shall use controlled staged hardening, not a clean rewrite. Existing components that have passed analytical and CalculiX comparisons shall be retained unless a requirement demonstrates that their contract or formulation is unsafe.

## 2. Current-state assessment

The audited baseline has meaningful strengths:

- a pure TypeScript implementation with no runtime dependencies;
- MITC4 and DKT plate/shell formulations;
- reusable sparse direct factorization and iterative solution paths;
- load cases, combinations, envelopes, thermal loading, MPCs, rigid links, skew supports, springs, line springs, foundations, and unilateral support behavior;
- 33 passing built-in benchmark/performance cases in the audit environment;
- 23 of 24 completed strict CalculiX fixture comparisons with no tolerance failures;
- successful package-consumer smoke testing.

The same baseline contains five stop-ship defects:

- non-finite or physically invalid input can return a successful result;
- invalid DOFs can alias adjacent node DOFs;
- the default MITC4 drilling penalty violates rigid-body objectivity;
- contact nonconvergence can return the solution of an obsolete active set;
- native JavaScript errors can escape despite the documented typed-error contract.

High-severity deficiencies also exist in DKT shear reporting, elastic support-force reporting, PCG preconditioning, identifier preservation, memory estimation, scalability controls, public mesh-helper validation, and release gating.

The design therefore treats **result integrity** as the primary objective. Performance and feature expansion are subordinate to the requirement that every successful result be finite, semantically complete within its declared availability, converged, and traceable to a validated input.

## 3. Scope

### 3.1 In scope

- public request validation and normalization;
- internal model preparation and identifier mapping;
- MITC4 objective drilling stabilization;
- DKT result-availability semantics;
- sparse direct and iterative solver contracts;
- contact/unilateral-support convergence behavior;
- support-force and equilibrium reporting;
- envelope identifier integrity;
- cancellation and resource limits;
- verification infrastructure and CalculiX fixture generation;
- package, browser-worker, and release engineering;
- documentation, traceability, risk management, and release evidence.

### 3.2 Explicitly out of scope until the certification-grade stage is complete

- new finite-element families;
- geometric nonlinearity;
- materially nonlinear behavior;
- plasticity, cracking, creep, shrinkage, prestress, or staged construction;
- dynamic, modal, buckling, transient, or seismic-response analysis;
- design-code checks or reinforcement design;
- automatic meshing beyond the existing rectangular helper;
- claiming formal certification without an external assessment.

### 3.3 Supported analysis claim after professional v1.0

The intended claim is limited to:

> Linear-static elastic analysis of thin and moderately thick plates, flat shells, slabs, and mat foundations using validated MITC4 and DKT formulations, with linear constraints and documented unilateral elastic-support behavior, within the published model, conditioning, and resource envelopes.

No broader claim shall appear in package metadata, README text, website copy, or release notes.

## 4. Normative language

The terms **shall**, **must**, and **required** are mandatory. **Should** is a strong recommendation that may be waived only through a recorded design decision. **May** indicates an optional capability. A release gate cannot be waived by a code author alone.

## 5. Governing design principles

### 5.1 No silent reinterpretation

Invalid input shall fail before indexing, allocation, assembly, factorization, recovery, or envelope construction. The engine shall never repair, clamp, coerce, default, or reinterpret an invalid discriminator, DOF, identifier, or non-finite number unless the behavior is explicitly documented as a supported default.

### 5.2 Success means usable

A successful `CaseResult` shall mean all of the following:

- request validation completed;
- model normalization completed;
- matrix and load assembly produced finite values;
- the selected solver met its convergence contract;
- contact, when present, met its active-set and complementarity contract;
- result recovery produced finite supported quantities;
- unsupported quantities are explicitly absent or marked unavailable;
- result identifiers map exactly to public identifiers;
- equilibrium and integrity checks completed.

Warnings shall not be used to downgrade a failed convergence state into an ordinary successful result.

### 5.3 Public data is not internal storage

The public request shall be converted into an immutable normalized internal model. Numerical code shall operate on dense internal indices and resolved records, not on untrusted public objects or repeated public-ID searches.

### 5.4 Mathematical contracts determine solver pairing

An iterative method and its preconditioner shall be paired according to their mathematical assumptions. PCG shall only operate on a symmetric positive-definite system with an SPD-compatible preconditioner.

### 5.5 Independent evidence is required

A benchmark that calls the same helper or repeats the same derivation as production code is a regression test, not independent verification. Certification-grade evidence shall identify the independent source, solver, publication, hand derivation, or alternate implementation used.

### 5.6 Backward compatibility does not protect unsafe behavior

Previously accepted malformed input, false zeros, stale contact results, lossy identifiers, and native `TypeError` behavior are defects. Correcting them is permitted to break code that depended on invalid or undocumented behavior.

## 6. Target architecture

The target pipeline is:

```text
Public AnalysisRequest
        |
        v
Public boundary normalization
  - exhaustive runtime validation
  - typed error normalization
  - strict discriminator/key checks
        |
        v
NormalizedAnalysisRequest
  - frozen records
  - dense internal indices
  - exact external-ID maps
  - resolved defaults and units
        |
        v
Model preparation and quality checks
  - geometry, topology, orientation
  - constraint graph
  - support/load referential integrity
  - resource preflight
        |
        v
System assembly
  - formulation stiffness
  - support/foundation stiffness
  - equivalent loads
  - constraints and BCs
  - finite assertions
        |
        v
Solver strategy
  - direct or iterative selection
  - mathematically compatible preconditioner
  - runtime/resource/cancellation controls
        |
        v
Contact driver, when required
  - active-set solve/update loop
  - cycle/stagnation detection
  - complementarity verification
        |
        v
Result recovery
  - formulation-owned result quantities
  - explicit availability
  - support-force reconstruction
  - envelopes
        |
        v
Result integrity gate
  - finite values
  - convergence
  - identifier preservation
  - equilibrium residual
        |
        v
AnalysisResult schema v2
```

### 6.1 Public validation boundary

A new `validation/` subsystem shall own all runtime validation. Validation currently distributed through `api.ts`, `core/mesh.ts`, formulation functions, and accidental JavaScript property access shall be consolidated.

Proposed ownership:

```text
validation/
├── primitives.ts       # finite numbers, safe integers, arrays, records, keys
├── path.ts             # deterministic JSON-like error paths
├── material.ts         # isotropic/orthotropic stability checks
├── model.ts            # nodes, elements, BCs, constraints, topology references
├── loads.ts            # all load unions and settlements
├── options.ts          # solver/contact/runtime-independent options
├── request.ts          # complete AnalysisRequest validation
└── normalize.ts        # immutable normalized internal request
```

The public boundary shall validate before dereferencing nested fields. Every validation failure shall be a `ValidationError` containing:

- stable code `E_VALIDATION`;
- deterministic path, such as `model.elements[12].material.E`;
- concise reason;
- offending value category, not a potentially huge serialized object;
- optional expected range or allowed discriminator list.

Unknown keys shall be rejected for top-level request objects and all discriminated union members. This policy prevents typographical errors such as `stifness`, `behaviour`, or `elementID` from being ignored. API evolution shall occur through package major versions and result schema versions, not by silently accepting unknown fields.

### 6.2 Normalized internal model

A new internal type family shall be non-exported. It shall contain:

- dense node index `0..N-1`;
- dense element index `0..M-1`;
- external element ID stored as an exact safe integer;
- maps from external element ID to dense index;
- resolved material variant;
- resolved optional defaults;
- copied typed arrays for connectivity where useful;
- resolved element coordinates and bases through existing preparation helpers;
- validated support, load, constraint, and result-request records;
- precomputed model statistics for resource selection.

The normalizer shall not mutate caller objects. Development/test builds shall deep-freeze normalized records where practical. Production code shall treat normalized data as immutable by contract.

Node IDs remain dense `0..N-1` in professional v1.0 because the DOF layout is defined as `6 * nodeId + dof`. Element IDs need not be dense, but must be unique nonnegative safe integers. Envelope storage shall use an exact representation; `Float64Array` is selected because all validated safe integers are exactly representable and transferable in browsers. `Int32Array` shall no longer store public element IDs.

### 6.3 Error architecture

The public error hierarchy shall include:

- `ValidationError` — caller-provided data is invalid;
- `SolverError` — numerical solution did not meet its contract;
- `SingularityError` — a mechanism or singular system is detected;
- `ContactConvergenceError` — unilateral support iteration failed, cycled, stagnated, or produced an invalid complementarity state;
- `ResourceLimitError` — a configured memory, time, or iteration budget prevents execution;
- `AnalysisAbortedError` — cancellation requested;
- `WorkerError` — worker transport or startup failure;
- `InternalError` — unexpected implementation failure after normalization.

All shall derive from `XShellError`. Inline and worker execution shall produce equivalent class/code/context semantics. The public `analyzeInline` boundary shall catch unknown values and pass them through `normalizeXShellError`; validation must occur early enough that malformed caller data is classified as `ValidationError`, not `InternalError`.

The static `check:errors` script shall be retained but renamed or documented as an explicit-throw lint. Runtime error-contract tests shall provide the actual guarantee.

### 6.4 MITC4 drilling stabilization

The independent diagonal `rz` penalty shall be replaced. The selected objective formulation is an integrated compatible-spin penalty:

```text
omega_z = 0.5 * (dv/dx - du/dy)
gamma_drill = interpolated(rz) - omega_z
U_drill = 0.5 * integral(alpha_d * G_ref * t * gamma_drill^2 dA)
```

At each integration point, the drilling strain-displacement row for node `i` is:

```text
[0.5*dNi/dy, -0.5*dNi/dx, 0, 0, 0, Ni]
```

This couples drilling rotation to the membrane displacement spin and yields zero drilling energy for a rigid in-plane rotation. Integration shall use the same valid Jacobian/basis conventions as the membrane term. `G_ref` shall be the existing isotropic shear modulus or orthotropic `G12`; the penalty remains a numerical stabilization and does not rotate as a physical constitutive tensor.

The existing `drillingPenalty` option shall be retained for compatibility but its meaning changes from diagonal nodal stiffness to the dimensionless `alpha_d` multiplier in the compatible-spin energy. The default remains subject to verification and shall not be finalized by code convenience. Stage 1 may provisionally retain `0.02` only if all mandatory rigid-body, patch, distortion, conditioning, and Cook convergence tests pass. Otherwise the default shall be selected through a documented parameter study before release.

Setting the value to zero shall remain allowed for controlled tests but shall generate a warning in shell assemblies where unconstrained drilling mechanisms are possible.

### 6.5 DKT transverse shear contract

DKT is a Kirchhoff thin-plate formulation and does not directly produce a primary transverse-shear strain/resultant at its Gauss points. Returning `Qx = Qy = 0` is prohibited because zero is a physical value.

Professional v1.0 shall use the conservative contract:

- DKT `Qx` and `Qy` are **unsupported**;
- they shall be omitted from the DKT Gauss-point result object;
- result metadata shall identify transverse shear as unsupported for DKT;
- mixed DKT/MITC4 envelopes shall either omit transverse-shear envelopes or return an explicit partial-availability error according to the envelope request policy;
- the external CalculiX comparison harness may calculate independent equilibrium-based diagnostic shear, but that value shall not be represented as a native DKT engine result.

A verified equilibrium or patch-recovery implementation may be introduced later through a separate specification. It shall not be improvised merely to preserve non-optional numeric fields.

This requires result schema version 2. `Qx` and `Qy` become optional and are present for MITC4 only unless a future formulation explicitly declares them available.

### 6.6 Solver architecture

The solver subsystem shall expose a prepared-solver contract independent of API orchestration. Solver selection shall be based on system properties and resource estimates, not only DOF count.

#### Direct path

The sparse LDLT path remains the preferred solver for systems that meet its supported symmetry and resource envelope. Symbolic analysis shall produce exact factor nonzero counts. The preflight estimator shall account for at least:

- CSR row pointers, columns, and values;
- transformed or constrained matrix copies;
- factor structure and values;
- ordering/permutation arrays;
- element scatter maps;
- RHS and solution vectors for the active batch;
- contact masks and repeated numeric-factorization state;
- result recovery working storage;
- a calibrated JavaScript/runtime overhead factor.

The estimator shall report its components in metadata when requested. An explicit direct-solver request shall not bypass a hard user resource limit. It may bypass only the automatic-selection preference threshold.

#### Iterative path

PCG shall use an SPD-compatible preconditioner. The selected professional-v1 implementation is:

1. attempt incomplete Cholesky with zero fill or a documented shifted variant;
2. verify finite positive pivots during construction;
3. fall back to positive Jacobi scaling if incomplete Cholesky cannot be formed;
4. detect nonpositive `p^T A p`, non-finite residuals, stagnation, divergence, and iteration-budget exhaustion;
5. throw a typed solver failure rather than report convergence by metadata alone.

The generic ILU(0) implementation shall not be passed to PCG. It may remain only if a future nonsymmetric Krylov method is separately specified and tested.

Convergence shall use both relative and absolute residual criteria. Metadata shall include the initial norm, final norm, relative norm, iteration count, preconditioner, and termination reason.

### 6.7 Contact and unilateral supports

The active-set algorithm remains outside the stateless assembler. Its state machine shall be explicit:

```text
INITIALIZE
  -> SOLVE_CURRENT_SET
  -> EVALUATE_FORCES_AND_DISPLACEMENTS
  -> UPDATE_SET
  -> VERIFY_FIXED_POINT_AND_COMPLEMENTARITY
       -> CONVERGED
       -> SOLVE_CURRENT_SET (changed)
       -> FAIL_CYCLE
       -> FAIL_STAGNATION
       -> FAIL_ITERATION_LIMIT
       -> FAIL_MECHANISM
```

A `CaseResult` may be emitted only from `CONVERGED`.

For a compression-only scalar support with displacement `d`, stiffness `k`, and support force `q`, the constitutive target is:

```text
q = max(0, -k*d)
```

For tension-only springs:

```text
q = min(0, -k*d)
```

Foundation Gauss-point pressure follows the compression-only form using local `w` and `kNormal`. The convergence check shall include:

- active-set equality between the set used for the solve and the set implied by the solved state;
- maximum normalized constitutive/complementarity violation;
- finite state values;
- no repeated active-set cycle unless a documented cycle-resolution rule converges;
- acceptable linear-solver residual.

Hysteresis may be used only as a numerical state-update deadband. It shall not replace the final complementarity calculation.

On failure, `ContactConvergenceError` shall include the result ID, iteration count, termination reason, active-count history, maximum violation, and whether the last attempted system was singular. A stale displacement vector may be attached only to an internal diagnostic structure and shall never be exposed as an ordinary successful result.

### 6.8 Results, support forces, and equilibrium

`CaseResult.reactions` currently contains only prescribed-DOF reactions. Professional v1.0 shall introduce:

```text
supportForces:
  prescribed: PrescribedReaction[]
  nodalSprings: NodalSpringForce[]
  lineSprings: LineSpringForce[]
  foundations: FoundationForceResult[]
  contact: ContactForceSummary

equilibrium:
  appliedForce: Vec3
  appliedMomentAboutOrigin: Vec3
  supportForce: Vec3
  supportMomentAboutOrigin: Vec3
  residualForce: Vec3
  residualMoment: Vec3
  normalizedForceResidual: number
  normalizedMomentResidual: number
  passed: boolean
```

The legacy `reactions` field shall remain during v1.x as a deprecated alias for `supportForces.prescribed`. It shall not be documented as the complete support reaction set.

Foundation force results shall preserve element ID and integration-point identity or provide an equivalent exact resultant with sufficient detail to reproduce the total. Line-spring results shall separate segment-consistent forces from any nodal summary. Contact state shall identify active/inactive supports and force totals.

Equilibrium shall include all applied mechanical, body, thermal-equivalent, prescribed-settlement, support, and constraint contributions according to a documented convention. Thermal self-equilibrating forces may have zero external resultant; the implementation shall not omit them from internal consistency checks merely because they arise through equivalent nodal loads.

A result may remain successful when the equilibrium residual exceeds a warning threshold only if it remains below a hard failure threshold. The thresholds are defined in the verification master plan and shall scale with applied/support resultants to avoid meaningless division near zero.

### 6.9 Result availability and schema versioning

Analysis output shall move to `schemaVersion: 2` for professional v1.0. Quantity availability shall be explicit. The minimum metadata model is:

```text
availableResultantsByElementType:
  MITC4: [Mx, My, Mxy, Qx, Qy, Nx, Ny, Nxy]
  DKT:   [Mx, My, Mxy, Nx, Ny, Nxy]
```

A field that is unsupported shall be absent, not zero, `NaN`, or an undocumented sentinel. Envelope requests for an unsupported quantity shall fail validation unless the request explicitly chooses a documented partial-availability policy.

The result schema migration shall be documented with TypeScript examples and a compatibility table.

### 6.10 Cancellation and resource controls

Long-running loops shall check cancellation at bounded intervals:

- element assembly;
- load assembly;
- ordering;
- symbolic analysis;
- numeric factorization where interruptible;
- PCG iterations;
- contact iterations;
- recovery and envelope loops.

The implementation shall define and test maximum cancellation-check intervals by work units, not wall-clock assumptions. Worker execution may enforce hard cancellation through termination. Inline execution can only be cooperatively cancelled and shall document this limitation.

Professional v1.0 shall support resource options for:

- maximum estimated memory;
- maximum wall time where enforceable;
- maximum iterative iterations;
- maximum contact iterations;
- maximum diagnostic DOFs;
- optional maximum model size and nonzero count.

A resource limit produces `ResourceLimitError`, not a generic solver failure.

### 6.11 Verification architecture

Verification shall be layered so a failure identifies the affected contract:

1. primitive validator tests;
2. complete request and adversarial tests;
3. element algebra and rigid-body tests;
4. patch tests;
5. analytical benchmarks;
6. metamorphic invariance tests;
7. mesh convergence studies;
8. direct-versus-iterative agreement;
9. independent CalculiX comparisons;
10. performance/resource qualification;
11. package-consumer tests;
12. browser-worker tests;
13. release-candidate reproducibility tests.

The cross-validation runner shall execute each case in an isolated child process or worker with a per-case timeout and machine-readable result. Completion of one case shall be checkpointed before the next begins. One timeout shall not erase prior results.

### 6.12 Release architecture

CI shall contain separate jobs rather than one opaque `verify` command:

- formatting/source-provenance check;
- typecheck;
- unit/integration tests;
- adversarial contract tests;
- analytical accuracy;
- strict cross-validation;
- package smoke;
- browser-worker smoke;
- performance qualification on controlled runners;
- traceability consistency;
- release artifact reproducibility.

A release shall be built from a clean tagged commit. Release artifacts shall include checksums, package contents, supported-environment matrix, verification summary, known limitations, and the exact CalculiX/reference provenance used.

## 7. Staged delivery model

### 7.1 Stage 0 — Baseline and change control

Objectives:

- create a clean LF-normalized source baseline;
- tag the audited commit;
- pin Node, npm, TypeScript, and test-tool versions;
- establish CI and artifact retention;
- import audit findings into traceability;
- preserve existing fixtures with checksums;
- document the existing API before changing it.

No numerical behavior shall change in Stage 0.

Exit criteria:

- clean checkout on supported platforms;
- deterministic package build;
- baseline verification report identifies executed, skipped, timed-out, and unavailable checks separately;
- every audit finding maps to at least one requirement;
- no generated file is accidentally tracked;
- release and branch policies are active.

### 7.2 Stage 1 — Production-safe remediation

Objectives:

- implement exhaustive validation and normalized input;
- prevent DOF/ID aliasing;
- replace non-objective MITC4 drilling stabilization;
- prohibit stale contact results;
- enforce typed errors across inline and worker paths;
- apply final finite-value integrity gates.

Stage 1 is complete only when every reproduced stop-ship script becomes a passing regression test, existing valid benchmarks do not regress beyond approved tolerances, and no successful result can contain a non-finite value.

The Stage 1 release shall be a prerelease such as `1.0.0-alpha.1` or `0.1.0-safety.1`, not professional v1.0.

### 7.3 Stage 2 — Professional v1.0

Objectives:

- correct DKT result semantics;
- provide complete support-force and equilibrium results;
- replace ILU(0)-PCG with a mathematically valid iterative path;
- preserve large IDs exactly;
- introduce resource and cancellation controls;
- validate public helpers;
- enforce all verification assets in CI;
- publish schema/API migration documentation and operational limits.

Exit criteria include clean package/browser smoke tests, mandatory strict cross-validation, published performance envelopes, no unresolved critical/high findings, and an approved release evidence package.

### 7.4 Stage 3 — Certification-grade candidate

Objectives:

- independently regenerate and verify reference fixtures;
- add traceable external benchmark sources;
- expand distortion, convergence, conditioning, and platform studies;
- execute mutation and fault-injection campaigns;
- establish requirement-to-code-to-test-to-evidence traceability;
- conduct independent formulation and code review;
- produce a validation manual and reproducible assessment bundle.

Stage 3 completion means the package is ready to be submitted to a named external assessment process. It does not authorize the word “certified” in public claims.

## 8. Compatibility strategy

### 8.1 Changes permitted in Stage 1

- invalid inputs now throw `ValidationError`;
- contact nonconvergence now throws;
- native `TypeError`s become typed XShell errors;
- MITC4 drilling results change due to corrected formulation;
- unknown union discriminator values are rejected.

### 8.2 Changes reserved for professional v1.0

- result schema version 2;
- optional/absent DKT transverse-shear fields;
- exact wide element-ID layout;
- new support-force and equilibrium structures;
- new error subclasses/codes;
- new resource-limit options;
- deprecated `reactions` semantics clarified.

### 8.3 Deprecation duration

A documented v1.x deprecation shall remain for at least one minor release and not less than 90 days before removal in a future major release, except for behavior that produces invalid results. Unsafe behavior has no deprecation grace period.

## 9. Security and integrity posture

The engine has a small conventional attack surface because it performs no solver-path network or filesystem I/O and has no runtime dependencies. The primary security concern is computational and data integrity:

- denial of service through extreme model sizes or iterations;
- memory exhaustion;
- malformed nested data causing native exceptions;
- non-finite propagation;
- misleading successful results;
- worker/inline divergence;
- artifact or fixture provenance loss.

Resource validation, typed errors, finite checks, bounded execution, and reproducible artifacts are therefore security requirements as well as numerical-quality requirements.

## 10. Key design decisions

| Decision | Selected option | Rejected alternatives | Reason |
|---|---|---|---|
| Remediation strategy | Controlled staged hardening | surgical-only patching; clean rewrite | Preserves verified code while creating enforceable boundaries |
| Runtime validation | Internal zero-dependency strict validators | shallow checks; runtime schema dependency | Maintains browser/package footprint and makes rules explicit |
| Public unknown keys | Reject | silently ignore | Prevents typo-driven model corruption |
| Internal indexing | Dense internal indices plus exact external-ID maps | direct public-ID indexing | Separates numerical storage from API identifiers |
| Element-ID envelope storage | `Float64Array` of safe integers | `Int32Array`; plain lossy coercion | Exact through JavaScript safe-integer range and worker transferable |
| MITC4 drilling | compatible-spin integrated penalty | independent `rz` diagonal; zero penalty | Objective under rigid in-plane rotation |
| DKT shear in v1.0 | explicitly unsupported/absent | false zero; unverified recovery | Honest semantics and no fabricated physical quantity |
| PCG preconditioner | incomplete Cholesky, then positive Jacobi | generic ILU(0) | Preserves PCG SPD assumptions |
| Contact nonconvergence | typed failure, no `CaseResult` | warning plus stale result | Success must imply converged support state |
| Support reporting | typed force families plus equilibrium | overload prescribed `reactions` | Makes all support mechanisms explicit and auditable |
| Verification execution | isolated per-case checkpoints | monolithic campaign | Timeouts do not destroy progress or hide case identity |
| Certification claim | “candidate for external assessment” | self-declared certification | Avoids unsupported assurance claims |

## 11. Risks and mitigations

The detailed risk register is maintained in `docs/superpowers/traceability/risks.csv`. Principal risks are:

- **Formulation regression:** mitigate with red/green rigid-body, patch, analytical, and cross-validation gates before replacing drilling code.
- **Validation incompatibility:** mitigate with a migration guide, deterministic paths, and a compatibility test corpus of valid requests.
- **Performance regression:** benchmark normalized validation and support-force reconstruction separately; require proportional scaling.
- **Result-schema churn:** freeze schema v2 before v1.0 release candidate and require consumer smoke tests.
- **Reference circularity:** regenerate with a pinned independent CalculiX executable and retain inputs, outputs, version, checksum, and parser logs.
- **False certification impression:** control all release wording through governance review.

## 12. Definition of design completion

This design is complete when:

- all supporting specifications listed below exist;
- every audit finding maps to one or more requirements;
- no `TBD`, `TODO`, unresolved alternative, or contradictory release gate remains;
- the written package is committed on an isolated documentation branch;
- the user approves the written specification package;
- only then is the implementation-planning skill invoked.

Supporting specifications:

- `2026-08-02-xshell-system-requirements.md`
- `2026-08-02-xshell-numerical-contracts.md`
- `2026-08-02-xshell-api-validation-contract.md`
- `2026-08-02-xshell-verification-master-plan.md`
- `2026-08-02-xshell-release-governance.md`
- traceability CSV files under `docs/superpowers/traceability/`
