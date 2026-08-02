# XShell Verification and Validation Master Plan

**Status:** Approved 2026-08-02
**Date:** 2026-08-02
**Applies to:** Stage 0 baseline through certification-grade candidate

## 1. Purpose

This plan defines how XShell requirements will be verified, how numerical references will be controlled, how tolerances will be justified, and what evidence must exist before each release target. It separates regression testing, analytical verification, independent cross-validation, performance qualification, and operational packaging checks.

A passing unit test is not sufficient evidence for a structural-analysis claim. Each claim must be supported by an appropriate method and retained artifact.

## 2. Verification principles

1. **Evidence before release claims.** A gate is passed only by a fresh complete run with retained output.
2. **Independent evidence is labeled honestly.** Tests importing production derivations are regression tests, not independent verification.
3. **Failures are classified.** Numerical failure, timeout, resource limit, infrastructure error, parser error, and skipped execution are distinct states.
4. **Tolerance is part of the requirement.** Wide tolerances cannot be introduced to preserve a green dashboard.
5. **Every defect receives a red/green regression.** The exact audit counterexample must fail on the baseline and pass after correction.
6. **Campaigns are resumable.** One heavy case cannot erase completed evidence.
7. **Model-form limitations are reported.** Passing a finite set of fixtures does not prove unrestricted applicability.

## 3. Verification levels

### Level V0 — Static and repository checks

Purpose: detect source, schema, traceability, packaging, and explicit-error-policy defects before numerical execution.

Includes:

- TypeScript typecheck;
- build with declarations and source maps;
- formatting and line-ending checks;
- prohibited explicit `Error` construction check;
- public export-surface snapshot;
- requirement/test traceability consistency;
- fixture checksum validation;
- dependency and package-content inspection;
- unknown `TODO`/`TBD` scan in release documents.

### Level V1 — Primitive/unit tests

Purpose: validate individual algebraic and schema functions.

Includes:

- finite/safe-integer/DOF validators;
- material stability rules;
- coordinate transforms;
- constitutive matrices;
- shape functions and derivatives;
- sparse matrix utilities;
- exact ID mapping;
- error serialization/deserialization;
- active-set state helpers;
- equilibrium resultant helpers.

### Level V2 — Adversarial public-contract tests

Purpose: prove malformed input cannot reach numerical code or escape as an incorrect error type.

Includes every public field and union, with:

- NaN and infinities;
- null and wrong primitive types;
- unsafe/fractional IDs;
- invalid DOFs;
- unknown keys/discriminators;
- missing nested fields;
- invalid references and duplicates;
- option boundary values;
- inline/worker parity.

The test inventory must fail when a public field is added without a registered adversarial test set.

### Level V3 — Element mathematical tests

Purpose: verify element-level invariants independently of global solver behavior.

Mandatory groups:

- stiffness symmetry;
- six rigid-body modes;
- constant membrane strain;
- constant curvature/bending patch where applicable;
- material-axis rotation;
- thermal membrane and curvature effects;
- stiffness modifier consistency;
- regular, skewed, rotated, and distorted geometries;
- load resultant equivalence;
- finite intermediate assertions.

### Level V4 — Assembly and solver integration

Purpose: verify global matrix construction, constraints, supports, solution, and reactions.

Includes:

- direct versus skyline/reference agreement on small systems;
- direct versus PCG agreement on SPD systems;
- prescribed displacement and settlement cases;
- rigid links, linear MPCs, and skew supports;
- nodal, line, and foundation springs;
- equilibrium with each load/support family;
- singularity and mechanism classification;
- cancellation and resource-limit behavior.

### Level V5 — Analytical benchmarks

Purpose: compare against closed-form or recognized semi-analytical results.

Required benchmark categories:

- cantilever membrane/bending behavior;
- simply supported and clamped plates;
- thin/thick behavior for MITC4;
- DKT thin-plate convergence;
- uniform Winkler response;
- line-spring uniform translation identity;
- symmetry cases;
- Cook membrane convergence;
- thermal free expansion and restrained thermal action.

