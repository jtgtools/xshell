export type Dof = 0 | 1 | 2 | 3 | 4 | 5;
export type Vec3 = readonly [number, number, number];

export interface Node {
  id: number;        // 0-based
  x: number;
  y: number;
  z: number;
}

export interface IsotropicMaterial {
  E: number;         // Young's modulus [Pa]
  nu: number;        // Poisson's ratio [-]
  rho?: number;      // Density [kg/m³] — required for self-weight and modal
  alpha?: number;    // Thermal expansion coefficient [1/K], required by temperature loads
}

/**
 * Orthotropic in-plane + bending material: one-way/ribbed/waffle slabs,
 * composite decks, direction-dependent cracking. Code-agnostic — the caller
 * derives E1/E2/nu12/G12 from their code or a homogenization procedure; the
 * engine only assembles the resulting constitutive matrices (core/constitutive.ts).
 * Untagged `IsotropicMaterial` objects remain valid (back-compat); this variant
 * is tagged since it isn't structurally distinguishable from isotropic input.
 */
export interface OrthotropicMaterial {
  type: 'orthotropic';
  E1: number; E2: number;    // Young's moduli in the material 1- and 2-axes [Pa]; > 0
  nu12: number;              // major Poisson's ratio; nu21 = nu12·E2/E1 is DERIVED, never supplied
                              // (an independently supplied nu21 would silently break energy symmetry)
  G12: number;               // in-plane shear modulus [Pa]; > 0
  G13?: number; G23?: number; // transverse shear moduli (MITC4 only) [Pa]; default G12
  rho?: number;
  alpha1?: number; alpha2?: number; // material-axis expansion coefficients [1/K]
}

export type Material = IsotropicMaterial | OrthotropicMaterial;

/**
 * Per-element stiffness scale factors — the code-agnostic hook for modeling
 * cracked/effective section properties (e.g., RC slabs). The engine multiplies
 * the corresponding constitutive matrices by these factors and uses the SAME
 * factors in stress recovery; deciding the factor values (ACI, EC2, ...) is
 * the caller's job.
 */
export interface StiffnessModifiers {
  membrane?: number;  // scales in-plane (and drilling) stiffness; default 1
  bending?: number;   // scales flexural stiffness E·t³/12(1−ν²); default 1
  shear?: number;     // scales transverse shear stiffness (MITC4 only); default 1
}

export interface Element {
  id: number;        // 0-based
  type: 'MITC4' | 'DKT';
  // 4 for MITC4, 3 for DKT, in cyclic boundary order. Either whole-patch
  // orientation is valid; manifold neighbors traverse shared edges oppositely.
  nodeIds: number[];
  material: Material;
  thickness: number; // [m]; monolithic
  // Angle [rad] from the element's local e1 axis to the material's 1-axis
  // (orthotropic materials only; ignored for isotropic). Default 0.
  materialAngle?: number;
  modifiers?: StiffnessModifiers;
  // Winkler elastic foundation under this element: subgrade reaction modulus
  // [N/m³] acting along the element normal e_3 (consistent N᙭N formulation).
  // 'bilateral' (default): always active. 'compressionOnly': active per Gauss
  // point (not per element) only while local w <= 0 — the element pressing
  // INTO the soil below −e₃ — mirroring the same −e₃ convention as the
  // consistent matrix itself. Requires roadmap item 05's active-set loop.
  foundation?: { kNormal: number; behavior?: 'bilateral' | 'compressionOnly' };
}

