# XShell Stage 1 Production-Safety Remediation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate the five stop-ship defects so malformed or nonconverged analyses cannot return plausible-looking invalid results.

**Architecture:** Introduce one exhaustive runtime-validation and normalization boundary before model preparation, make every public error typed and path-stable, enforce finite arithmetic at numerical boundaries, replace MITC4 diagonal drilling with integrated compatible-spin stabilization, and make unilateral-support results contingent on a true fixed point plus complementarity checks. Preserve schema version 1 during Stage 1 except for additive metadata needed to identify prerelease safety status.

**Tech Stack:** TypeScript, Vitest, existing CSR/element/worker architecture, zero runtime dependencies, Node.js and browser Web Workers.

## Global Constraints

- Stage 0 gates must pass before the first Stage 1 code commit.
- Write a failing regression before every production correction.
- Public input is `unknown` until `validateAndNormalizeAnalysisRequest` returns.
- No production module may use `as any` or unchecked nested property access to classify public unions.
- Reject unknown keys and unknown discriminators; do not ignore them.
- Reject `NaN`, `Infinity`, `-Infinity`, fractional identifiers, unsafe integers, and DOFs outside `0..5` before any index arithmetic or large allocation.
- Validated input is copied; caller-owned arrays and objects are never mutated.
- Runtime package dependencies remain empty.
- Every operational error crossing `analyze`, `analyzeInline`, worker, `validateMesh`, `generateRectMesh`, or `importMesh` derives from `XShellError`.
- A contact result exists only for the active set that produced the returned displacement and independently satisfies the final violation checks.
- Existing 24 CalculiX fixtures may not be regenerated in Stage 1. They are comparison controls.
- Stage 1 release is a prerelease and must not be described as professional, design-grade, certified, or certification-ready.
- Requirements: `SAF-001`–`SAF-012`, `API-001`–`API-005`, `NUM-001`–`NUM-006`, `SOL-001`, `CNT-001`–`CNT-005`, `VNV-003`–`VNV-006`, `REL-005`, `DOC-001`, `DOC-002`.

## Required Branch and Commit Discipline

Create branch `hardening/stage-1-production-safety` from the Stage 0 closure commit. One task equals one reviewable commit unless the task explicitly specifies two commits. Never combine validation, MITC4, and contact corrections in one commit.

At each red/green task, the following sequence is blocking even when an individual task does not repeat the focused red command:

```text
1. Add test.
2. Run the exact test and retain failing output.
3. Implement the minimum complete correction.
4. Run the exact test and relevant neighboring suite.
5. Run typecheck.
6. Commit with requirement IDs.
```

If a pre-existing test must change because it asserts unsafe behavior, preserve its old assertion in a baseline-regression fixture or commit note; do not simply delete it.

---

### Task 1: Add Structured Validation Issues and Contact Convergence Errors

**Requirements:** `API-002`, `SAF-011`, `SAF-012`, `CNT-002`, `CNT-003`, `API-005`

**Files:**
- Modify: `core/errors.ts`
- Modify: `index.ts`
- Modify: `solver/worker.ts`
- Modify: `solver/worker_node.ts`
- Test: `test/stage1_error_contract.test.ts`

**Interfaces:**
- Consumes: the Stage 0 closure record, current `XShellError` hierarchy, and worker error protocol.
- Produces:

```ts
export interface ValidationIssue {
  path: string;
  rule: string;
  expected?: string;
  actualType?: string;
  actualSummary?: string;
}

export class ContactConvergenceError extends SolverError {
  readonly termination: ContactTermination;
}
```

- `ValidationError.issues` changes from `readonly string[]` to `readonly ValidationIssue[]`.
- Adds error code `E_CONTACT_CONVERGENCE`.
- Worker serialization/deserialization preserves class, code, context, issues, and termination.

- [ ] **Step 1: Write failing serialization and public-export tests**

Create `test/stage1_error_contract.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  ContactConvergenceError,
  ValidationError,
  deserializeXShellError,
  serializeXShellError,
} from '../core/errors.js';

it('preserves structured validation issues', () => {
  const original = new ValidationError('invalid request', {
    issues: [{
      path: 'model.elements[0].material.nu',
      rule: 'range',
      expected: '-1 < nu < 0.5',
      actualType: 'number',
      actualSummary: '1',
    }],
  });
  const restored = deserializeXShellError(serializeXShellError(original));
  expect(restored).toBeInstanceOf(ValidationError);
  expect((restored as ValidationError).issues).toEqual(original.issues);
});

it('preserves contact convergence class and termination', () => {
  const original = new ContactConvergenceError('active set cycled', {
    termination: 'cycle',
    context: { iterations: 4, cycleStart: 1 },
  });
  const restored = deserializeXShellError(serializeXShellError(original));
  expect(restored).toBeInstanceOf(ContactConvergenceError);
  expect((restored as ContactConvergenceError).code).toBe('E_CONTACT_CONVERGENCE');
  expect((restored as ContactConvergenceError).termination).toBe('cycle');
});
```

- [ ] **Step 2: Run the test and verify failure**

```bash
npx vitest run test/stage1_error_contract.test.ts
```

Expected: FAIL because the new type, code, and class do not exist.

- [ ] **Step 3: Implement the error types**

Add to `core/errors.ts`:

```ts
export type ContactTermination =
  | 'iterationLimit'
  | 'cycle'
  | 'stagnation'
  | 'mechanism'
  | 'nonFinite';

export interface ValidationIssue {
  path: string;
  rule: string;
  expected?: string;
  actualType?: string;
  actualSummary?: string;
}

export interface ContactConvergenceErrorOptions extends XShellErrorOptions {
  termination: ContactTermination;
}
```

Add `'E_CONTACT_CONVERGENCE'` to `XShellErrorCode`. Change `ValidationErrorOptions.issues` and `ValidationError.issues` to `readonly ValidationIssue[]`.

Implement:

```ts
export class ContactConvergenceError extends SolverError {
  readonly termination: ContactTermination;

  constructor(message: string, options: ContactConvergenceErrorOptions) {
    super(message, options, 'E_CONTACT_CONVERGENCE');
    this.termination = options.termination;
  }
}
```

Expand the allowed `SolverError` code union and `SerializedXShellError` with optional `termination`. Add exact serialization and deserialization branches. Do not serialize native `cause` objects.

- [ ] **Step 4: Export the new public types**

Modify `index.ts` to export `ContactConvergenceError`, `ContactTermination`, `ValidationIssue`, and `XShellErrorCode`. Do not export internal validator modules.

- [ ] **Step 5: Run error suites**

```bash
npx vitest run test/stage1_error_contract.test.ts test/phase15_errors.test.ts
npm run check:errors
npm run typecheck
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add core/errors.ts index.ts solver/worker.ts solver/worker_node.ts \
  test/stage1_error_contract.test.ts
git commit -m "feat(errors): add structured validation and contact failures" \
  -m "Requirements: API-002, SAF-011, SAF-012, CNT-002, CNT-003, API-005"
```

**Reviewer checklist:**

- Native error classes are not exposed after worker round-trip.
- Every deserialization code has an exhaustive switch branch.
- `ContactConvergenceError` is not confused with `SingularityError`.

---

### Task 2: Build Primitive Validators With Stable Paths

**Requirements:** `SAF-001`, `SAF-002`, `SAF-003`, `SAF-004`, `API-001`, `API-002`, `VNV-003`

**Files:**
- Create: `core/validation/primitives.ts`
- Create: `core/validation/context.ts`
- Create: `test/stage1_validation_primitives.test.ts`

