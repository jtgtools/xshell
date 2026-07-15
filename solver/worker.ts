import { serializeXShellError, SerializedXShellError } from '../core/errors.js';
import { AnalysisProgress, AnalysisRequest, AnalysisResult } from '../core/types.js';
import { analyzeInline } from '../api.js';

type WorkerMessage = { type: 'analyze'; request: AnalysisRequest };
type WorkerResponse =
  | { type: 'result'; result: AnalysisResult }
  | { type: 'error'; error: SerializedXShellError }
  | { type: 'progress'; event: AnalysisProgress };

function postResponse(message: WorkerResponse, transferables?: Transferable[]): void {
  if (typeof self !== 'undefined' && self.postMessage) {
    self.postMessage(message, { transfer: transferables ?? [] } as any);
  }
}

function resultBuffers(result: AnalysisResult): Transferable[] {
  const buffers: Transferable[] = [];
  const addField = (field: { values: Float64Array; governingSourceIndices: Uint32Array }) => {
    buffers.push(field.values.buffer, field.governingSourceIndices.buffer);
  };
  for (const collection of [result.loadCases, result.combinations]) {
    for (const caseResult of Object.values(collection)) buffers.push(caseResult.displacements.buffer);
  }
  for (const envelope of Object.values(result.envelopes)) {
    if (envelope.elementLayout) {
      buffers.push(
        envelope.elementLayout.elementIds.buffer,
        envelope.elementLayout.gaussPointOffsets.buffer,
        envelope.elementLayout.xi.buffer,
        envelope.elementLayout.eta.buffer,
      );
    }
    for (const mode of Object.values(envelope.modes)) {
      if (!mode) continue;
      addField(mode.displacements);
      addField(mode.reactions);
      if (mode.elementResultants) {
        for (const field of Object.values(mode.elementResultants)) addField(field);
      }
    }
  }
  return buffers;
}

async function handleMessage(message: WorkerMessage): Promise<void> {
  if (message?.type !== 'analyze') return;
  try {
    const result = await analyzeInline(message.request, {
      onProgress: event => postResponse({ type: 'progress', event }),
    });
    result.metadata.executionMode = 'worker';
    postResponse({ type: 'result', result }, resultBuffers(result));
  } catch (error: unknown) {
    postResponse({ type: 'error', error: serializeXShellError(error) });
  }
}

if (typeof self !== 'undefined') {
  self.onmessage = (event: MessageEvent<WorkerMessage>) => { handleMessage(event.data); };
}