Reports shall show raw value, reference, absolute error, relative error, mesh, formulation, and tolerance. A known limitation is reported separately and does not count as a normal pass.

### Level V6 — Metamorphic and invariance tests

Purpose: verify transformations that should not change the physical solution.

Transformations include:

- global translation of coordinates;
- proper global rotation of geometry, supports, and loads;
- node-array order changes while preserving dense IDs where applicable;
- element-array order and external ID changes;
- load decomposition and recombination;
- equivalent load-case combination versus directly factored load;
- whole-patch winding reversal with corresponding pressure/local-axis semantics accounted for;
- unit-scale similarity tests with analytically scaled material/load values.

### Level V7 — Mesh convergence and distortion studies

Purpose: determine whether error decreases under refinement and whether distortion causes unacceptable behavior.

Each study shall retain:

- mesh definitions;
- DOF counts;
- quality metrics;
- response values;
- error estimates;
- observed convergence slope where meaningful;
- solver and conditioning metadata.

Cook membrane is mandatory. Additional studies shall include thin plate bending, folded shell, irregular polygon/L-plate, and line-contact refinement.

### Level V8 — Independent CalculiX cross-validation

Purpose: compare XShell results against an independent FEA implementation.

Each case shall contain:

- immutable case ID and version;
- model builder version;
- complete CalculiX input deck;
- CalculiX binary version and SHA-256;
- execution command and environment;
- raw output files;
- parser version;
- normalized fixture JSON;
- XShell source commit;
- quantity-specific tolerances and rationale;
- comparison report.

### Level V9 — Performance and resource qualification

Purpose: characterize operational limits and verify resource controls.

Includes:

- validation scaling;
- assembly scaling;
- symbolic/numeric direct phases;
- repeated RHS solves;
- PCG preconditioner and iteration behavior;
- contact refactorization/iteration;
- recovery/envelope cost;
- peak RSS in isolated Node processes;
- browser worker behavior where measurable;
- cancellation latency;
- timeout/resource-limit enforcement.

### Level V10 — Distribution and environment verification

Purpose: prove consumers can use the actual package artifact.

Includes:

- `npm pack` contents;
- fresh Node consumer TypeScript compile;
- ESM import and analysis;
- declarations/source maps;
- browser Vite build;
- real Web Worker execution;
- typed remote error parity;
- supported Node versions and target browsers;
- clean install from the intended registry.

### Level V11 — Certification-grade reproducibility

Purpose: prove an independent reviewer can reproduce the evidence.

Includes:

- clean-machine setup from documented prerequisites;
- reference regeneration;
- release artifact rebuild;
- traceability audit;
- seeded-defect/mutation campaign;
- independent formulation review;
- independent code review;
- deviation and known-limitations review.

## 4. Test naming and ownership

Test IDs shall use:

```text
VAL-####  validation/public contract
ELM-####  element formulation
ASM-####  assembly/load/support
SLV-####  solver
CON-####  contact
RES-####  results/equilibrium
ANA-####  analytical benchmark
MET-####  metamorphic/invariance
CV-####   CalculiX cross-validation
PER-####  performance/resource
PKG-####  package/browser
REL-####  release/reproducibility
```

Each automated test shall cite at least one requirement ID in its name, metadata, or adjacent structured comment. A generated verification matrix shall detect orphan requirements and orphan release-gate tests.

## 5. Mandatory Stage 1 regression cases

### 5.1 Non-finite and invalid input

At minimum, preserve the exact reproduced cases:

- NaN node coordinate;
- `nu = 1` for MITC4 and DKT;
- NaN thickness;
- zero thickness;
- NaN material angle;
- NaN prescribed value;
- NaN density under body acceleration;
- NaN thermal coefficient under temperature load;
- negative stiffness/material properties;
- null material;
- null foundation;
- malformed line spring.

Expected result after correction: deterministic `ValidationError` with exact path, no numerical phase invoked, same semantics inline/worker.

### 5.2 DOF aliasing