**Interfaces:**
- Consumes: Task 1 `ValidationIssue` and `ValidationError` contracts.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 2.

```ts
export interface ValidationCollector {
  readonly issues: ValidationIssue[];
  issue(path: string, rule: string, details?: Omit<ValidationIssue, 'path' | 'rule'>): void;
  throwIfAny(message: string): void;
}

export function requirePlainRecord(value: unknown, path: string, c: ValidationCollector): Record<string, unknown> | undefined;
export function requireAllowedKeys(record: Record<string, unknown>, path: string, allowed: readonly string[], required: readonly string[], c: ValidationCollector): void;
export function requireFiniteNumber(value: unknown, path: string, c: ValidationCollector): number | undefined;
export function requirePositiveFinite(value: unknown, path: string, c: ValidationCollector): number | undefined;
export function requireNonNegativeFinite(value: unknown, path: string, c: ValidationCollector): number | undefined;
export function requireSafeInteger(value: unknown, path: string, c: ValidationCollector, minimum?: number): number | undefined;
export function requireDof(value: unknown, path: string, c: ValidationCollector): Dof | undefined;
export function requireVec3(value: unknown, path: string, c: ValidationCollector): [number, number, number] | undefined;
export function requireEnum<T extends string>(value: unknown, path: string, values: readonly T[], c: ValidationCollector): T | undefined;
```

- [ ] **Step 1: Write table-driven primitive tests**

Include tests for:

```ts
const rejectedNumbers = [NaN, Infinity, -Infinity, '1', true, null, undefined];
const rejectedIds = [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN, '0'];
const rejectedDofs = [-1, 6, 1.2, NaN, '2'];
const rejectedRecords = [null, [], new Date(), new Map(), Object.create({ inherited: true })];
```

Assert exact issue objects, for example:

```ts
expect(c.issues).toEqual([{
  path: 'model.nodes[0].x',
  rule: 'finiteNumber',
  expected: 'finite number',
  actualType: 'number',
  actualSummary: 'NaN',
}]);
```

- [ ] **Step 2: Run test and verify failure**

```bash
npx vitest run test/stage1_validation_primitives.test.ts
```

Expected: FAIL because modules are missing.

- [ ] **Step 3: Implement safe summaries**

In `core/validation/context.ts`, implement an `actualSummary` function that:

- returns `NaN`, `Infinity`, or `-Infinity` for those values;
- truncates strings to 80 code units;
- reports `array(length=N)` without serializing contents;
- reports `object` for records;
- never invokes user getters or `JSON.stringify` on untrusted objects.

Use property descriptors or direct primitive classification only. Validation itself assumes structured-cloneable plain records, but error reporting must not execute attacker-controlled getters.

- [ ] **Step 4: Implement primitive validators without coercion**

Representative implementation:

```ts
export function requireFiniteNumber(
  value: unknown,
  path: string,
  c: ValidationCollector
): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  c.issue(path, 'finiteNumber', {
    expected: 'finite number',
    actualType: value === null ? 'null' : typeof value,
    actualSummary: summarize(value),
  });
  return undefined;
}
```

`requirePlainRecord` must accept only `Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null`. It must reject arrays, typed arrays, class instances, dates, maps, sets, and functions.

- [ ] **Step 5: Run tests and static checks**

```bash
npx vitest run test/stage1_validation_primitives.test.ts
npm run typecheck
npm run check:errors
```

- [ ] **Step 6: Commit**

```bash
git add core/validation test/stage1_validation_primitives.test.ts
git commit -m "feat(validation): add noncoercing primitive validators" \
  -m "Requirements: SAF-001, SAF-002, SAF-003, SAF-004, API-001, API-002, VNV-003"
```

**Prohibited shortcuts:**

- `Number(value)`;
- `parseInt`;
- truthiness checks for numeric required fields;
- `value as Record<string, unknown>` before prototype validation;
- aggregating issues as human-only strings.

---

### Task 3: Validate and Normalize Nodes, Elements, Materials, Modifiers, and Foundations

**Requirements:** `SAF-001`, `SAF-002`, `SAF-004`–`SAF-008`, `API-001`, `API-003`, `API-004`, `NUM-006`, `VNV-003`, `VNV-013`

**Files:**
- Create: `core/validation/model.ts`
- Create: `core/validation/normalized.ts`
- Create: `test/stage1_model_validation.test.ts`
- Modify later consumer types only through internal imports; do not modify public `core/types.ts` yet.

**Interfaces:**
- Consumes: Task 2 primitive validators, collector behavior, and existing public model/material types.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 3.

```ts
export type NormalizedMaterial = Readonly<IsotropicMaterial | OrthotropicMaterial>;
export interface NormalizedElement extends Omit<Element, 'nodeIds' | 'material' | 'modifiers' | 'foundation'> {
  readonly nodeIds: readonly number[];
  readonly material: NormalizedMaterial;
  readonly materialAngle: number;
  readonly modifiers: Readonly<Required<StiffnessModifiers>>;
  readonly foundation?: Readonly<{ kNormal: number; behavior: 'bilateral' | 'compressionOnly' }>;
}
export interface NormalizedModel {
  readonly nodes: readonly Readonly<Node>[];
  readonly elements: readonly NormalizedElement[];
  readonly elementIndexById: ReadonlyMap<number, number>;
}
export function validateAndNormalizeModel(value: unknown, path: string, c: ValidationCollector): NormalizedModel | undefined;
```

- [ ] **Step 1: Write adversarial material and element tests**

For every numeric field test `NaN`, `Infinity`, and `-Infinity`. Include exact regressions:

```ts
{ id: 0, x: NaN, y: 0, z: 0 }
{ E: 30e9, nu: 1 }
{ E: -1, nu: 0.2 }
{ type: 'orthotropic', E1: 1, E2: 1, nu12: 2, G12: 1 }
{ type: 'orthotropic', E1: 1, E2: 1, nu12: 0.2, G12: 1, nu21: 0.2 }
{ thickness: NaN }
{ materialAngle: Infinity }
{ modifiers: { membrane: -1 } }
{ foundation: null }
{ foundation: { kNormal: NaN } }
{ foundation: { kNormal: 1, behavior: 'magic' } }
```

Assert stable paths such as `model.elements[0].foundation.behavior`.

- [ ] **Step 2: Run and verify failure**

```bash
npx vitest run test/stage1_model_validation.test.ts
```

- [ ] **Step 3: Implement nodes and ID indexes**

Validation order:

1. validate `nodes` is a nonempty array;
2. validate each node record/keys/primitives;
3. detect duplicate IDs;
4. require `node.id === arrayIndex`;
5. only then build the node ID set.

Return newly allocated frozen node objects:

```ts
const normalizedNode = Object.freeze({ id, x, y, z });
```

Do not renumber nodes.

- [ ] **Step 4: Implement material validation**

Classify orthotropic only when validated record contains own key `type`. Validate keys before reading fields. For orthotropic:

```ts
const nu21 = nu12 * E2 / E1;
const stability = 1 - nu12 * nu21;
if (!Number.isFinite(nu21) || !Number.isFinite(stability) || stability <= 0) {
  c.issue(`${path}.nu12`, 'orthotropicStability', {
    expected: '1 - nu12*(nu12*E2/E1) > 0',
    actualType: 'number',
    actualSummary: String(stability),
  });
}
```

Do not accept `nu21`.

- [ ] **Step 5: Implement elements, modifiers, and foundations**

Rules:

