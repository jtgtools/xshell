import {
  AnalysisAbortedError, deserializeXShellError, InternalError, SingularityError,
  SolverError, ValidationError, WorkerError, XShellError,
} from './core/errors.js';
import {
  AnalysisBatchMetadata, AnalysisProgress, AnalysisRequest, AnalysisResult, AnalysisRuntime,
  BoundaryCondition, CaseResult, CaseResultMetadata, ConditioningReport, ReactionForce, ResultDetail,
} from './core/types.js';
import { validateMesh } from './core/mesh.js';
import { addThermalState, ThermalStrainState } from './core/thermal.js';
import { buildSparsityPattern, CSRMatrix, ElementSparsityMap } from './assembly/sparsity.js';
import { assembleGlobalStiffness } from './assembly/assembler.js';
import {
  combineLoadVectors, prepareLoadAssembler, validateLoadDefinitions,
} from './assembly/loads.js';
import {
  applyLineSprings, applyNodalSprings, applyPreparedBoundaryConditions,
  extractMatrixReactions, isLineSpringBC, isSpringBC, MatrixBoundaryCondition,
  prepareMatrixBoundaryConditions,
} from './assembly/boundary.js';
import {
  buildConstraintTransformation, ConstraintTransformation, expandDisplacements,
  expandHomogeneousVector, mapPrescribedBoundaryConditions, prepareConstraintSystem,
  transformLoadVector,
} from './assembly/constraints.js';
import {
  computeLiftedNodeIds, hasUnilateralSupports, initialActiveSet, updateActiveSet,
} from './assembly/contact.js';
import { prepareSolver, PreparedSolver, SolverResult } from './solver/index.js';
import {
  classifyRigidBodyMode, conditioningReport, dominantModeDofs, DOF_NAMES,
  extractNearNullMode,
} from './solver/nullspace.js';
import { extractElementResults } from './postprocess/extractor.js';
import { extrapolateToNodes } from './postprocess/extrapolate.js';
import { applyThermalResultCorrections } from './postprocess/thermal.js';
import { buildEnvelope } from './postprocess/envelope.js';

interface ResultDefinition {
  id: string;
  type: 'loadCase' | 'combination';
  force: Float64Array;
  /** Case-specific additions to model-prescribed values, keyed by physical DOF. */
  settlements: Map<number, number>;
  thermalStrains: Map<number, ThermalStrainState>;
}

interface WorkCounters {
  stiffnessAssemblies: number;
  symbolicAnalyses: number;
  numericFactorizations: number;
  preconditionerBuilds: number;
  rhsSolves: number;
}

interface SystemContext {
  request: AnalysisRequest;
  boundaryConditions: BoundaryCondition[];
  transformation?: ConstraintTransformation;
  physicalCsr: CSRMatrix;
  elementMaps: ElementSparsityMap[];
  counters: WorkCounters;
  batchWarnings: Set<string>;
  basePrescribedValues: Map<number, number>;
  runtime?: AnalysisRuntime;
  conditioning?: ConditioningReport;
}

/**
 * Primary public API. The request is serializable; callbacks and AbortSignal
 * live in the separate runtime argument and never cross the worker boundary.
 */
export async function analyze(
  request: AnalysisRequest,
  runtime?: AnalysisRuntime
): Promise<AnalysisResult> {
  const workerMode = isRecord(request) && isRecord(request.options)
    ? request.options.worker ?? 'auto'
    : 'auto';
  if (workerMode === 'auto' && isBrowserMainThread()) {
    throwIfAborted(runtime?.signal);
    try {
      return await analyzeInBrowserWorker(request, runtime);
    } catch (error) {
      // Errors returned by a functioning worker are analysis errors and must not
      // be hidden by an inline retry. Infrastructure/startup failures may fall back.
      if (isAbortError(error) || error instanceof XShellError && !(error instanceof WorkerError)) {
        throw error;
      }
      const result = await analyzeInline(request, runtime);
      result.metadata.warnings.push(
        `Worker dispatch failed (${error instanceof Error ? error.message : error}); ` +
        `analysis ran on the calling thread`
      );
      return result;
    }
  }
  validateRequestShape(request);
  throwIfAborted(runtime?.signal);
  return analyzeInline(request, runtime);
}

function isBrowserMainThread(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined' && typeof Worker !== 'undefined';
}