Cases:

- prescribed DOF 6;
- prescribed DOF -1;
- fractional DOF;
- spring DOF 6;
- settlement DOF 6;
- MPC master/slave invalid DOF;
- skew constrained invalid DOF.

Expected: validation failure before global index calculation.

### 5.3 MITC4 drilling objectivity

Cases:

- single square element, rigid in-plane rotation 0.001 rad;
- skewed convex quad;
- globally rotated quad;
- assembled 2x2 and 4x4 patches;
- all six rigid-body modes.

Required normalized limits are defined in the numerical contract. Also assert that the corrected matrix includes ux/uy-rz coupling and is not only an rz diagonal.

### 5.4 Contact stale-state defect

Preserve the full-uplift compression-only foundation case:

- `contactMaxIter = 1` must throw contact nonconvergence;
- allowing the released state must expose the mechanism through the typed failure path;
- no result with empty lifted IDs and supported displacement may be returned.

Additional cases: converged bilateral-equivalent compression, partial foundation contact, nodal compression spring, tension spring, and line spring.

### 5.5 Error-contract parity

Run malformed cases through:

- `analyzeInline`;
- public `analyze` inline mode;
- browser worker;
- Node worker where maintained;
- public `validateMesh`/helper entry points.

Assert no native errors escape and context is stable.

## 6. Element acceptance matrix

### 6.1 MITC4

| Test family | Geometries | Materials | Required result |
|---|---|---|---|
| Rigid modes | square, skew, distorted, rotated | isotropic, orthotropic | all six within normalized limits |
| Membrane patch | regular/skew/distorted patch | isotropic, off-axis orthotropic | constant strain/resultant within 1e-9 |
| Bending patch | regular/skew | isotropic, orthotropic | constant curvature within case tolerance |
| Shear behavior | thin and thick | isotropic, orthotropic G13/G23 | convergent and reference-consistent |
| Drilling study | regular/folded/distorted | isotropic/orthotropic | objective, stable, conditioned |
| Thermal | uniform and gradient | isotropic/orthotropic | free/restrained references |
| Modifiers | membrane/bending/shear separately | both | assembly/recovery consistency |

### 6.2 DKT

| Test family | Geometries | Required result |
|---|---|---|
| Rigid modes | regular/skew/rotated triangles and patches | all six within limits |
| Bending patch | multiple triangle orientations | constant curvature behavior |
| Thin plate convergence | structured/unstructured diagonal choices | converges to reference |
| Membrane/Allman | regular/distorted Cook meshes | declared convergence behavior |
| DKT shear contract | all | Qx/Qy absent and unavailable |
| Thermal/modifiers | representative | consistent assembly/recovery |

## 7. Solver verification matrix

### 7.1 Direct solver

- diagonal SPD matrices;
- small dense-equivalent SPD matrices;
- sparse grid matrices;
- systems with ordering permutations;
- repeated RHS solves;
- numeric refactorization with unchanged pattern;
- near-singular positive pivots;
- exact zero pivot;
- non-finite matrix injection;
- original physical DOF mapping.

Compare small cases against skyline and a dense independent implementation used only in tests.

### 7.2 Incomplete Cholesky

- exact diagonal case;
- tridiagonal SPD case;
- sparse SPD case with fill omission;
- the audit ILU(0) counterexample;
- zero/negative diagonal rejection;
- shifted construction behavior;
- preconditioner symmetry/positive-energy checks.

### 7.3 PCG

- known SPD matrices with exact solutions;
- scale variation over at least 12 orders of magnitude where numerically reasonable;
- near-zero RHS;
- nonpositive-curvature matrix;
- stagnation;
- divergence/non-finite injection;
- cancellation;
- iteration exhaustion;
- direct agreement on structural systems.

## 8. Contact verification matrix

Required cases:

1. bilateral spring equivalence;
2. compression spring active;
3. compression spring inactive;
4. tension spring active/inactive;
5. multiple springs with mixed state;
6. fully supported foundation;
7. fully lifted foundation mechanism;
8. partial foundation contact;
9. symmetric partial contact preserving symmetry;
10. line-spring node activation;
11. line-spring mesh refinement;
12. active-set cycle/stagnation synthetic case;
13. contact with MPC/skew support where supported;
14. contact solved by direct and iterative paths;
15. cancellation and resource limit during contact.

Every converged case shall pass active-set equality, complementarity, finite-value, solver residual, and global equilibrium gates.

## 9. Results and equilibrium verification

For each support/load family, create an isolated model with an analytical total force and moment. Then create combined cases. Verify:

- prescribed reactions;
- nodal springs;
- line springs;
- Winkler foundation;
- compression-only support forces;
- rigid-link and MPC generalized reactions;
- skew reaction direction;
- nodal force/moment;
- pressure;
- surface traction;
- line force/moment;
- body acceleration;
- thermal equivalent action;
- settlements;
- combinations;
- envelopes.

Use both force and moment about a nontrivial origin. This prevents a force-only implementation from passing while moments are incomplete.

## 10. Cross-validation campaign design

### 10.1 Case execution

Each case is a separate process with arguments:

```text
case ID
XShell commit/build path
fixture path
timeout
memory configuration
output directory
```

The process writes a temporary JSON result and atomically renames it on completion. The campaign runner reads existing matching checkpoints and may resume. It shall not count a checkpoint generated by a different source commit, fixture checksum, or runner version.

### 10.2 Case statuses

Allowed statuses:

```text
PASS
NUMERICAL_FAIL
TIMEOUT
RESOURCE_LIMIT
PARSER_FAIL
INFRASTRUCTURE_FAIL
SKIPPED
```

Only `PASS` passes a mandatory case. A timeout is not a numerical failure, but it still blocks a mandatory release gate unless the case is formally reclassified with approved rationale.

### 10.3 Tolerance records

Each compared quantity shall specify:

- absolute tolerance;
- relative tolerance;
- denominator/near-zero scale;
- reference value;
- rationale;
- whether it is a displacement, reaction, moment, membrane force, shear, or convergence slope.

Generic 50% tolerances are prohibited in strict cross-validation.

### 10.4 Existing 24 fixtures

The existing fixtures shall be imported as baseline evidence. The heavy `strip-settlement` case shall be redesigned operationally so it runs within a bounded campaign through one or more of:

- iterative XShell solve where mathematically valid;
- smaller but equivalent convergence model;
- separate long-running controlled-runner gate;
- cached independently generated reference and isolated XShell comparison;
- explicit resource-qualified direct runner.

It shall not be marked passed solely because it previously ran elsewhere.

## 11. CalculiX reference-generation protocol

### 11.1 Binary

Target baseline: CalculiX 2.23, as claimed by current fixture metadata. Before certification-grade use:

- obtain the binary from a controlled source;
- record operating system and architecture;
- record SHA-256;
- execute a version check and known smoke deck;
- archive license/source reference as required;
- prohibit a different binary from overwriting fixtures without a fixture-version change.

### 11.2 Generation

For every case:

1. generate the input deck from a versioned case definition;
2. archive the exact deck;
3. run CalculiX with captured stdout/stderr and exit code;
4. archive raw `.dat`, `.frd`, and other used outputs;
5. parse through a versioned parser;
6. normalize units, axes, signs, node/element locations, and result definitions;
7. validate the normalized fixture schema;
8. compare expected symmetries/equilibrium before comparing XShell;
9. store fixture and checksums;
10. record the complete provenance manifest.

### 11.3 Independence controls

- Production XShell element code shall not be imported into deck generation or expected-value recovery.
- Coordinate/sign normalization may share documented conventions but must have independent tests.
- At least a sample of decks and parsed quantities shall be manually reviewed.
- Reference reactions shall be checked against applied resultants independently.
- Mutations of signs, axes, and node mappings shall cause expected comparison failures.

## 12. Tolerance policy

### 12.1 General comparison formula

A quantity passes when:

```text
abs(actual - reference) <= absTol + relTol * max(abs(reference), referenceScale)
```

`referenceScale` is quantity/case specific and prevents unstable relative error near zero.

### 12.2 Tolerance approval

A tolerance change requires:

- previous and proposed value;
- affected cases;
- evidence explaining numerical/modeling basis;
- confirmation it does not hide a regression;
- independent reviewer approval;
- changelog entry when public claims change.

### 12.3 Benchmark classifications

- **Exact/invariant:** machine-scale normalized tolerance.
- **Analytical discretization:** convergence and finest-mesh tolerance.
- **Cross-solver:** quantity-specific 2–5% default range where formulations differ.
- **Performance:** measured envelope, not numerical accuracy.
- **Known limitation:** reported separately and not included in normal pass count.

## 13. CI design

Required jobs for pull requests:

1. `source-integrity`
2. `typecheck-build`
3. `unit-contract`
4. `element-math`
5. `analytical-accuracy`
6. `strict-crossval-sharded`
7. `package-smoke`
8. `browser-worker-smoke`
9. `traceability`

Required scheduled/controlled-runner jobs:

1. `performance-direct`
2. `performance-iterative`
3. `heavy-crossval`
4. `memory-calibration`
5. `long-contact`
6. `mutation-campaign` for Stage 3

Release jobs consume artifacts from required jobs; they do not rerun an untracked subset and assume equivalence.

## 14. Evidence artifacts

Each run shall publish:

- machine-readable JUnit or JSON test results;
- human-readable summary;
- source commit and dirty status;
- toolchain versions;
- OS/architecture;
- elapsed time;
- skipped tests and reasons;
- benchmark raw values;
- cross-validation checkpoints;
- package tarball and checksum when applicable;
- browser screenshots/logs only where useful;
- peak memory for controlled performance runs.

Evidence retention:

- pull-request runs: at least 30 days;
- prerelease/release-candidate runs: at least one year;
- final professional and certification-grade releases: retained for the supported lifetime plus five years, or repository lifetime if longer.

## 15. Release gates

### Stage 0 gate

- clean LF checkout;
- pinned toolchain;
- build/typecheck baseline;
- fixture checksums;
- traceability matrices valid;
- CI active;
- baseline limitations documented.

### Stage 1 gate

- all P0 red/green regressions pass;
- exhaustive public numeric validation inventory passes;
- six MITC4 rigid modes pass regular/distorted/rotated cases;
- objective drilling matrix tests pass;
- contact nonconvergence always throws;
- inline/worker typed-error parity passes;
- final finite integrity gate fault-injection passes;
- existing valid strict fixtures show no unapproved regression.

### Professional v1.0 gate

- all Critical/High supported-scope requirements closed;
- result schema 2 tests pass;
- DKT unsupported shear semantics pass;
- support-force and equilibrium matrix pass;
- IC/PCG solver contract and direct agreement pass;
- exact large-ID tests pass;
- package and browser smoke pass;
- strict cross-validation mandatory set passes;
- Cook convergence meets 5% finest-mesh rule or distorted-membrane claim is removed and enforced;
- performance/resource qualification published;
- migration and known-limitations documents approved.

### Certification-grade candidate gate

- independent CalculiX regeneration complete;
- additional independent evidence complete;
- mutation/fault campaign accepted;
- cross-platform/reproducibility report complete;
- independent formulation/code reviews signed;
- no unresolved Critical/High deviations;
- independent reviewer reproduces the evidence bundle.

## 16. Verification stop conditions

The campaign shall stop release progression immediately when:

- a successful result contains a non-finite value;
- rigid-body objectivity fails;
- an invalid DOF is accepted;
- contact returns nonconverged ordinary results;
- native errors escape a public boundary;
- strict reference fixtures regress outside approved tolerance;
- an unsupported quantity is represented as physical zero;
- exact IDs are corrupted;
- equilibrium hard limits fail;
- a mandatory job is skipped or times out.

These conditions cannot be waived by adding a warning.
