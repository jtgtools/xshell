# XShell Stage 2 Professional v1.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Produce a stable professional v1.0 release with a truthful result schema, complete support-force/equilibrium reporting, mathematically compatible iterative solving, bounded resource controls, mandatory independent verification gates, and controlled release documentation.

**Architecture:** Stage 2 introduces `schemaVersion: 2`, separates physical result availability from numeric zero, expands reactions into explicit support-force families, builds a force/moment equilibrium ledger, replaces ILU(0)-PCG with incomplete-Cholesky/positive-Jacobi PCG, calibrates total resource estimates, and converts verification campaigns into isolated resumable release gates. Compatibility is provided through a deprecated `reactions` alias during v1.x; unsafe schema-1 ambiguity is not preserved.

**Tech Stack:** TypeScript, Vitest, CSR sparse matrices, sparse LDLT, PCG with IC(0)/Jacobi, Node child processes, Web Workers, Vite/Playwright, JSON/CSV evidence, npm package distribution.

## Global Constraints

- Stage 0 and Stage 1 gates must pass at the starting commit.
- Public result schema is frozen at version `2` before the first release candidate.
- Unsupported quantities are omitted and explicitly declared unavailable; never write zero as a placeholder.
- `reactions` remains a deprecated alias for prescribed reactions only throughout v1.x.
- All public identifiers remain exact nonnegative safe integers; no `|0`, `Int32Array`, bitwise cast, or lossy packing may touch public IDs.
- PCG is permitted only for symmetric positive-definite systems and an SPD-compatible preconditioner.
- Solver nonconvergence, cancellation, hard resource limit, and timeout are typed failures.
- Explicit `solver: 'direct'` may override automatic preference, but never a caller hard memory limit.
- Every successful result includes finite-data, solver, contact, and equilibrium integrity status.
- Verification campaign states distinguish pass, numerical failure, timeout, resource limit, parser failure, infrastructure failure, and skipped.
- Runtime package dependencies remain empty unless a separate approved architecture change demonstrates necessity.
- No unresolved Critical or High issue may remain inside the supported v1.0 scope.
- Requirements: all Stage 2 rows in `docs/superpowers/traceability/requirements.csv`.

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

## Branch and Sequencing

Create `release/v1-professional` from the approved Stage 1 tag. Follow this dependency order:

```text
Schema v2 and availability
  -> support forces
  -> equilibrium integrity
  -> exact ID/envelope migration
Solver preconditioner
  -> PCG termination metadata
  -> selection/resource controls
  -> cancellation
Verification runner isolation
  -> performance qualification
  -> CI/package/browser gates
Documentation/policies
  -> release bundle and v1.0 gate
```

A task that changes numerical output must include direct, iterative, analytical, and strict cross-validation checks before commit.

---

### Task 1: Define and Freeze Analysis Result Schema Version 2

**Requirements:** `SAF-014`, `API-006`, `API-007`, `API-008`, `API-013`, `RES-009`, `REL-006`

**Files:**
- Modify: `core/types.ts`
- Modify: `index.ts`
- Create: `schemas/analysis-result-v2.schema.json`
- Create: `schemas/analysis-request-v1.schema.json`
- Create: `test/stage2_schema_v2.test.ts`
- Modify: `api.ts`

**Interfaces:**
- Consumes: the passed Stage 1 release gate, current public result types, and approved schema-v2 specification.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 1.

```ts
export type QuantityAvailability = 'available' | 'notApplicable' | 'unsupported';

export interface ResultAvailability {
  element: {
    membrane: QuantityAvailability;
    bending: QuantityAvailability;
    transverseShear: QuantityAvailability;
  };
  nodeStress: {
    status: QuantityAvailability;
    quality?: 'visualizationGrade' | 'verifiedRecovery';
  };
}

export interface ResultIntegrity {
  status: 'pass';
  validation: 'pass';
  solver: 'pass';
  contact: 'pass' | 'notApplicable';
  equilibrium: 'pass';
  finiteValues: 'pass';
}

export interface AnalysisBatchMetadataV2 {
  schemaVersion: 2;
  specVersion: string;
  // existing counters plus supported schema metadata
}
```

`CaseResultV2` includes:

```ts
prescribedReactions: ReactionForce[];
/** @deprecated Alias of prescribedReactions; removed no earlier than v2.0 package. */
reactions: ReactionForce[];
supportForces: SupportForceResults;
availability: ResultAvailability;
integrity: ResultIntegrity;
```

- [ ] **Step 1: Write schema snapshot tests**

Assert:

- `metadata.schemaVersion === 2`;
- `result.reactions === result.prescribedReactions` by reference or exact deterministic copy;
- availability is present for every case and combination;
- `integrity.status` cannot be `pass` without all required subfields;
- TypeScript declaration examples compile;
- JSON schema declares `schemaVersion` as constant `2`.

- [ ] **Step 2: Run test and verify failure**

```bash
npx vitest run test/stage2_schema_v2.test.ts
```

- [ ] **Step 3: Modify public types without making impossible states easy**

Use discriminated result types where practical. Do not add optional `contactConverged?: false`; successful results cannot represent contact failure. Keep failed analyses as thrown errors, not result variants.

- [ ] **Step 4: Build availability in one function**

Create an internal helper in `api.ts` or `postprocess/availability.ts`:

```ts
export function resultAvailabilityFor(
  elements: readonly Element[],
  detail: ResultDetail,
  recovery: 'averaged'
): ResultAvailability;
```

Rules:

- MITC4 native transverse shear: available;
- DKT native transverse shear: unsupported;
- mixed MITC4/DKT source: quantity layout is per element, not one false global promise;
- node stress absent for `displacements`/`elements`; `notApplicable` or availability metadata must explain this;
- averaged nodal stress is `visualizationGrade`.

- [ ] **Step 5: Create JSON schemas from the public contract**

Schemas are documentation/evidence, not the runtime validator. Use safe-integer constraints, explicit unions, `additionalProperties: false`, and schema IDs containing version. Do not weaken runtime rules to fit JSON Schema limitations.

- [ ] **Step 6: Update metadata construction and public exports**

One `schemaVersion: 2` constant is used by all batch/case builders and workers. No downstream literal `1` remains.

- [ ] **Step 7: Run API/package tests and commit**

```bash
npx vitest run test/stage2_schema_v2.test.ts test/phase15_analysis_api.test.ts \
  test/phase16_thermal_envelopes.test.ts
npm run typecheck
npm run smoke:package
git add core/types.ts index.ts api.ts postprocess schemas test/stage2_schema_v2.test.ts
git commit -m "feat(api): introduce truthful result schema v2" \
  -m "Requirements: SAF-014, API-006, API-007, API-008, API-013, RES-009, REL-006"
```

---

### Task 2: Remove False DKT Shear Results and Validate Envelope Availability

**Requirements:** `NUM-007`, `NUM-008`, `API-007`, `DOC-004`, `VNV-007`