function abortError(): AnalysisAbortedError {
  return new AnalysisAbortedError();
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireRecords(values: unknown[], path: string): void {
  values.forEach((value, index) => {
    if (!isRecord(value)) throw new ValidationError(`${path}[${index}] must be an object`);
  });
}

function validateRequestShape(request: unknown): asserts request is AnalysisRequest {
  if (!isRecord(request)) throw new ValidationError(`Analysis request must be an object`);
  if (!isRecord(request.model)) throw new ValidationError(`request.model is required`);
  const model = request.model;

  if (!Array.isArray(model.nodes)) throw new ValidationError(`request.model.nodes must be an array`);
  requireRecords(model.nodes, 'request.model.nodes');
  if (!Array.isArray(model.elements)) throw new ValidationError(`request.model.elements must be an array`);
  requireRecords(model.elements, 'request.model.elements');
  if (model.boundaryConditions !== undefined && !Array.isArray(model.boundaryConditions)) {
    throw new ValidationError(`request.model.boundaryConditions must be an array`);
  }
  if (Array.isArray(model.boundaryConditions)) {
    requireRecords(model.boundaryConditions, 'request.model.boundaryConditions');
  }
  if (model.constraints !== undefined && !Array.isArray(model.constraints)) {
    throw new ValidationError(`request.model.constraints must be an array`);
  }
  if (Array.isArray(model.constraints)) {
    requireRecords(model.constraints, 'request.model.constraints');
    model.constraints.forEach((constraint, index) => {
      if (!isRecord(constraint) || constraint.type !== 'linear') return;
      const path = `request.model.constraints[${index}]`;
      if (!isRecord(constraint.slave)) {
        throw new ValidationError(`${path}.slave must be an object`);
      }
      if (!Array.isArray(constraint.masters)) {
        throw new ValidationError(`${path}.masters must be an array`);
      }
      requireRecords(constraint.masters, `${path}.masters`);
    });
  }

  if (!Array.isArray(request.loadCases)) throw new ValidationError(`request.loadCases must be an array`);
  requireRecords(request.loadCases, 'request.loadCases');
  request.loadCases.forEach((loadCase, index) => {
    if (!isRecord(loadCase)) return;
    const path = `request.loadCases[${index}]`;
    if (!Array.isArray(loadCase.loads)) {
      throw new ValidationError(`${path}.loads must be an array`);
    }
    requireRecords(loadCase.loads, `${path}.loads`);
    if (loadCase.settlements !== undefined && !Array.isArray(loadCase.settlements)) {
      throw new ValidationError(`${path}.settlements must be an array`);
    }
    if (Array.isArray(loadCase.settlements)) {
      requireRecords(loadCase.settlements, `${path}.settlements`);
    }
  });

  if (request.combinations !== undefined && !Array.isArray(request.combinations)) {
    throw new ValidationError(`request.combinations must be an array`);
  }
  if (Array.isArray(request.combinations)) {
    requireRecords(request.combinations, 'request.combinations');
  }
  if (request.envelopes !== undefined && !Array.isArray(request.envelopes)) {
    throw new ValidationError(`request.envelopes must be an array`);
  }
  if (Array.isArray(request.envelopes)) {
    requireRecords(request.envelopes, 'request.envelopes');
  }
}

function validateAnalysisOptions(request: AnalysisRequest): void {
  const options = request.options;
  if (!options) return;
  if (options.solver && !['auto', 'direct', 'iterative'].includes(options.solver)) {
    throw new ValidationError(`options.solver must be 'auto', 'direct', or 'iterative'`);
  }
  if (options.worker && !['auto', 'off'].includes(options.worker)) {
    throw new ValidationError(`options.worker must be 'auto' or 'off'`);
  }
  if (options.resultDetail && !['displacements', 'elements', 'full'].includes(options.resultDetail)) {
    throw new ValidationError(`options.resultDetail must be 'displacements', 'elements', or 'full'`);
  }
  const positive: Array<[keyof typeof options, number | undefined]> = [
    ['directThresholdDof', options.directThresholdDof],
    ['directMemoryBudgetMB', options.directMemoryBudgetMB],
    ['pcgTolerance', options.pcgTolerance],
    ['pcgMaxIter', options.pcgMaxIter],
    ['contactMaxIter', options.contactMaxIter],
    ['contactTolerance', options.contactTolerance],
    ['singularityDiagnosticDofLimit', options.singularityDiagnosticDofLimit],
  ];
  for (const [name, value] of positive) {
    if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
      throw new ValidationError(`options.${String(name)} must be a finite number > 0`);
    }
  }
  for (const name of [
    'directThresholdDof', 'pcgMaxIter', 'contactMaxIter', 'singularityDiagnosticDofLimit',
  ] as const) {
    const value = options[name];
    if (value !== undefined && !Number.isInteger(value)) {
      throw new ValidationError(`options.${name} must be an integer`);
    }
  }
  if (options.drillingPenalty !== undefined &&
      (!Number.isFinite(options.drillingPenalty) || options.drillingPenalty < 0)) {
    throw new ValidationError(`options.drillingPenalty must be a finite number >= 0`);
  }
  if (options.diagnoseSingularity !== undefined && typeof options.diagnoseSingularity !== 'boolean') {
    throw new ValidationError(`options.diagnoseSingularity must be boolean`);
  }
  if (options.report !== undefined && (!options.report || typeof options.report !== 'object')) {
    throw new ValidationError(`options.report must be an object`);
  }
  if (options.report?.conditioning !== undefined && typeof options.report.conditioning !== 'boolean') {
    throw new ValidationError(`options.report.conditioning must be boolean`);
  }
}