- element IDs: unique, nonnegative safe integers, not required dense;
- type exactly `MITC4` or `DKT`;
- node count exactly 4 or 3;
- connectivity IDs safe, distinct, and existing;
- thickness `> 0`;
- modifiers default each field to `1`, supplied values `>= 0`;
- foundation `kNormal > 0` and behavior default `bilateral`;
- copy/freeze every normalized nested object and array.

Do not call `validateMesh` until primitive and reference checks are complete.

- [ ] **Step 6: Add geometry validation handoff test**

Spy or inject a geometry validator so the test proves it is not called when a node coordinate or material is invalid. This protects the required validation order.

- [ ] **Step 7: Run focused and existing mesh tests**

```bash
npx vitest run test/stage1_model_validation.test.ts test/phase9_validation.test.ts test/phase14_quality.test.ts
npm run typecheck
```

- [ ] **Step 8: Commit**

```bash
git add core/validation/model.ts core/validation/normalized.ts \
  test/stage1_model_validation.test.ts
git commit -m "feat(validation): normalize safe model definitions" \
  -m "Requirements: SAF-001, SAF-002, SAF-004, SAF-005, SAF-006, SAF-007, SAF-008, API-001, API-003, API-004, NUM-006, VNV-003"
```

**Reviewer checklist:**

- No property is read before its containing record is validated.
- Element IDs remain exact numbers and are not cast to Int32.
- Caller objects are unchanged after validation.

---

### Task 4: Validate Supports and Constraints Before DOF Arithmetic

**Requirements:** `SAF-001`–`SAF-004`, `SAF-008`, `API-001`, `API-003`, `API-004`, `VNV-003`

**Files:**
- Create: `core/validation/supports.ts`
- Create: `core/validation/constraints.ts`
- Create: `core/dof.ts`
- Test: `test/stage1_support_constraint_validation.test.ts`
- Modify: `assembly/constraints.ts`
- Modify: `assembly/boundary.ts`

**Interfaces:**
- Consumes: Task 2 primitive validators plus Task 3 normalized node/model contracts.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 4.

```ts
export function physicalDofIndex(nodeId: number, dof: Dof, nodeCount: number): number;
export function validateAndNormalizeBoundaryConditions(...): readonly BoundaryCondition[];
export function validateAndNormalizeConstraints(...): readonly Constraint[];
```

- [ ] **Step 1: Write the exact DOF alias regression**

Use a two-node model and a malformed prescribed condition:

```ts
model.boundaryConditions = [{ nodeId: 0, dof: 6, value: 0 } as never];
```

Assert:

- `ValidationError`;
- path `model.boundaryConditions[0].dof`;
- no reaction for node 0 DOF 6;
- no accidental restraint at node 1 DOF 0.

Add equivalent invalid-DOF cases for nodal spring, linear slave/master, skew constrained DOF, and settlement.

- [ ] **Step 2: Write malformed union tests**

Include:

```ts
null
{}
{ type: 'spring', nodeId: 0, dof: 2 }
{ type: 'spring', nodeId: 0, dof: 2, stiffness: 1, behavior: 'unknown' }
{ type: 'lineSpring', nodeIds: [0, 1], k: [1, 2] }
{ type: 'lineSpring', nodeIds: [0, 1], k: [1, 0, 0], kRotAxis: 1, behavior: 'compressionOnly' }
{ type: 'linear', slave: null, masters: [] }
{ type: 'skewSupport', nodeId: 0, frame: null, constrainedDofs: [0] }
```

- [ ] **Step 3: Implement checked DOF indexing**

Create `core/dof.ts`:

```ts
import { InternalError } from './errors.js';
import type { Dof } from './types.js';

export function physicalDofIndex(nodeId: number, dof: Dof, nodeCount: number): number {
  if (!Number.isSafeInteger(nodeId) || nodeId < 0 || nodeId >= nodeCount) {
    throw new InternalError('Validated node index is outside the model', {
      context: { nodeId, nodeCount },
    });
  }
  if (!Number.isInteger(dof) || dof < 0 || dof > 5) {
    throw new InternalError('Validated DOF is outside 0..5', { context: { nodeId, dof } });
  }
  return 6 * nodeId + dof;
}
```

This is an internal invariant guard. Caller errors must be caught earlier as `ValidationError`.

- [ ] **Step 4: Implement discriminated support validation**

Classification:

- no own `type` key: prescribed BC with exact keys `nodeId,dof,value`;
- `type === 'spring'`: exact spring keys;
- `type === 'lineSpring'`: exact line-spring keys;
- any other `type`: issue `enum` at `.type`.

Require at least one positive translational component in line spring `k`. Require consecutive node pairs to be actual mesh edges after all primitive fields are valid.

- [ ] **Step 5: Implement constraint validation**

Validate rigid links, linear constraints, and skew supports exactly as specified. For the skew frame:

- 3×3 finite values;
- each row unit length within `1e-10`;
- pair dot products within `1e-10`;
- right-handed determinant `> 0` and within `1e-10` of `1`;
- `values.length === constrainedDofs.length` when present.

Leave cycle/duplicate-slave resolution in `assembly/constraints.ts`, but ensure malformed objects cannot reach it.

- [ ] **Step 6: Replace direct global-index arithmetic in modified boundary/constraint paths**

In `assembly/constraints.ts` and `assembly/boundary.ts`, use `physicalDofIndex` wherever node/DOF public values are converted. Do not refactor unrelated matrix logic.

- [ ] **Step 7: Run focused and neighboring suites**

```bash
npx vitest run test/stage1_support_constraint_validation.test.ts \
  test/phase6_supports.test.ts test/phase13_constraints.test.ts test/phase15_errors.test.ts
npm run typecheck
```

- [ ] **Step 8: Commit**

```bash
git add core/dof.ts core/validation/supports.ts core/validation/constraints.ts \
  assembly/constraints.ts assembly/boundary.ts \
  test/stage1_support_constraint_validation.test.ts
git commit -m "fix(validation): reject unsafe support and constraint indices" \
  -m "Requirements: SAF-001, SAF-002, SAF-003, SAF-004, SAF-008, API-001, API-003, API-004, VNV-003"
```

---

### Task 5: Validate Loads, Cases, Combinations, Envelopes, and Options

**Requirements:** `SAF-001`–`SAF-004`, `SAF-009`, `API-001`–`API-004`, `VNV-003`, `VNV-013`

**Files:**
- Create: `core/validation/loads.ts`
- Create: `core/validation/options.ts`
- Create: `core/validation/request.ts`
- Create: `test/stage1_request_validation.test.ts`
- Modify: `assembly/loads.ts`
- Modify: `api.ts`

**Interfaces:**
- Consumes: Tasks 2–4 validators, normalized model types, and current load/case/option unions.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 5.

```ts
export interface NormalizedAnalysisRequest {
  readonly model: NormalizedModel & {
    readonly boundaryConditions: readonly BoundaryCondition[];
    readonly constraints: readonly Constraint[];
  };
  readonly loadCases: readonly NormalizedLoadCase[];
  readonly combinations: readonly LoadCombination[];
  readonly envelopes: readonly EnvelopeRequest[];
  readonly options: Readonly<RequiredSafetyOptions>;
}

export function validateAndNormalizeAnalysisRequest(value: unknown): NormalizedAnalysisRequest;
```

Stage 1 defaults:

```ts
const DEFAULTS = {
  solver: 'auto',
  directThresholdDof: 150_000,
  directMemoryBudgetMB: 1024,
  pcgTolerance: 1e-8,
  pcgMaxIter: undefined, // resolve after retained DOF is known
  drillingPenalty: 0.02,
  contactMaxIter: 30,
  contactTolerance: 1e-8,
  worker: 'auto',
  resultDetail: 'full',
  diagnoseSingularity: true,
  singularityDiagnosticDofLimit: 50_000,
  report: { conditioning: false },
} as const;
```