export type BoundaryCondition =
  | {
      // Prescribed displacement/rotation (elimination method)
      nodeId: number;    // 0-based
      dof: 0 | 1 | 2 | 3 | 4 | 5; // ux|uy|uz|rx|ry|rz
      value: number;     // prescribed displacement [m] or rotation [rad]
    }
  | {
      // Elastic (spring) support: adds `stiffness` to the DOF's diagonal.
      // Spring force = −stiffness · d[dof] (not included in `reactions`).
      type: 'spring';
      nodeId: number;
      dof: 0 | 1 | 2 | 3 | 4 | 5;
      stiffness: number; // [N/m] for translations, [N·m/rad] for rotations; > 0
      // 'bilateral' (default): always active. 'compressionOnly': active only while
      // force = −stiffness·d[dof] >= 0 (support is treated as sitting in the −dof
      // direction, like a foundation below pushing back against downward motion —
      // same convention as Element.foundation's −e₃ rule). 'tensionOnly': mirror
      // image, active while force <= 0. Requires roadmap item 05's active-set loop.
      behavior?: 'bilateral' | 'compressionOnly' | 'tensionOnly';
    }
  | {
      // Distributed translational (+ optional rotational) spring along a node
      // chain (edge path); consecutive pairs form consistent 2-node segments.
      // nodeIds must be mesh-adjacent (each consecutive pair must share an
      // element) — the segment stiffness is scattered into the existing CSR
      // pattern, not a new one.
      type: 'lineSpring';
      nodeIds: number[];
      k: [number, number, number]; // per-unit-length stiffness, GLOBAL [kx, ky, kz], [N/m per m]; >= 0
      kRotAxis?: number;           // per-unit-length rotational stiffness about the chain axis [N·m/rad per m]; >= 0
      // 'bilateral' (default): always active. 'compressionOnly': per (chain node,
      // direction) activation on the TRANSLATIONAL k components only — same
      // force = −k[d]·d[dof] >= 0 convention as a nodal spring, evaluated
      // independently at each chain node (ignoring the segment's coupling term,
      // since the activation sign cannot depend on it — see assembly/contact.ts).
      // An inactive node drops its own diagonal AND its coupling to neighbors;
      // an active neighbor keeps its own uncoupled diagonal contribution. This
      // is a node-level approximation, not a true partial-segment contact
      // length — finer chain discretization converges toward the continuum
      // answer. Combining 'compressionOnly' with a nonzero kRotAxis throws
      // (rotational-support activation is not implemented).
      behavior?: 'bilateral' | 'compressionOnly';
    };

/**
 * Linear kinematic constraints. Rigid links use the engine's right-hand-rule
 * rotation vector and the small-rotation relation u_s = u_m + theta_m x r.
 * A linear constraint means d_slave = sum(coefficient * d_master) + rhs.
 * Skew-support frame rows are the local support axes expressed globally.
 */
export type Constraint =
  | {
      type: 'rigidLink';
      masterNodeId: number;
      slaveNodeIds: number[];
    }
  | {
      type: 'linear';
      slave: { nodeId: number; dof: 0 | 1 | 2 | 3 | 4 | 5 };
      masters: Array<{
        nodeId: number;
        dof: 0 | 1 | 2 | 3 | 4 | 5;
        coefficient: number;
      }>;
      rhs?: number;
    }
  | {
      type: 'skewSupport';
      nodeId: number;
      frame: [
        [number, number, number],
        [number, number, number],
        [number, number, number],
      ];
      constrainedDofs: Array<0 | 1 | 2 | 3 | 4 | 5>;
      values?: number[];
    };

/** All public values use SI units and all vectors below use global axes. */
export type Load =
  | {
      id?: string;
      type: 'nodal';
      nodeId: number;
      force?: Vec3;              // [N]
      moment?: Vec3;             // [N·m]
    }
  | {
      id?: string;
      type: 'pressure';
      elementIds: number[];
      value: number;             // [Pa], positive in each element's +e3 direction
    }
  | {
      id?: string;
      type: 'surfaceTraction';
      elementIds: number[];
      traction: Vec3;            // [Pa]
    }
  | {
      id?: string;
      type: 'line';
      nodeIds: number[];
      forcePerLength: Vec3;      // [N/m]
      momentPerLength?: Vec3;    // [N·m/m]
    }
  | {
      id?: string;
      type: 'bodyAcceleration';
      acceleration: Vec3;        // [m/s²]
      elementIds?: number[];     // omitted = every element
    }
  | {
      id?: string;
      type: 'temperature';
      elementIds: number[];
      deltaTTop: number;         // [K or °C difference] at +z face
      deltaTBottom?: number;     // default deltaTTop; value at −z face
    };

export interface AnalysisModel {
  nodes: Node[];
  elements: Element[];
  boundaryConditions?: BoundaryCondition[];
  constraints?: Constraint[];
}

export interface SupportSettlement {
  nodeId: number;
  dof: Dof;
  value: number; // [m] for translations, [rad] for rotations; added to the model BC value
}

export interface LoadCase {
  id: string;
  name?: string;
  loads: Load[];
  /** Case-specific values for DOFs already prescribed by the model. */
  settlements?: SupportSettlement[];
}