function validateCaseExtensions(
  request: AnalysisRequest,
  boundaryConditions: BoundaryCondition[]
): Map<number, number> {
  const errors: string[] = [];
  const basePrescribedValues = new Map<number, number>();
  for (const bc of boundaryConditions) {
    if ('type' in bc) continue;
    const dof = 6 * bc.nodeId + bc.dof;
    const existing = basePrescribedValues.get(dof);
    if (existing !== undefined && existing !== bc.value) {
      errors.push(`Model DOF ${dof} has conflicting prescribed values ${existing} and ${bc.value}`);
    } else {
      basePrescribedValues.set(dof, bc.value);
    }
  }

  for (const loadCase of request.loadCases) {
    if (loadCase.settlements === undefined) continue;
    if (!Array.isArray(loadCase.settlements)) {
      errors.push(`Load case ${JSON.stringify(loadCase.id)}: settlements must be an array`);
      continue;
    }
    const seen = new Set<number>();
    for (const settlement of loadCase.settlements) {
      const context = `Load case ${JSON.stringify(loadCase.id)} settlement`;
      if (!Number.isInteger(settlement.nodeId) || settlement.nodeId < 0 ||
          settlement.nodeId >= request.model.nodes.length) {
        errors.push(`${context}: unknown node ${settlement.nodeId}`);
        continue;
      }
      if (!Number.isInteger(settlement.dof) || settlement.dof < 0 || settlement.dof > 5) {
        errors.push(`${context}: dof must be an integer in 0..5`);
        continue;
      }
      const globalDof = 6 * settlement.nodeId + settlement.dof;
      if (!basePrescribedValues.has(globalDof)) {
        errors.push(
          `${context}: node ${settlement.nodeId} dof ${settlement.dof} is not prescribed by the model`
        );
      }
      if (!Number.isFinite(settlement.value)) errors.push(`${context}: value must be finite`);
      if (seen.has(globalDof)) errors.push(`${context}: duplicate node ${settlement.nodeId} dof ${settlement.dof}`);
      seen.add(globalDof);
    }
  }

  const resultIds = new Set([
    ...request.loadCases.map(loadCase => loadCase.id),
    ...(request.combinations ?? []).map(combination => combination.id),
  ]);
  const envelopeIds = new Set<string>();
  const reserved = new Set(['__proto__', 'prototype', 'constructor']);
  for (const envelope of request.envelopes ?? []) {
    const label = `Envelope ${JSON.stringify(envelope.id)}`;
    if (typeof envelope.id !== 'string' || !envelope.id || envelope.id.trim() !== envelope.id) {
      errors.push(`${label}: id must be a non-empty trimmed string`);
    }
    if (reserved.has(envelope.id)) errors.push(`${label}: id is reserved`);
    if (resultIds.has(envelope.id) || envelopeIds.has(envelope.id)) errors.push(`${label}: duplicate id`);
    envelopeIds.add(envelope.id);
    if (!Array.isArray(envelope.sourceIds) || envelope.sourceIds.length === 0) {
      errors.push(`${label}: sourceIds must contain at least one case or combination id`);
    } else {
      const seenSources = new Set<string>();
      for (const sourceId of envelope.sourceIds) {
        if (!resultIds.has(sourceId)) errors.push(`${label}: unknown source ${JSON.stringify(sourceId)}`);
        if (seenSources.has(sourceId)) errors.push(`${label}: duplicate source ${JSON.stringify(sourceId)}`);
        seenSources.add(sourceId);
      }
    }
    if (!Array.isArray(envelope.modes) || envelope.modes.length === 0) {
      errors.push(`${label}: modes must contain at least one envelope mode`);
    } else {
      const seenModes = new Set<string>();
      for (const mode of envelope.modes) {
        if (!['min', 'max', 'absMax'].includes(mode)) errors.push(`${label}: unknown mode ${JSON.stringify(mode)}`);
        if (seenModes.has(mode)) errors.push(`${label}: duplicate mode ${JSON.stringify(mode)}`);
        seenModes.add(mode);
      }
    }
  }

  if (errors.length > 0) {
    throw new ValidationError(
      `Analysis definition validation failed:\n  ${errors.join('\n  ')}`,
      { issues: errors }
    );
  }
  return basePrescribedValues;
}

