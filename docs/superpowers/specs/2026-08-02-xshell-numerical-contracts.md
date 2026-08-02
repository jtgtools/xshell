# XShell Numerical Contracts Specification

**Status:** Approved 2026-08-02
**Date:** 2026-08-02
**Related requirements:** `NUM-*`, `SOL-*`, `CNT-*`, `RES-*`, `VNV-*`

## 1. Purpose

This specification defines the mathematical and numerical behavior that implementation code must preserve. It is intentionally more precise than API documentation. A less capable implementation agent shall be able to use this document to determine what must be computed, what may be omitted, what constitutes convergence, and what tests prove the behavior.

The governing rule is: **no numerical routine may infer that a non-finite or malformed state is valid because a comparison with `NaN` returned false.** Every numerical boundary must assert finite values explicitly.

## 2. Global conventions

### 2.1 Units

All public quantities use SI units:

- length: m;
- force: N;
- moment: N·m;
- pressure/stress: Pa;
- line load: N/m;
- plate/shell moment resultant: N·m/m;
- membrane and transverse-shear resultant: N/m;
- density: kg/m³;
- acceleration: m/s²;
- rotation: rad;
- thermal expansion: 1/K;
- temperature change: K or °C difference.

No automatic unit conversion is performed.

### 2.2 Degrees of freedom

Each node has exactly six DOFs in this order:

```text
0 ux
1 uy
2 uz
3 rx
4 ry
5 rz
```

All rotations are right-hand-rule vector components. The physical global DOF index is:

```text
globalDof = 6 * nodeIndex + dof
```

This arithmetic is permitted only after `nodeIndex` and `dof` have been validated.

### 2.3 Kinematic signs

The existing conventions remain authoritative:

```text
u = +z * ry
v = -z * rx

MITC4 curvature:
kappa_x  = +d(ry)/dx
kappa_y  = -d(rx)/dy
kappa_xy =  d(ry)/dy - d(rx)/dx

MITC4 transverse shear:
gamma_xz = d(uz)/dx + ry
gamma_yz = d(uz)/dy - rx
```

For DKT, the Batoz mapping remains the identity:

```text
theta_x == rx == +dw/dy
theta_y == ry == -dw/dx
```

### 2.4 Stress/resultant signs

`Mx > 0` means tension on the positive local `z` face in the local `x` direction. Pressure is positive in the element’s positive local normal direction and is assembled as a global vector.

### 2.5 Finite arithmetic

A routine shall throw a typed error if any required input, intermediate constitutive coefficient, Jacobian determinant, matrix contribution, load contribution, solution value, or recovered quantity is non-finite. The implementation shall not rely on later solver failure to reject an invalid material or geometry.

## 3. Material admissibility

### 3.1 Isotropic plane-stress material

Required conditions:

```text
E is finite and E > 0
nu is finite and -1 < nu < 0.5
rho, when present, is finite and rho >= 0
alpha, when present, is finite
```

The constitutive denominator shall be finite and positive. A material that fails these conditions is a caller validation failure, not a solver singularity.

### 3.2 Orthotropic material

Required conditions:

```text
E1 > 0
E2 > 0
G12 > 0
G13 > 0 when supplied
G23 > 0 when supplied
all values finite
nu21 = nu12 * E2 / E1
1 - nu12 * nu21 > 0
rho >= 0 when supplied
alpha1 and alpha2 finite when supplied
```

`nu21` shall never be accepted as public input. Material matrix construction shall remain symmetric. For any finite nonzero in-plane strain vector `e`, the strain energy `0.5 * e^T D e` shall be positive within floating-point tolerance.

### 3.3 Stiffness modifiers

`membrane`, `bending`, and `shear` shall be finite and nonnegative. A missing value means 1. Zero is allowed as an explicit modeling choice, but validation shall warn that it may create a mechanism. Negative values are prohibited.

Assembly and recovery shall use identical modifiers. A modifier shall not affect a physical quantity in assembly while being omitted from its recovery path.

## 4. Geometry and topology contracts

### 4.1 Node coordinates

Every coordinate shall be finite. Coincident-node and element-quality checks shall use the existing relative geometric tolerance unless a later approved specification changes it.

### 4.2 Connectivity