/**
 * A design-code-agnostic linear combination. Factors may reference load-case
 * IDs only (not other combinations); the caller owns all factor values.
 */
export interface LoadCombination {
  id: string;
  name?: string;
  factors: Record<string, number>;
}

export type ResultDetail = 'displacements' | 'elements' | 'full';

export interface AnalysisOptions {
  solver?: 'auto' | 'direct' | 'iterative';
  directThresholdDof?: number;    // override auto-switch threshold (default 150 000 DOFs)
  // In 'auto' mode the direct solver is skipped (→ PCG, with a warning) when the
  // symbolic analysis predicts a factor larger than this budget. Default 1024 MB.
  // An explicit solver: 'direct' request overrides the budget.
  directMemoryBudgetMB?: number;
  pcgTolerance?: number;          // default 1e-8
  pcgMaxIter?: number;            // default 3 * nDof
  drillingPenalty?: number;       // β, default 0.02
  // Compression-/tension-only springs & foundations (roadmap item 05): fixed-point
  // active-set iteration. Ignored (zero overhead) when no unilateral support exists.
  contactMaxIter?: number;        // default 30
  // Relative hysteresis deadband on activation force/pressure; prevents
  // floating-point chatter at the contact boundary. Default 1e-8.
  contactTolerance?: number;
  // 'auto' (default): on a browser main thread, run the computation in a
  // dedicated Web Worker (falls back to the calling thread with a warning);
  // everywhere else run inline. 'off': always run on the calling thread.
  worker?: 'auto' | 'off';
  resultDetail?: ResultDetail;     // default 'full'
  /** Extract and classify a near-null mode on solver failure (default true up to 50k DOFs). */
  diagnoseSingularity?: boolean;
  /** Upper size bound for shifted-factorization diagnostics (default 50,000 DOFs). */
  singularityDiagnosticDofLimit?: number;
  report?: {
    /** Add diagonal scaling statistics to batch metadata. */
    conditioning?: boolean;
  };
}

export type EnvelopeMode = 'min' | 'max' | 'absMax';

export interface EnvelopeRequest {
  id: string;
  sourceIds: string[];
  modes: EnvelopeMode[];
}

export interface AnalysisRequest {
  model: AnalysisModel;
  loadCases: LoadCase[];
  combinations?: LoadCombination[];
  envelopes?: EnvelopeRequest[];
  options?: AnalysisOptions;
}

export interface AnalysisProgress {
  percent: number;
  stage: string;
  resultId?: string;
  completedResults?: number;
  totalResults?: number;
}

/** Runtime-only controls are separate so AnalysisRequest stays worker-cloneable. */
export interface AnalysisRuntime {
  onProgress?: (event: AnalysisProgress) => void;
  signal?: AbortSignal;
}

export interface EnvelopeField {
  values: Float64Array;
  /** Index into AnalysisEnvelope.sourceIds for each value. */
  governingSourceIndices: Uint32Array;
}

export interface EnvelopeModeResult {
  displacements: EnvelopeField;
  reactions: EnvelopeField;
  elementResultants?: {
    Mx: EnvelopeField;
    My: EnvelopeField;
    Mxy: EnvelopeField;
    Qx: EnvelopeField;
    Qy: EnvelopeField;
    Nx: EnvelopeField;
    Ny: EnvelopeField;
    Nxy: EnvelopeField;
  };
}

export interface AnalysisEnvelope {
  id: string;
  sourceIds: string[];
  reactionLayout: Array<Omit<ReactionForce, 'value'>>;
  elementLayout?: {
    elementIds: Int32Array;
    gaussPointOffsets: Int32Array;
    xi: Float64Array;
    eta: Float64Array;
  };
  modes: Partial<Record<EnvelopeMode, EnvelopeModeResult>>;
}

export interface AnalysisResult {
  loadCases: Record<string, CaseResult>;
  combinations: Record<string, CaseResult>;
  envelopes: Record<string, AnalysisEnvelope>;
  metadata: AnalysisBatchMetadata;
}

export interface CaseResult {
  displacements: Float64Array;          // length = 6 * N_nodes; [ux,uy,uz,rx,ry,rz] per node
  reactions: ReactionForce[];           // one per constrained DOF
  elementResults?: ElementResult[];     // present for resultDetail 'elements' or 'full'
  nodeResults?: NodeResult[];       // present only for resultDetail 'full'
  metadata: CaseResultMetadata;
}

