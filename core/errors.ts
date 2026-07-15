/** Stable machine-readable error codes exposed by the public API. */
export type XShellErrorCode =
  | 'E_VALIDATION'
  | 'E_SOLVER'
  | 'E_SINGULARITY'
  | 'E_ABORTED'
  | 'E_WORKER'
  | 'E_INTERNAL';

export interface XShellErrorOptions extends ErrorOptions {
  /** Structured, JSON-compatible context for logging and support tooling. */
  context?: Readonly<Record<string, unknown>>;
}

export interface ValidationErrorOptions extends XShellErrorOptions {
  /** Individual validation findings when the failure aggregates multiple issues. */
  issues?: readonly string[];
}

export interface SingularityModeDof {
  nodeId: number;
  dof: 0 | 1 | 2 | 3 | 4 | 5;
  dofName: 'ux' | 'uy' | 'uz' | 'rx' | 'ry' | 'rz';
  amplitude: number;
}

export interface SingularityDiagnostic {
  matrixDof?: number;
  nodeId?: number;
  dof?: 0 | 1 | 2 | 3 | 4 | 5;
  dofName?: 'ux' | 'uy' | 'uz' | 'rx' | 'ry' | 'rz';
  pivotValue?: number;
  pivotTolerance?: number;
  hint?: string;
  dominantDofs?: readonly SingularityModeDof[];
  rigidBodyMode?: string;
  rigidBodyParticipation?: number;
  relativeEigenvalue?: number;
}

export interface SingularityErrorOptions extends XShellErrorOptions {
  diagnostic?: SingularityDiagnostic;
}

export interface SerializedXShellError {
  name: string;
  code: XShellErrorCode;
  message: string;
  stack?: string;
  context?: Readonly<Record<string, unknown>>;
  issues?: readonly string[];
  diagnostic?: SingularityDiagnostic;
}

/** Base class for every operational error thrown by xshell. */
export class XShellError extends Error {
  readonly code: XShellErrorCode;
  readonly context?: Readonly<Record<string, unknown>>;

  protected constructor(
    message: string,
    code: XShellErrorCode,
    options?: XShellErrorOptions
  ) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
    this.context = options?.context;
  }
}

/** Invalid model, load, option, or other caller-supplied definition. */
export class ValidationError extends XShellError {
  readonly issues?: readonly string[];

  constructor(message: string, options?: ValidationErrorOptions) {
    super(message, 'E_VALIDATION', options);
    this.issues = options?.issues;
  }
}

/** Numerical solver or factorization failure. */
export class SolverError extends XShellError {
  constructor(
    message: string,
    options?: XShellErrorOptions,
    code: 'E_SOLVER' | 'E_SINGULARITY' = 'E_SOLVER'
  ) {
    super(message, code, options);
  }
}

/** Singular system or mechanism detected during solution. */
export class SingularityError extends SolverError {
  readonly diagnostic?: SingularityDiagnostic;
  readonly nodeId?: number;
  readonly dof?: 0 | 1 | 2 | 3 | 4 | 5;
  readonly dofName?: 'ux' | 'uy' | 'uz' | 'rx' | 'ry' | 'rz';
  readonly pivotValue?: number;
  readonly hint?: string;

  constructor(message: string, options?: SingularityErrorOptions) {
    super(message, options, 'E_SINGULARITY');
    this.diagnostic = options?.diagnostic;
    this.nodeId = options?.diagnostic?.nodeId;
    this.dof = options?.diagnostic?.dof;
    this.dofName = options?.diagnostic?.dofName;
    this.pivotValue = options?.diagnostic?.pivotValue;
    this.hint = options?.diagnostic?.hint;
  }
}

/** Analysis stopped through an AbortSignal. */
export class AnalysisAbortedError extends XShellError {
  constructor(message = 'Analysis aborted', options?: XShellErrorOptions) {
    super(message, 'E_ABORTED', options);
    // Preserve the platform convention used by AbortSignal consumers.
    this.name = 'AbortError';
  }
}

/** Browser/worker_threads infrastructure failed before returning an analysis result. */
export class WorkerError extends XShellError {
  constructor(message: string, options?: XShellErrorOptions) {
    super(message, 'E_WORKER', options);
  }
}

/** An xshell invariant failed; this indicates an engine defect, not bad input. */
export class InternalError extends XShellError {
  constructor(message: string, options?: XShellErrorOptions) {
    super(message, 'E_INTERNAL', options);
  }
}

/** Converts an unknown caught value into the stable public hierarchy. */
export function normalizeXShellError(
  error: unknown,
  fallback: 'solver' | 'worker' | 'internal' = 'internal'
): XShellError {
  if (error instanceof XShellError) return error;
  const message = error instanceof Error ? error.message : String(error);
  const options = error instanceof Error ? { cause: error } : undefined;
  if (fallback === 'solver') return new SolverError(message, options);
  if (fallback === 'worker') return new WorkerError(message, options);
  return new InternalError(message, options);
}

/** Structured-clone-safe error representation used by worker protocols. */
export function serializeXShellError(error: unknown): SerializedXShellError {
  const normalized = normalizeXShellError(error);
  return {
    name: normalized.name,
    code: normalized.code,
    message: normalized.message,
    ...(normalized.stack && { stack: normalized.stack }),
    ...(normalized.context && { context: normalized.context }),
    ...(normalized instanceof ValidationError && normalized.issues && { issues: normalized.issues }),
    ...(normalized instanceof SingularityError && normalized.diagnostic && {
      diagnostic: normalized.diagnostic,
    }),
  };
}

/** Restores stable instanceof/code behavior after crossing a worker boundary. */
export function deserializeXShellError(serialized: SerializedXShellError): XShellError {
  const options = serialized.context ? { context: serialized.context } : undefined;
  let error: XShellError;
  switch (serialized.code) {
    case 'E_VALIDATION': error = new ValidationError(serialized.message, {
      ...options,
      ...(serialized.issues && { issues: serialized.issues }),
    }); break;
    case 'E_SOLVER': error = new SolverError(serialized.message, options); break;
    case 'E_SINGULARITY': error = new SingularityError(serialized.message, {
      ...options,
      ...(serialized.diagnostic && { diagnostic: serialized.diagnostic }),
    }); break;
    case 'E_ABORTED': error = new AnalysisAbortedError(serialized.message, options); break;
    case 'E_WORKER': error = new WorkerError(serialized.message, options); break;
    case 'E_INTERNAL': error = new InternalError(serialized.message, options); break;
  }
  if (serialized.stack) error.stack = serialized.stack;
  return error;
}
