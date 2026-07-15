/**
 * Node.js worker_threads entry point.
 *
 * Post `{ type: 'analyze', request }`; responses are `progress`, `result`, or
 * `error`, matching the browser-worker protocol.
 */
import { parentPort } from 'node:worker_threads';
import { serializeXShellError } from '../core/errors.js';
import { AnalysisRequest, AnalysisResult } from '../core/types.js';
import { analyzeInline } from '../api.js';

type WorkerMessage = { type: 'analyze'; request: AnalysisRequest };

function resultBuffers(result: AnalysisResult): ArrayBuffer[] {
  const buffers: ArrayBuffer[] = [];
  const add = (buffer: ArrayBufferLike) => buffers.push(buffer as ArrayBuffer);
  const addField = (field: { values: Float64Array; governingSourceIndices: Uint32Array }) => {
    add(field.values.buffer);
    add(field.governingSourceIndices.buffer);
  };
  for (const collection of [result.loadCases, result.combinations]) {
    for (const caseResult of Object.values(collection)) add(caseResult.displacements.buffer);
  }
  for (const envelope of Object.values(result.envelopes)) {
    if (envelope.elementLayout) {
      add(envelope.elementLayout.elementIds.buffer);
      add(envelope.elementLayout.gaussPointOffsets.buffer);
      add(envelope.elementLayout.xi.buffer);
      add(envelope.elementLayout.eta.buffer);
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

if (parentPort) {
  const port = parentPort;
  port.on('message', async (message: WorkerMessage) => {
    if (message?.type !== 'analyze') return;
    try {
      const result = await analyzeInline(message.request, {
        onProgress: event => port.postMessage({ type: 'progress', event }),
      });
      result.metadata.executionMode = 'worker';
      port.postMessage({ type: 'result', result }, resultBuffers(result));
    } catch (error: unknown) {
      port.postMessage({ type: 'error', error: serializeXShellError(error) });
    }
  });
}