- [ ] **Step 1: Generate a public-field adversarial inventory test**

Create a table where each entry contains:

```ts
interface NumericMutation {
  name: string;
  path: string;
  mutate(request: unknown, value: number): void;
}
```

Include every numeric field in nodes, elements, all material variants, modifiers, foundations, all BC variants, all constraints, all loads, settlements, combination factors, and options. For each mutation test `NaN`, `Infinity`, and `-Infinity`.

The test must fail if a new public numeric property is added to `core/types.ts` without an inventory entry. Implement this with a manually maintained exported list from the validator, not by parsing TypeScript source during tests:

```ts
export const VALIDATED_NUMERIC_PATH_PATTERNS = [
  'model.nodes[].id',
  'model.nodes[].x',
  // ... every path
] as const;
```

- [ ] **Step 2: Add union/unknown-key tests**

For every public record, inject `unexpected: true` and assert a failure at that exact key. For every union discriminator, test an unknown string and a non-string value.

- [ ] **Step 3: Implement loads and result-definition validation**

Preserve current referential and edge-chain rules, but return normalized copies. Required local rules:

- nodal load requires force or moment;
- line load requires at least two distinct, mesh-adjacent consecutive nodes;
- element target arrays nonempty, duplicate-free, and valid;
- body acceleration requires material density on all selected elements;
- temperature requires expansion coefficients;
- case/combination/envelope IDs nonempty and exact-duplicate-free;
- combination factors finite and reference load cases only;
- settlement targets must correspond to an existing prescribed BC;
- envelope source IDs must exist.

Use `Object.create(null)` or `Map` internally for user-provided IDs. Reject `__proto__`, `prototype`, and `constructor` as record-backed result IDs until Stage 2 replaces storage semantics.

- [ ] **Step 4: Implement option validation and normalization**

Stage 1 exact rules:

```text
solver: auto|direct|iterative
directThresholdDof: positive safe integer
directMemoryBudgetMB: finite > 0
pcgTolerance: finite, 0 < value < 1
pcgMaxIter: positive safe integer
drillingPenalty: finite >= 0
contactMaxIter: positive safe integer
contactTolerance: finite, 0 <= value < 1
worker: auto|off
resultDetail: displacements|elements|full
diagnoseSingularity: boolean
singularityDiagnosticDofLimit: nonnegative safe integer
report.conditioning: boolean
```

Reject unknown option/report keys.

- [ ] **Step 5: Assemble `validateAndNormalizeAnalysisRequest`**

Required sequence:

```ts
export function validateAndNormalizeAnalysisRequest(value: unknown): NormalizedAnalysisRequest {
  const c = createValidationCollector();
  const root = requirePlainRecord(value, 'request', c);
  if (!root) c.throwIfAny('Analysis request validation failed');
  requireAllowedKeys(root!, 'request', TOP_LEVEL_KEYS, ['model', 'loadCases'], c);
  // validate top-level cardinality, model, supports, constraints, loads, options
  // only after local validation: geometry/topology and cross-reference rules
  c.throwIfAny('Analysis request validation failed');
  return deepFreeze(normalized);
}
```

Do not continue into geometry when local issues exist.

- [ ] **Step 6: Retire distributed caller-validation code**

After the new boundary is integrated in Task 6, delete or reduce these functions so there is one owner:

- `api.ts::validateRequestShape`;
- `api.ts::validateAnalysisOptions`;
- malformed-record portions of `api.ts::validateCaseExtensions`;
- `assembly/loads.ts::validateLoadDefinitions`.

Assembly modules may retain internal invariant checks but must not duplicate public defaults or schemas.

- [ ] **Step 7: Run the complete validation suite**

```bash
npx vitest run test/stage1_request_validation.test.ts \
  test/phase15_analysis_api.test.ts test/phase15_errors.test.ts \
  test/phase16_thermal_envelopes.test.ts test/phase13_constraints.test.ts
timeout 300 npm run typecheck
```

- [ ] **Step 8: Commit**

```bash
git add core/validation/loads.ts core/validation/options.ts core/validation/request.ts \
  assembly/loads.ts api.ts test/stage1_request_validation.test.ts
git commit -m "feat(validation): enforce the complete analysis request schema" \
  -m "Requirements: SAF-001, SAF-002, SAF-003, SAF-004, SAF-009, API-001, API-002, API-003, API-004, VNV-003, VNV-013"
```

---

### Task 6: Integrate Normalized Requests at All Public Boundaries

**Requirements:** `API-001`, `API-003`, `API-004`, `API-005`, `SAF-011`, `SAF-012`

**Files:**
- Modify: `api.ts`
- Modify: `solver/worker.ts`
- Modify: `solver/worker_node.ts`
- Modify: `core/mesh.ts`
- Create: `core/validation/publicHelpers.ts`
- Test: `test/stage1_public_boundary_parity.test.ts`

**Interfaces:**
- Consumes: Task 1 typed-error protocol and normalized-request outputs from Tasks 3–5.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 6.
- `analyze(request: unknown, runtime?: AnalysisRuntime): Promise<AnalysisResult>` at runtime; TypeScript overload may retain `AnalysisRequest` for consumers.
- Internal `analyzeNormalizedInline(request: NormalizedAnalysisRequest, runtime?)` is not exported from `index.ts`.
- Worker request carries validated structured-clone data or validates independently before numerical work; it must never trust main-thread validation alone.

- [ ] **Step 1: Write mutation and no-caller-mutation tests**

Create tests that:

1. freeze the entire valid request recursively;
2. call `analyzeInline` and `analyze`;
3. verify no mutation exception and no value change;
4. mutate caller data after invoking `analyze` and prove analysis uses its normalized snapshot;
5. submit malformed input through inline and worker paths and compare `name`, `code`, issue `path`, and `rule`.

- [ ] **Step 2: Split public and internal inline functions**

Refactor `api.ts`:

```ts
export async function analyzeInline(
  request: AnalysisRequest,
  runtime?: AnalysisRuntime
): Promise<AnalysisResult> {
  try {
    return await analyzeNormalizedInline(validateAndNormalizeAnalysisRequest(request), runtime);
  } catch (error) {
    throw normalizePublicBoundaryError(error);
  }
}

async function analyzeNormalizedInline(
  request: NormalizedAnalysisRequest,
  runtime?: AnalysisRuntime
): Promise<AnalysisResult> {
  // existing pipeline, using normalized defaults only
}
```

`normalizePublicBoundaryError` must preserve existing `XShellError` and convert unexpected engine defects to `InternalError`, not `ValidationError`.

- [ ] **Step 3: Validate independently inside workers**

The worker handler must call the same public `analyzeInline` boundary or the same validator. Do not send a branded “already validated” flag from the caller.

- [ ] **Step 4: Guard public mesh helpers**

In `core/validation/publicHelpers.ts`, define validators for `generateRectMesh` arguments and `importMesh`. During Stage 1, `validateMesh` may keep returning `ValidationResult`, but it must handle malformed `unknown` arrays without native exceptions.

The Stage 2 task will finish full helper parity; Stage 1 must at least prevent native errors and non-finite fields.

- [ ] **Step 5: Run parity and browser worker tests**

```bash
npx vitest run test/stage1_public_boundary_parity.test.ts test/phase15_errors.test.ts
npm run smoke:browser
npm run typecheck
npm run check:errors
```

If browser infrastructure is unavailable, record `infrastructureError`; do not mark the parity gate passed.