**Files:**
- Modify: `core/types.ts`
- Modify: `elements/dkt/stress.ts`
- Modify: `postprocess/extractor.ts`
- Modify: `postprocess/envelope.ts`
- Modify: `core/validation/loads.ts` or `core/validation/request.ts`
- Test: `test/stage2_dkt_availability.test.ts`

**Interfaces:**
- Consumes: Task 1 result-availability contract and the current DKT recovery/envelope implementations.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 2.

Replace fixed all-quantity `GaussPointResult` with availability-safe structure, for example:

```ts
export interface GaussPointResult {
  xi: number;
  eta: number;
  membrane?: { Nx: number; Ny: number; Nxy: number };
  bending?: { Mx: number; My: number; Mxy: number };
  transverseShear?: { Qx: number; Qy: number };
  sigmaTop: StressTensor2D;
  sigmaBot: StressTensor2D;
}
```

If retaining flat fields for compatibility, `Qx/Qy` must be absent for DKT through a discriminated union. They may not be zero placeholders.

- [ ] **Step 1: Write the DKT false-zero regression**

Run a DKT pressure plate known to have nonzero transverse shear equilibrium. Assert:

```ts
expect('Qx' in gp).toBe(false);
expect('Qy' in gp).toBe(false);
expect(result.availability.element.transverseShear).toBe('unsupported');
```

Also assert MITC4 retains finite `Qx/Qy`.

- [ ] **Step 2: Write envelope rejection tests**

Extend `EnvelopeRequest` in schema v2 to name requested quantities explicitly, for example:

```ts
quantities?: Array<'displacement'|'prescribedReaction'|'Mx'|'My'|'Mxy'|'Qx'|'Qy'|'Nx'|'Ny'|'Nxy'>;
unsupportedPolicy?: 'error';
```

Until an explicit partial-source policy is designed and documented, requesting `Qx`/`Qy` from any source containing DKT must throw `ValidationError` at the envelope quantity path.

- [ ] **Step 3: Remove DKT zero assignment**

`recoverDKTGaussPointResults` must not return fabricated shear fields. Update extraction and flattening to consume discriminated quantities.

- [ ] **Step 4: Make envelope layouts quantity-specific**

Do not assume all resultants share identical flattened layout. Define each quantity field only when every selected source has identical availability and element/Gauss layout.

- [ ] **Step 5: Run recovery/envelope/fixture tests and commit**

```bash
npx vitest run test/stage2_dkt_availability.test.ts \
  test/phase7_stress3d.test.ts test/phase16_thermal_envelopes.test.ts \
  test/crossval_recovery.test.ts
npm run benchmark:accuracy
npm run crossval
git add core/types.ts elements/dkt/stress.ts postprocess core/validation \
  test/stage2_dkt_availability.test.ts
git commit -m "fix(dkt): report transverse shear as unsupported" \
  -m "Requirements: NUM-007, NUM-008, API-007, DOC-004, VNV-007"
```

---

### Task 3: Extract Prescribed and Nodal-Spring Forces Separately

**Requirements:** `RES-001`, `RES-002`, `RES-003`, `RES-009`, `DOC-003`

**Files:**
- Modify: `core/types.ts`
- Modify: `assembly/boundary.ts`
- Create: `postprocess/supportForces.ts`
- Modify: `api.ts`
- Test: `test/stage2_nodal_support_forces.test.ts`

**Interfaces:**
- Consumes: Task 1 schema-v2 force-family types plus current prescribed-support and nodal-spring assembly data.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 3.

```ts
export interface NodalSpringForce {
  boundaryConditionIndex: number;
  nodeId: number;
  dof: Dof;
  value: number;
  active: boolean;
  behavior: 'bilateral'|'compressionOnly'|'tensionOnly';
}

export interface SupportForceResults {
  nodalSprings: NodalSpringForce[];
  lineSprings: LineSpringForceResult[];
  foundations: FoundationForceResult[];
  contact: ContactForceSummary;
  constraints: ConstraintReactionResult[];
}
```

- [ ] **Step 1: Write exact spring-force tests**

Use a single translational spring with known displacement. Assert `value === -k*d` and that it is absent from `prescribedReactions` but present in `supportForces.nodalSprings`.

Include bilateral, active compression-only, inactive compression-only, and tension-only cases.

- [ ] **Step 2: Implement deterministic extraction**

Create:

```ts
export function extractNodalSpringForces(
  bcs: readonly BoundaryCondition[],
  displacements: Float64Array,
  activeMask?: readonly boolean[]
): NodalSpringForce[];
```

Validate output finiteness and preserve original BC array index. Inactive unilateral spring force is exactly `0` with `active: false`; zero here is a real physical contribution, not an unsupported quantity placeholder.

- [ ] **Step 3: Rename legacy reaction path**

Rename internal `extractReactions`/`extractMatrixReactions` results to `prescribedReactions`. Keep deprecated public alias during result assembly.

- [ ] **Step 4: Run tests and commit**

```bash
npx vitest run test/stage2_nodal_support_forces.test.ts test/phase6_supports.test.ts
git add core/types.ts assembly/boundary.ts postprocess/supportForces.ts api.ts \
  test/stage2_nodal_support_forces.test.ts
git commit -m "feat(results): separate prescribed and nodal spring forces" \
  -m "Requirements: RES-001, RES-002, RES-003, RES-009, DOC-003"
```

---

### Task 4: Extract Line-Spring, Foundation, and Contact Forces

**Requirements:** `RES-001`, `RES-003`, `RES-005`, `RES-006`, `CNT-007`, `DOC-003`

**Files:**
- Modify: `assembly/assembler.ts`
- Modify: `assembly/boundary.ts`
- Modify: `assembly/contact.ts`
- Modify: `postprocess/supportForces.ts`
- Modify: `core/types.ts`
- Modify: `api.ts`
- Test: `test/stage2_distributed_support_forces.test.ts`

**Interfaces:**
- Consumes: Task 1 schema conventions, Task 3 force-sign conventions, and current foundation/line-spring/contact assembly data.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 4.

```ts
export interface LineSpringSegmentForce {
  boundaryConditionIndex: number;
  segmentIndex: number;
  nodeIds: readonly [number, number];
  endpointForces: readonly [Vec3, Vec3];
  endpointMoments?: readonly [Vec3, Vec3];
  activeDirections: readonly [boolean, boolean, boolean, boolean, boolean, boolean];
}

export interface FoundationGaussForce {
  elementId: number;
  gaussPointIndex: number;
  xi: number;
  eta: number;
  pressure: number;
  areaWeight: number;
  forceGlobal: Vec3;
  positionGlobal: Vec3;
  active: boolean;
}
```

- [ ] **Step 1: Write independent element-level force tests**

For a two-node line spring, independently multiply its consistent segment stiffness by endpoint displacement and compare endpoint force vectors. Verify the nodal summary equals the sum of segment endpoints and does not double count shared chain nodes.

For Winkler support, use uniform translation and assert the integrated force equals `kNormal * w * area` in the element normal direction.

- [ ] **Step 2: Refactor assembly helpers to expose reusable evaluated contributions**

Do not reverse-engineer forces from global `K*d` after all supports are mixed. Extract common shape/integration helpers so assembly and force recovery use the same integration points and coefficients while separate independent tests verify the equations.

