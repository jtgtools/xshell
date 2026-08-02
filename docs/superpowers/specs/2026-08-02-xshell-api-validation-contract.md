# XShell Public API and Runtime Validation Contract

**Status:** Approved 2026-08-02
**Date:** 2026-08-02
**Applies to:** `analyze`, `analyzeInline`, worker entry points, `validateMesh`, `generateRectMesh`, and `importMesh`

## 1. Objective

This specification defines the exact trust boundary for public JavaScript/TypeScript input. TypeScript types do not provide runtime safety. Every public value shall be treated as untrusted until the validation layer has accepted and normalized it.

The validator shall be zero-runtime-dependency, browser-compatible, deterministic, and exhaustive. It shall not perform numerical assembly or mutate input.

## 2. Validation pipeline

The required order is:

1. Confirm the top-level value is a plain record.
2. Reject unknown top-level keys.
3. Validate required top-level fields and collection cardinality.
4. Validate primitive values and union discriminators without dereferencing unchecked nested values.
5. Validate local object rules.
6. Build ID indexes.
7. Validate referential integrity and duplicate/conflict rules.
8. Validate geometry/topology and material stability.
9. Validate cross-object rules and option combinations.
10. Normalize defaults and create immutable internal data.
11. Run resource preflight.
12. Permit model preparation and numerical work.

If a step fails, later steps shall not execute.

## 3. Error format

A validation failure shall throw `ValidationError` with:

```ts
{
  code: 'E_VALIDATION',
  message: string,
  context: {
    path: string,
    rule: string,
    expected?: string,
    actualType?: string,
    actualSummary?: string
  }
}
```

Examples of paths:

```text
request
model.nodes[4].x
model.elements[2].material.nu
model.boundaryConditions[8].dof
loadCases[1].loads[3].elementIds[5]
options.pcgTolerance
```

Paths shall be stable across inline and worker execution. Messages may be improved without changing error code/path/rule semantics in a patch release.

## 4. Primitive validators

The implementation shall provide named reusable primitive functions. Their behavior is normative.

### 4.1 Plain record

Accept only non-null objects that are not arrays, typed arrays, dates, maps, sets, functions, or class instances with unexpected prototypes. Public data is intended to be structured-cloneable records.

### 4.2 Finite number

Use `typeof value === 'number' && Number.isFinite(value)`. Numeric strings, booleans, `null`, `NaN`, and infinities are rejected. No coercion.

### 4.3 Safe integer

Use `Number.isSafeInteger(value)`. When nonnegative is required, also require `value >= 0`.

### 4.4 DOF

Require safe integer and `0 <= value <= 5`.

### 4.5 Fixed vector

A `Vec3` shall be an ordinary array of length 3 containing finite numbers. Extra entries are rejected. Typed arrays are not accepted as request vectors unless a future schema explicitly allows them.

### 4.6 Key validation

Each record validator shall have an allowed-key set and required-key set. Unknown keys are rejected. Optional keys may be absent or `undefined`; explicit `null` is rejected unless the schema states otherwise.

### 4.7 String identifiers

Load-case, combination, envelope, and optional load IDs shall be nonempty strings after no trimming/coercion. Leading/trailing whitespace is permitted only if the exact ID is intentionally used; however, IDs that differ solely by surrounding whitespace shall generate a warning because they are error-prone. Duplicate exact IDs are rejected.

## 5. Top-level AnalysisRequest

Allowed keys:

```text
model
loadCases
combinations
envelopes
options
```

Rules:

- `model` is required and must be a record.
- `loadCases` is required and must be a nonempty array.
- `combinations`, when present, must be an array.
- `envelopes`, when present, must be an array.
- `options`, when present, must be a record.
- no unknown key is accepted.

The request shall contain at least one result source after load cases and combinations are considered.

## 6. Model validation

Allowed model keys:

```text
nodes
elements
boundaryConditions
constraints
```

### 6.1 Nodes

Each node has exactly:

```text
id, x, y, z
```

Rules:

- `id` is a nonnegative safe integer.
- IDs are unique.
- IDs are exactly dense `0..nodes.length-1`.
- `x`, `y`, and `z` are finite.
- the array is nonempty.
- coordinate coincidence and free-node checks occur after primitive validation.

A node ID mismatch shall not be silently renumbered.

### 6.2 Elements

Common allowed keys:

```text
id, type, nodeIds, material, thickness, materialAngle, modifiers, foundation
```

Rules:

- `id` is a unique nonnegative safe integer; it need not be dense.
- `type` is exactly `MITC4` or `DKT`.
- `nodeIds` contains exactly four IDs for MITC4 or three for DKT.
- connectivity IDs are distinct within the element and reference existing nodes.
- `thickness` is finite and `> 0`.
- `materialAngle`, when present, is finite.
- `material`, `modifiers`, and `foundation` are validated before any property is read.
- element geometry/topology checks run after all elements have passed local schema validation.

### 6.3 Isotropic material

Allowed keys:

```text
E, nu, rho, alpha
```

Rules:

- no `type` key is present;
- `E` finite and `> 0`;
- `nu` finite and `-1 < nu < 0.5`;
- `rho`, when present, finite and `>= 0`;
- `alpha`, when present, finite.

### 6.4 Orthotropic material

Allowed keys:

```text
type, E1, E2, nu12, G12, G13, G23, rho, alpha1, alpha2
```

Rules:

- `type` exactly `orthotropic`;
- `E1`, `E2`, and `G12` finite and `> 0`;
- optional `G13`, `G23` finite and `> 0`;
- `nu12` finite;
- derive `nu21 = nu12 * E2 / E1` and require `1 - nu12*nu21 > 0`;
- `rho`, when present, finite and `>= 0`;
- `alpha1`, `alpha2`, when present, finite;
- thermal loads require both `alpha1` and `alpha2`.

Supplying `nu21` is an unknown-key validation failure.

### 6.5 Modifiers

Allowed keys:

```text
membrane, bending, shear
```

Each supplied value shall be finite and `>= 0`. Missing values normalize to 1. At least one stiffness path required by the element must remain positive or a mechanism warning shall be attached; this warning does not replace solver singularity detection.

### 6.6 Foundation

Allowed keys:

```text
kNormal, behavior
```

Rules:

- record is non-null;
- `kNormal` finite and `> 0`;
- `behavior`, when present, exactly `bilateral` or `compressionOnly`;
- missing behavior normalizes to `bilateral`.

## 7. Boundary conditions

Boundary conditions are discriminated without unsafe property access.

### 7.1 Prescribed boundary condition

Detected by absence of `type` and presence of required keys:

```text
nodeId, dof, value
```

No other keys are allowed.

Rules:

- node exists;
- DOF is valid;
- value finite.

### 7.2 Nodal spring

Allowed keys:

```text
type, nodeId, dof, stiffness, behavior
```

Rules:

- `type` exactly `spring`;
- node exists;
- DOF valid;
- stiffness finite and `> 0`;
- behavior exactly `bilateral`, `compressionOnly`, or `tensionOnly`; default bilateral.

### 7.3 Line spring

Allowed keys:

```text
type, nodeIds, k, kRotAxis, behavior
```

Rules:

- `type` exactly `lineSpring`;
- at least two node IDs;
- IDs valid and consecutive duplicates prohibited;
- each consecutive pair is mesh-adjacent according to the established rule;
- `k` is an array of exactly three finite values, each `>= 0`, with at least one positive;
- `kRotAxis`, when present, finite and `>= 0`;
- behavior exactly `bilateral` or `compressionOnly`; default bilateral;
- compression-only with positive `kRotAxis` is rejected because rotational activation is unsupported.

### 7.4 Boundary conflicts

The validator shall create a map keyed by physical node/DOF. It shall reject:

- duplicate prescribed conditions with different values;
- multiple springs that create ambiguous duplicate public support identities unless additive duplicates are explicitly normalized and documented;
- a prescribed condition and spring on an MPC slave where prohibited;
- boundary conditions on invalid or removed constraint DOFs;
- settlement targets not already prescribed.

Identical repeated prescribed conditions should be rejected as duplicate input rather than silently deduplicated, because duplicates usually indicate caller error.

## 8. Constraints

### 8.1 Rigid link

Allowed keys:

```text
type, masterNodeId, slaveNodeIds
```

Rules:

- type exactly `rigidLink`;
- master exists;
- nonempty slave list;
- slave IDs exist, are unique, and exclude master;
- no slave is owned by another conflicting constraint;
- offset coordinates are finite by node validation.

### 8.2 Linear constraint

Allowed keys:

```text
type, slave, masters, rhs
```

Nested slave keys:

```text
nodeId, dof
```

Nested master keys:

```text
nodeId, dof, coefficient
```

Rules:

- type exactly `linear`;
- slave valid;
- masters nonempty;
- each coefficient finite and nonzero;
- duplicate master node/DOF terms are rejected or explicitly combined during normalization; the selected behavior shall be one deterministic rule. This design selects **combine exact duplicate master terms, then reject if the combined coefficient is zero**;
- `rhs`, when present, finite; default 0;
- cycles and duplicate slaves rejected after graph construction.

### 8.3 Skew support

Allowed keys:

```text
type, nodeId, frame, constrainedDofs, values
```

Rules:

- type exactly `skewSupport`;
- node valid;
- frame exactly 3x3 finite numbers;
- rows form a right-handed orthonormal basis within a documented tolerance;
- constrained DOFs nonempty, unique, and valid;
- optional values length equals constrainedDofs length and all values finite; default all zero.

## 9. Loads

Every load object allows optional `id` plus its variant keys. Unknown keys are rejected.

### 9.1 Nodal load

Keys:

```text
id, type, nodeId, force, moment
```

Rules:

- type `nodal`;
- node exists;
- at least one of force or moment present;
- each supplied vector valid and finite.

### 9.2 Pressure

Keys:

```text
id, type, elementIds, value
```

Rules:

- type `pressure`;
- nonempty unique element list;
- every ID exists;
- value finite.

### 9.3 Surface traction

Keys:

```text
id, type, elementIds, traction
```

Rules analogous to pressure; traction is valid Vec3.

### 9.4 Line load

Keys:

```text
id, type, nodeIds, forcePerLength, momentPerLength
```

Rules:

- type `line`;
- at least two valid nodes;
- consecutive node pairs mesh-adjacent;
- forcePerLength valid Vec3;
- momentPerLength optional valid Vec3.

### 9.5 Body acceleration

Keys:

```text
id, type, acceleration, elementIds
```

Rules:

- type `bodyAcceleration`;
- acceleration valid Vec3;
- optional element IDs unique and valid;
- every selected element has required finite nonnegative density;
- zero density is permitted and contributes zero; missing density is rejected for selected elements.

### 9.6 Temperature

Keys:

```text
id, type, elementIds, deltaTTop, deltaTBottom
```

Rules:

- type `temperature`;
- nonempty unique valid element IDs;
- deltaTTop finite;
- deltaTBottom optional finite, default deltaTTop;
- isotropic selected elements require finite `alpha`;
- orthotropic selected elements require finite `alpha1` and `alpha2`.

## 10. Load cases, combinations, and envelopes

### 10.1 Load case

Allowed keys:

```text
id, name, loads, settlements
```

Rules:

- unique nonempty ID;
- optional name string;
- loads array may be empty only when settlements are nonempty;
- optional settlements array validates node, DOF, finite value;
- settlement target must correspond to a prescribed model DOF;
- duplicate settlement target in one case rejected.

### 10.2 Combination

Allowed keys:

```text
id, name, factors
```

Rules:

- unique ID not colliding with a load-case ID;
- factors plain record with at least one entry;
- keys reference load-case IDs only;
- factors finite and nonzero; zero factors shall be omitted by the caller;
- combinations cannot reference other combinations.

### 10.3 Envelope

Allowed keys:

```text
id, sourceIds, modes, fields, unsupportedQuantityPolicy
```

Professional-v1 schema adds explicit `fields` and policy. Rules:

- unique envelope ID not colliding where prohibited;
- sourceIds nonempty, unique, and reference existing case/combination IDs;
- modes nonempty, unique, each `min`, `max`, or `absMax`;
- fields nonempty and selected from documented result quantities;
- default unsupported policy is `error`;
- optional policy `availableSourcesOnly` is allowed only when explicitly requested and metadata records omitted sources per field.

Legacy envelope requests without `fields` may normalize to the legacy complete set during a migration period only if all quantities are available; otherwise validation fails with migration guidance.

## 11. Analysis options

Allowed keys include existing options plus professional resource controls. Unknown options are rejected.

| Option | Rule |
|---|---|
| `solver` | `auto`, `direct`, or `iterative` |
| `directThresholdDof` | positive safe integer |
| `directMemoryBudgetMB` | finite `> 0`; automatic preference budget |
| `maxMemoryMB` | finite `> 0`; hard caller limit |
| `maxWallTimeMs` | positive safe integer |
| `pcgTolerance` | finite, `0 < value <= 1e-2` |
| `pcgAbsoluteTolerance` | finite, `> 0` |
| `pcgMaxIter` | positive safe integer |
| `drillingPenalty` | finite, `0 <= value <= 1` |
| `contactMaxIter` | positive safe integer |
| `contactTolerance` | finite, `0 <= value <= 1e-2` |
| `worker` | `auto` or `off` |
| `resultDetail` | `displacements`, `elements`, or `full` |
| `diagnoseSingularity` | boolean |
| `singularityDiagnosticDofLimit` | nonnegative safe integer |
| `report` | strict record with documented boolean fields |