function analyzeInBrowserWorker(
  request: AnalysisRequest,
  runtime?: AnalysisRuntime
): Promise<AnalysisResult> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./solver/worker.js', import.meta.url), { type: 'module' });
    } catch (error) {
      reject(error);
      return;
    }

    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      runtime?.signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      fn();
    };
    const onAbort = () => finish(() => reject(abortError()));
    runtime?.signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event: MessageEvent) => {
      const message = event.data;
      if (message?.type === 'progress') runtime?.onProgress?.(message.event as AnalysisProgress);
      else if (message?.type === 'result') {
        const result = message.result as AnalysisResult;
        result.metadata.executionMode = 'worker';
        finish(() => resolve(result));
      }
      else if (message?.type === 'error') {
        const error = message.error
          ? deserializeXShellError(message.error)
          : new InternalError(message.message ?? 'Worker returned an invalid error response');
        finish(() => reject(error));
      }
    };
    worker.onerror = event => finish(() => reject(new WorkerError(event.message || 'FEA worker failed')));
    worker.postMessage({ type: 'analyze', request });
  });
}

function emit(runtime: AnalysisRuntime | undefined, event: AnalysisProgress): void {
  runtime?.onProgress?.(event);
}

function prescribedMatrixBcs(
  boundaryConditions: BoundaryCondition[],
  transformation?: ConstraintTransformation
): MatrixBoundaryCondition[] {
  if (transformation) {
    return [
      ...mapPrescribedBoundaryConditions(boundaryConditions, transformation),
      ...transformation.skewPrescribed,
    ];
  }
  return boundaryConditions
    .filter((bc): bc is Extract<BoundaryCondition, { value: number }> => !('type' in bc))
    .map(bc => ({
      matrixDof: 6 * bc.nodeId + bc.dof,
      nodeId: bc.nodeId,
      dof: bc.dof,
      value: bc.value,
    }));
}

function caseSettlements(loadCase: AnalysisRequest['loadCases'][number]): Map<number, number> {
  const values = new Map<number, number>();
  for (const settlement of loadCase.settlements ?? []) {
    values.set(6 * settlement.nodeId + settlement.dof, settlement.value);
  }
  return values;
}

function combineSettlements(
  caseValues: Map<string, Map<number, number>>,
  factors: Record<string, number>
): Map<number, number> {
  const combined = new Map<number, number>();
  for (const [caseId, factor] of Object.entries(factors)) {
    if (factor === 0) continue;
    for (const [dof, value] of caseValues.get(caseId) ?? []) {
      combined.set(dof, (combined.get(dof) ?? 0) + factor * value);
    }
  }
  return combined;
}

function combineThermalStrains(
  caseValues: Map<string, Map<number, ThermalStrainState>>,
  factors: Record<string, number>
): Map<number, ThermalStrainState> {
  const combined = new Map<number, ThermalStrainState>();
  for (const [caseId, factor] of Object.entries(factors)) {
    if (factor === 0) continue;
    for (const [elementId, state] of caseValues.get(caseId) ?? []) {
      addThermalState(combined, elementId, state, factor);
    }
  }
  return combined;
}

function prescribedValueOverrides(
  definition: ResultDefinition,
  context: SystemContext
): Map<number, number> | undefined {
  if (definition.settlements.size === 0) return undefined;
  const overrides = new Map<number, number>();
  for (const [globalDof, addition] of definition.settlements) {
    const matrixDof = context.transformation
      ? context.transformation.globalToReduced[globalDof]
      : globalDof;
    if (matrixDof < 0) throw new ValidationError(`Settlement target DOF ${globalDof} is not retained by the MPC system`);
    overrides.set(matrixDof, context.basePrescribedValues.get(globalDof)! + addition);
  }
  return overrides;
}

function projectLoad(
  physicalForce: Float64Array,
  transformation: ConstraintTransformation | undefined,
  loadOffset?: Float64Array
): Float64Array {
  return transformation
    ? transformLoadVector(physicalForce, transformation, loadOffset)
    : Float64Array.from(physicalForce);
}

function expandSolution(
  matrixSolution: Float64Array,
  transformation?: ConstraintTransformation
): Float64Array {
  return transformation
    ? expandDisplacements(matrixSolution, transformation)
    : Float64Array.from(matrixSolution);
}

function representativePhysicalDof(
  matrixDof: number | undefined,
  transformation?: ConstraintTransformation
): number | undefined {
  if (matrixDof === undefined) return undefined;
  if (!transformation) return matrixDof;
  for (let globalDof = 0; globalDof < transformation.globalToReduced.length; globalDof++) {
    if (transformation.globalToReduced[globalDof] === matrixDof) return globalDof;
  }
  return undefined;
}

function prescribedPhysicalDofs(boundaryConditions: BoundaryCondition[]): Set<number> {
  const result = new Set<number>();
  for (const bc of boundaryConditions) {
    if (!('type' in bc)) result.add(6 * bc.nodeId + bc.dof);
  }
  return result;
}