- [ ] **Step 3: Preserve Gauss identity and exact integration data**

Foundation output must include element ID, Gauss index, coordinates, integration area weight, active flag, pressure, global force, and position. This is sufficient to reproduce resultant force/moment exactly.

- [ ] **Step 4: Add contact metadata**

Successful contact cases record final active counts and force summaries. Do not call inactive support force “reaction”; report it as inactive zero contribution.

- [ ] **Step 5: Run distributed support and uniform identity tests**

```bash
npx vitest run test/stage2_distributed_support_forces.test.ts \
  test/phase6_supports.test.ts test/phase8_contact.test.ts
npm run benchmark:accuracy
```

- [ ] **Step 6: Commit**

```bash
git add assembly postprocess/supportForces.ts core/types.ts api.ts \
  test/stage2_distributed_support_forces.test.ts
git commit -m "feat(results): recover distributed elastic support forces" \
  -m "Requirements: RES-001, RES-003, RES-005, RES-006, CNT-007, DOC-003"
```

---

### Task 5: Map Constraint Reactions to Physical Resultants

**Requirements:** `RES-007`, `RES-002`, `RES-003`, `NUM-011`

**Files:**
- Modify: `assembly/constraints.ts`
- Modify: `core/types.ts`
- Modify: `postprocess/supportForces.ts`
- Test: `test/stage2_constraint_reactions.test.ts`

**Interfaces:**
- Consumes: Task 1 schema conventions and the existing constraint-elimination and rigid-link/MPC transformations.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 5.

```ts
export interface ConstraintReactionResult {
  constraintIndex: number;
  generalizedValue: number;
  physicalContributions: Array<{
    nodeId: number;
    force: Vec3;
    moment: Vec3;
  }>;
}
```

- [ ] **Step 1: Write rigid-link, linear-MPC, and skew-support result tests**

Use loads applied to slave DOFs and independently check transferred master force and moment. For skew support, multiply scalar generalized reaction by the global direction and verify equilibrium.

- [ ] **Step 2: Preserve transformation provenance**

Extend `ConstraintTransformation` with immutable mapping rows sufficient to map generalized reactions to physical force/moment components. Do not infer mappings from floating-point displacements after solve.

- [ ] **Step 3: Implement physical contribution extraction**

The sum of all physical contributions from one generalized constraint must reproduce its generalized virtual work for an arbitrary compatible virtual displacement in a unit test.

- [ ] **Step 4: Run constraint suites and commit**

```bash
npx vitest run test/stage2_constraint_reactions.test.ts test/phase13_constraints.test.ts
git add assembly/constraints.ts core/types.ts postprocess/supportForces.ts \
  test/stage2_constraint_reactions.test.ts
git commit -m "feat(results): expose physical constraint reactions" \
  -m "Requirements: RES-007, RES-002, RES-003, NUM-011"
```

---

### Task 6: Build the Global Force and Moment Equilibrium Ledger

**Requirements:** `SAF-014`, `RES-002`–`RES-004`, `RES-007`, `RES-009`, `SOL-010`

**Files:**
- Create: `postprocess/equilibrium.ts`
- Modify: `assembly/loads.ts`
- Modify: `core/types.ts`
- Modify: `api.ts`
- Modify: `core/numericIntegrity.ts`
- Test: `test/stage2_equilibrium.test.ts`

**Interfaces:**
- Consumes: force-family outputs from Tasks 3–5 plus the existing applied-load assembly and coordinate conventions.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 6.

```ts
export interface ForceMomentResultant {
  force: Vec3;
  momentAboutOrigin: Vec3;
}

export interface EquilibriumSummary {
  origin: Vec3;
  applied: ForceMomentResultant;
  prescribed: ForceMomentResultant;
  nodalSprings: ForceMomentResultant;
  lineSprings: ForceMomentResultant;
  foundations: ForceMomentResultant;
  constraints: ForceMomentResultant;
  totalSupport: ForceMomentResultant;
  residual: ForceMomentResultant;
  forceScale: number;
  momentScale: number;
  normalizedForceResidual: number;
  normalizedMomentResidual: number;
}
```

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/stage2_equilibrium.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/stage2_equilibrium.test.ts
```

Expected: FAIL because the schema-v2 equilibrium ledger and hard residual integrity contract do not exist. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **Step 1: Define the reference origin and scales**

Use model bounding-box centroid as the deterministic default origin. Define:

```text
forceScale = max(1 N, sum of magnitudes of all applied force contributions)
momentScale = max(1 N*m, sum of magnitudes of applied moments and |r x F| contributions)
```

Document the exact norm (`L2` for vectors; sum of contribution magnitudes for scale).

- [ ] **Step 2: Retain applied-load resultants during load assembly**

Extend `AssembledLoadCase`:

```ts
interface AssembledLoadCase {
  force: Float64Array;
  thermalStrains: Map<number, ThermalStrainState>;
  appliedResultant: ForceMomentResultant;
  appliedBreakdown: Record<Load['type'], ForceMomentResultant>;
}
```

Compute resultants at the same quadrature/consistent-load points used for RHS assembly. Include nodal forces/moments, pressure, surface traction, line load, body acceleration, and temperature-equivalent loads. Settlement contributions enter through prescribed/support reaction reconciliation, not as external force unless the formulation explicitly creates one.

- [ ] **Step 3: Implement support resultants**

For each force at position `r`, accumulate moment `r × F`. Add nodal moments directly. For foundation Gauss forces use recorded positions and weights. For line springs use segment endpoint forces/moments without double counting.

- [ ] **Step 4: Compute and enforce residuals**

```ts
const residualForce = applied.force + totalSupport.force;
const residualMoment = applied.momentAboutOrigin + totalSupport.momentAboutOrigin;
```

Direct threshold: both normalized residuals `<= 1e-8`.

Iterative threshold:

```text
max(1e-8, 10 * finalRelativeResidual)
```

unless a stricter documented policy is selected. A result exceeding threshold throws `InternalError` or `SolverError` before storage; it cannot receive integrity `pass`.

- [ ] **Step 5: Test every load/support family**

Test isolated cases for nodal, pressure, traction, line, body, thermal, settlement, prescribed support, spring, line spring, foundation, skew, rigid link, and mixed contact. Verify force and moment independently.

- [ ] **Step 6: Run integration and cross-validation tests**

```bash
npx vitest run test/stage2_equilibrium.test.ts test/integration.test.ts \
  test/phase13_constraints.test.ts test/phase16_thermal_envelopes.test.ts
npm run benchmark:accuracy
npm run crossval
```

- [ ] **Step 7: Commit**

```bash
git add postprocess/equilibrium.ts assembly/loads.ts core/types.ts api.ts \
  core/numericIntegrity.ts test/stage2_equilibrium.test.ts
git commit -m "feat(results): enforce complete force and moment equilibrium" \
  -m "Requirements: SAF-014, RES-002, RES-003, RES-004, RES-007, RES-009, SOL-010"
