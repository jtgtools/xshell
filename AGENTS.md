# xshell — FEA Flat-Shell Engine

## Project Overview

A pure TypeScript flat-shell finite element analysis engine for plates and shells — homogeneous elastic plates (glass, steel) and elastic analysis of RC slabs and mat foundations (analysis only, design-code-agnostic). Implements MITC4 (quad) and DKT+Allman (triangle) elements. Systems up to ~150k DOFs use an AMD-ordered sparse LDLᵀ direct solver (memory-gated, automatic PCG fallback); beyond that, PCG with ILU(0).

## Conventions

- **DOF order:** `[ux, uy, uz, rx, ry, rz]` per node, 6 DOFs/node
- **Rotations are right-hand-rule vector components** (spec v2.4). rx, ry, rz are the components of a rotation vector: positive ry tilts the +z normal toward +x; positive rx tilts +z toward −y. Kirchhoff limit: `ry = −∂w/∂x`, `rx = +∂w/∂y`.
- **Mindlin kinematics:** `u = +z·ry`, `v = −z·rx`, `ε_bending = z·κ`
- **MITC4 curvatures:** `κ_x = +∂ry/∂x`, `κ_y = −∂rx/∂y`, `κ_xy = ∂ry/∂y − ∂rx/∂x`
- **MITC4 shear:** `γ_xz = ∂uz/∂x + ry`, `γ_yz = ∂uz/∂y − rx`
- **DKT Batoz mapping is the identity:** Batoz 1980's `θ_x ≡ rx = +∂w/∂y`, `θ_y ≡ ry = −∂w/∂x` — the paper's DOFs are natively right-hand-rule. No permutation, no sign flips (spec v2.6; earlier spec versions wrongly claimed a permutation).
- **Stress sign:** M_x > 0 → tension on +z (top) face in x-direction
- **Pressure sign:** positive = in +e_3 direction (element normal); applied as a **global** force vector `p·e_3` per unit area
- **Element winding is patch-relative:** either whole-patch orientation is valid,
  but adjacent manifold elements must traverse each shared edge in opposite
  directions. `validateMesh` enforces this through `core/quality.ts`; never
  auto-rewind input because that changes pressure, stress-surface, and material-axis
  meaning. Non-manifold edges warn and stop orientation propagation.