function diagnoseSolverFailure(
  K: CSRMatrix,
  context: SystemContext,
  cause: SolverError,
  messagePrefix: string,
  assumeSingular: boolean
): SolverError {
  const { request, transformation, boundaryConditions } = context;
  const sourceDiagnostic = cause instanceof SingularityError ? cause.diagnostic : undefined;
  let physicalMode: Float64Array | undefined;
  let relativeEigenvalue: number | undefined;
  let diagnosticExtractionFailure: string | undefined;
  const diagnosticLimit = request.options?.singularityDiagnosticDofLimit ?? 50_000;
  const shouldExtract = request.options?.diagnoseSingularity !== false && K.nrows <= diagnosticLimit;
  if (shouldExtract) {
    try {
      const mode = extractNearNullMode(K);
      relativeEigenvalue = mode.relativeEigenvalue;
      physicalMode = transformation
        ? expandHomogeneousVector(mode.vector, transformation)
        : mode.vector;
    } catch (diagnosticError) {
      diagnosticExtractionFailure = diagnosticError instanceof Error
        ? diagnosticError.message
        : String(diagnosticError);
      context.batchWarnings.add(
        `Near-null-mode extraction failed: ${diagnosticExtractionFailure}`
      );
    }
  }

  const dominantDofs = physicalMode ? dominantModeDofs(physicalMode) : undefined;
  const matrixDof = sourceDiagnostic?.matrixDof;
  const physicalDof = representativePhysicalDof(matrixDof, transformation) ??
    (dominantDofs?.length ? 6 * dominantDofs[0].nodeId + dominantDofs[0].dof : undefined);
  const nodeId = physicalDof === undefined ? undefined : Math.floor(physicalDof / 6);
  const dof = physicalDof === undefined ? undefined : physicalDof % 6 as 0 | 1 | 2 | 3 | 4 | 5;
  const dofName = dof === undefined ? undefined : DOF_NAMES[dof];
  const classification = physicalMode
    ? classifyRigidBodyMode(
      request.model.nodes,
      physicalMode,
      prescribedPhysicalDofs(boundaryConditions)
    )
    : undefined;

  let hint: string;
  const connected = nodeId === undefined
    ? []
    : request.model.elements.filter(element => element.nodeIds.includes(nodeId));
  if (nodeId !== undefined && connected.length === 0) {
    hint = `Node ${nodeId} is not referenced by any element; remove it or connect it to the mesh.`;
  } else if (dof === 5 && connected.length > 0 && connected.every(element => element.type === 'DKT')) {
    hint = `The unconstrained rz mode lies in a DKT region. Restrain one drilling rotation, add compatible membrane connectivity, or retain the Allman drilling stabilization.`;
  } else if (classification && classification.rigidBodyParticipation >= 0.75) {
    hint = `The mechanism is ${classification.description} (${(100 * classification.rigidBodyParticipation).toFixed(0)}% within the rigid-body subspace); add restraints that oppose this motion.`;
  } else {
    hint = `Check supports, released contact, element connectivity, and MPC definitions near the reported DOFs.`;
  }

  const location = nodeId === undefined || dofName === undefined
    ? ''
    : ` near node ${nodeId} ${dofName}`;
  const dominantText = dominantDofs?.slice(0, 5)
    .map(entry => `node ${entry.nodeId} ${entry.dofName} (${entry.amplitude.toExponential(2)})`)
    .join(', ');
  const message = `${messagePrefix}${location}. ${hint}` +
    (dominantText ? ` Dominant mode entries: ${dominantText}.` : '');
  const singular = cause instanceof SingularityError || assumeSingular ||
    relativeEigenvalue !== undefined && relativeEigenvalue <= 1e-10;
  if (!singular) {
    return new SolverError(message, {
      cause,
      context: {
        ...(diagnosticExtractionFailure && { diagnosticExtractionFailure }),
        ...(relativeEigenvalue !== undefined && { relativeEigenvalue }),
        ...(dominantDofs && { dominantDofs }),
      },
    });
  }
  return new SingularityError(message, {
    cause,
    context: {
      ...(diagnosticExtractionFailure && { diagnosticExtractionFailure }),
      ...(relativeEigenvalue !== undefined && { relativeEigenvalue }),
      ...(dominantDofs && { dominantDofs }),
    },
    diagnostic: {
      ...sourceDiagnostic,
      ...(matrixDof !== undefined && { matrixDof }),
      ...(nodeId !== undefined && { nodeId }),
      ...(dof !== undefined && { dof, dofName }),
      hint,
      ...(dominantDofs && { dominantDofs }),
      ...(classification && {
        rigidBodyMode: classification.mode,
        rigidBodyParticipation: classification.rigidBodyParticipation,
      }),
      ...(relativeEigenvalue !== undefined && { relativeEigenvalue }),
    },
  });
}

function recordConditioning(context: SystemContext, K: CSRMatrix): void {
  if (!context.request.options?.report?.conditioning || context.conditioning) return;
  context.conditioning = conditioningReport(K);
  if (context.conditioning.zeroDiagonalCount > 0) {
    context.batchWarnings.add(
      `Conditioning report found ${context.conditioning.zeroDiagonalCount} zero stiffness diagonal entries`
    );
  }
  if (context.conditioning.diagonalRatio > 1e12) {
    context.batchWarnings.add(
      `Stiffness diagonal ratio is ${context.conditioning.diagonalRatio.toExponential(3)}; check units and extreme spring/modifier values`
    );
  }
}