```

---

### Task 7: Preserve Exact Public IDs and Remove 32-Bit Key Collisions

**Requirements:** `API-009`, `RES-008`, `SOL-015`, `SAF-013`

**Files:**
- Modify: `core/types.ts`
- Modify: `postprocess/envelope.ts`
- Modify: `assembly/sparsity.ts`
- Modify: `core/model.ts`
- Create: `core/id.ts`
- Test: `test/stage2_identifier_integrity.test.ts`

**Interfaces:**
- Consumes: Task 1 exact-ID result schema plus current public-ID maps, sparse assembly keys, and envelope code.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 7.

```ts
export type PublicIdArray = readonly number[];
export function assertPublicId(value: number, context: string): number;
```

Schema-v2 envelope layout uses ordinary number arrays or `Float64Array` only if integer exactness is demonstrated for safe integers. Prefer `number[]` for IDs because `Float64` exactly represents all safe integers.

- [ ] **Step 1: Write the `3_000_000_000` element-ID regression**

Assert exact round-trip through element results, envelope layout, validation errors, and diagnostics. The old `Int32Array` behavior must fail before correction.

- [ ] **Step 2: Replace public ID packing**

Change `AnalysisEnvelope.elementLayout.elementIds` from `Int32Array` to `number[]`. Keep internal dense indices as `Int32Array` only when they are verified `< 2^31`.

- [ ] **Step 3: Replace collision-prone sparsity keying**

Inspect `assembly/sparsity.ts` for bitwise or numeric packed row/column keys. Use one of:

```ts
const key = `${row}:${column}`;
```

for setup-only maps, or nested `Map<number, Map<number, number>>`, or a mathematically safe key after explicit bound proof. The plan prefers nested maps to avoid string allocation on large systems if benchmarked.

Add preflight rejection when CSR indices or nonzero counts exceed typed-array/index limits.

- [ ] **Step 4: Run large-ID and sparsity property tests**

Generate random supported row/column pairs near limits and prove unique keys. Run existing sparsity, assembly, and envelope tests.

- [ ] **Step 5: Commit**

```bash
npx vitest run test/stage2_identifier_integrity.test.ts test/phase16_thermal_envelopes.test.ts
git add core/id.ts core/types.ts core/model.ts postprocess/envelope.ts assembly/sparsity.ts \
  test/stage2_identifier_integrity.test.ts
git commit -m "fix(ids): preserve safe integers and collision-free sparsity" \
  -m "Requirements: API-009, RES-008, SOL-015, SAF-013"
```

---

### Task 8: Implement Incomplete Cholesky IC(0)

**Requirements:** `SOL-002`, `SOL-003`, `SOL-010`, `VNV-011`

**Files:**
- Create: `solver/ic0.ts`
- Retain: `solver/ilu0.ts` only for historical tests or remove from production imports
- Create: `test/stage2_ic0.test.ts`
- Modify: `solver/index.ts`

**Interfaces:**
- Consumes: the Stage 1 finite-arithmetic gates and current symmetric sparse-matrix/preconditioner interfaces.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 8.

```ts
export interface IC0Factor {
  readonly diagonal: Float64Array;
  readonly values: Float64Array;
  apply(residual: Float64Array, out?: Float64Array): Float64Array;
}

export function factorIC0(K: CSRMatrix, options?: {
  pivotTolerance?: number;
  diagonalShift?: number;
}): IC0Factor;
```

- [ ] **Step 1: Write independent dense-reference tests**

Test small SPD matrices where IC(0) equals exact Cholesky for full lower patterns. Check:

- positive finite pivots;
- `M = L*L^T` is symmetric positive definite;
- apply solves `M z = r`;
- no input matrix mutation;
- known audit SPD counterexample does not create a negative preconditioner pivot.

- [ ] **Step 2: Implement pattern-preserving lower factorization**

Use CSR lookup maps prepared once. Factor only lower-triangle stored pattern. For each row:

```text
L_ij = (A_ij - sum_k L_ik L_jk) / L_jj
L_ii = sqrt(A_ii - sum_k L_ik^2)
```

If pivot is non-finite or `<= tolerance*scale`, throw `SolverError` with row and pivot context. Do not take `sqrt(abs(pivot))`.

- [ ] **Step 3: Implement forward/back substitution without allocation per iteration**

Allow caller-provided output/work buffers. Verify aliases are either supported explicitly or rejected.

- [ ] **Step 4: Integrate with solver preparation**

Production iterative preference:

```text
IC(0) -> positive Jacobi fallback -> typed setup failure if neither is admissible
```

Remove `factorILU0/applyILU0` from PCG production path.

- [ ] **Step 5: Run solver tests and commit**

```bash
npx vitest run test/stage2_ic0.test.ts test/phase10_solver.test.ts
npm run typecheck
git add solver/ic0.ts solver/index.ts test/stage2_ic0.test.ts
git commit -m "fix(solver): pair PCG with incomplete Cholesky" \
  -m "Requirements: SOL-002, SOL-003, SOL-010, VNV-011"
```

---

### Task 9: Harden PCG Termination and Metadata

**Requirements:** `SOL-001`–`SOL-006`, `SOL-010`, `SOL-012`, `SAF-014`

**Files:**
- Modify: `solver/pcg.ts`
- Modify: `solver/index.ts`
- Modify: `core/types.ts`
- Modify: `api.ts`
- Create: `test/stage2_pcg_termination.test.ts`

**Interfaces:**
- Consumes: Task 8 IC(0)/fallback interfaces and the current PCG solver/metadata contract.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 9.

```ts
export type IterativeTermination =
  | 'converged'
  | 'iterationLimit'
  | 'nonPositiveCurvature'
  | 'stagnation'
  | 'divergence'
  | 'nonFinite'
  | 'aborted';

export interface PCGResult {
  x: Float64Array;
  converged: boolean;
  iterations: number;
  initialResidualNorm: number;
  finalResidualNorm: number;
  relativeResidual: number;
  termination: IterativeTermination;
}
```

- [ ] **Step 1: Write termination-path tests**

Construct deterministic matrices/vectors for:

- immediate convergence;
- normal multi-iteration convergence;
- nonpositive `p^T A p`;
- non-finite matrix/vector;
- stagnation window;
- divergence threshold;
- iteration exhaustion;
- abort signal.

- [ ] **Step 2: Define convergence exactly**

```text
absoluteTarget = max(options.pcgAbsoluteTolerance, machine-scaled floor)
relativeTarget = options.pcgTolerance * initialResidualNorm
converged when finalResidualNorm <= max(absoluteTarget, relativeTarget)
```

Add normalized option `pcgAbsoluteTolerance` in schema v2, finite and `> 0`, with documented default. Do not allow a zero RHS to create division by zero.

- [ ] **Step 3: Implement curvature and arithmetic checks**

Before alpha:

```ts
if (!Number.isFinite(pAp) || pAp <= curvatureTolerance) {
  return terminate('nonPositiveCurvature');
}
```

Every norm, dot product, alpha, beta, and vector update is checked finite.

- [ ] **Step 4: Keep authoritative failure separate from diagnostics**

`api.ts` may attempt singularity enrichment after PCG failure, but if enrichment fails, rethrow the original typed solver failure with diagnostic failure in context/warnings.

- [ ] **Step 5: Populate metadata**

Case metadata records solver, preconditioner (`ic0|jacobi`), initial/final residual, relative residual, iteration count, termination, and warnings.

- [ ] **Step 6: Run direct/iterative agreement and commit**

```bash
npx vitest run test/stage2_pcg_termination.test.ts test/phase10_solver.test.ts \
  test/phase17_diagnostic_failure.test.ts