- MITC4 has exactly four distinct valid node IDs.
- DKT has exactly three distinct valid node IDs.
- IDs reference existing dense nodes.
- Duplicate elements with the same connectivity, irrespective of cyclic start or reversal where appropriate, are rejected.
- Adjacent manifold elements must traverse a shared edge in opposite directions.
- Input shall not be auto-rewound because winding changes pressure and local-axis meaning.

### 4.3 Element geometry

MITC4 must be a non-self-intersecting convex or otherwise explicitly supported quadrilateral with positive valid Jacobian at every required evaluation point. DKT must have nonzero area. The exact quality limits shall be documented and applied consistently in validation, stiffness, load, and recovery calculations.

Any non-finite or nonpositive determinant at a required integration point is a typed validation or numerical-geometry error. It shall not pass through to matrix assembly.

## 5. MITC4 formulation contract

### 5.1 Retained formulation scope

The existing MITC4 membrane, bending, transverse-shear, local-basis, constitutive, load, and recovery paths remain unless directly changed by this contract. The critical required change is the drilling stabilization.

### 5.2 Objective compatible-spin drilling stabilization

The old independent diagonal term on each nodal `rz` is prohibited.

At any membrane integration point, define the continuum in-plane spin:

```text
omega_z = 0.5 * (dv/dx - du/dy)
```

Interpolate the drilling rotation:

```text
theta_z = sum_i Ni * rz_i
```

Define the drilling residual:

```text
gamma_d = theta_z - omega_z
```

For each node `i`, the drilling strain-displacement row in local DOF order `[ux, uy, uz, rx, ry, rz]` is:

```text
Bd_i = [
  +0.5 * dNi/dy,
  -0.5 * dNi/dx,
  0,
  0,
  0,
  Ni
]
```

The stabilization energy is:

```text
U_d = 0.5 * integral(alpha_d * G_ref * t * gamma_d^2 dA)
```

and the stiffness contribution is:

```text
K_d = integral(alpha_d * G_ref * t * Bd^T * Bd dA)
```

where:

- `alpha_d` is the dimensionless public drilling parameter;
- `G_ref` is isotropic `E/[2(1+nu)]` or orthotropic `G12`;
- `t` is thickness;
- integration uses a documented quadrature and valid local Jacobian.

This form is objective because a rigid in-plane rotation satisfies `theta_z = omega_z` and produces zero drilling strain.

### 5.3 Required MITC4 invariants

For a valid element and finite material:

- the stiffness matrix is finite and symmetric within tolerance;
- each of six rigid-body modes produces normalized residual below the defined limit;
- rigid in-plane rotation produces no artificial drilling energy;
- constant membrane strain is reproduced on a patch;
- uniform transverse rigid translation produces no strain energy;
- proper global rotation of the entire model rotates vector/tensor results consistently without changing scalar energy;
- element renumbering does not change physical results.

### 5.4 Drilling parameter selection

The default shall be selected from a parameter study containing at least:

```text
alpha_d = 0, 1e-4, 1e-3, 5e-3, 1e-2, 2e-2, 5e-2, 1e-1
```

The study shall report:

- rigid-body normalized energy;
- constant-strain patch error;
- Cook membrane convergence;
- folded-shell stability;
- condition indicators;
- direct/iterative solver behavior;
- sensitivity to skew and distortion.

The smallest value that prevents unacceptable drilling mechanisms while meeting all accuracy and conditioning gates should be selected. A value shall not be selected merely because it preserves previous outputs.

### 5.5 Cook membrane contract

The benchmark reference is `23.96` under the existing geometry/material/load convention. Both MITC4 and DKT membrane components shall be evaluated through refinement at minimum:

```text
4x4, 8x8, 16x16, 32x32 cells
```

Professional-v1 acceptance:

- finest-mesh average loaded-edge `uy` within 5% of 23.96;
- error at 32x32 less than error at 16x16;
- no non-finite, singular, or conditioning failure;
- report all mesh values; do not reduce the study to a single boolean.

If the existing membrane interpolation cannot meet this condition after objective drilling correction, professional v1.0 must either implement an approved enhanced membrane formulation or remove distorted-membrane accuracy from the supported claim. It may not retain a 50% tolerance and call the capability passed.

## 6. DKT formulation and recovery contract

### 6.1 Bending formulation