function addSolverCounters(counters: WorkCounters, solver: PreparedSolver): void {
  counters.symbolicAnalyses += solver.symbolicAnalyses;
  counters.numericFactorizations += solver.numericFactorizations;
  counters.preconditionerBuilds += solver.preconditionerBuilds;
}

function addWarnings(target: Set<string>, warnings?: string[]): void {
  for (const warning of warnings ?? []) target.add(warning);
}

function recoverResults(
  request: AnalysisRequest,
  displacements: Float64Array,
  detail: ResultDetail,
  thermalStrains: ReadonlyMap<number, ThermalStrainState>
): Pick<CaseResult, 'elementResults' | 'nodeResults'> {
  if (detail === 'displacements') return {};
  const { nodes, elements } = request.model;
  const { elementResults, elementGaussResults } = extractElementResults(nodes, elements, displacements);
  applyThermalResultCorrections(elements, elementResults, thermalStrains);
  if (detail === 'elements') return { elementResults };
  return {
    elementResults,
    nodeResults: extrapolateToNodes(nodes, elements, elementGaussResults),
  };
}

function baseMetadata(
  definition: ResultDefinition,
  request: AnalysisRequest,
  solverResult: SolverResult,
  transformation: ConstraintTransformation | undefined,
  wallTimeMs: number,
  warnings: string[]
): CaseResultMetadata {
  const boundaryConditions = request.model.boundaryConditions ?? [];
  return {
    resultId: definition.id,
    resultType: definition.type,
    nDof: 6 * request.model.nodes.length,
    nConstrained: boundaryConditions.filter(bc => !isSpringBC(bc) && !isLineSpringBC(bc)).length +
      (transformation?.skewPrescribed.length ?? 0),
    ...(transformation && { nRetainedDof: transformation.nReduced }),
    solverUsed: solverResult.solverUsed,
    converged: solverResult.converged,
    iterationsIfPCG: solverResult.iterations,
    residualNormIfPCG: solverResult.residualNorm,
    wallTimeMs,
    warnings,
  };
}

function storeResult(
  target: AnalysisResult,
  definition: ResultDefinition,
  result: CaseResult
): void {
  const collection = definition.type === 'loadCase' ? target.loadCases : target.combinations;
  collection[definition.id] = result;
}

function buildSystemMatrix(
  context: SystemContext,
  foundationGaussActive?: Map<number, boolean[]>,
  springActive?: boolean[],
  lineSpringNodeActive?: Map<number, boolean[]>
): { K: CSRMatrix; loadOffset?: Float64Array } {
  const { request, physicalCsr, elementMaps, boundaryConditions } = context;
  assembleGlobalStiffness(request.model.nodes, request.model.elements, physicalCsr, elementMaps, {
    drillingPenalty: request.options?.drillingPenalty,
    foundationGaussActive: foundationGaussActive?.size ? foundationGaussActive : undefined,
  });
  context.counters.stiffnessAssemblies++;
  applyNodalSprings(physicalCsr, boundaryConditions, springActive);
  applyLineSprings(
    physicalCsr,
    boundaryConditions,
    request.model.nodes,
    lineSpringNodeActive?.size ? lineSpringNodeActive : undefined
  );
  if (!context.transformation) return { K: physicalCsr };
  const constrained = prepareConstraintSystem(physicalCsr, context.transformation);
  return { K: constrained.K, loadOffset: constrained.loadOffset };
}