- [ ] **Step 6: Commit**

```bash
git add api.ts solver/worker.ts solver/worker_node.ts core/mesh.ts \
  core/validation/publicHelpers.ts test/stage1_public_boundary_parity.test.ts
git commit -m "fix(api): enforce normalized input across inline and worker paths" \
  -m "Requirements: API-001, API-003, API-004, API-005, SAF-011, SAF-012"
```

---

### Task 7: Add Finite-Arithmetic and Successful-Result Integrity Gates

**Requirements:** `SAF-010`, `NUM-006`, `SOL-001`, `SAF-012`

**Files:**
- Create: `core/numericIntegrity.ts`
- Modify: `core/constitutive.ts`
- Modify: `assembly/assembler.ts`
- Modify: `assembly/loads.ts`
- Modify: `solver/index.ts`
- Modify: `postprocess/extractor.ts`
- Modify: `postprocess/extrapolate.ts`
- Modify: `postprocess/envelope.ts`
- Modify: `api.ts`
- Test: `test/stage1_numeric_integrity.test.ts`

**Interfaces:**
- Consumes: Task 6 normalized public pipeline plus existing solver and result-assembly boundaries.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 7.

```ts
export function assertFiniteNumber(value: number, context: NumericContext): number;
export function assertFiniteArray(values: ArrayLike<number>, context: NumericContext): void;
export function assertFiniteCSR(K: CSRMatrix, phase: string): void;
export function assertSuccessfulCaseIntegrity(result: CaseResult, resultId: string): void;
```

`NumericContext` contains `phase`, optional `elementId`, `nodeId`, `gaussPoint`, `row`, and `column`. Failures throw `InternalError` for impossible post-validation states and `SolverError` for non-finite solver arithmetic.

- [ ] **Step 1: Write corruption-injection tests**

Use dependency-level tests, not only public malformed input. Construct:

- constitutive data causing non-finite coefficient through an injected internal object;
- CSR data containing `NaN` before solve;
- solver result containing `NaN` displacement;
- recovered Gauss result containing `Infinity`;
- envelope candidate containing `NaN`.

Assert typed failures with phase context.

- [ ] **Step 2: Implement bounded finite scans**

Representative helper:

```ts
export function assertFiniteArray(values: ArrayLike<number>, context: NumericContext): void {
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) {
      throw new InternalError('Non-finite numerical value', {
        context: { ...context, index: i, valueCategory: classifyNumber(values[i]) },
      });
    }
  }
}
```

Never place the raw full matrix or caller object in error context.

- [ ] **Step 3: Add checks at phase boundaries**

Required checks:

- constitutive matrices after construction;
- element matrices/loads before scatter;
- global CSR and RHS before boundary elimination and before solve;
- solution immediately after solver return;
- reactions/support values immediately after extraction;
- element/node recovery outputs;
- final envelopes;
- final case result before storage.

Avoid scanning the same global matrix inside tight element loops. Scan at documented phase boundaries.

- [ ] **Step 4: Add final success gate**

Before `storeResult`, call `assertSuccessfulCaseIntegrity`. It must verify:

- all displacements finite;
- all reaction values and directions finite;
- all present element and node quantities finite;
- metadata says solver converged;
- if contact metadata exists, it says contact converged.

Stage 1 does not yet compute full equilibrium integrity; that is Stage 2.

- [ ] **Step 5: Run focused, integration, and benchmark tests**

```bash
npx vitest run test/stage1_numeric_integrity.test.ts test/integration.test.ts \
  test/phase16_thermal_envelopes.test.ts
npm run benchmark:accuracy
npm run typecheck
```

- [ ] **Step 6: Commit**

```bash
git add core/numericIntegrity.ts core/constitutive.ts assembly/assembler.ts \
  assembly/loads.ts solver/index.ts postprocess api.ts \
  test/stage1_numeric_integrity.test.ts
git commit -m "fix(integrity): reject non-finite numerical states" \
  -m "Requirements: SAF-010, NUM-006, SOL-001, SAF-012"
```

---

### Task 8: Establish MITC4 Rigid-Body and Patch-Test Regressions

**Requirements:** `NUM-001`–`NUM-004`, `VNV-003`–`VNV-006`

**Files:**
- Create: `test/stage1_mitc4_objectivity.test.ts`
- Create: `test/helpers/elementMetrics.ts`
- Create: `benchmarks/cases/mitc4DrillingStudy.ts`

**Interfaces:**
- Consumes: the Stage 0 benchmark baseline, existing MITC4 kernel, and numerical tolerances in the approved specification.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 8.

```ts
export function normalizedEnergy(K: Float64Array, d: Float64Array): number;
export function normalizedResidual(K: Float64Array, d: Float64Array): number;
```

Definitions:

```text
energy = |dᵀ K d| / (maxAbs(K) * ||d||²)
residual = ||K d||₂ / (maxAbs(K) * ||d||₂)
```

Element acceptance: energy `<= 1e-12`; assembled patch energy `<= 1e-10`; normalized residual per verification matrix.

- [ ] **Step 1: Implement independent metric helpers**

The helper must not import the production drilling residual or formulation helper. It may receive the assembled `K` from production.

- [ ] **Step 2: Write six rigid-body mode tests**

Use the conventions in `AGENTS.md`. For a 1 m square and skewed/distorted convex quads, build vectors:

```ts
function rigidMode(coords: readonly Vec3[], mode: 0|1|2|3|4|5): Float64Array {
  const d = new Float64Array(24);
  coords.forEach(([x, y], i) => {
    if (mode === 0) d[6*i+0] = 1;
    if (mode === 1) d[6*i+1] = 1;
    if (mode === 2) d[6*i+2] = 1;
    if (mode === 3) { d[6*i+2] = y; d[6*i+3] = 1; }
    if (mode === 4) { d[6*i+2] = -x; d[6*i+4] = 1; }
    if (mode === 5) { d[6*i+0] = -y; d[6*i+1] = x; d[6*i+5] = 1; }
  });
  return d;
}
```

The current code must fail mode 5 when default drilling penalty is active. Retain the failing output in the pull-request evidence.

- [ ] **Step 3: Write constant membrane strain and rigid-rotation patch tests**

Apply analytic fields:

```text
ux = ex*x + 0.5*gxy*y - omega*y
uy = ey*y + 0.5*gxy*x + omega*x
rz = omega + 0.5*(du/dy - dv/dx) according to the chosen compatible-spin convention
```

Use independent expected strain/resultant calculation. Test regular, skewed, and distorted quads.

- [ ] **Step 4: Run red tests**

```bash
npx vitest run test/stage1_mitc4_objectivity.test.ts
```

Expected: rigid in-plane rotation regression fails with nonzero energy for the current diagonal penalty.

- [ ] **Step 5: Commit tests only**

```bash
git add test/stage1_mitc4_objectivity.test.ts test/helpers/elementMetrics.ts \
  benchmarks/cases/mitc4DrillingStudy.ts
git commit -m "test(mitc4): expose drilling objectivity defect" \
  -m "Requirements: NUM-001, NUM-004, VNV-003, VNV-004, VNV-005, VNV-006"
```

This deliberate red commit must not be merged to a protected release branch by itself. It exists to preserve red evidence on the feature branch.

---

### Task 9: Replace Diagonal Drilling With Compatible-Spin Stabilization

**Requirements:** `NUM-001`–`NUM-004`, `NUM-006`, `DOC-002`

**Files:**
- Modify: `elements/mitc4/membrane.ts`
- Create: `elements/mitc4/drilling.ts`
- Modify: `elements/dkt/membrane.ts` only if shared helper extraction is mathematically valid; otherwise leave DKT unchanged.
- Modify: `AGENTS.md`
- Test: `test/stage1_mitc4_objectivity.test.ts`