The literal Batoz interpolation, integration points, DOF identity mapping, and sign conventions remain governed by the existing project conventions. The formulation shall continue to pass all six rigid-body modes and established thin-plate convergence benchmarks.

### 6.2 Membrane contribution

The Allman membrane contribution shall obey the same objectivity, material transformation, and exact identifier rules as other membrane behavior. Any drilling stabilization used by the DKT membrane path shall be tested independently; it shall not be assumed correct because the DKT bending path passes.

### 6.3 Transverse shear availability

Native DKT `Qx` and `Qy` are unsupported in professional v1.0. Therefore:

- DKT Gauss-point result objects shall not contain numeric `Qx` or `Qy` fields;
- result metadata shall state `transverseShear: unsupported` for DKT;
- DKT-only shear envelope requests shall fail validation;
- mixed-element shear envelopes require an explicit `availableSourcesOnly` policy, otherwise they fail validation;
- the default policy is failure, not partial silent omission.

The cross-validation harness may calculate an equilibrium diagnostic from independent recovered moment gradients. That diagnostic shall be named differently and shall not enter native engine envelopes.

### 6.4 Nodal stress recovery

The current Gauss-to-node averaging shall be described as visualization-grade smoothing. It shall not be called a design stress, converged nodal stress, or peak stress. Metadata shall identify the recovery method.

A future superconvergent patch recovery or interface-aware method requires its own requirements and verification. Discontinuous materials, thicknesses, and local axes shall never be averaged across an interface without an explicit interface policy.

## 7. Load and support mechanics

### 7.1 Loads

Every load routine shall preserve global/local conventions and produce finite equivalent nodal loads. For each load type, an independent resultant test shall compare the assembled nodal force and moment against the analytical applied resultant.

### 7.2 Prescribed conditions

Prescribed displacement elimination shall preserve the exact public node and DOF identity. Settlements may modify only an already prescribed DOF. Duplicate prescribed values for the same physical DOF shall either be identical within a documented tolerance or fail validation.

### 7.3 Nodal springs

For a bilateral spring:

```text
support force q = -k*d
```

The spring force shall be reported separately from prescribed reactions.

For compression-only:

```text
q = max(0, -k*d)
```

For tension-only:

```text
q = min(0, -k*d)
```

### 7.4 Line springs

The bilateral line spring remains a consistent two-node segment formulation. Results shall report segment-consistent forces and avoid double counting when producing nodal summaries.

Compression-only line springs remain a node-level activation approximation. This limitation shall be visible in metadata and documentation. The activation algorithm shall preserve each active node’s own diagonal contribution and include coupling only when the segment endpoint policy is satisfied, consistent with the approved implementation contract.

### 7.5 Winkler foundations

The bilateral foundation stiffness remains:

```text
kNormal * integral(N^T N dA)
```

acting along local `e3`. Uniform pressure on a uniform fully supported foundation shall reproduce `w = p/kNormal` within numerical tolerance when boundary conditions permit the uniform mode.

Compression-only foundations activate per Gauss point. Point ordering in contact evaluation must exactly match point ordering in foundation assembly.

## 8. Contact algorithm contract

### 8.1 State representation

The active state shall contain explicit masks for:

- unilateral nodal springs;
- unilateral line-spring node/direction entries;
- compression-only foundation integration points.

Masks shall have deterministic ordering and stable mapping to public support/element identities.

### 8.2 Iteration algorithm

For each result ID:

1. Build the initial active set using the documented initialization rule.
2. Assemble/factor/solve the system represented by that active set.
3. Compute support displacements and forces.
4. Compute the implied next set with hysteresis.
5. Compute final-state violation measures without hysteresis.
6. If the next set equals the solved set and violations pass, return converged.
7. If the set changed, record history and solve the new set.
8. Detect repeated sets, stagnation, configured iteration limit, cancellation, resource limit, and released-support mechanisms.
9. On any nonconverged termination, throw; do not return a `CaseResult`.

The iteration count shall count completed solves, not merely update attempts.

### 8.3 Violation measures

For compression-only support target `q* = max(0, -k*d)`, define a normalized constitutive violation:

```text
r = abs(q - q*) / max(qScale, abs(q), abs(k*d), 1)
```

For tension-only, use `q* = min(0, -k*d)`. `qScale` shall be derived from model support/load magnitudes and documented. Foundation pressure uses the analogous pressure scale.