npm run benchmark:accuracy
git add solver/pcg.ts solver/index.ts core/types.ts api.ts \
  test/stage2_pcg_termination.test.ts
git commit -m "fix(solver): enforce PCG convergence contracts" \
  -m "Requirements: SOL-001, SOL-002, SOL-004, SOL-005, SOL-006, SOL-010, SOL-012, SAF-014"
```

---

### Task 10: Calibrate Total Memory Estimates and Solver Selection

**Requirements:** `SAF-013`, `SOL-007`–`SOL-009`, `PERF-003`, `PERF-006`, `SOL-013` precursor

**Files:**
- Create: `solver/resources.ts`
- Modify: `solver/index.ts`
- Modify: `core/types.ts`
- Modify: `core/validation/options.ts`
- Create: `test/stage2_resource_selection.test.ts`
- Create: `benchmarks/cases/resourceCalibration.ts`

**Interfaces:**
- Consumes: Tasks 8–9 solver diagnostics plus Stage 0/Stage 1 performance evidence and model-size estimators.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 10.

```ts
export interface ResourceEstimate {
  assemblyBytes: number;
  csrBytes: number;
  orderingBytes: number;
  symbolicBytes: number;
  factorBytes: number;
  solveWorkspaceBytes: number;
  modelAndResultsBytes: number;
  runtimeOverheadBytes: number;
  estimatedPeakBytes: number;
  calibrationFactor: number;
}

export interface ResourceLimits {
  hardMemoryLimitMB?: number;
  hardWallTimeMs?: number;
}
```

- [ ] **Step 1: Add option validation tests**

`hardMemoryLimitMB` finite `> 0`; `hardWallTimeMs` positive safe integer. Explicit direct requests cannot override either.

- [ ] **Step 2: Implement phase-aware estimates**

Use exact typed-array byte lengths where known and conservative formulas for maps/model/result objects. Include simultaneous live allocations at phase peak rather than summing mutually exclusive phases blindly.

- [ ] **Step 3: Calibrate in isolated processes**

Run representative small, medium, ~100k direct, and ~150k iterative models. Record process peak RSS and estimator values. Set a conservative calibration factor from observed `RSS/estimate` maximum plus approved safety margin.

- [ ] **Step 4: Implement selection decision object**

```ts
export interface SolverSelectionDecision {
  selected: 'direct'|'iterative';
  requested: 'auto'|'direct'|'iterative';
  reasons: string[];
  estimate: ResourceEstimate;
}
```

Selection considers retained DOFs, nnz, predicted fill, estimate, constraints/contact reuse, and hard limits. A hard-limit violation throws before factor allocation.

- [ ] **Step 5: Run resource tests and commit**

```bash
npx vitest run test/stage2_resource_selection.test.ts
npm run benchmark:assert
git add solver/resources.ts solver/index.ts core/types.ts core/validation/options.ts \
  test/stage2_resource_selection.test.ts benchmarks/cases/resourceCalibration.ts
git commit -m "feat(solver): enforce calibrated resource-aware selection" \
  -m "Requirements: SAF-013, SOL-007, SOL-008, SOL-009, PERF-003, PERF-006"
```

---

### Task 11: Add Bounded Cancellation and Wall-Time Controls

**Requirements:** `SOL-011`, `PERF-005`, `SAF-013`, `API-011`

**Files:**
- Create: `core/cancellation.ts`
- Modify: `assembly/assembler.ts`
- Modify: `assembly/loads.ts`
- Modify: `solver/pcg.ts`
- Modify: `solver/sparseLDLT.ts` where safe checkpoints exist
- Modify: `postprocess/extractor.ts`
- Modify: `postprocess/extrapolate.ts`
- Modify: `api.ts`
- Test: `test/stage2_cancellation.test.ts`

**Interfaces:**
- Consumes: Tasks 9–10 iterative/direct solver loops, worker protocol, and resource-budget options.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 11.

```ts
export interface WorkGuard {
  checkpoint(units?: number): void;
}

export function createWorkGuard(signal: AbortSignal | undefined, deadlineMs?: number): WorkGuard;
```

- [ ] **Step 1: Write deterministic checkpoint tests**

Inject a fake clock and abort controller. Prove:

- assembly/recovery checks no later than 1024 elements;
- PCG checks no later than 25 iterations;
- deadline throws a typed solver/resource error;
- browser worker termination remains hard cancellation.

- [ ] **Step 2: Implement work guards**

Avoid `performance.now()` on every scalar operation. Count work units and check at bounded intervals. Error context records phase and completed work.

- [ ] **Step 3: Thread guard through APIs explicitly**

Do not use a module-global signal. Add optional internal context parameters. Public runtime remains separate from cloneable request.

- [ ] **Step 4: Run cancellation/browser tests and commit**

```bash
npx vitest run test/stage2_cancellation.test.ts
npm run smoke:browser
git add core/cancellation.ts assembly solver postprocess api.ts \
  test/stage2_cancellation.test.ts
git commit -m "feat(runtime): bound cancellation and wall-time response" \
  -m "Requirements: SOL-011, PERF-005, SAF-013, API-011"
```

---

### Task 12: Detect Contact Cycles and Publish Contact Termination Metadata

**Requirements:** `CNT-006`, `CNT-007`, `CNT-008`, `SAF-014`, `RES-009`

**Files:**
- Modify: `api.ts`
- Modify: `assembly/contact.ts`
- Modify: `core/types.ts`
- Create: `test/stage2_contact_termination.test.ts`
- Create: `benchmarks/cases/lineContactRefinement.ts`

**Interfaces:**
- Consumes: the passed Stage 1 contact driver and Task 1 schema-v2 diagnostics contract.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 12.

```ts
export interface ContactMetadata {
  iterations: number;
  termination: 'fixedPoint';
  activeNodalSprings: number;
  activeLineDirections: number;
  activeFoundationPoints: number;
  maxNormalizedViolation: number;
  liftedNodeIds: number[];
}
```

Failures carry termination `cycle|stagnation|iterationLimit|mechanism|nonFinite` in `ContactConvergenceError`.

- [ ] **Step 1: Write cycle and stagnation unit tests**

Inject or construct active-set sequences `A -> B -> A` and `A -> B -> B` with violation not improving. Verify deterministic typed termination context.

- [ ] **Step 2: Maintain bounded state history**

Store signature-to-iteration map. On repeat, throw cycle error containing cycle length and active counts. Stagnation is based on a documented no-improvement window in max normalized violation, not wall-clock time.

- [ ] **Step 3: Build line-spring refinement study**

Use at least four mesh levels. Report contact length/active nodes, resultant, displacement, and successive change. Label the method node-level approximation adjacent to results.

- [ ] **Step 4: Run tests and commit**

```bash
npx vitest run test/stage2_contact_termination.test.ts test/phase8_contact.test.ts
npm run benchmark -- --case line-contact-refinement
git add api.ts assembly/contact.ts core/types.ts test/stage2_contact_termination.test.ts \
  benchmarks/cases/lineContactRefinement.ts
