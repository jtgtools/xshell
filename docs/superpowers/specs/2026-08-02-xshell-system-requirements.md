# XShell System Requirements Specification

**Status:** Approved 2026-08-02
**Date:** 2026-08-02
**Applies to:** staged remediation through certification-grade candidate

## 1. Purpose and use

This specification is the authoritative requirement set for the XShell hardening program. Implementation work shall cite these IDs. A requirement is complete only when its implementation, automated verification, retained evidence, and documentation obligations are satisfied.

## 2. Requirement interpretation

- “Stage 1” means production-safe remediation.
- “Stage 2” means professional v1.0.
- “Stage 3” means certification-grade candidate evidence.
- Stage 0 requirements establish the controlled baseline and release infrastructure.
- Requirements assigned to an earlier stage remain mandatory in every later stage.
- A requirement cannot be closed solely by code review when its verification method calls for execution.
- Any deviation requires a recorded rationale, risk assessment, compensating control, owner, and expiry/review date.

## 3. Global acceptance rules

1. No unresolved Critical or High audit finding may remain in the supported v1.0 scope.
2. A successful result must be finite, converged, internally consistent, identifier-safe, and equilibrium-checked.
3. Unsupported quantities must be explicit; false zeros and undocumented sentinels are prohibited.
4. Every public failure must use the documented typed-error contract.
5. Numerical changes require red/green regression evidence and independent review.
6. Release evidence must distinguish failure, timeout, infrastructure error, and skipped checks.

## 4. Normative requirements

### 4.1 Safety and validation

| ID | Stage | Requirement | Verification | Audit link |
|---|---|---|---|---|
| `SAF-001` | Stage 1 | The public analysis boundary shall reject every non-finite numeric input before model preparation or allocation. | Adversarial tests covering every numeric field and both formulations. | P0-01 |
| `SAF-002` | Stage 1 | All node, element, load, support, constraint, and option identifiers shall be nonnegative safe integers; node IDs shall additionally be dense 0..N-1. | Boundary-value tests at -1, fractional values, 2^31, and Number.MAX_SAFE_INTEGER. | P0-01;P0-02;P1-04 |
| `SAF-003` | Stage 1 | Every DOF shall be validated as an integer in 0..5 before global-DOF arithmetic. | Regression tests for dof -1, 6, fractions, NaN, and Infinity in every public DOF-bearing union. | P0-02 |
| `SAF-004` | Stage 1 | Unknown discriminators and unknown object keys shall be rejected with ValidationError and a deterministic path. | Generated key/discriminator mutation tests. | P0-02;P1-07 |
| `SAF-005` | Stage 1 | Isotropic material validation shall require finite E > 0 and -1 < nu < 0.5. | Unit tests at boundaries and constitutive positive-energy tests. | P0-01 |
| `SAF-006` | Stage 1 | Orthotropic material validation shall require positive finite E1, E2, G12, optional G13/G23, and 1 - nu12*nu21 > 0 with nu21 derived as nu12*E2/E1. | Material matrix eigenvalue/energy tests across valid and invalid ranges. | P0-01 |
| `SAF-007` | Stage 1 | Element thickness shall be finite and strictly positive; materialAngle shall be finite; stiffness modifiers shall be finite and nonnegative. | Element validation matrix for MITC4 and DKT. | P0-01 |
| `SAF-008` | Stage 1 | Spring, line-spring, and foundation stiffness values shall be finite and nonnegative, with at least one positive translational line-spring component. | Union-specific invalid-value tests. | P0-01;P0-02 |
| `SAF-009` | Stage 1 | All load vectors, pressures, accelerations, temperatures, and settlement values shall be finite. | One test per load variant and optional field. | P0-01 |
| `SAF-010` | Stage 1 | The engine shall assert finiteness of assembled matrix values, RHS vectors, solutions, reactions/support forces, recovered quantities, and envelopes before returning success. | Fault-injection tests at every pipeline boundary. | P0-01 |
| `SAF-011` | Stage 1 | Malformed caller input shall never escape as native TypeError, RangeError, or generic Error. | Inline and worker parity tests for malformed nested objects. | P0-05 |
| `SAF-012` | Stage 1 | Every operational failure crossing a public boundary shall derive from XShellError. | Runtime contract suite plus explicit-throw lint. | P0-05 |
| `SAF-013` | Stage 2 | The engine shall reject models exceeding configured structural or resource limits before irreversible large allocations where an estimate is available. | Resource preflight tests with synthetic large metadata. | P1-05;P1-06 |
| `SAF-014` | Stage 2 | Successful results shall include an integrity status proving validation, solver convergence, contact convergence when applicable, finite recovery, and equilibrium evaluation. | Schema and integration tests. | P0-01;P0-04;P1-02 |
| `SAF-015` | Stage 3 | Fault-injection and mutation tests shall demonstrate that numerical or contract defects cause release-gate failures. | Mutation score and seeded-defect campaign. | P1-08;P2-06 |