An option value of zero is not accepted when it disables a required termination limit, except where zero is explicitly meaningful such as drilling penalty or contact tolerance.

## 12. Public helpers

### 12.1 generateRectMesh

The helper shall validate before creating arrays:

- dimensions finite and strictly positive;
- subdivisions positive safe integers;
- origin and orientation data finite;
- material valid;
- thickness finite and positive;
- element type exactly MITC4 or DKT;
- generated node/element count within safe integer and configured resource limits.

It shall never convert an unknown type into DKT, accept fractional counts, or create a zero-cell mesh.

### 12.2 importMesh

`importMesh` shall validate the same node/element rules as `analyze`, then return copied validated data. It shall not trust TypeScript declarations or mutate input.

### 12.3 validateMesh

`validateMesh` may retain a non-throwing `ValidationResult` API, but it shall safely handle arbitrary unknown input through a new overload or internal boundary. It shall never throw native exceptions for malformed nested values. `analyze` shall use the authoritative throwing request validator, not depend solely on `validateMesh` warnings/errors.

## 13. Normalization rules

The normalizer shall:

- resolve omitted arrays to empty arrays;
- resolve documented default behaviors/options exactly once;
- copy records and vectors;
- create node and element indexes;
- convert element connectivity to dense internal indices;
- preserve exact external element IDs separately;
- combine duplicate linear-constraint master terms as specified;
- assign deterministic internal support/load identities when public IDs are absent;
- freeze or otherwise treat the normalized result as immutable;
- store warnings generated by valid but risky modeling choices.

The normalizer shall not:

- clamp values;
- renumber public node IDs;
- rewind elements;
- remove unknown keys silently;
- turn invalid empty loads/supports into no-ops;
- substitute missing required material properties.

## 14. Final result integrity gate

Before returning success, recursively inspect all numeric outputs that are declared available. The gate shall verify:

- finite displacements;
- finite support forces and reactions;
- finite Gauss-point and nodal result fields;
- finite envelope values;
- governing source indices in range;
- exact result/source IDs;
- valid element IDs and offsets;
- solver converged;
- contact converged when applicable;
- equilibrium hard limit passed;
- result metadata is internally consistent.

The scan shall be implemented iteratively over known schema fields, not by generic JSON serialization, because typed arrays and performance matter.

A failure after validated input is `InternalError` or `SolverError` according to origin. It shall not return a partial normal result.

## 15. Inline/worker parity matrix

The following requests shall be tested in both modes:

- valid minimal MITC4 model;
- valid minimal DKT model;
- invalid node coordinate;
- null material;
- invalid DOF;
- malformed line spring;
- unknown behavior;
- singular model;
- contact nonconvergence;
- cancellation;
- resource limit;
- large exact element ID;
- unsupported DKT shear envelope.

For failures, assert same error code, class family after deserialization, context path/reason, and absence of native error leakage.

## 16. Validation performance contract

Validation and normalization shall be O(total records plus references). Prohibited patterns include:

- `nodes.find` inside element loops;
- `elements.find` inside every load reference;
- repeated full-array duplicate searches;
- generic deep clone through JSON;
- regular-expression source checks as runtime validation.

Performance tests shall compare 1x, 2x, and 4x model sizes and reject clear quadratic scaling beyond measurement noise.

## 17. Required test generation strategy

The test suite shall create a schema field inventory. For every numeric field, automatically test:

```text
NaN
+Infinity
-Infinity
numeric string
null
undefined when required
fraction where integer required
negative where nonnegative required
zero where strictly positive required
```

For every discriminator and enum, test:

```text
unknown string
wrong case
empty string
null
number
```

For every record, test unknown keys with common typo patterns. For every ID reference, test missing, duplicate, unsafe, and boundary values.

The inventory shall fail if a new public field is added without corresponding validation test coverage.

## 18. Prohibited error-handling shortcuts

- broad catch that converts all caller errors to `InternalError`;
- optional chaining that silently turns malformed required data into `undefined` defaults;
- `value || default` for numeric options, because zero and NaN require distinct handling;
- bitwise integer coercion;
- `parseInt`, unary `+`, or string coercion;
- accepting null as omitted;
- relying on TypeScript union narrowing without runtime discriminator checks;
- using warnings instead of errors for invalid values.