Convergence requires the maximum violation at or below:

```text
max(10 * contactTolerance, 1e-10)
```

unless a stricter case-specific requirement applies. This formula shall be verified for unit consistency because force and pressure supports use separate scales.

### 8.4 Cycles and stagnation

The driver shall hash or otherwise compare active masks. Reappearance of a prior set without improvement in violation is a cycle. Unchanged set with violation above tolerance is stagnation. Both terminate with `ContactConvergenceError` unless an approved deterministic cycle-resolution strategy is implemented and separately verified.

### 8.5 Failure context

`ContactConvergenceError` context shall contain:

- result ID;
- completed solve count;
- termination reason;
- active counts by support family for each retained history step;
- maximum force and pressure violation;
- final set hash or compact identity;
- solver used;
- whether a singularity/mechanism occurred.

It shall not attach a normal `CaseResult`.

## 9. Constraint contract

MPC/rigid-link/skew transformations shall preserve:

```text
d = T*dHat + g
Khat = T^T*K*T
Fhat = T^T*(F - K*g)
```

Constraint graph validation shall reject cycles, duplicate slaves, invalid DOFs, non-finite coefficients, empty master sets where invalid, and conflicting prescribed/spring conditions. Generalized reactions shall be reconstructable and included in physical equilibrium.

## 10. Solver contracts

### 10.1 Matrix properties

The assembled stable linear elastic system after valid constraint and boundary processing is expected to be real symmetric. A stable system intended for PCG must be positive definite. Failure to meet this property is a singularity/indefiniteness condition, not an invitation to continue PCG with an arbitrary preconditioner.

### 10.2 Direct solver

The sparse LDLT solver shall:

- preserve symmetry;
- detect non-finite and unacceptable pivots;
- map failing algebraic DOFs back to physical DOFs;
- expose symbolic fill counts;
- support reusable solves and numeric refactorization where valid;
- never silently switch after a user hard resource limit is exceeded.

Direct-solver success requires a finite solution and normalized residual within `1e-10` unless a documented scaling study justifies a different threshold for a model class.

### 10.3 Incomplete Cholesky

The professional iterative path shall implement incomplete Cholesky, initially zero fill. Requirements:

- input CSR is symmetric in pattern and values within tolerance;
- computed pivots are finite and strictly positive after any documented diagonal shift;
- the shift strategy is bounded and recorded;
- the preconditioner application is symmetric positive definite;
- failure to construct IC falls back to positive Jacobi or throws according to option policy.

The existing generic ILU(0) shall not be used by PCG.

### 10.4 Jacobi fallback

The Jacobi preconditioner uses positive diagonal scaling. A nonpositive or non-finite diagonal entry fails SPD classification and shall not be converted to an arbitrary absolute value.

### 10.5 PCG termination

Let `r0` be the initial residual and `rk` the current residual. Convergence requires:

```text
||rk|| <= max(absTolerance, relTolerance * ||r0||)
```

where `absTolerance` is scale-aware and documented. PCG shall also detect:

- `p^T A p <= 0` within a scaled tolerance;
- non-finite alpha, beta, residual, direction, or solution;
- insufficient residual reduction over a configured stagnation window;
- repeated residual growth above the divergence criterion;
- iteration limit;
- cancellation or resource deadline.

A termination reason other than convergence is a typed failure.

### 10.6 Solver agreement

Representative SPD cases shall be solved with both direct and iterative methods. Acceptance:

- displacement relative norm difference <= `1e-8`;
- prescribed reaction relative norm difference <= `1e-7`;
- support-force relative norm difference <= `1e-7`;
- equilibrium residual meets each solver’s own hard limit;
- contact cases are excluded unless both solvers converge to the same active set.

## 11. Resource and cancellation contracts

### 11.1 Memory estimate

The estimator shall report component bytes for:

- source/normalized model;
- CSR matrix;
- constraint transforms;
- scatter maps;
- ordering and graph;
- direct factor or iterative preconditioner;
- RHS/solution workspace;
- contact state;
- recovery/envelope workspace;
- calibrated runtime overhead.

Estimated peak shall be:

```text
sum(component estimates active in the same phase) * safetyFactor
```