**Rationale notes**

- **SAF-001:** Prevents NaN/Infinity propagation into authoritative results.
- **SAF-002:** Prevents lossy coercion and unsafe array indexing.
- **SAF-003:** Prevents adjacent-node aliasing.
- **SAF-004:** Prevents typo-driven silent defaults.
- **SAF-005:** Enforces stable elastic material domain.
- **SAF-006:** Enforces symmetric positive elastic energy.
- **SAF-007:** Eliminates zero/NaN thickness and invalid scaling.
- **SAF-008:** Prevents invalid support matrices and ambiguous no-op supports.
- **SAF-009:** Prevents non-finite RHS assembly.
- **SAF-010:** Creates a final containment barrier.
- **SAF-011:** Provides deterministic API failure semantics.
- **SAF-012:** Enforces the documented contract.
- **SAF-013:** Reduces memory-exhaustion and denial-of-service risk.
- **SAF-014:** Makes success semantics explicit.
- **SAF-015:** Tests the tests and protects against false-green suites.

### 4.2 Public API and normalization

| ID | Stage | Requirement | Verification | Audit link |
|---|---|---|---|---|
| `API-001` | Stage 1 | A single exhaustive validator shall own AnalysisRequest runtime validation before any nested field is dereferenced. | Architecture test and call-order instrumentation. | P0-01;P0-05 |
| `API-002` | Stage 1 | Validation errors shall report a stable JSON-like path, reason, expected constraint, and non-sensitive value category. | Snapshot tests for representative invalid requests. | P0-05 |
| `API-003` | Stage 1 | Validated requests shall be copied into a non-exported normalized representation and shall not mutate caller-owned data. | Deep-freeze and input-immutability tests. | P0-01 |
| `API-004` | Stage 1 | All documented defaults shall be resolved during normalization and not independently re-defaulted in downstream modules. | Default-equivalence tests inline and worker. | P0-05 |
| `API-005` | Stage 1 | Inline and worker execution shall return equivalent success schemas and equivalent error class/code/context for the same request. | Parameterized inline/worker parity suite. | P0-05 |
| `API-006` | Stage 2 | Professional v1.0 shall emit AnalysisResult schemaVersion 2. | Type and runtime schema tests. | P1-01;P1-02;P1-04 |
| `API-007` | Stage 2 | Unsupported result quantities shall be absent and explicitly declared unavailable; they shall never be represented by zero or NaN sentinels. | DKT and mixed-model result tests. | P1-01 |
| `API-008` | Stage 2 | The legacy reactions field shall remain a deprecated alias of prescribed support reactions during v1.x and shall be documented as incomplete for total support forces. | Consumer type tests and migration examples. | P1-02 |
| `API-009` | Stage 2 | Public element IDs shall round-trip exactly through element results, envelopes, errors, and diagnostics. | Tests above 2^31 and at Number.MAX_SAFE_INTEGER. | P1-04 |
| `API-010` | Stage 2 | generateRectMesh and importMesh shall apply the same primitive/material/element validation rules as analyze. | Dedicated helper adversarial suite. | P1-07 |
| `API-011` | Stage 2 | All option values shall have documented finite ranges and integer requirements; unsupported option combinations shall fail validation. | Boundary-value option tests. | P0-01;P1-06 |
| `API-012` | Stage 2 | The release shall include a machine-readable and narrative migration guide from schema 1/package 0.0.x to schema 2/v1.0. | Documentation review and clean-consumer migration test. | P1-01;P1-02;P1-04 |
| `API-013` | Stage 2 | Public TypeScript declarations shall match runtime optionality, error classes, result availability, and exact identifier representation. | tsd-style compile fixtures and runtime correspondence tests. | P1-01;P1-04 |
| `API-014` | Stage 3 | Published request/result schemas shall be versioned, archived, and included in release evidence. | Artifact inspection. | P2-08 |