function solveLinearBatch(
  context: SystemContext,
  definitions: ResultDefinition[],
  result: AnalysisResult
): void {
  const { request, transformation, counters, batchWarnings, runtime } = context;
  emit(runtime, { percent: 35, stage: 'Assembling stiffness' });
  const system = buildSystemMatrix(context);
  recordConditioning(context, system.K);
  const preparedBcs = prepareMatrixBoundaryConditions(
    system.K,
    prescribedMatrixBcs(context.boundaryConditions, transformation)
  );
  throwIfAborted(runtime?.signal);
  emit(runtime, { percent: 50, stage: 'Ordering and factorizing' });
  const solver = prepareSolver(system.K, system.K.nrows, request.options);
  addWarnings(batchWarnings, solver.warnings);
  if (solver.setupFailure instanceof SingularityError) {
    throw diagnoseSolverFailure(
      system.K, context, solver.setupFailure, 'Direct factorization encountered a small pivot', false
    );
  }

  definitions.forEach((definition, index) => {
    throwIfAborted(runtime?.signal);
    const started = performance.now();
    emit(runtime, {
      percent: 55 + 40 * index / Math.max(definitions.length, 1),
      stage: 'Solving and recovering',
      resultId: definition.id,
      completedResults: index,
      totalResults: definitions.length,
    });
    const rhs = projectLoad(definition.force, transformation, system.loadOffset);
    const reactionCache = applyPreparedBoundaryConditions(
      rhs, preparedBcs, prescribedValueOverrides(definition, context)
    );
    let solverResult: SolverResult;
    try {
      solverResult = solver.solve(rhs);
    } catch (error: unknown) {
      const cause = error instanceof SolverError
        ? error
        : new SolverError(error instanceof Error ? error.message : String(error),
          error instanceof Error ? { cause: error } : undefined);
      throw diagnoseSolverFailure(
        system.K, context, cause, `Iterative solver failed`, false
      );
    }
    counters.rhsSolves++;
    addWarnings(batchWarnings, solverResult.warnings);
    if (!solverResult.converged) {
      throw diagnoseSolverFailure(
        system.K,
        context,
        new SolverError(
          `Iterative solver did not converge in ${solverResult.iterations ?? 0} iterations`,
          { context: { residualNorm: solverResult.residualNorm } }
        ),
        `Iterative solver did not converge`,
        false
      );
    }
    const displacements = expandSolution(solverResult.displacements, transformation);
    const warnings = [...new Set(solverResult.warnings ?? [])];
    const reactions = extractMatrixReactions(solverResult.displacements, reactionCache);
    const recovered = recoverResults(
      request, displacements, request.options?.resultDetail ?? 'full', definition.thermalStrains
    );
    storeResult(result, definition, {
      displacements,
      reactions,
      ...recovered,
      metadata: baseMetadata(
        definition, request, solverResult, transformation,
        performance.now() - started, warnings
      ),
    });
  });
  addSolverCounters(counters, solver);
}

function solveContactResult(
  context: SystemContext,
  definition: ResultDefinition
): CaseResult {
  const { request, transformation, counters, batchWarnings, runtime } = context;
  const { nodes, elements } = request.model;
  const boundaryConditions = context.boundaryConditions;
  const maxIterations = request.options?.contactMaxIter ?? 30;
  const tolerance = request.options?.contactTolerance ?? 1e-8;
  const started = performance.now();
  let activeSet = initialActiveSet(elements, boundaryConditions);
  let iterations = 0;
  let contactConverged = true;
  let displacements!: Float64Array;
  let solverResult!: SolverResult;
  let reactionCache!: ReturnType<typeof applyPreparedBoundaryConditions>;

  for (;;) {
    throwIfAborted(runtime?.signal);
    iterations++;
    const system = buildSystemMatrix(
      context,
      activeSet.foundationGaussActive,
      activeSet.springActive,
      activeSet.lineSpringNodeActive
    );
    recordConditioning(context, system.K);
    const preparedBcs = prepareMatrixBoundaryConditions(
      system.K,
      prescribedMatrixBcs(boundaryConditions, transformation)
    );
    const rhs = projectLoad(definition.force, transformation, system.loadOffset);
    reactionCache = applyPreparedBoundaryConditions(
      rhs, preparedBcs, prescribedValueOverrides(definition, context)
    );
    try {
      const solver = prepareSolver(system.K, system.K.nrows, request.options);
      addWarnings(batchWarnings, solver.warnings);
      if (solver.setupFailure instanceof SingularityError) throw solver.setupFailure;
      solverResult = solver.solve(rhs);
      addSolverCounters(counters, solver);
      counters.rhsSolves++;
      if (!solverResult.converged) {
        throw new SolverError(
          `Iterative solver did not converge in ${solverResult.iterations ?? 0} iterations`,
          { context: { residualNorm: solverResult.residualNorm } }
        );
      }
    } catch (error: unknown) {
      const cause = error instanceof SolverError
        ? error
        : new SolverError(error instanceof Error ? error.message : String(error),
          error instanceof Error ? { cause: error } : undefined);
      throw diagnoseSolverFailure(
        system.K,
        context,
        cause,
        `Structure becomes a mechanism when tension supports are released — net uplift or missing bilateral restraint`,
        true
      );
    }
    addWarnings(batchWarnings, solverResult.warnings);
    displacements = expandSolution(solverResult.displacements, transformation);
    const updated = updateActiveSet(nodes, elements, boundaryConditions, displacements, activeSet, tolerance);
    if (!updated.changed) break;
    if (iterations >= maxIterations) {
      contactConverged = false;
      break;
    }
    activeSet = updated.next;
  }

  const warnings = [...new Set(solverResult.warnings ?? [])];
  if (!contactConverged) warnings.push(`Contact active-set iteration did not converge within ${maxIterations} iterations`);
  const reactions: ReactionForce[] = extractMatrixReactions(solverResult.displacements, reactionCache);
  return {
    displacements,
    reactions,
    ...recoverResults(
      request, displacements, request.options?.resultDetail ?? 'full', definition.thermalStrains
    ),
    metadata: {
      ...baseMetadata(
        definition, request, solverResult, transformation,
        performance.now() - started, warnings
      ),
      contactIterations: iterations,
      contactConverged,
      liftedNodeIds: computeLiftedNodeIds(elements, boundaryConditions, activeSet),
    },
  };
}