git commit -m "feat(contact): detect cycles and report final state quality" \
  -m "Requirements: CNT-006, CNT-007, CNT-008, SAF-014, RES-009"
```

---

### Task 13: Complete Public Helper and Option Validation Coverage

**Requirements:** `API-010`, `API-011`, `VNV-013`, `PERF-002`, `SAF-013`

**Files:**
- Modify: `core/validation/publicHelpers.ts`
- Modify: `core/mesh.ts`
- Modify: `core/validation/options.ts`
- Create: `test/stage2_public_helpers.test.ts`
- Create: `test/stage2_validation_inventory.test.ts`

**Interfaces:**
- Consumes: the Stage 1 validation framework plus all public mesh/import/helper and option entry points.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 13.
- `generateRectMesh` validates all scalar arguments, material, element type, dimensions, counts, and allocation bounds before allocating arrays.
- `importMesh(input: unknown)` passes through the same node/element validators used by analysis.
- `validateMesh(input...)` either accepts typed arrays safely or returns deterministic validation errors without throwing native errors.

- [ ] **Step 1: Write malformed helper tests**

Include NaN dimensions, negative counts, fractional divisions, unsafe counts causing allocation overflow, null material, invalid element type, malformed imported nodes/elements, and unknown keys.

- [ ] **Step 2: Add allocation preflight**

Calculate expected node/element/DOF counts with safe integer checks before `Array.from` or typed-array allocation. Enforce configurable hard structural limits.

- [ ] **Step 3: Finish field inventory**

The inventory test compares validator-declared public field paths against a checked-in manifest `docs/api/public-field-inventory.json`. Any new field requires validation/adversarial cases in the same commit.

- [ ] **Step 4: Benchmark O(N+M+references) validation**

Use existing validation performance harness. Reject repeated `nodes.find`/`elements.find` patterns in validator loops. Fit observed scaling and flag gross superlinear regressions.

- [ ] **Step 5: Run and commit**

```bash
npx vitest run test/stage2_public_helpers.test.ts test/stage2_validation_inventory.test.ts \
  test/validatePerf.test.ts
npm run typecheck
git add core/validation core/mesh.ts test/stage2_public_helpers.test.ts \
  test/stage2_validation_inventory.test.ts docs/api/public-field-inventory.json
git commit -m "fix(api): complete helper and option validation coverage" \
  -m "Requirements: API-010, API-011, VNV-013, PERF-002, SAF-013"
```

---

### Task 14: Verify Recovery Consistency, Invariance, and Cook Convergence

**Requirements:** `NUM-009`–`NUM-012`, `VNV-007`, `VNV-011`, `VNV-012`, `DOC-004`

**Files:**
- Modify: `postprocess/extractor.ts`
- Modify: `postprocess/extrapolate.ts`
- Modify: `postprocess/thermal.ts`
- Create: `test/stage2_recovery_consistency.test.ts`
- Create: `test/stage2_metamorphic.test.ts`
- Modify: `benchmarks/cases/cooksMembrane.ts`
- Create: `docs/verification/cook-membrane-convergence.md`

**Interfaces:**
- Consumes: the Stage 1 MITC4 correction, Task 1 result schema, existing DKT/material recovery, and approved benchmark tolerances.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 14.
- Nodal averaged stress metadata: `quality: 'visualizationGrade'`.
- Cook benchmark reports every mesh level and convergence status; no single 50% tolerance pass.

- [ ] **Step 1: Test modifier/material/thermal recovery consistency**

For membrane, bending, shear, off-axis orthotropic, and thermal cases, independently verify recovered resultants use the same modifier and material-axis transformations as stiffness/load assembly.

- [ ] **Step 2: Add metamorphic transformations**

Test global translation, proper global rotation of geometry/support/load/result vectors, element-array order and ID changes, load decomposition/recombination, and direct combination equivalence.

Use transformation of forces, moments, tensors, and reactions—not raw array equality.

- [ ] **Step 3: Replace Cook pass rule**

Benchmark at declared meshes (for example 4×4, 8×8, 16×16, 32×32). Require the finest ratio at least the threshold approved in the specification and report trend. A nonconvergent or deteriorating sequence fails accuracy even if one point is within a wide tolerance.

- [ ] **Step 4: Separate status dimensions**

Benchmark report fields:

```ts
{ accuracyStatus, convergenceStatus, invarianceStatus, performanceStatus }
```

One status cannot mask another.

- [ ] **Step 5: Run and commit**

```bash
npx vitest run test/stage2_recovery_consistency.test.ts test/stage2_metamorphic.test.ts \
  test/benchmark.cooksMembrane.test.ts
npm run benchmark:accuracy
npm run crossval
git add postprocess test/stage2_* benchmarks/cases/cooksMembrane.ts \
  docs/verification/cook-membrane-convergence.md
git commit -m "test(numerics): enforce recovery invariance and Cook convergence" \
  -m "Requirements: NUM-009, NUM-010, NUM-011, NUM-012, VNV-007, VNV-011, VNV-012, DOC-004"
```

---

### Task 15: Isolate and Checkpoint Every CalculiX Cross-Validation Case

**Requirements:** `VNV-008`–`VNV-010`, `PERF-004`, `VNV-012`

**Files:**
- Create: `benchmarks/crossval/runCase.ts`
- Rewrite: `benchmarks/crossval/runner.ts`
- Modify: `benchmarks/crossval/cases.ts`
- Create: `benchmarks/crossval/report.ts`
- Create: `test/stage2_crossval_runner.test.ts`
- Modify: `package.json`

**Interfaces:**
- Consumes: Stage 0 fixture manifests, current strict cross-validation cases, and approved per-case status schema.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 15.

```ts
export type CaseStatus =
  | 'pass'
  | 'numericalFail'
  | 'timeout'
  | 'resourceLimit'
  | 'parserFailure'
  | 'infrastructureFailure'
  | 'skipped';