**Rationale notes**

- **API-001:** Eliminates scattered accidental validation.
- **API-002:** Makes failures actionable and testable.
- **API-003:** Separates trust boundary from numerical code.
- **API-004:** Prevents inconsistent behavior by code path.
- **API-005:** Prevents environment-dependent contracts.
- **API-006:** Signals intentional result-contract changes.
- **API-007:** Prevents false physical interpretation.
- **API-008:** Provides controlled migration without preserving misleading semantics.
- **API-009:** Prevents identifier corruption.
- **API-010:** Prevents invalid models being created by public helpers.
- **API-011:** Prevents pathological or ignored configuration.
- **API-012:** Reduces consumer breakage and misuse.
- **API-013:** Prevents static/runtime divergence.
- **API-014:** Supports independent integration and assessment.

### 4.3 Numerical formulations and recovery

| ID | Stage | Requirement | Verification | Audit link |
|---|---|---|---|---|
| `NUM-001` | Stage 1 | The default MITC4 drilling stabilization shall be objective under all six rigid-body modes. | Element and assembled rigid-body normalized-energy tests. | P0-03 |
| `NUM-002` | Stage 1 | The drilling stabilization shall use the compatible-spin residual gamma = interpolated(rz) - 0.5*(dv/dx - du/dy). | Independent matrix-row derivation test. | P0-03 |
| `NUM-003` | Stage 1 | Drilling stabilization shall be integrated with valid element Jacobians and shall couple ux, uy, and rz rather than add an independent rz diagonal only. | Matrix-structure and energy tests. | P0-03 |
| `NUM-004` | Stage 1 | Constant membrane strain and rigid rotation shall be reproduced on regular, skewed, and distorted convex quadrilaterals within verification tolerances. | Patch-test matrix. | P0-03;P2-01 |
| `NUM-005` | Stage 1 | The drilling parameter default shall be selected by a recorded parameter study balancing patch accuracy, conditioning, distorted-mesh response, and shell stability. | Parameter-study report and gate. | P0-03;P2-01 |
| `NUM-006` | Stage 1 | All element stiffness and load routines shall reject invalid geometry and non-finite intermediate Jacobian/constitutive values with typed errors. | Degenerate and fault-injection tests. | P0-01 |
| `NUM-007` | Stage 2 | DKT transverse shear Qx/Qy shall be declared unsupported and omitted from native Gauss-point results in schema 2. | DKT result schema and envelope tests. | P1-01 |
| `NUM-008` | Stage 2 | An envelope request for a quantity unsupported by any selected source shall fail validation unless an explicit documented partial policy is selected. | Mixed DKT/MITC4 envelope tests. | P1-01 |
| `NUM-009` | Stage 2 | Nodal stress output shall be labeled visualization-grade unless a verified recovery method is selected. | Documentation and metadata tests. | P2-02 |
| `NUM-010` | Stage 2 | Stress/resultant recovery shall use the same stiffness modifiers, material axes, thermal correction, and sign conventions as assembly. | Energy/work and transformed-material tests. | P2-02 |
| `NUM-011` | Stage 2 | Results shall be invariant within tolerance under global translation, proper global rotation, element renumbering, and admissible node ordering transformations. | Metamorphic test campaign. | P0-03 |
| `NUM-012` | Stage 2 | Cook membrane shall be a convergence study, not a single 50%-tolerance pass; professional v1.0 requires the finest declared mesh within 5% of reference and decreasing error over refinement. | 4x4 through 32x32 refinement test. | P2-01 |
| `NUM-013` | Stage 3 | Any future DKT shear recovery shall be introduced only with a separate formulation specification, equilibrium derivation, convergence study, and independent reference comparison. | Design-review gate. | P1-01 |
| `NUM-014` | Stage 3 | Element formulation documentation shall state interpolation, integration, coordinate transforms, constitutive assumptions, sign conventions, and known locking/mesh limits. | Independent document review. | P2-01;P2-02 |

**Rationale notes**

