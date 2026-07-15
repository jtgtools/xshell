import { ValidationError } from './errors.js';
import { Node, Element } from './types.js';
import { Vec3 } from './transform.js';

/**
 * Index structures for O(1) node/element lookups on the hot path (spec
 * docs/roadmap/09). Built once per pipeline stage and kept internal to the
 * object-based analyze() API.
 */
export interface PreparedModel {
  nodes: Node[];
  elements: Element[];
  /** Node by id. Throws on an unknown id. */
  getNode(id: number): Node;
  /** Element by id, or undefined. */
  getElement(id: number): Element | undefined;
  /** Element node coordinates in nodeIds order. */
  getElementCoords(element: Element): Vec3[];
}

/**
 * Builds the lookup structures. Node ids are required to be dense integers
 * 0..N−1: the whole engine numbers DOFs as 6·nodeId into vectors of length
 * 6·nodes.length, so sparse ids would silently read/write out of range —
 * rejecting them here turns a silent wrong answer into an error.
 */
export function prepareModel(nodes: Node[], elements: Element[]): PreparedModel {
  const n = nodes.length;
  const nodeById: (Node | undefined)[] = new Array(n);

  for (const node of nodes) {
    const id = node.id;
    if (!Number.isInteger(id) || id < 0 || id >= n) {
      throw new ValidationError(
        `Node ids must be dense integers 0..${n - 1} (DOF numbering is 6·nodeId), got id ${id}`
      );
    }
    if (nodeById[id] !== undefined) {
      throw new ValidationError(`Duplicate node id ${id}`);
    }
    nodeById[id] = node;
  }

  const elementById = new Map<number, Element>();
  for (const el of elements) {
    elementById.set(el.id, el);
  }

  const getNode = (id: number): Node => {
    const node = nodeById[id];
    if (node === undefined) {
      throw new ValidationError(`Node with id ${id} not found in mesh`);
    }
    return node;
  };

  return {
    nodes,
    elements,
    getNode,
    getElement: (id) => elementById.get(id),
    getElementCoords: (element) =>
      element.nodeIds.map((nid) => {
        const nd = getNode(nid);
        return [nd.x, nd.y, nd.z] as Vec3;
      }),
  };
}

/**
 * Resolves an element's node coordinates without a PreparedModel (for tests
 * and one-off callers; linear scan — do not use in loops over elements).
 */
export function resolveElementCoords(nodes: Node[], element: Element): Vec3[] {
  return element.nodeIds.map((nid) => {
    const nd = nodes.find((n) => n.id === nid);
    if (!nd) {
      throw new ValidationError(`Node with id ${nid} not found in mesh`);
    }
    return [nd.x, nd.y, nd.z] as Vec3;
  });
}