- **Node numbering:** 0-based, row-major in `generateRectMesh`. Node ids must be **dense 0..N−1** (DOF index = 6·nodeId); `validateMesh` and `prepareModel` (core/model.ts) both enforce this, and prepareModel is the only sanctioned per-element node lookup — never `nodes.find` in a loop.
- **Coincidence tolerance is relative:** `max(1e-12, 1e-9·bboxDiag)`, checked via `core/spatialHash.ts` (O(N)). validateMesh also rejects duplicate element connectivity (any node order) and warns on free nodes.
- **Element functions take resolved coords:** `computeLocalBasis` and all element stiffness/recovery functions take `Vec3[]` node coordinates (nodeIds order), not the node array — resolve via `prepareModel().getElementCoords(el)` or `resolveElementCoords` in tests.
- **Elastic supports:** `BoundaryCondition` is a union — prescribed `{nodeId, dof, value}` (eliminated), spring `{type:'spring', nodeId, dof, stiffness}` (added to the K diagonal *before* elimination), or `{type:'lineSpring', nodeIds, k, kRotAxis?}` (distributed edge spring, consistent 2-node segments scattered into the existing sparsity pattern — chain nodes must be mesh-adjacent). Spring forces = −k·d, not listed in `reactions`.
- **MPCs / rigid links / skew supports:** `Constraint[]` lives at `AnalysisRequest.model.constraints`. `assembly/constraints.ts` builds `d=T·dHat+g`, recursively resolves linear chains (cycles and duplicate slaves throw), applies exact small-rotation rigid-link rows `u_s=u_m+theta_m×r`, and represents skew supports as right-handed nodal basis changes. The solve uses `TᵀKT` and `Tᵀ(F−Kg)`; loads on slaves transfer to generalized master reactions. A physical slave may not carry a prescribed BC or spring. Skew reaction values act along `ReactionForce.direction` in global coordinates.
- **Loads / cases / combinations:** the public entry point is object-based `analyze({model, loadCases, combinations?, envelopes?, options?}, runtime?)`; there is deliberately no positional legacy wrapper. Loads are global vector nodal force/moment, element-set normal pressure, global surface traction, mesh-edge line force/moment chains, body acceleration (optional element subset), and top/bottom temperature change. Load cases may add settlements only to DOFs already prescribed by the model. Linear analyses assemble/factor K once and solve all case/combination RHS vectors with the reusable factor/preconditioner. Compression-only models solve every case and combination independently because active sets cannot be superposed. Combination factors are supplied by callers; design-code tables never enter the engine. Envelopes are packed typed arrays for displacement/reaction and M/Q/N Gauss-point extrema, with governing source indices.
- **Temperature actions:** isotropic elements require `material.alpha`; orthotropic elements require `alpha1`/`alpha2`, rotated by `materialAngle` into `[ex,ey,gammaXY]`. `deltaTTop` acts at +z and `deltaTBottom` at −z (default equal = uniform). Equivalent nodal forces use the same membrane/plate stiffness paths, and `postprocess/thermal.ts` subtracts initial thermal N/M before nodal extrapolation. Stiffness modifiers therefore affect thermal forces and recovery consistently.
- **Typed errors:** every operational failure must derive from `XShellError` in `core/errors.ts`; bare `Error` construction in production code fails `npm run check:errors`. Stable codes are `E_VALIDATION`, `E_SOLVER`, `E_SINGULARITY`, `E_ABORTED`, `E_WORKER`, and `E_INTERNAL`. Worker protocols serialize and restore the class/code/context instead of sending message text only.
- **Singularity diagnostics:** sparse/skyline failures retain the unpermuted matrix DOF, then `api.ts` maps it through MPCs to a physical node/DOF. Up to 50k algebraic DOFs (configurable), failure-only shifted inverse iteration in `solver/nullspace.ts` reports dominant physical mode entries and rigid-body participation. Hint order is free node → DKT drilling → rigid body → generic. A direct `SingularityError` remains authoritative when optional mode enrichment fails; iterative failures are classified from the extracted mode when available. `options.report.conditioning` scans the pre-BC matrix diagonal only when requested.
- **Packaging:** `index.ts` is the only public import surface. `tsconfig.json` type-checks engine, tests, and benchmarks; `tsconfig.build.json` emits only package code. `npm run verify` is the canonical deterministic local verification gate; absolute wall-clock budgets run separately through `npm run benchmark:assert` so a hot test process cannot thermally bias them. `npm run smoke:package` checks the packed tarball in a fresh consumer; `npm run smoke:browser` proves Vite launches the emitted real worker and preserves typed remote errors.
- **Winkler foundation:** `Element.foundation.kNormal` [N/m³] → consistent `k·∫NᵀN dA` on **local** uz, added before the local→global transform (soil reacts along e_3). Sanity: uniform p on uniform k ⇒ w = p/k exactly (same identity holds for a uniform edge line load on a line spring: u = w/k at *every* node, not just the chain — uniform z-translation is a rigid mode).
- **Compression-/tension-only supports:** spring gets `behavior?: 'bilateral'|'compressionOnly'|'tensionOnly'`, foundation and lineSpring (translational `k` only) get `behavior?: 'bilateral'|'compressionOnly'`. Sign convention: force = −k·d (spring/lineSpring, per chain node per direction) or −kNormal·w_local (foundation); `compressionOnly` requires force ≥ 0 (support sits in the **−dof**/**−e₃** direction); `tensionOnly` (springs only) is the mirror image. Drives a fixed-point active-set loop in `api.ts` (`assembly/contact.ts`), zero overhead when no unilateral support exists. `lineSpring.compressionOnly` + a nonzero `kRotAxis` throws (rotational-support activation isn't implemented). See "Compression-Only Supports" below.
- **Stiffness modifiers:** `Element.modifiers.{membrane,bending,shear}` scale D_m (+drilling penalty), D_b, D_s — stiffness AND stress recovery must apply identical factors (design-code-agnostic cracked-RC hook).
- **Materials:** `Material = IsotropicMaterial | OrthotropicMaterial` — untagged `{E,nu}` is isotropic (back-compat); `{type:'orthotropic', E1,E2,nu12,G12,G13?,G23?}` is orthotropic. `nu21 = nu12*E2/E1` is **derived**, never accept it as input. `Element.materialAngle` [rad] = angle from local e1 to the material 1-axis, default 0. All D-matrix construction goes through `core/constitutive.ts` (`getMembraneD`/`getBendingD`/`getShearD`/`getInPlaneShearModulus`/`contractD3`) — never hardcode a 4-value (D11,D12,D22,D33) contraction, since a rotated orthotropic material has nonzero D13/D23. See "Orthotropic Materials" below.

## DKT Formulation (literal Batoz 1980)

`elements/dkt/batoz.ts` is a literal transcription of Batoz, Bathe & Ho (1980):

- Side coefficients per edge k (4↔2-3, 5↔3-1, 6↔1-2), from `xij, yij, l²=xij²+yij²`:
  `a=−xij/l²`, `b=0.75·xij·yij/l²`, `c=(0.25·xij²−0.5·yij²)/l²`, `d=−yij/l²`,
  `e=(0.25·yij²−0.5·xij²)/l²`
- `evalH(ξ,η)` returns the `H_x`, `H_y` 9-vectors (DOF order `[w, θx, θy]` per node,
  ξ=L2, η=L3) and their ξ/η derivatives via the quadratic shape functions.
- Curvatures: `κ = B·d` with rows `βx,x = (y31·Hx,ξ + y12·Hx,η)/2A`,
  `βy,y = (−x31·Hy,ξ − x12·Hy,η)/2A`, and the combined `βx,y + βy,x` row;
  `2A = x31·y12 − x12·y31`.
- Integration: 3 interior points `(1/6,1/6), (2/3,1/6), (1/6,2/3)`, weight 1/3.
- Stiffness (`stiffness.ts`) and recovery (`stress.ts`) share `batoz.ts`;
  `dofMap = [2,3,4, 8,9,10, 14,15,16]` (uz,rx,ry per node), all signs +1.
- Convergence signature: monotone from below on the SS-plate benchmark
  (0.960→0.990→0.998→0.999 of the Timoshenko reference with mesh refinement).

## File Structure

```
api.ts                    # analyze() request API, multi-case pipeline + worker dispatch
index.ts                  # deliberate public package surface
core/
├── types.ts              # All interfaces
├── errors.ts             # Stable public typed-error hierarchy + worker serialization
├── transform.ts          # Basis, stress transforms
├── model.ts              # prepareModel — O(1) node/element lookups (dense ids)
├── spatialHash.ts        # uniform-grid hash for O(N) coincident-node checks
├── constitutive.ts       # D-matrix builders: isotropic + orthotropic
├── thermal.ts            # Material-angle thermal strain/curvature construction
├── quality.ts            # Winding/orientability and element-quality checks
└── mesh.ts               # validateMesh, generateRectMesh, importMesh
elements/
├── mitc4/
│   ├── stiffness.ts      # MITC4 bending + covariant Bathe–Dvorkin shear tying
│   ├── membrane.ts       # MITC4 membrane + drilling penalty
│   └── stress.ts         # Stress recovery at 2×2 Gauss points
└── dkt/
    ├── batoz.ts          # Literal Batoz 1980 H_x/H_y matrices + B-matrix
    ├── stiffness.ts      # DKT plate bending (uses batoz.ts)
    ├── membrane.ts       # Allman membrane with drilling DOFs
    └── stress.ts         # Combined stress recovery at 3 Gauss points
assembly/
├── sparsity.ts           # CSR pattern + element scatter maps
├── boundary.ts           # BC elimination, reaction extraction, nodal + line springs
├── constraints.ts        # MPC/rigid-link/skew transforms (d=T·dHat+g, TᵀKT)
├── loads.ts              # Mechanical/body/temperature equivalent load assembly
├── assembler.ts          # Global stiffness assembly (+ per-Gauss-point foundation mask)
└── contact.ts            # Active-set mechanics for compression-/tension-only supports
solver/
├── index.ts              # Dispatch: sparse LDLᵀ ≤150k DOFs (memory-gated) → PCG fallback
├── ordering.ts           # Flat graphs, proper RCM (pseudo-peripheral), node→DOF expansion
├── amd.ts                # Approximate-minimum-degree ordering (quotient graph)
├── sparseLDLT.ts         # Sparse simplicial LDLᵀ: symbolic/numeric split, multi-RHS
├── nullspace.ts          # Failure-only near-null extraction + RBM/conditioning reports
├── pcg.ts                # PCG iteration
├── ilu0.ts               # ILU(0) preconditioner
├── skyline.ts            # Skyline LDLᵀ (reference solver for agreement tests)
├── worker.ts             # Web Worker entry point (calls analyzeInline)
└── worker_node.ts        # Node worker_threads entry point
postprocess/
├── extractor.ts          # Element stress extraction
├── extrapolate.ts        # Gauss→node averaging (global frame)
├── principal.ts          # Principal stress + von Mises
├── envelope.ts           # Packed min/max/absMax envelopes + governing source indices
└── thermal.ts            # Initial thermal N/M correction before extrapolation
test/                     # Unit, integration, benchmark, API, and packaging tests
scripts/
├── check-errors.mjs      # Reject bare production Error construction
├── package-smoke.mjs     # npm-pack fresh-consumer typecheck + solve
└── browser-smoke.mjs     # Packaged Vite/Chromium real-worker smoke
tsconfig.build.json       # Declaration/source-map package emission only
```

## Test Commands

```bash
npm test                                      # run all tests
npx vitest run test/phase1.test.ts             # single file
npx vitest run --reporter=verbose              # verbose output
npm run benchmark:assert                       # accuracy + performance gates
npm run smoke:package                          # packed Node consumer
npm run smoke:browser                          # packed browser worker
```

## Build

```bash
npm run typecheck     # engine + tests + benchmarks
npm run build         # clean package-only declaration/JS/source-map build
npm run verify        # canonical release verification gate
```

## DKT Debugging Notes

- All 6 rigid body modes (3 translations + 3 rotations) must produce `K·rbm ≈ 0`
- Modes 3,4 (rotations about X,Y) are the most sensitive to sign convention errors
- The Batoz→xshell DOF mapping is the **identity** (`θx ≡ rx`, `θy ≡ ry`) — if a
  permutation or sign flip "fixes" an RBM test, the convention elsewhere is wrong
- Rigid body mode test vectors (local frame, RHR):
  - Mode 0: `ux=1`
  - Mode 1: `uy=1`
  - Mode 2: `uz=1`
  - Mode 3 (rot about X): `uz=y, rx=+1`
  - Mode 4 (rot about Y): `uz=−x, ry=+1`
  - Mode 5 (rot about Z): `ux=−y, uy=x, rz=1`

## Solver Notes

- ≤ 150 000 DOFs (`auto`): AMD-ordered sparse simplicial LDLᵀ (`sparseLDLT.ts`).
  Ordering runs on the **node-level** graph (identical fill, ~36× cheaper) and is
  expanded to DOFs. The symbolic phase knows nnz(L) exactly before allocating —
  in `auto` mode a predicted factor above `directMemoryBudgetMB` (default 1024)
  falls back to PCG with a `metadata.warnings` entry; explicit `solver: 'direct'`
  overrides the budget. Zero pivots throw naming the original node + local DOF.
  `factor.solve(rhs)` is reusable per load case (~134 ms at 100k DOFs vs ~14.5 s
  refactor); `factor.refactorNumeric(K)` reuses the symbolic analysis when only
  values change during active-set loops
- On direct-path failure it falls back to PCG with a `metadata.warnings` entry,
  and `metadata.solverUsed` reports what actually ran
- Beyond the threshold: PCG with ILU(0); falls back to Jacobi (diagonal)
  preconditioner if ILU(0) factorization fails; maxIter = 3·nDof
- `skyline.ts` is no longer on the production path — it is the independent
  reference factorization for solver agreement tests
- `analyze()` dispatches to a Web Worker on a browser main thread (`worker: 'auto'`),
  inline otherwise; `analyzeInline()` is the async calling-thread pipeline;
  `solver/worker_node.ts` is the Node `worker_threads` entry

## Compression-Only Supports

- Fixed-point active-set iteration lives in `api.ts::analyzeInline`, **outside** the
  assembler (which stays stateless — masks are inputs, never internal state).
  `hasUnilateralSupports()` short-circuits to a single assemble+solve pass with
  zero overhead when nothing in the model is unilateral.
- Loop: assemble with the current mask → solve → `updateActiveSet()` recomputes
  the mask from the new displacement → stop when the new mask matches the one
  that produced the solution (a true fixed point — re-solving would reproduce
  the same displacement, since the solve is deterministic given the same K, F).
  `contactMaxIter` (default 30) bounds it; `contactConverged: false` + a warning
  if hit.
- Foundation masking is **per Gauss point**, not per element — a whole-element
  cutoff on partial liftoff produces mesh-dependent chatter. Point order in
  `assembly/contact.ts::evaluateFoundationGaussDisplacements` MUST match
  `assembly/assembler.ts::addWinklerFoundation` exactly (same physical points).
- `contactTolerance` (default 1e-8) is a **relative hysteresis deadband** on the
  activation force, not a displacement-convergence check — springs ([N]) and
  foundation Gauss points ([Pa]) get separate deadbands (different units, must
  not share one epsilon). Only flip state when the force clearly exceeds the
  deadband; otherwise keep the previous state (prevents float-noise chatter at
  the boundary).
- A solver exception during the loop is rethrown as an explicit mechanism error
  ("Structure becomes a mechanism when tension supports are released…") —
  never let a singular/indefinite system during contact iteration surface as a
  raw solver exception.
- Sign convention pitfall: "compression" assumes the support sits in the
  **−dof** (spring) or **−e₃** (foundation) direction — it is a modeling choice
  the engine cannot infer. Applying a load that pushes the model *away* from
  its own assumed support direction correctly triggers full liftoff (and, if
  nothing else restrains that mode, the mechanism error) — that is correct
  behavior, not a bug; check the applied-load sign before suspecting the solver.
- `lineSpring.behavior === 'compressionOnly'` (translational `k` only) is
  wired: per-(chain node, direction) activation, same displacement-sign
  convention as a nodal spring, pooled into the same [N] deadband. A
  segment's own-node diagonal term needs only that node active; its coupling
  term needs both endpoints active — an active node keeps its own diagonal
  even when its neighbor lifts, but the coupling between them drops. This is
  a node-level approximation (not a true partial-segment contact length);
  finer chain discretization converges toward the continuum answer.
  `kRotAxis` combined with `compressionOnly` still throws.

## Orthotropic Materials

- Material-frame Q, then rotate by `materialAngle` θ (Jones eq. 2.84) to get
  the local-frame D. **Off-axis rotation produces nonzero D13/D23** (shear-normal
  coupling) — isotropic and on-axis (θ=0) orthotropic are the only cases where
  D13=D23=0. Any contraction that hardcodes a 4-value (D11,D12,D22,D33) form
  silently drops this coupling; DKT's stiffness and Allman's membrane both had
  to be generalized to the full 3×3 `contractD3` for this reason. MITC4 was
  already generic and needed only a construction-source swap.
  All D matrices are flat row-major `Float64Array(9)`:
  `[D11,D12,D13, D12,D22,D23, D13,D23,D33]`.
- **Transverse shear (MITC4 only, `getShearD`) rotates differently from
  membrane/bending.** `[γxz,γyz]` is an ordinary 2-D vector, not a Voigt
  engineering-shear pair — rotating `diag(G13,G23)` is a plain similarity
  transform (`Ds11=G13c²+G23s²`, `Ds22=G13s²+G23c²`, `Ds12=(G13-G23)sc`), with
  **no** Reuter-matrix/factor-of-2 correction. Do not reuse the membrane
  rotation logic for shear — they are genuinely different tensor transforms.
- Thickness-factor conventions unchanged from isotropic: membrane D has no
  `t` baked in (caller/stress-recovery multiplies by `t` explicitly); bending D
  has `t³/12` baked in; shear D has `ks·t` baked in.
- `getInPlaneShearModulus` (MITC4 drilling penalty only) always returns the
  scalar G12 (or isotropic G) regardless of `materialAngle` — the penalty is a
  numerical stabilization, not a physical stiffness, so it has no orientation.
- If hand-deriving a stress/strain rotation matrix for a test (rather than
  reusing `core/constitutive.ts`, which is the point of an *independent*
  check): the stress-transform matrix is `Tσ(θ) = R⁻¹·Tε(θ)·R` where R =
  diag(1,1,2) is the Reuter matrix and Tε is built from the engineering-shear
  strain transform — **not** `R·Tε(θ)·R⁻¹` (backwards R/R⁻¹ order is an easy
  mistake that produces a wrong-but-plausible-looking D13, not a shape error).
- Analytic plate benchmarks comparing against a Kirchhoff (shear-free) series
  solution need t/a ≲ 0.01 or the persistent Mindlin shear correction shows up
  as relative error that *increases* with mesh refinement instead of
  converging — that is a modeling-basis mismatch, not a solver bug.