- **NUM-001:** Removes artificial rigid-rotation energy.
- **NUM-002:** Defines the selected objective formulation.
- **NUM-003:** Ensures objectivity and consistency.
- **NUM-004:** Protects basic membrane completeness.
- **NUM-005:** Avoids arbitrary tuning.
- **NUM-006:** Prevents NaN bypass through comparisons.
- **NUM-007:** Eliminates false zeros.
- **NUM-008:** Prevents mixed-source false comparisons.
- **NUM-009:** Prevents design use of simple averaging.
- **NUM-010:** Prevents assembly/recovery inconsistency.
- **NUM-011:** Detects frame and indexing defects.
- **NUM-012:** Removes inflated benchmark success.
- **NUM-013:** Prevents unverified feature restoration.
- **NUM-014:** Supports external review.

### 4.4 Solver subsystem

| ID | Stage | Requirement | Verification | Audit link |
|---|---|---|---|---|
| `SOL-001` | Stage 1 | A successful solver result shall require finite solution values and satisfaction of the solver convergence criterion. | Injected non-finite and residual tests. | P0-01 |
| `SOL-002` | Stage 2 | PCG shall only be used for systems classified symmetric positive definite and with an SPD-compatible preconditioner. | SPD/indefinite classification tests. | P1-03 |
| `SOL-003` | Stage 2 | The default PCG preconditioner shall be incomplete Cholesky with finite positive pivots; positive Jacobi is the fallback. | Known SPD matrices including ILU counterexample. | P1-03 |
| `SOL-004` | Stage 2 | PCG shall detect nonpositive curvature, non-finite arithmetic, stagnation, divergence, cancellation, and iteration exhaustion and return a typed failure reason. | Synthetic matrix termination tests. | P1-03;P1-06 |
| `SOL-005` | Stage 2 | PCG convergence shall require both a relative residual target and an absolute residual floor. | Scale-variation tests. | P1-03 |
| `SOL-006` | Stage 2 | Solver metadata shall record solver, preconditioner, initial/final residual, relative residual, iterations, termination reason, and fallback history. | Metadata schema tests. | P1-03 |
| `SOL-007` | Stage 2 | Direct solver preflight shall estimate total phase peak memory, not only factor storage. | Calibration tests against isolated RSS measurements. | P1-05 |
| `SOL-008` | Stage 2 | An explicit direct-solver request may override the automatic preference threshold but shall not override a caller hard memory limit. | Option interaction tests. | P1-05 |
| `SOL-009` | Stage 2 | Automatic solver selection shall consider retained DOFs, nnz, predicted fill, memory estimate, constraints, contact refactorization, and conditioning indicators. | Decision-table tests. | P1-05;P1-06 |
| `SOL-010` | Stage 2 | Direct and iterative solvers shall agree within defined displacement, reaction, and equilibrium tolerances on a representative SPD corpus. | Solver agreement suite. | P1-03 |
| `SOL-011` | Stage 2 | Long solver phases shall check AbortSignal at bounded work intervals; worker termination shall provide hard cancellation. | Cancellation-latency tests. | P2-04 |
| `SOL-012` | Stage 2 | Failure diagnostics shall not replace or mask the authoritative solver error when diagnostic enrichment itself fails. | Injected diagnostic failure tests. | P0-05 |
| `SOL-013` | Stage 3 | Published solver envelopes shall be classified by topology, fill, constraints, contact, and conditioning, not only raw DOF count. | Controlled benchmark matrix. | P1-06 |
| `SOL-014` | Stage 3 | Supported-platform studies shall quantify deterministic equality or bounded floating-point variation for each solver path. | Cross-platform comparison report. | P2-08 |
| `SOL-015` | Stage 2 | Sparsity-pattern keying shall use a collision-free representation for all supported model sizes or reject models before the exact-integer limit is exceeded. | Boundary tests at the key-encoding limit plus static review for numeric key coercion. | P2-03 |

**Rationale notes**

- **SOL-001:** Prevents converged=true with invalid values.
- **SOL-002:** Restores mathematical convergence assumptions.
- **SOL-003:** Defines implementable valid pairing.
- **SOL-004:** Avoids accidental convergence.
- **SOL-005:** Handles near-zero RHS and scale extremes.
- **SOL-006:** Makes numerical behavior auditable.
- **SOL-007:** Improves selection and OOM protection.
- **SOL-008:** Preserves user safety intent.
- **SOL-009:** Avoids DOF-only heuristics.
- **SOL-010:** Verifies iterative correctness.
- **SOL-011:** Improves operational control.
- **SOL-012:** Preserves correct failure classification.
- **SOL-013:** Reflects model-dependent scalability.
- **SOL-014:** Supports reproducible evidence.
- **SOL-015:** Prevents silent CSR pattern corruption at extreme index products.