export interface ReactionForce {
  nodeId: number;
  dof: 0 | 1 | 2 | 3 | 4 | 5;   // ux|uy|uz|rx|ry|rz; support-frame index when direction is present
  value: number;        // [N] for translational DOFs, [N·m] for rotational DOFs
  // Skew-support reactions are scalar generalized forces along this global
  // unit vector. Omitted for ordinary global-axis prescribed BCs. Multiply
  // value*direction to include the reaction in global equilibrium sums.
  direction?: [number, number, number];
}

export interface ElementResult {
  elementId: number;
  gaussPoints: GaussPointResult[];
}

export interface GaussPointResult {
  xi: number;
  eta: number;                  // natural coordinates
  Mx: number;
  My: number;
  Mxy: number;                  // Moments [N·m/m]
  Qx: number;
  Qy: number;                   // Shear forces [N/m]
  Nx: number;
  Ny: number;
  Nxy: number;                  // Membrane forces [N/m]
  sigmaTop: StressTensor2D;     // Surface stresses [Pa], local coords
  sigmaBot: StressTensor2D;
}

export interface NodeResult {
  nodeId: number;
  sigmaTop: StressTensor3D;     // Averaged, global frame, full symmetric tensor
  sigmaBot: StressTensor3D;
  // Principal stresses [Pa] from the 3×3 eigenproblem, sigma1 >= sigma2 >= sigma3
  sigma1Top: number;
  sigma2Top: number;
  sigma3Top: number;
  sigma1Bot: number;
  sigma2Bot: number;
  sigma3Bot: number;
  vonMisesTop: number;
  vonMisesBot: number;
}

export interface StressTensor2D {
  xx: number;
  yy: number;
  xy: number;                   // [Pa]; element-local plane-stress components (GaussPointResult)
}

export interface StressTensor3D {
  xx: number;
  yy: number;
  zz: number;                   // [Pa]; global-frame symmetric tensor (NodeResult)
  xy: number;
  yz: number;
  xz: number;
}

export interface ConditioningReport {
  maxAbsDiagonal: number;
  minAbsNonzeroDiagonal: number;
  diagonalRatio: number;
  zeroDiagonalCount: number;
}

export interface AnalysisBatchMetadata {
  schemaVersion: 1;
  specVersion: '2.15';
  units: 'SI';
  /** Where the analysis pipeline actually executed (worker fallback reports inline). */
  executionMode: 'inline' | 'worker';
  nDof: number;
  nRetainedDof?: number;
  stiffnessAssemblies: number;
  symbolicAnalyses: number;
  numericFactorizations: number;
  preconditionerBuilds: number;
  rhsSolves: number;
  envelopesComputed: number;
  systemReuse: 'shared' | 'perResultContact';
  combinationMethod: 'factoredLoadSolve';
  wallTimeMs: number;
  warnings: string[];
  conditioning?: ConditioningReport;
}

export interface CaseResultMetadata {
  resultId: string;
  resultType: 'loadCase' | 'combination';
  nDof: number;
  nConstrained: number;
  // Present when MPC elimination reduces the algebraic system. nDof remains
  // the physical size (6 * node count); this is the system actually solved.
  nRetainedDof?: number;
  solverUsed: 'direct' | 'iterative';
  converged: boolean;
  iterationsIfPCG?: number;
  residualNormIfPCG?: number;
  wallTimeMs: number;
  warnings: string[];
  // Present only when the model has at least one compression-/tension-only
  // support (roadmap item 05); absent for purely linear models.
  contactIterations?: number;
  contactConverged?: boolean;   // false ⇒ contactMaxIter reached; see warnings
  // Fully-lifted foundation elements (all Gauss points inactive) and inactive
  // nodal springs, at the final active set. Partially-lifted elements (some
  // Gauss points active, some not) are not represented at node granularity —
  // see elementResults for sub-element detail.
  liftedNodeIds?: number[];
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface MeshInput {
  nodes: Array<{ id: number; x: number; y: number; z: number }>;
  elements: Array<{
    id: number;
    type: 'MITC4' | 'DKT';
    nodeIds: number[];
    material: Material;
    thickness: number;
  }>;
}