/** Calling-thread implementation used by browser and Node workers. */
export async function analyzeInline(
  request: AnalysisRequest,
  runtime?: AnalysisRuntime
): Promise<AnalysisResult> {
  const started = performance.now();
  validateRequestShape(request);
  throwIfAborted(runtime?.signal);
  const { nodes, elements } = request.model;
  const boundaryConditions = request.model.boundaryConditions ?? [];
  const constraints = request.model.constraints ?? [];
  const combinations = request.combinations ?? [];

  emit(runtime, { percent: 0, stage: 'Validating model' });
  const validation = validateMesh(nodes, elements);
  if (!validation.valid) {
    throw new ValidationError(
      `Mesh validation failed:\n  ${validation.errors.join('\n  ')}`,
      { issues: validation.errors }
    );
  }
  validateAnalysisOptions(request);
  validateLoadDefinitions(nodes, elements, request.loadCases, combinations);
  const basePrescribedValues = validateCaseExtensions(request, boundaryConditions);
  const batchWarnings = new Set(validation.warnings);

  const transformation = constraints.length > 0
    ? buildConstraintTransformation(nodes, constraints, boundaryConditions)
    : undefined;
  const nDof = 6 * nodes.length;

  emit(runtime, { percent: 15, stage: 'Assembling load cases' });
  const caseVectors = new Map<string, Float64Array>();
  const caseSettlementValues = new Map<string, Map<number, number>>();
  const caseThermalValues = new Map<string, Map<number, ThermalStrainState>>();
  const definitions: ResultDefinition[] = [];
  const loadAssembler = prepareLoadAssembler(nodes, elements);
  for (const loadCase of request.loadCases) {
    const assembled = loadAssembler.assembleCase(loadCase.loads);
    const settlements = caseSettlements(loadCase);
    caseVectors.set(loadCase.id, assembled.force);
    caseSettlementValues.set(loadCase.id, settlements);
    caseThermalValues.set(loadCase.id, assembled.thermalStrains);
    definitions.push({
      id: loadCase.id,
      type: 'loadCase',
      force: assembled.force,
      settlements,
      thermalStrains: assembled.thermalStrains,
    });
  }
  for (const combination of combinations) {
    definitions.push({
      id: combination.id,
      type: 'combination',
      force: combineLoadVectors(caseVectors, combination, nDof),
      settlements: combineSettlements(caseSettlementValues, combination.factors),
      thermalStrains: combineThermalStrains(caseThermalValues, combination.factors),
    });
  }

  const { csr: physicalCsr, elementMaps } = buildSparsityPattern(nodes, elements);
  const counters: WorkCounters = {
    stiffnessAssemblies: 0,
    symbolicAnalyses: 0,
    numericFactorizations: 0,
    preconditionerBuilds: 0,
    rhsSolves: 0,
  };
  const result: AnalysisResult = {
    loadCases: {},
    combinations: {},
    envelopes: {},
    metadata: undefined as unknown as AnalysisBatchMetadata,
  };
  const context: SystemContext = {
    request,
    boundaryConditions,
    transformation,
    physicalCsr,
    elementMaps,
    counters,
    batchWarnings,
    basePrescribedValues,
    runtime,
  };

  const unilateral = hasUnilateralSupports(elements, boundaryConditions);
  if (unilateral) {
    definitions.forEach((definition, index) => {
      emit(runtime, {
        percent: 30 + 65 * index / Math.max(definitions.length, 1),
        stage: 'Solving contact result',
        resultId: definition.id,
        completedResults: index,
        totalResults: definitions.length,
      });
      storeResult(result, definition, solveContactResult(context, definition));
    });
  } else {
    solveLinearBatch(context, definitions, result);
  }

  if ((request.envelopes?.length ?? 0) > 0) {
    emit(runtime, { percent: 97, stage: 'Computing envelopes' });
    for (const envelopeRequest of request.envelopes!) {
      throwIfAborted(runtime?.signal);
      result.envelopes[envelopeRequest.id] = buildEnvelope(envelopeRequest, result);
    }
  }

  result.metadata = {
    schemaVersion: 1,
    specVersion: '2.15',
    units: 'SI',
    executionMode: 'inline',
    nDof,
    ...(transformation && { nRetainedDof: transformation.nReduced }),
    ...counters,
    envelopesComputed: Object.keys(result.envelopes).length,
    systemReuse: unilateral ? 'perResultContact' : 'shared',
    combinationMethod: 'factoredLoadSolve',
    wallTimeMs: performance.now() - started,
    warnings: [...batchWarnings],
    ...(context.conditioning && { conditioning: context.conditioning }),
  };
  emit(runtime, {
    percent: 100,
    stage: 'Done',
    completedResults: definitions.length,
    totalResults: definitions.length,
  });
  return result;
}