**Interfaces:**
- Consumes: Task 8 rigid-body and patch-test regressions plus the compatible-spin equations in the numerical contract.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 9.

```ts
export function buildCompatibleSpinRow(
  localCoords2D: readonly [number, number][],
  xi: number,
  eta: number
): { row: Float64Array; detJ: number };

export function addCompatibleSpinStiffness(
  K: Float64Array,
  localCoords2D: readonly [number, number][],
  element: Element,
  beta: number
): void;
```

Normative residual:

```text
gamma = sum_i(N_i * rz_i) - 0.5 * (dv/dx - du/dy)
```

Corresponding row coefficients at node `i`:

```text
ux_i: +0.5 * dN_i/dy
uy_i: -0.5 * dN_i/dx
rz_i: N_i
```

- [ ] **Step 1: Implement the independent row builder**

Use 2×2 Gauss integration and the same valid Q4 Jacobian conventions as the membrane formulation. Return `detJ` so geometry is checked once per point.

Representative code:

```ts
const row = new Float64Array(24);
for (let i = 0; i < 4; i++) {
  row[6*i + 0] = 0.5 * dNdy[i];
  row[6*i + 1] = -0.5 * dNdx[i];
  row[6*i + 5] = N[i];
}
```

- [ ] **Step 2: Integrate the stabilization**

Use:

```text
K_drill += beta * G12 * t * membraneModifier * integral(Bgamma^T Bgamma dA)
```

Code shape:

```ts
const scale = beta * getInPlaneShearModulus(element.material)
  * element.thickness
  * (element.modifiers?.membrane ?? 1)
  * detJ
  * weight;
for (let i = 0; i < 24; i++) {
  for (let j = 0; j < 24; j++) K[24*i+j] += scale * row[i] * row[j];
}
```

Delete the old diagonal `rz` penalty. Do not keep both.

- [ ] **Step 3: Verify rigid modes and patch tests**

```bash
npx vitest run test/stage1_mitc4_objectivity.test.ts test/benchmark.patch.test.ts
```

Expected: all rigid modes and patch tests pass at specified normalized tolerances.

- [ ] **Step 4: Run formulation and cross-validation regression sets**

```bash
npx vitest run test/phase1.test.ts test/phase2.test.ts test/phase3.test.ts \
  test/benchmark.cantilever.test.ts test/benchmark.cooksMembrane.test.ts \
  test/benchmark.ssPlate.test.ts
npm run benchmark:accuracy
npm run crossval
```

No committed fixture may be rewritten. Any comparison change outside approved tolerance blocks this task.

- [ ] **Step 5: Update formulation documentation**

In `AGENTS.md` and the user-facing README, remove “diagonal drilling penalty” wording and document the compatible-spin residual, integration rule, and beta meaning.

- [ ] **Step 6: Commit correction**

```bash
git add elements/mitc4/drilling.ts elements/mitc4/membrane.ts AGENTS.md README.md \
  test/stage1_mitc4_objectivity.test.ts
git commit -m "fix(mitc4): make drilling stabilization objective" \
  -m "Requirements: NUM-001, NUM-002, NUM-003, NUM-004, NUM-006, DOC-002"
```

**Reviewer checklist:**

- Pure in-plane rigid rotation produces zero compatible-spin residual.
- Stabilization couples `ux`, `uy`, and `rz`.
- Orthotropic material angle does not rotate the numerical G12 scale.
- No diagonal-only penalty remains.

---

### Task 10: Select and Freeze the MITC4 Drilling Parameter

**Requirements:** `NUM-005`, `VNV-004`–`VNV-006`, `REL-004`

**Files:**
- Modify: `benchmarks/cases/mitc4DrillingStudy.ts`
- Modify: `benchmarks/runner.ts`
- Create: `docs/verification/mitc4-drilling-parameter-study.md`
- Create: `docs/verification/data/mitc4-drilling-parameter-study.json`
- Modify: `core/validation/options.ts` only if accepted range changes.

- Test: `test/stage1_drilling_parameter.test.ts`

**Interfaces:**
- Consumes: Task 9 compatible-spin implementation, Stage 0 benchmark corpus, and approved conditioning metrics.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 10.
- Candidate beta values: `[0, 1e-4, 3e-4, 1e-3, 3e-3, 1e-2, 2e-2, 5e-2, 1e-1]`.
- Study metrics: six RBM energies, patch error, Cook displacement ratio by mesh, folded-shell fixture changes, minimum pivot/conditioning indicator, and solver convergence.

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/stage1_drilling_parameter.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/stage1_drilling_parameter.test.ts
```

Expected: FAIL because the deterministic candidate set, eligibility rules, and machine-readable study output are not implemented. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **Step 1: Implement the parameter sweep**

The benchmark must emit machine-readable records:

```ts
interface DrillingStudyRecord {
  beta: number;
  rigidBodyMaxEnergy: number;
  patchRelativeError: number;
  cook: Array<{ mesh: string; displacement: number; ratio: number }>;
  foldedReferenceMaxRelativeDelta: number;
  solverStatus: 'pass' | 'fail';
}
```

- [ ] **Step 2: Define selection rules before examining results**

A candidate is eligible only if:

```text
RBM max normalized energy <= 1e-12
patch relative error <= 1e-9
all strict fixtures within existing tolerance
no new solver failure
Cook sequence is monotone or any nonmonotonicity is technically explained
```

Choose the smallest eligible beta that avoids rank deficiency/unstable drilling response. Do not choose the value merely because it matches the old default.

- [ ] **Step 3: Run and retain the study**

```bash
npm run benchmark -- --case mitc4-drilling-study \
  --json docs/verification/data/mitc4-drilling-parameter-study.json
```

- [ ] **Step 4: Write the rationale**

The Markdown report must include:

- model definitions;
- hardware/toolchain;
- candidate table;
- acceptance rules fixed before results;
- selected beta and why neighboring candidates were rejected;
- limitations;
- reviewer approval field.

- [ ] **Step 5: Set the default and range**

Update one default location only. Downstream code must consume normalized `options.drillingPenalty`; it must not re-default to `0.02` independently.

- [ ] **Step 6: Run full numerical gate and commit**

```bash
npm run verify
npm run crossval
git add benchmarks docs/verification core/validation/options.ts
git commit -m "test(mitc4): justify drilling stabilization parameter" \
  -m "Requirements: NUM-005, VNV-004, VNV-005, VNV-006, REL-004"
```

---

### Task 11: Define Contact State Equality and Final Violation Metrics

**Requirements:** `CNT-001`, `CNT-004`, `CNT-005`, `VNV-003`

**Files:**
- Modify: `assembly/contact.ts`
- Create: `test/stage1_contact_state.test.ts`

**Interfaces:**
- Consumes: Task 1 contact termination types and the existing active-set/contact state representation.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 11.

```ts
export interface ContactViolationSummary {
  maxSpringViolation: number;
  maxLineSpringViolation: number;
  maxFoundationViolation: number;
  maxNormalizedViolation: number;
  finite: boolean;
}