### 4.5 Contact and unilateral supports

| ID | Stage | Requirement | Verification | Audit link |
|---|---|---|---|---|
| `CNT-001` | Stage 1 | A CaseResult shall be returned for a unilateral-support model only when the active set used for the final solve equals the set implied by that solution. | One-iteration uplift regression. | P0-04 |
| `CNT-002` | Stage 1 | Contact iteration-limit exhaustion shall throw ContactConvergenceError and shall not return an ordinary result with contactConverged=false. | Iteration-limit tests. | P0-04 |
| `CNT-003` | Stage 1 | A mechanism created by support release shall throw SingularityError or ContactConvergenceError with mechanism context, never return the prior supported state. | Full-liftoff tests. | P0-04 |
| `CNT-004` | Stage 1 | The final contact check shall compute normalized unilateral constitutive/complementarity violations independently of hysteresis state-update logic. | Known active/inactive exact solutions. | P0-04 |
| `CNT-005` | Stage 1 | Contact state, forces, displacements, and violation norms shall be finite at every iteration. | Fault injection. | P0-01;P0-04 |
| `CNT-006` | Stage 2 | The driver shall detect repeated active-set cycles and stagnation and report a typed termination reason. | Constructed cycle/stagnation tests. | P0-04;P1-06 |
| `CNT-007` | Stage 2 | Contact metadata shall record iterations, active counts, maximum violation, termination reason, and final active support identifiers. | Metadata tests. | P0-04 |
| `CNT-008` | Stage 2 | Compression-only line-spring behavior shall remain documented as a node-level approximation and shall have mesh-refinement evidence. | Line-spring refinement study. | P2-05 |
| `CNT-009` | Stage 3 | Certification evidence shall include uplift, partial contact, recontact, symmetry, mesh refinement, and difficult active-set cases. | Independent contact benchmark campaign. | P0-04;P2-05 |

**Rationale notes**

- **CNT-001:** Prevents stale-set results.
- **CNT-002:** Makes nonconvergence unmistakable.
- **CNT-003:** Prevents hidden uplift mechanisms.
- **CNT-004:** Separates convergence proof from chatter control.
- **CNT-005:** Prevents invalid nonlinear state propagation.
- **CNT-006:** Bounds pathological iteration.
- **CNT-007:** Provides auditability.
- **CNT-008:** Controls model-form uncertainty.
- **CNT-009:** Broadens nonlinear support assurance.

### 4.6 Results and equilibrium

| ID | Stage | Requirement | Verification | Audit link |
|---|---|---|---|---|
| `RES-001` | Stage 2 | CaseResult shall distinguish prescribed reactions, nodal-spring forces, line-spring forces, foundation forces, and contact state/forces. | Force-family schema and balance tests. | P1-02 |
| `RES-002` | Stage 2 | Every successful result shall contain global force and moment equilibrium summaries including all support-force families. | Analytical equilibrium tests. | P1-02 |
| `RES-003` | Stage 2 | Equilibrium residuals shall include applied nodal, pressure, traction, line, body, temperature-equivalent, settlement, constraint, spring, and foundation contributions according to documented conventions. | One isolated case per contribution and combined cases. | P1-02 |
| `RES-004` | Stage 2 | Direct-solver results shall fail integrity when normalized force or moment residual exceeds 1e-8; iterative results shall fail above max(1e-7, 10*pcgTolerance), subject to an absolute near-zero floor. | Residual-threshold tests. | P1-02;P1-03 |
| `RES-005` | Stage 2 | Foundation results shall preserve element and integration-point identity or an equivalently reproducible exact resultant representation. | Uniform and partial-contact foundation tests. | P1-02 |
| `RES-006` | Stage 2 | Line-spring results shall provide segment-consistent forces and an optional nodal summary without double counting. | Uniform translation identity and equilibrium tests. | P1-02 |
| `RES-007` | Stage 2 | Generalized constraint reactions shall be mappable to physical force/moment contributions and included in equilibrium. | Rigid-link and skew-support tests. | P1-02 |
| `RES-008` | Stage 2 | Envelope layouts shall use exact public identifiers and shall verify identical quantity availability and layout across sources. | Large-ID and mixed-availability tests. | P1-01;P1-04 |
| `RES-009` | Stage 2 | Result metadata shall identify quantity availability, integrity status, schema version, solver/contact termination, warnings, and known approximations. | Schema tests. | P1-01;P1-02;P2-05 |
| `RES-010` | Stage 3 | Certification evidence shall include independent equilibrium reconciliation for representative load/support/constraint combinations. | External reconciliation workbook/script. | P1-02 |

