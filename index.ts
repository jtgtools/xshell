/** Public xshell API. Internal assembly and solver modules are intentionally not exported. */
export { analyze } from './api.js';
export { generateRectMesh, importMesh, validateMesh } from './core/mesh.js';
export {
  AnalysisAbortedError, InternalError, SingularityError, SolverError,
  ValidationError, WorkerError, XShellError,
} from './core/errors.js';
export type {
  SerializedXShellError, SingularityDiagnostic, SingularityErrorOptions,
  SingularityModeDof, ValidationErrorOptions, XShellErrorCode, XShellErrorOptions,
} from './core/errors.js';

export type {
  AnalysisBatchMetadata,
  AnalysisEnvelope,
  AnalysisModel,
  AnalysisOptions,
  AnalysisProgress,
  AnalysisRequest,
  AnalysisResult,
  AnalysisRuntime,
  BoundaryCondition,
  CaseResult,
  CaseResultMetadata,
  ConditioningReport,
  Constraint,
  Dof,
  Element,
  ElementResult,
  EnvelopeField,
  EnvelopeMode,
  EnvelopeModeResult,
  EnvelopeRequest,
  GaussPointResult,
  IsotropicMaterial,
  Load,
  LoadCase,
  LoadCombination,
  Material,
  MeshInput,
  Node,
  NodeResult,
  OrthotropicMaterial,
  ReactionForce,
  ResultDetail,
  StiffnessModifiers,
  StressTensor2D,
  StressTensor3D,
  SupportSettlement,
  ValidationResult,
  Vec3,
} from './core/types.js';
