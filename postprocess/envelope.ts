import { InternalError } from '../core/errors.js';
import {
  AnalysisEnvelope, AnalysisResult, CaseResult, EnvelopeField, EnvelopeMode,
  EnvelopeModeResult, EnvelopeRequest,
} from '../core/types.js';

const RESULTANT_KEYS = ['Mx', 'My', 'Mxy', 'Qx', 'Qy', 'Nx', 'Ny', 'Nxy'] as const;
type ResultantKey = typeof RESULTANT_KEYS[number];

function resultById(result: AnalysisResult, id: string): CaseResult {
  const value = result.loadCases[id] ?? result.combinations[id];
  if (!value) throw new InternalError(`Envelope references unavailable result ${JSON.stringify(id)}`);
  return value;
}

function createEnvelopeField(values: ArrayLike<number>): EnvelopeField {
  return {
    values: Float64Array.from(values),
    governingSourceIndices: new Uint32Array(values.length),
  };
}

function shouldReplace(current: number, candidate: number, mode: EnvelopeMode): boolean {
  if (mode === 'min') return candidate < current;
  if (mode === 'max') return candidate > current;
  return Math.abs(candidate) > Math.abs(current);
}

function updateEnvelopeField(
  field: EnvelopeField,
  candidate: ArrayLike<number>,
  sourceIndex: number,
  mode: EnvelopeMode
): void {
  if (candidate.length !== field.values.length) throw new InternalError(`Envelope source result lengths do not match`);
  for (let i = 0; i < candidate.length; i++) {
    if (shouldReplace(field.values[i], candidate[i], mode)) {
      field.values[i] = candidate[i];
      field.governingSourceIndices[i] = sourceIndex;
    }
  }
}

function flattenElementResultants(elementResults: NonNullable<CaseResult['elementResults']>): {
  elementIds: Int32Array;
  gaussPointOffsets: Int32Array;
  xi: Float64Array;
  eta: Float64Array;
  fields: Record<ResultantKey, Float64Array>;
} {
  const elementIds = new Int32Array(elementResults.length);
  const gaussPointOffsets = new Int32Array(elementResults.length + 1);
  for (let i = 0; i < elementResults.length; i++) {
    elementIds[i] = elementResults[i].elementId;
    gaussPointOffsets[i + 1] = gaussPointOffsets[i] + elementResults[i].gaussPoints.length;
  }
  const pointCount = gaussPointOffsets[elementResults.length];
  const xi = new Float64Array(pointCount);
  const eta = new Float64Array(pointCount);
  const fields = Object.fromEntries(
    RESULTANT_KEYS.map(key => [key, new Float64Array(pointCount)])
  ) as Record<ResultantKey, Float64Array>;
  let point = 0;
  for (const element of elementResults) {
    for (const gaussPoint of element.gaussPoints) {
      xi[point] = gaussPoint.xi;
      eta[point] = gaussPoint.eta;
      for (const key of RESULTANT_KEYS) fields[key][point] = gaussPoint[key];
      point++;
    }
  }
  return { elementIds, gaussPointOffsets, xi, eta, fields };
}

function sameIntArray(a: Int32Array, b: Int32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameReactionLayout(actual: CaseResult, expected: CaseResult): boolean {
  if (actual.reactions.length !== expected.reactions.length) return false;
  for (let i = 0; i < actual.reactions.length; i++) {
    const a = actual.reactions[i], b = expected.reactions[i];
    const sameDirection = a.direction === undefined && b.direction === undefined ||
      a.direction !== undefined && b.direction !== undefined &&
      a.direction.every((value, axis) => value === b.direction![axis]);
    if (a.nodeId !== b.nodeId || a.dof !== b.dof || !sameDirection) return false;
  }
  return true;
}

/** Builds packed component-wise extrema while retaining governing source indices. */
export function buildEnvelope(
  envelopeRequest: EnvelopeRequest,
  result: AnalysisResult
): AnalysisEnvelope {
  const sources = envelopeRequest.sourceIds.map(id => resultById(result, id));
  const first = sources[0];
  const firstReactionValues = Float64Array.from(first.reactions.map(reaction => reaction.value));
  const modes: Partial<Record<EnvelopeMode, EnvelopeModeResult>> = {};
  let firstElementData: ReturnType<typeof flattenElementResultants> | undefined;
  if (first.elementResults) firstElementData = flattenElementResultants(first.elementResults);

  for (const mode of envelopeRequest.modes) {
    const modeResult: EnvelopeModeResult = {
      displacements: createEnvelopeField(first.displacements),
      reactions: createEnvelopeField(firstReactionValues),
    };
    if (firstElementData) {
      modeResult.elementResultants = {
        Mx: createEnvelopeField(firstElementData.fields.Mx),
        My: createEnvelopeField(firstElementData.fields.My),
        Mxy: createEnvelopeField(firstElementData.fields.Mxy),
        Qx: createEnvelopeField(firstElementData.fields.Qx),
        Qy: createEnvelopeField(firstElementData.fields.Qy),
        Nx: createEnvelopeField(firstElementData.fields.Nx),
        Ny: createEnvelopeField(firstElementData.fields.Ny),
        Nxy: createEnvelopeField(firstElementData.fields.Nxy),
      };
    }
    modes[mode] = modeResult;
  }

  for (let sourceIndex = 1; sourceIndex < sources.length; sourceIndex++) {
    const source = sources[sourceIndex];
    if (!sameReactionLayout(source, first)) {
      throw new InternalError(`Envelope source reaction layouts do not match`);
    }
    const reactionValues = Float64Array.from(source.reactions.map(reaction => reaction.value));
    let elementData: ReturnType<typeof flattenElementResultants> | undefined;
    if (firstElementData) {
      if (!source.elementResults) throw new InternalError(`Envelope source is missing element results`);
      elementData = flattenElementResultants(source.elementResults);
      if (!sameIntArray(elementData.elementIds, firstElementData.elementIds) ||
          !sameIntArray(elementData.gaussPointOffsets, firstElementData.gaussPointOffsets)) {
        throw new InternalError(`Envelope source element layouts do not match`);
      }
    }
    for (const mode of envelopeRequest.modes) {
      const modeResult = modes[mode]!;
      updateEnvelopeField(modeResult.displacements, source.displacements, sourceIndex, mode);
      updateEnvelopeField(modeResult.reactions, reactionValues, sourceIndex, mode);
      if (modeResult.elementResultants && elementData) {
        for (const key of RESULTANT_KEYS) {
          updateEnvelopeField(modeResult.elementResultants[key], elementData.fields[key], sourceIndex, mode);
        }
      }
    }
  }

  return {
    id: envelopeRequest.id,
    sourceIds: [...envelopeRequest.sourceIds],
    reactionLayout: first.reactions.map(({ value: _value, ...layout }) => layout),
    ...(firstElementData && {
      elementLayout: {
        elementIds: firstElementData.elementIds,
        gaussPointOffsets: firstElementData.gaussPointOffsets,
        xi: firstElementData.xi,
        eta: firstElementData.eta,
      },
    }),
    modes,
  };
}