**Rationale notes**

- **RES-001:** Prevents incomplete reaction interpretation.
- **RES-002:** Enables engineering checks.
- **RES-003:** Avoids omitted load/support categories.
- **RES-004:** Defines measurable success.
- **RES-005:** Supports checking and design integration.
- **RES-006:** Preserves distributed support mechanics.
- **RES-007:** Completes MPC/skew reaction accounting.
- **RES-008:** Prevents lossy/misaligned envelopes.
- **RES-009:** Prevents hidden limitations.
- **RES-010:** Validates result assembly independently.

### 4.7 Verification and validation

| ID | Stage | Requirement | Verification | Audit link |
|---|---|---|---|---|
| `VNV-001` | Stage 0 | Each audit finding shall map to one or more requirements and one or more planned verification cases. | Automated matrix consistency check. | ALL |
| `VNV-002` | Stage 0 | Baseline fixtures and benchmark inputs shall be checksummed and retained unchanged before remediation. | Checksum manifest review. | P2-07;P2-08 |
| `VNV-003` | Stage 1 | Every reproduced stop-ship counterexample shall become a regression test that fails on the baseline and passes after the correction. | Recorded red/green evidence. | P0-01;P0-02;P0-03;P0-04;P0-05 |
| `VNV-004` | Stage 1 | Rigid-body tests shall use normalized energy and residual metrics robust to scale. | Element and assembled model tests. | P0-03 |
| `VNV-005` | Stage 1 | The normalized rigid-body energy limit shall be 1e-12 at element level and 1e-10 for assembled patches; normalized residual limit shall be 1e-10. | Six-mode tests on regular/distorted/rotated geometry. | P0-03 |
| `VNV-006` | Stage 1 | Constant-strain patch tests shall meet 1e-9 relative strain/force error and 1e-10 normalized equilibrium residual. | Patch test suite. | P0-03 |
| `VNV-007` | Stage 2 | Analytical benchmarks shall separate accuracy, convergence, invariance, and performance status instead of one aggregate pass count. | Report-schema tests. | P2-01 |
| `VNV-008` | Stage 2 | Every CalculiX case shall execute in isolation with timeout, memory configuration, stdout/stderr retention, and atomic JSON checkpoint. | Runner integration tests. | P2-06 |
| `VNV-009` | Stage 2 | A campaign report shall distinguish pass, numerical fail, timeout, resource limit, parser failure, infrastructure failure, and skipped status. | Status-classification tests. | P2-06 |
| `VNV-010` | Stage 2 | Strict cross-validation, package smoke, browser smoke, and analytical accuracy shall be mandatory pre-release gates. | CI branch-protection evidence. | P1-08 |
| `VNV-011` | Stage 2 | Verification code shall not import production formulation helpers when the test claims independent derivation. | Static dependency check and review. | P1-08 |
| `VNV-012` | Stage 2 | Every benchmark tolerance shall state absolute/relative formula, reference provenance, numerical rationale, and release stage. | Tolerance manifest review. | P2-01 |
| `VNV-013` | Stage 2 | Validation tests shall cover every field in every public union, including optional fields and unknown keys. | Schema coverage report. | P0-01;P0-02;P1-07 |
| `VNV-014` | Stage 3 | Reference fixtures shall be regenerated with pinned CalculiX 2.23 or an approved replacement, with binary checksum, input deck, raw outputs, parser version, and generation log. | Fresh-machine regeneration. | P1-08 |
| `VNV-015` | Stage 3 | At least one independent source beyond CalculiX shall support each major formulation/solver claim. | Evidence review. | P1-08 |
| `VNV-016` | Stage 3 | A seeded-defect campaign shall prove gates detect sign, rotation, indexing, stiffness, load, recovery, contact, and solver defects. | Mutation report. | P1-08 |
| `VNV-017` | Stage 3 | An independent reviewer shall reproduce the release evidence using only the release bundle and documented prerequisites. | External dry run. | P2-08 |