export function activeSetsEqual(a: ActiveSet, b: ActiveSet): boolean;
export function activeSetSignature(state: ActiveSet): string;
export function evaluateContactViolations(...): ContactViolationSummary;
```

- [ ] **Step 1: Write state-equality and signature tests**

Test that map insertion order and element ID magnitude do not change equality/signature. The signature must be deterministic and collision-resistant for the supported state sizes. A canonical string of sorted IDs and bit masks is acceptable in Stage 1.

- [ ] **Step 2: Write complementarity violation tests**

For each unilateral family, test:

- active compression support with valid nonnegative force;
- active support with wrong-sign force;
- inactive support with penetration/wrong displacement sign;
- exact-zero boundary;
- non-finite displacement or force.

Use normalized violation:

```text
violation / max(1, referenceScale)
```

Keep force and pressure families separately scaled before taking the maximum.

- [ ] **Step 3: Implement state helpers**

`activeSetsEqual` must compare:

- every spring mask position;
- sorted foundation element IDs and each Gauss mask;
- sorted line-spring BC indices and each node-direction mask.

No comparison may depend on `Map` insertion order.

- [ ] **Step 4: Implement final violation evaluation**

Evaluate against the state that produced the displacement. Hysteresis deadband controls state switching only; final admissibility uses the separate final tolerance specified by `CNT-004`.

Stage 1 may use `contactTolerance` for both values only if metadata names them separately and the final check does not preserve the previous state inside the deadband.

- [ ] **Step 5: Run focused tests**

```bash
npx vitest run test/stage1_contact_state.test.ts test/phase8_contact.test.ts
npm run typecheck
```

- [ ] **Step 6: Commit**

```bash
git add assembly/contact.ts test/stage1_contact_state.test.ts
git commit -m "feat(contact): measure fixed-point and complementarity validity" \
  -m "Requirements: CNT-001, CNT-004, CNT-005, VNV-003"
```

---

### Task 12: Make Contact Nonconvergence a Typed Failure

**Requirements:** `CNT-001`–`CNT-005`, `SAF-010`, `API-005`, `VNV-003`

**Files:**
- Modify: `api.ts`
- Modify: `core/types.ts` only for additive Stage 1 metadata types if necessary
- Test: `test/stage1_contact_driver.test.ts`
- Modify: `test/phase8_contact.test.ts` where old tests expect `contactConverged: false` success.

**Interfaces:**
- Consumes: Tasks 1, 7, and 11 typed failures, finite-result gates, state equality, and violation metrics.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 12.
- Successful unilateral result metadata always has `contactConverged: true`.
- Iteration exhaustion throws `ContactConvergenceError` with `termination: 'iterationLimit'`.
- Mechanism after support release remains `SingularityError` when the matrix is singular; error context includes `contactIteration` and active counts.

- [ ] **Step 1: Write the exact stale-state regression**

Construct the fully uplifted compression-only foundation case from the audit. Run with:

```ts
options: { contactMaxIter: 1, worker: 'off' }
```

Assert rejection with `ContactConvergenceError`, not a finite successful result. Run with enough iterations and assert either a correctly classified mechanism or a converged physically admissible state according to the model restraints.

- [ ] **Step 2: Rewrite the loop as solve-update-verify**

Use this control flow exactly:

```ts
for (let iteration = 1; iteration <= maxIterations; iteration++) {
  const solvedState = activeSet;
  const solution = solveFor(solvedState);
  const update = updateActiveSet(..., solution, solvedState, hysteresisTolerance);
  const violations = evaluateContactViolations(..., solution, solvedState, finalTolerance);

  if (!update.changed) {
    if (!violations.finite) throw contactNonFinite(...);
    if (violations.maxNormalizedViolation > finalTolerance) throw contactStagnation(...);
    return buildSuccessfulResult(solution, solvedState, violations, iteration);
  }

  if (iteration === maxIterations) {
    throw new ContactConvergenceError('Contact active set did not converge', {
      termination: 'iterationLimit',
      context: summarizeContactFailure(iteration, solvedState, update.next, violations),
    });
  }
  activeSet = update.next;
}
```

Never return `solution` after `update.changed === true`.

- [ ] **Step 3: Preserve authoritative solver failures**

When the newly released state is singular, enrich and rethrow `SingularityError`. Do not wrap every contact solver error into a generic mechanism message. Preserve `code`, diagnostic, and cause context.

- [ ] **Step 4: Remove ordinary nonconverged metadata**

Delete code paths that return `contactConverged: false`. Successful contact metadata may retain the field with literal `true` for Stage 1 compatibility.

- [ ] **Step 5: Run contact and error parity suites**

```bash
npx vitest run test/stage1_contact_driver.test.ts test/phase8_contact.test.ts \
  test/stage1_public_boundary_parity.test.ts test/stage1_error_contract.test.ts
npm run typecheck
```

- [ ] **Step 6: Commit**

```bash
git add api.ts core/types.ts test/stage1_contact_driver.test.ts test/phase8_contact.test.ts
git commit -m "fix(contact): reject stale and nonconverged active sets" \
  -m "Requirements: CNT-001, CNT-002, CNT-003, CNT-004, CNT-005, SAF-010, API-005, VNV-003"
