import { Node, Element, GaussPointResult, ElementResult } from '../core/types.js';
import { computeLocalBasis } from '../core/transform.js';
import { prepareModel } from '../core/model.js';
import { recoverMITC4GaussPointResults } from '../elements/mitc4/stress.js';
import { recoverDKTGaussPointResults } from '../elements/dkt/stress.js';

export function extractElementResults(
  nodes: Node[],
  elements: Element[],
  displacements: Float64Array
): { elementResults: ElementResult[]; elementGaussResults: Map<number, GaussPointResult[]> } {
  const elementResults: ElementResult[] = [];
  const elementGaussResults: Map<number, GaussPointResult[]> = new Map();
  const model = prepareModel(nodes, elements);

  for (const el of elements) {
    const coords = model.getElementCoords(el);
    const basis = computeLocalBasis(coords, el);

    let gps: GaussPointResult[];
    if (el.type === 'MITC4') {
      gps = recoverMITC4GaussPointResults(coords, el, basis, displacements);
    } else {
      gps = recoverDKTGaussPointResults(coords, el, basis, displacements);
    }

    elementResults.push({ elementId: el.id, gaussPoints: gps });
    elementGaussResults.set(el.id, gps);
  }

  return { elementResults, elementGaussResults };
}