The safety factor shall be calibrated from isolated runs and shall not be below 1.25 without evidence.

### 11.2 Time limits

A caller wall-time limit shall be enforced through periodic deadline checks. Worker mode may terminate the worker at the deadline. Inline mode is cooperative and shall state which phases are interruptible.

### 11.3 Cancellation intervals

At minimum:

- assembly/recovery/envelope loops: check every 1024 elements or fewer;
- PCG: check every 25 iterations or fewer;
- contact: check every solve and update;
- long graph/ordering loops: check at bounded node/edge intervals documented in code.

## 12. Result and equilibrium contracts

### 12.1 Force families

The result shall preserve separate force families:

- prescribed reactions;
- nodal spring forces;
- line-spring segment forces;
- foundation Gauss-point/resultant forces;
- contact active/inactive and force summaries;
- constraint generalized reactions and physical reconstruction.

No family may be omitted from total equilibrium because it is not a prescribed boundary condition.

### 12.2 Global resultant calculation

For each nodal force `F` at global position `r`, its moment about the origin is:

```text
M = r x F + applied nodal moment
```

Distributed and element loads may be reconciled either from original analytical resultants or assembled equivalent nodal loads, but the selected convention shall be consistent and independently tested.

Global residuals are:

```text
R_F = appliedForce + supportForce
R_M = appliedMoment + supportMoment
```

with sign convention documented. Normalized residual uses the greater of applied/support magnitude and an absolute scale floor.

### 12.3 Equilibrium thresholds

Hard acceptance:

- direct: normalized force and moment residual <= `1e-8`;
- iterative: <= `max(1e-7, 10*pcgTolerance)`;
- analytical cases may impose stricter limits.

A result above the hard threshold shall not be successful. A lower warning threshold may be used, but warning and failure levels shall be distinct.

### 12.4 Identifier preservation

Element IDs shall be safe integers and remain exact. Envelope `elementIds` shall use `Float64Array`. Equality checks shall compare exact numeric identity, not 32-bit-coerced values.

## 13. Numerical verification tolerances

Unless a benchmark provides a stricter justified tolerance:

| Contract | Metric | Limit |
|---|---|---:|
| Element rigid-body energy | `abs(u^T K u)/(maxAbsDiag(K)*||u||^2)` | `1e-12` |
| Assembled rigid-body energy | same normalized form | `1e-10` |
| Rigid-body residual | `||K u||/(||K||scale*||u||)` | `1e-10` |
| Constant-strain patch | relative strain/resultant error | `1e-9` |
| Matrix symmetry | `||K-K^T||/max(||K||,1)` | `1e-12` element, `1e-11` assembled |
| Direct residual | normalized | `1e-10` |
| Iterative equilibrium | normalized | `max(1e-7,10*pcgTolerance)` |
| Direct/iterative displacement agreement | relative norm | `1e-8` |
| Direct/iterative support-force agreement | relative norm | `1e-7` |
| Cook finest mesh | relative reference error | `5%` |
| Cross-validation | case-specific | normally `2–5%`, justified per quantity |

Tolerance calculations shall include an absolute floor and shall not divide by a reference value near zero without a scale policy.

## 14. Prohibited implementation shortcuts

The following are explicitly prohibited:

- replacing invalid numbers with zero;
- clamping Poisson’s ratio or thickness into a valid range;
- applying `Math.abs` to a negative pivot to make PCG continue;
- retaining ILU(0) with PCG because current benchmarks happen to converge;
- setting DKT shear to zero or NaN;
- returning `contactConverged: false` with an ordinary `CaseResult`;
- excluding elastic supports from equilibrium;
- truncating public IDs through bitwise operators or `Int32Array`;
- loosening benchmark tolerances to retain a green count;
- using production formulation helpers inside a test described as independent;
- skipping final finite/equilibrium checks for performance without measured justification.

## 15. Numerical-change review checklist

Every numerical pull request shall answer:

1. Which mathematical contract changes?
2. Which requirement IDs authorize the change?
3. What test fails before the change?
4. What independent or analytical reference is used?
5. What invariance, patch, convergence, and equilibrium tests are affected?
6. Does the change alter public results or schema?
7. What performance and conditioning effects were measured?
8. What limitations remain?
9. Who independently reviewed the derivation?
10. Which release evidence artifacts were updated?