**Rationale notes**

- **VNV-001:** Establishes traceability.
- **VNV-002:** Preserves comparison provenance.
- **VNV-003:** Proves the actual defect was addressed.
- **VNV-004:** Avoids arbitrary absolute tolerances.
- **VNV-005:** Defines objectivity acceptance.
- **VNV-006:** Defines completeness acceptance.
- **VNV-007:** Prevents inflated green totals.
- **VNV-008:** Makes campaigns robust.
- **VNV-009:** Prevents timeouts being counted ambiguously.
- **VNV-010:** Uses the strongest existing assets.
- **VNV-011:** Reduces common-mode error.
- **VNV-012:** Prevents arbitrary wide tolerances.
- **VNV-013:** Makes exhaustive validation demonstrable.
- **VNV-014:** Provides independent reproducibility.
- **VNV-015:** Avoids single-reference dependence.
- **VNV-016:** Quantifies verification sensitivity.
- **VNV-017:** Tests documentation and artifact completeness.

### 4.8 Performance and resource qualification

| ID | Stage | Requirement | Verification | Audit link |
|---|---|---|---|---|
| `PERF-001` | Stage 0 | Baseline timings shall be recorded as evidence, not universal pass/fail limits, because hardware is uncontrolled. | Baseline report. | P1-06 |
| `PERF-002` | Stage 2 | Validation and normalization shall scale O(N+M+references) and shall not use repeated linear searches in element/load loops. | Scaling benchmark and code review. | P1-06 |
| `PERF-003` | Stage 2 | Memory estimates shall be calibrated against isolated process RSS for representative direct and iterative models and shall include a conservative safety factor. | Calibration campaign. | P1-05 |
| `PERF-004` | Stage 2 | Verification cases shall have explicit case-specific wall-time budgets and shall retain partial campaign progress. | Timeout injection tests. | P1-06;P2-06 |
| `PERF-005` | Stage 2 | Cancellation tests shall establish bounded checks: at most 1024 elements during assembly/recovery and at most 25 PCG iterations between signal checks. | Instrumented cancellation tests. | P2-04 |
| `PERF-006` | Stage 2 | Professional v1.0 shall publish tested envelopes for at least small, medium, approximately 100k-DOF direct, and approximately 150k-DOF iterative representative cases. | Qualification report. | P1-05;P1-06 |
| `PERF-007` | Stage 3 | Long-duration and difficult-conditioning campaigns shall include contact, settlements, constraints, thin/thick elements, and irregular sparsity. | Controlled-runner report. | P1-06 |

**Rationale notes**

- **PERF-001:** Avoids misleading machine-specific claims.
- **PERF-002:** Prevents boundary hardening from becoming quadratic.
- **PERF-003:** Improves resource decisions.
- **PERF-004:** Bounds pipeline runtime.
- **PERF-005:** Defines measurable responsiveness independent of hardware.
- **PERF-006:** Communicates practical limits.
- **PERF-007:** Covers model-dependent bottlenecks.

### 4.9 Release and governance