```

---

### Task 13: Build the Complete Stop-Ship Regression Campaign

**Requirements:** `VNV-003`–`VNV-006`, all Stage 1 safety requirements

**Files:**
- Create: `test/stage1_stop_ship_regressions.test.ts`
- Create: `test/fixtures/audit-regressions/*.json`
- Create: `scripts/run-stage1-regressions.mjs`
- Modify: `package.json`

**Interfaces:**
- Consumes: all executable safety changes and regressions from Tasks 1–12.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 13.
- npm command: `npm run test:stage1-regressions`.
- Each regression has immutable audit ID, description, request fixture or builder, expected error/result, and requirement IDs.

- [ ] **Step 1: Encode all five audit counterexamples**

Required IDs:

```text
P0-01 non-finite/invalid successful results
P0-02 DOF alias and unknown behavior
P0-03 MITC4 rigid rotation artificial energy
P0-04 stale contact result
P0-05 native TypeError escape
```

For P0-01 include at least:

- NaN node coordinate;
- `nu = 1`;
- NaN thickness;
- NaN prescribed value;
- NaN density with body load;
- NaN thermal coefficient with temperature load.

For P0-05 include `material: null`, `foundation: null`, missing line-spring fields, and malformed nested linear constraints.

- [ ] **Step 2: Add baseline red-evidence mode**

The runner accepts:

```bash
node scripts/run-stage1-regressions.mjs --expect-baseline-failures
node scripts/run-stage1-regressions.mjs --expect-remediated-pass
```

Baseline mode runs against a packed baseline checkout or records previously retained red logs. It must not alter the working tree.

- [ ] **Step 3: Add npm command**

```json
"test:stage1-regressions": "vitest run test/stage1_*"
```

- [ ] **Step 4: Run the campaign**

```bash
npm run test:stage1-regressions
npm run verify
npm run crossval
npm run smoke:package
npm run smoke:browser
```

All Stage 1 regressions must pass. Cross-validation fixtures must remain within approved tolerances. Browser smoke must preserve typed errors.

- [ ] **Step 5: Commit**

```bash
git add test/stage1_stop_ship_regressions.test.ts test/fixtures/audit-regressions \
  scripts/run-stage1-regressions.mjs package.json
git commit -m "test(stage1): gate every stop-ship regression" \
  -m "Requirements: VNV-003, VNV-004, VNV-005, VNV-006, SAF-001, SAF-003, SAF-011, NUM-001, CNT-001"
```

---

### Task 14: Publish Stage 1 Validation and Formulation Documentation

**Requirements:** `REL-005`, `DOC-001`, `DOC-002`, `API-002`

**Files:**
- Modify: `README.md`
- Create: `docs/api/validation-errors.md`
- Create: `docs/numerics/mitc4-compatible-spin.md`
- Create: `CHANGELOG.md` if absent, limited to prerelease entries
- Modify: `package.json`

- Test: `test/stage1_docs_contract.test.ts`

**Interfaces:**
- Consumes: the implementation decisions, parameter evidence, and test outputs from Tasks 1–13.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 14.
- Package prerelease version: `0.1.0-safety.1` or later `0.1.0-safety.N`.
- Documentation examples must execute as tests or be copied from tested fixtures.

- [ ] **TDD precondition A: Write the focused failing contract**

Create or extend `test/stage1_docs_contract.test.ts` before changing production code or generating controlled evidence. The test must assert every output named in this task's **Interfaces** and **Files** sections, including deterministic paths/status values and rejection of incomplete artifacts.

- [ ] **TDD precondition B: Run the focused test and retain valid red evidence**

```bash
npx vitest run test/stage1_docs_contract.test.ts
```

Expected: FAIL because the safety-prerelease validation/formulation documentation and claims controls are incomplete. A failure caused only by a syntax error, missing package installation, or test-runner infrastructure is invalid and must be corrected before proceeding.

- [ ] **Step 1: Document validation behavior**

`docs/api/validation-errors.md` must show:

- valid request minimum;
- unknown-key rejection;
- non-finite numeric rejection;
- DOF rejection;
- structured `ValidationIssue` handling;
- inline/worker parity;
- migration note that previously ignored malformed input is intentionally rejected.

- [ ] **Step 2: Document MITC4 stabilization**

`docs/numerics/mitc4-compatible-spin.md` must state:

```text
gamma = interpolated rz - 0.5*(dv/dx - du/dy)
Kdrill = beta*G12*t*modifier*integral(Bgamma^T Bgamma dA)
```

Include coordinate convention, integration points, selected beta rationale link, rigid-body acceptance, and the fact that stabilization is numerical rather than physical stiffness.

- [ ] **Step 3: Apply prerelease claims controls**

README must contain a visible status statement:

```text
Stage 1 safety prerelease. The package has stop-ship input/contact/objectivity
remediations but is not yet the professional v1.0 release and is not certified
or a design-code implementation.
```

Do not use “production ready” without qualification. Prefer “production-safety prerelease under controlled evaluation.”

- [ ] **Step 4: Update version and changelog**

Set `package.json.version` to the approved prerelease number and update lockfile. Changelog must list breaking validation corrections explicitly.

- [ ] **Step 5: Test documentation examples and package**

```bash
npm run typecheck
npm run smoke:package
npm pack --dry-run
```

- [ ] **Step 6: Commit**

```bash
git add README.md docs/api docs/numerics CHANGELOG.md package.json package-lock.json
git commit -m "docs(stage1): publish safety prerelease contracts" \
  -m "Requirements: REL-005, DOC-001, DOC-002, API-002"
```

---

### Task 15: Implement and Pass the Stage 1 Release Gate

**Requirements:** all Stage 1 requirements

**Files:**
- Modify: `scripts/check-release-gate.mjs`
- Create: `docs/releases/stage1-safety-prerelease-checklist.md`
- Create at execution time: one campaign directory under `evidence/stage1/`, named by UTC basic timestamp plus the first 12 source-commit characters
- Modify: `package.json`
- Test: `test/stage1_release_gate.test.ts`

**Interfaces:**
- Consumes: the Stage 0 closure plus all Stage 1 code, documentation, and evidence from Tasks 1–14.
- Produces: the exact interfaces, artifacts, tests, and command behavior defined below for Task 15.
- npm command: `npm run gate:stage1`.
- Gate reads `G1-*` rows from `release-gates.csv`, executes registered evidence commands, and emits JSON.

- [ ] **Step 1: Write gate-failure tests**

Prove the gate fails when:

- one stop-ship regression is skipped;
- one successful result contains non-finite output;
- MITC4 rigid-body energy exceeds tolerance;
- contact returns nonconverged metadata;
- a native error escapes;
- browser error parity evidence is absent;
- any required strict fixture reports timeout or failure.

- [ ] **Step 1A: Register the Stage 1 gate command**

Add exactly:

```json
"gate:stage1": "node scripts/check-release-gate.mjs --stage 1"
```

Run `npm run gate:stage1` once before the implementation is complete; the expected red state is a typed gate failure listing unimplemented or missing `G1-*` evidence, not an unknown npm script.

- [ ] **Step 2: Register Stage 1 evidence commands**

At minimum:

```text
npm run gate:stage0
npm run test:stage1-regressions
npm run verify
npm run crossval
npm run smoke:package
npm run smoke:browser
node scripts/build-evidence-manifest.mjs --check
node scripts/check-traceability.mjs
```

Run each in an isolated child process and retain logs.

- [ ] **Step 3: Map gate IDs explicitly**

The script must load every `G1-*` row. A gate passes only when its configured evidence ID exists and has status `pass`. Unknown or unimplemented gate IDs are failures.

- [ ] **Step 4: Run fresh release-candidate evidence**

```bash
rm -rf node_modules dist
npm ci
npm run gate:stage1
```

Do not reuse an earlier successful run after source changes.

- [ ] **Step 5: Complete the release checklist**

Record:

- source commit;
- package version;
- toolchain;
- all G1 gate statuses;
- all five audit regressions;
- benchmark and cross-validation summaries;
- known remaining Stage 2 high/medium findings;
- reviewer names/signatures or explicit unsigned status;
- release decision.

- [ ] **Step 6: Commit gate infrastructure and evidence index**

```bash
git add scripts/check-release-gate.mjs test/stage1_release_gate.test.ts \
  docs/releases/stage1-safety-prerelease-checklist.md package.json evidence/stage1
git commit -m "release(stage1): enforce production-safety prerelease gate" \
  -m "Requirements: SAF-001..012, API-001..005, NUM-001..006, SOL-001, CNT-001..005, VNV-003..006, REL-005, DOC-001, DOC-002"
```

- [ ] **Step 7: Tag only after approval**

After required human review:

```bash
git tag -a v0.1.0-safety.1 -m "XShell Stage 1 safety prerelease"
```

Do not publish automatically from the implementation branch.

---

## Stage 1 Requirement-to-Task Map

| Requirement group | Owning task(s) |
|---|---|
| `SAF-001`–`SAF-004` | 2–6, 13, 15 |
| `SAF-005`–`SAF-009` | 3–5, 13, 15 |
| `SAF-010` | 7, 12, 15 |
| `SAF-011`–`SAF-012` | 1, 6, 7, 13, 15 |
| `API-001`–`API-004` | 2–6 |
| `API-005` | 1, 6, 12, 15 |
| `NUM-001`–`NUM-004` | 8–9, 13 |
| `NUM-005` | 10 |
| `NUM-006` | 3, 7, 9 |
| `SOL-001` | 7, 15 |
| `CNT-001`–`CNT-005` | 1, 11–13, 15 |
| `VNV-003` | 2–5, 8, 11–13 |
| `VNV-004`–`VNV-006` | 8–10, 13 |
| `REL-005` | 14–15 |
| `DOC-001`–`DOC-002` | 9, 14 |

## Stage 1 Final Verification Commands

Run from a clean checkout at the candidate commit:

```bash
npm ci
npm run gate:stage0
npm run test:stage1-regressions
npm run verify
npm run benchmark:assert
npm run crossval
npm run smoke:package
npm run smoke:browser
npm run gate:stage1
git status --short
```

Expected:

- every command exits `0`;
- Git status is clean;
- all five stop-ship audit findings have red/green evidence;
- no successful result has `contactConverged: false`;
- no committed reference fixture changed without an approved record;
- release remains labeled a safety prerelease.