export interface CrossvalCaseReport {
  caseId: string;
  status: CaseStatus;
  wallTimeMs: number;
  peakRssBytes?: number;
  comparison?: unknown;
  stdoutPath: string;
  stderrPath: string;
  resultPath: string;
}
```

- [ ] **Step 1: Write fake-case process tests**

Use temporary child scripts to simulate pass, numerical mismatch, timeout, process signal, malformed JSON, and unavailable command. Verify each status and retained output.

- [ ] **Step 2: Make one process per case**

Parent runner spawns:

For each case, derive the process arguments from its registry entry and run:

```bash
CASE_ID=$(node benchmarks/crossval/printCaseConfig.mjs --case "$REQUESTED_CASE" --field id)
MEMORY_MB=$(node benchmarks/crossval/printCaseConfig.mjs --case "$CASE_ID" --field memoryLimitMB)
OUTPUT_PATH=$(node benchmarks/crossval/printCaseConfig.mjs --case "$CASE_ID" --field temporaryResultPath)
node --max-old-space-size="$MEMORY_MB" dist/benchmarks/crossval/runCase.js   "$CASE_ID" --output "$OUTPUT_PATH"
```

`REQUESTED_CASE` is the case ID selected by the parent runner; the registry command must fail for an unknown case.

On success, child renames temp JSON atomically. Parent writes campaign index after every completed case.

- [ ] **Step 3: Add resume behavior**

`CAMPAIGN_DIR` must point to the prior campaign directory; `--resume "$CAMPAIGN_DIR"` skips only cases whose report is complete and whose source commit, fixture hash, runner version, and case definition hash match. Stale reports rerun.

- [ ] **Step 4: Give `strip-settlement` an explicit budget**

Do not force a dense/direct path merely to preserve old behavior. The case definition records solver choice and rationale. A timeout remains timeout, never pass.

- [ ] **Step 5: Add commands**

```json
"crossval:strict": "tsx benchmarks/crossval/runner.ts --strict",
"crossval:resume": "tsx benchmarks/crossval/runner.ts --strict --resume"
```

- [ ] **Step 6: Run all 24 cases and commit**

```bash
npm run crossval:strict
npx vitest run test/stage2_crossval_runner.test.ts
git add benchmarks/crossval test/stage2_crossval_runner.test.ts package.json
git commit -m "test(crossval): isolate and resume strict fixture campaigns" \
  -m "Requirements: VNV-008, VNV-009, VNV-010, PERF-004, VNV-012"
```

---

### Task 16: Qualify Performance and Publish Tested Envelopes

**Requirements:** `PERF-002`–`PERF-006`, `SOL-007`, `SOL-009`, `DOC-005`

**Files:**
- Create: `scripts/run-performance-case.mjs`
- Modify: `benchmarks/runner.ts`
- Create: `benchmarks/performance/cases.ts`
- Create: `docs/performance/v1-tested-envelopes.md`
- Create at execution: one campaign directory under `evidence/performance/v1/`, named by UTC basic timestamp plus the first 12 source-commit characters
- Test: `test/stage2_performance_runner.test.ts`

**Interfaces:**
- Consumes: Tasks 9–11 solver controls, Task 15 isolated runner, and retained baseline performance measurements.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 16.
- Required model classes: small, medium, approximately 100k-DOF direct, approximately 150k-DOF iterative.
- Report dimensions: topology, element mix, constraints, contact, retained DOFs, nnz, predicted fill, solver/preconditioner, iterations, wall time, peak RSS, conditioning metadata.

- [ ] **Step 1: Write runner status and RSS tests**

Verify isolated child process measurement and classification. Do not use parent process RSS as child peak.

- [ ] **Step 2: Define reproducible case builders**

Every case has fixed input parameters and deterministic IDs. Include at least one difficult-but-supported iterative case and one contact case. Performance qualification does not waive numerical/equilibrium checks.

- [ ] **Step 3: Execute on declared hardware**

Record CPU, RAM, OS, Node, source commit, power profile if known, and whether browser or Node. Run repeated trials with warmup separated from measured runs.

- [ ] **Step 4: Publish envelopes as observations, not guarantees**

The document states exact hardware/model/solver context and conservative supported recommendations. It explicitly says DOF count alone is insufficient.

- [ ] **Step 5: Commit framework and approved report**

```bash
npx vitest run test/stage2_performance_runner.test.ts
npm run benchmark:assert
git add scripts/run-performance-case.mjs benchmarks/performance benchmarks/runner.ts \
  docs/performance/v1-tested-envelopes.md evidence/performance/v1 \
  test/stage2_performance_runner.test.ts
git commit -m "perf(v1): qualify solver and memory envelopes" \
  -m "Requirements: PERF-002, PERF-003, PERF-004, PERF-005, PERF-006, SOL-007, SOL-009, DOC-005"
```

---

### Task 17: Make Package, Browser, Accuracy, and Strict Cross-Validation Mandatory CI Gates

**Requirements:** `VNV-010`, `REL-007`, `REL-008`, `REL-009`

**Files:**
- Modify: `.github/workflows/ci.yml`
- Modify: `.github/workflows/evidence.yml`
- Create: `.github/workflows/release-candidate.yml`
- Modify: `scripts/package-smoke.mjs`
- Modify: `scripts/browser-smoke.mjs`
- Test: `test/stage2_distribution_contract.test.ts`

**Interfaces:**
- Consumes: Tasks 14–16 verification commands plus existing package, browser-worker, and CI workflows.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 17.
- Release-candidate workflow has required jobs: static, unit, accuracy, strict-crossval, package-smoke, browser-smoke, performance-summary, traceability, artifact-manifest.

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/stage2_distribution_contract.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/stage2_distribution_contract.test.ts
```

Expected: FAIL because the package, browser-worker, release-workflow, and distribution allowlist contracts are not all enforced. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **Step 1: Extend package consumer smoke**

Fresh consumer must compile schema-v2 types, solve a model, inspect availability/equilibrium, and catch structured validation/contact errors.

- [ ] **Step 2: Extend browser smoke**

Real emitted worker must return schema v2 and preserve typed error code/context. Add cancellation smoke.

- [ ] **Step 3: Create release-candidate workflow**

Trigger only on manual dispatch and `v1.0.0-rc.*` tags. Download no unverified binary. Upload all logs/reports even on failure.

- [ ] **Step 4: Add distribution contract tests**

Check package file allowlist, no internal validation modules exported unintentionally, declarations compile, source maps resolve, and package has no runtime dependencies.

- [ ] **Step 5: Run local equivalents and commit**

```bash
npm run verify
npm run crossval:strict
npm run smoke:package
npm run smoke:browser
npx vitest run test/stage2_distribution_contract.test.ts
git add .github scripts test/stage2_distribution_contract.test.ts
git commit -m "ci(v1): require full professional release evidence" \
  -m "Requirements: VNV-010, REL-007, REL-008, REL-009"
```

---

### Task 18: Add Governance, Migration, and User Documentation

**Requirements:** `API-012`, `REL-006`, `REL-009`, `REL-010`, `DOC-003`–`DOC-005`, `API-013`

**Files:**
- Create: `SECURITY.md`
- Create: `CONTRIBUTING.md`
- Create: `SUPPORT.md`
- Create: `docs/governance/numerical-change-policy.md`
- Create: `docs/migration/v0-to-v1.md`
- Create: `schemas/migrations/schema1-to-schema2.json`
- Create: `docs/api/results-v2.md`
- Modify: `README.md`
- Modify: `CHANGELOG.md`
- Modify: `package.json`

- Test: `test/stage2_docs_contract.test.ts`