| ID | Stage | Requirement | Verification | Audit link |
|---|---|---|---|---|
| `REL-001` | Stage 0 | The audited baseline shall be tagged and source line endings normalized through .gitattributes before functional changes. | Clean clone on Linux and Windows. | P2-07 |
| `REL-002` | Stage 0 | Node, npm, TypeScript, Vitest, Vite, Playwright, and package-lock versions shall be pinned and recorded. | Fresh environment setup. | P2-08 |
| `REL-003` | Stage 0 | CI shall run on every pull request and protected branch; required jobs may not be bypassed by ordinary merge permissions. | Repository settings evidence. | P1-08;P2-08 |
| `REL-004` | Stage 0 | Each change shall cite requirement IDs and include tests; numerical changes require an independent reviewer. | PR template and review audit. | P2-08 |
| `REL-005` | Stage 1 | Stage 1 shall be released only as a prerelease and shall not be called professional or design-grade. | Release-note review. | ALL |
| `REL-006` | Stage 2 | Professional v1.0 shall follow semantic versioning, publish a changelog, and freeze schemaVersion 2 before release candidate. | Artifact/version review. | P2-08 |
| `REL-007` | Stage 2 | No unresolved Critical or High issue may remain for v1.0 unless it is explicitly removed from supported scope and enforced by validation. | Issue/requirement matrix check. | ALL |
| `REL-008` | Stage 2 | Every release shall include package tarball, checksums, source commit, SBOM/dependency statement, verification summary, support matrix, migration guide, and known limitations. | Artifact checklist. | P2-08 |
| `REL-009` | Stage 2 | The repository shall contain SECURITY.md, CONTRIBUTING.md, CHANGELOG.md, support policy, and numerical-change review policy. | Repository review. | P2-08 |
| `REL-010` | Stage 2 | README and package metadata shall state the exact supported analysis scope and shall prohibit design-code/certification claims. | Documentation review. | P2-02;P2-08 |
| `REL-011` | Stage 3 | Certification-grade bundles shall contain requirement, risk, verification, test-result, reference-provenance, and deviation records. | Bundle audit. | P2-08 |
| `REL-012` | Stage 3 | Certification-grade release candidates require independent formulation review and independent code review of all critical numerical paths. | Signed review records. | P0-03;P1-03 |
| `REL-013` | Stage 3 | Release artifacts shall be reproducible from a clean tagged commit and documented toolchain, with matching checksums or documented nondeterministic fields. | Rebuild comparison. | P2-08 |
| `REL-014` | Stage 3 | The term certified shall not be used until a named external body/process has completed assessment and the scope is published. | Release approval review. | P2-08 |

**Rationale notes**

- **REL-001:** Restores reliable diffs and provenance.
- **REL-002:** Enables reproducible verification.
- **REL-003:** Enforces gates.
- **REL-004:** Connects implementation to intent.
- **REL-005:** Prevents premature claims.
- **REL-006:** Provides stable consumer contract.
- **REL-007:** Prevents known severe defects shipping.
- **REL-008:** Creates an auditable release bundle.
- **REL-009:** Establishes governance.
- **REL-010:** Prevents misuse.
- **REL-011:** Supports external assessment.
- **REL-012:** Reduces common-mode defects.
- **REL-013:** Supports supply-chain confidence.
- **REL-014:** Prevents self-certification.

### 4.10 Documentation

| ID | Stage | Requirement | Verification | Audit link |
|---|---|---|---|---|
| `DOC-001` | Stage 1 | Validation rules and error paths shall be documented with invalid/valid examples. | Documentation test/review. | P0-01;P0-05 |
| `DOC-002` | Stage 1 | The MITC4 drilling formulation and parameter meaning shall be updated before release. | Formulation-document review. | P0-03 |
| `DOC-003` | Stage 2 | The result manual shall distinguish prescribed reactions, elastic support forces, contact forces, and equilibrium totals. | Manual review. | P1-02 |
| `DOC-004` | Stage 2 | DKT transverse shear and nodal stress recovery limitations shall be visible adjacent to the relevant API fields and examples. | API docs review. | P1-01;P2-02 |
| `DOC-005` | Stage 2 | Performance limits shall state hardware, runtime, model class, solver, memory, and conditioning context. | Qualification-report review. | P1-05;P1-06 |
| `DOC-006` | Stage 3 | A validation manual shall explain requirements, methods, tolerances, evidence, deviations, and known limitations without requiring source-code archaeology. | Independent readability/reproduction review. | P2-08 |

**Rationale notes**

- **DOC-001:** Helps consumers correct inputs.
- **DOC-002:** Prevents stale technical claims.
- **DOC-003:** Prevents support-design misuse.
- **DOC-004:** Prevents unsupported interpretation.
- **DOC-005:** Prevents universalizing one benchmark.
- **DOC-006:** Supports external review.

## 5. Requirement closure record

For each requirement, the implementation plan and eventual pull request shall record:

- owning module and code symbols;
- tests added or modified;
- command and environment used for verification;
- result artifact location;
- documentation changes;
- reviewer;
- residual limitation or deviation, if any.

## 6. Traceability source

The machine-readable source is `docs/superpowers/traceability/requirements.csv`. The Markdown and CSV shall be updated in the same commit when requirements change.
