import { analyze } from '../../api.js';
import {
  AnalysisOptions, BoundaryCondition, CaseResult, Constraint, Element, Load, Node,
} from '../../core/types.js';

/** Single-case adapter for benchmark definitions; not exported by the package. */
export async function analyzeSingle(
  nodes: Node[],
  elements: Element[],
  boundaryConditions: BoundaryCondition[],
  loads: Load[],
  options?: AnalysisOptions,
  constraints?: Constraint[]
): Promise<CaseResult> {
  const result = await analyze({
    model: { nodes, elements, boundaryConditions, constraints },
    loadCases: [{ id: 'benchmark', loads }],
    options: { ...options, worker: 'off' },
  });
  return result.loadCases.benchmark;
}