**Interfaces:**
- Consumes: all public-contract, solver, result, verification, and performance decisions from Tasks 1–17.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 18.
- Package version becomes `1.0.0-rc.1` only after schema freeze and all preceding tasks pass.
- Machine-readable migration records renamed/removed/changed fields and replacement behavior.

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/stage2_docs_contract.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/stage2_docs_contract.test.ts
```

Expected: FAIL because the migration schema, supported-scope documentation, and governance files are absent or incomplete. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **Step 1: Write migration examples as compile-tested fixtures**

Show schema-1 code and schema-2 replacement for reactions, DKT shear, envelopes, solver metadata, contact failure, and validation errors.

- [ ] **Step 2: Publish exact supported scope**

README states:

- linear static flat-shell analysis;
- MITC4 and DKT within verified use cases;
- elastic supports and active-set unilateral supports within documented limitations;
- SI units;
- analysis only, no design-code compliance;
- not formally certified;
- explicit DKT shear and nodal recovery limitations.

- [ ] **Step 3: Add numerical-change policy**

Class A/B changes require requirement IDs, red/green tests, independent reviewer, benchmark/crossval evidence, tolerance review, and release-note entry.

- [ ] **Step 4: Add security/support policies**

Focus security on integrity, malformed input, resource exhaustion, dependency/reporting channels, supported versions, and embargo handling. Do not invent contact addresses; use verified repository channels.

- [ ] **Step 5: Update version/changelog and package metadata**

Set approved RC version and exact claims. Update lockfile. Do not tag final v1.0 yet.

- [ ] **Step 6: Validate docs/package and commit**

```bash
npm run typecheck
npm run smoke:package
npm pack --dry-run
git add SECURITY.md CONTRIBUTING.md SUPPORT.md docs schemas README.md CHANGELOG.md \
  package.json package-lock.json
git commit -m "docs(v1): publish contracts, migration, and governance" \
  -m "Requirements: API-012, API-013, REL-006, REL-009, REL-010, DOC-003, DOC-004, DOC-005"
```

---

### Task 19: Build, Review, and Pass the Professional v1.0 Release Gate

**Requirements:** all Stage 2 requirements

**Files:**
- Modify: `scripts/check-release-gate.mjs`
- Create: `scripts/build-release-bundle.mjs`
- Create: `docs/releases/v1.0-checklist.md`
- Create at execution: one directory under `evidence/releases/` named exactly for the selected release-candidate version, such as `v1.0.0-rc.1`
- Modify: `package.json`
- Test: `test/stage2_release_gate.test.ts`

**Interfaces:**
- Consumes: the passed Stage 1 gate and every Stage 2 implementation, document, test, and evidence output from Tasks 1–18.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 19.
- npm command: `npm run gate:v1`.
- Bundle contains tarball, SHA-256, source commit, SBOM/dependency statement, schemas, migration guide, verification summary, known limitations, traceability CSVs, and license.

- [ ] **Step 1: Write gate omission tests**

Gate fails when any Stage 2 requirement lacks closure, any `G2-*` row is unimplemented, any strict case status is not pass, any Critical/High issue remains in scope, or package/browser evidence is missing.

- [ ] **Step 1A: Register the professional release gate command**

Add exactly:

```json
"gate:v1": "node scripts/check-release-gate.mjs --stage 2"
```

Run `npm run gate:v1` before implementing bundle assembly. Expected: a deterministic gate failure naming missing `G2-*` evidence; an unknown npm script is invalid red evidence.

- [ ] **Step 2: Implement deterministic release bundle assembly**

Use `npm pack --json`, hash raw tarball, copy approved evidence, and write a manifest containing path, bytes, SHA-256, source commit, and package version. Sort entries; omit generated wall-clock timestamp from reproducibility-critical hash inputs or isolate it in metadata.

- [ ] **Step 3: Run release candidate from a clean checkout**

```bash
rm -rf node_modules dist
npm ci
npm run gate:stage0
npm run gate:stage1
npm run verify
npm run benchmark:assert
npm run crossval:strict
npm run smoke:package
npm run smoke:browser
npm run gate:v1
```

- [ ] **Step 4: Conduct required reviews**

At minimum:

- numerical reviewer for MITC4/recovery/contact/equilibrium;
- solver reviewer for IC(0)/PCG/resource controls;
- API reviewer for schema/migration;
- release reviewer for evidence and claims.

Record review commit and outcome. Do not use self-review as the required independent numerical review.

- [ ] **Step 5: Close checklist and build bundle**

```bash
node scripts/build-release-bundle.mjs --version 1.0.0-rc.1
```

- [ ] **Step 6: Commit release infrastructure**

```bash
git add scripts/check-release-gate.mjs scripts/build-release-bundle.mjs \
  test/stage2_release_gate.test.ts docs/releases/v1.0-checklist.md package.json \
  evidence/releases
git commit -m "release(v1): enforce professional release gate" \
  -m "Requirements: all Stage 2 requirements"
```

- [ ] **Step 7: Promote RC to final only without source changes**

After approved RC evidence, change version from `1.0.0-rc.N` to `1.0.0`, update changelog/lockfile only, rerun package hash/evidence checks required by policy, and tag:

```bash
git tag -a v1.0.0 -m "XShell professional v1.0"
```

Publishing remains an explicit human action.

---

## Stage 2 Requirement-to-Task Map

| Requirement area | Owning tasks |
|---|---|
| `SAF-013`–`SAF-014` | 1, 6, 7, 10–13, 19 |
| `API-006`–`API-009` | 1, 2, 7 |
| `API-010`–`API-011` | 10, 11, 13 |
| `API-012`–`API-013` | 1, 18 |
| `NUM-007`–`NUM-008` | 2 |
| `NUM-009`–`NUM-012` | 14 |
| `SOL-002`–`SOL-006` | 8–9 |
| `SOL-007`–`SOL-009` | 10, 16 |
| `SOL-010` | 6, 8–9 |
| `SOL-011`–`SOL-012` | 9, 11 |
| `SOL-015` | 7 |
| `CNT-006`–`CNT-008` | 12 |
| `RES-001`–`RES-009` | 1, 3–7 |
| `VNV-007` | 14 |
| `VNV-008`–`VNV-010` | 15, 17, 19 |
| `VNV-011`–`VNV-013` | 8, 13–15 |
| `PERF-002`–`PERF-006` | 10–11, 13, 15–16 |
| `REL-006`–`REL-010` | 1, 17–19 |
| `DOC-003`–`DOC-005` | 3–4, 14, 16, 18 |

## Professional v1.0 Final Verification

Run from the exact release commit:

```bash
npm ci
npm run gate:stage0
npm run gate:stage1
npm run verify
npm run benchmark:assert
npm run crossval:strict
npm run smoke:package
npm run smoke:browser
npm run gate:v1
git status --short
```

The final decision record must show:

- zero unresolved Critical/High in supported scope;
- all strict cases pass, not timeout;
- schema version 2 and exact migration artifacts;
- complete equilibrium pass for every successful result in test campaigns;
- IC(0)/Jacobi only on PCG production path;
- tested performance envelopes with hardware/model context;
- clean source tree and signed/annotated release tag.
