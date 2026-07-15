import { Element } from './types.js';

type Direction = -1 | 1;
type FlipParity = 0 | 1;

interface EdgeIncidence {
  elementId: number;
  direction: Direction;
}

interface EdgeBucket {
  lo: number;
  hi: number;
  incidences: EdgeIncidence[];
}

interface Adjacency {
  elementId: number;
  elementOrder: number;
  requiredFlip: FlipParity;
  edgeLo: number;
  edgeHi: number;
}

const BYTE_VALUES = 256;
const FLOAT64_BYTES = 8;

export interface MeshOrientationResult {
  errors: string[];
  warnings: string[];
}

function edgeKey(lo: number, hi: number, nodeCount: number): number | string {
  if (nodeCount <= Math.floor(Math.sqrt(Number.MAX_SAFE_INTEGER))) {
    return lo * nodeCount + hi;
  }
  return `${lo}:${hi}`;
}

function radixSortBy<T>(items: readonly T[], key: (item: T) => number): T[] {
  const keyBytes = new Uint8Array(items.length * FLOAT64_BYTES);
  const keyBuffer = new ArrayBuffer(FLOAT64_BYTES);
  const keyView = new DataView(keyBuffer);
  const bytes = new Uint8Array(keyBuffer);

  for (let index = 0; index < items.length; index++) {
    keyView.setFloat64(0, key(items[index]), false);
    const negative = (bytes[0] & 0x80) !== 0;
    const offset = index * FLOAT64_BYTES;
    for (let byte = 0; byte < FLOAT64_BYTES; byte++) {
      // Invert negatives and flip the positive sign bit so unsigned byte order
      // matches finite numeric order and totally orders non-finite bit patterns.
      keyBytes[offset + byte] = negative
        ? bytes[byte] ^ 0xff
        : bytes[byte] ^ (byte === 0 ? 0x80 : 0);
    }
  }

  let source = new Uint32Array(items.length);
  let target = new Uint32Array(items.length);
  for (let index = 0; index < items.length; index++) source[index] = index;
  const counts = new Uint32Array(BYTE_VALUES);

  for (let byte = FLOAT64_BYTES - 1; byte >= 0; byte--) {
    counts.fill(0);
    for (const index of source) {
      counts[keyBytes[index * FLOAT64_BYTES + byte]]++;
    }

    let offset = 0;
    for (let digit = 0; digit < BYTE_VALUES; digit++) {
      const count = counts[digit];
      counts[digit] = offset;
      offset += count;
    }
    for (const index of source) {
      const digit = keyBytes[index * FLOAT64_BYTES + byte];
      target[counts[digit]++] = index;
    }

    [source, target] = [target, source];
  }

  const sorted = new Array<T>(items.length);
  for (let index = 0; index < source.length; index++) {
    sorted[index] = items[source[index]];
  }
  return sorted;
}

function insertAdjacency(links: Adjacency[], link: Adjacency): void {
  // Valid DKT/MITC4 connectivity bounds each list to three/four entries.
  let index = links.length;
  while (index > 0) {
    const previous = links[index - 1];
    const followsPrevious =
      previous.elementOrder < link.elementOrder ||
      (previous.elementOrder === link.elementOrder && previous.edgeLo < link.edgeLo) ||
      (previous.elementOrder === link.elementOrder && previous.edgeLo === link.edgeLo &&
        previous.edgeHi <= link.edgeHi);
    if (followsPrevious) break;
    links[index] = previous;
    index--;
  }
  links[index] = link;
}

/**
 * Checks winding consistency using connectivity only. Inputs must already have
 * structurally valid element connectivity and dense node IDs.
 */
export function checkMeshOrientation(
  elements: Element[],
  nodeCount: number,
): MeshOrientationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const buckets = new Map<number | string, EdgeBucket>();
  const sortedElements = radixSortBy(elements, (element) => element.id);

  for (const el of sortedElements) {
    for (let i = 0; i < el.nodeIds.length; i++) {
      const from = el.nodeIds[i];
      const to = el.nodeIds[(i + 1) % el.nodeIds.length];
      const lo = Math.min(from, to);
      const hi = Math.max(from, to);
      const key = edgeKey(lo, hi, nodeCount);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { lo, hi, incidences: [] };
        buckets.set(key, bucket);
      }
      bucket.incidences.push({
        elementId: el.id,
        direction: from === lo ? 1 : -1,
      });
    }
  }

  const edgesByHi = radixSortBy([...buckets.values()], (edge) => edge.hi);
  const edges = radixSortBy(edgesByHi, (edge) => edge.lo);
  const adjacency = new Map<number, Adjacency[]>();
  const elementOrder = new Map<number, number>();
  for (let index = 0; index < sortedElements.length; index++) {
    adjacency.set(sortedElements[index].id, []);
    elementOrder.set(sortedElements[index].id, index);
  }

  for (const edge of edges) {
    if (edge.incidences.length > 2) {
      const ids = edge.incidences.map((incidence) => incidence.elementId);
      warnings.push(
        `Non-manifold edge ${edge.lo}-${edge.hi} is shared by Elements ${ids.join(', ')}; ` +
        'winding consistency is not checked across this edge',
      );
      continue;
    }
    if (edge.incidences.length !== 2) continue;

    const [a, b] = edge.incidences;
    const requiredFlip: FlipParity = a.direction === b.direction ? 1 : 0;
    if (requiredFlip === 1) {
      errors.push(
        `Inconsistent element winding: Elements ${a.elementId} and ${b.elementId} ` +
        `traverse shared edge ${edge.lo}-${edge.hi} in the same direction; ` +
        'reverse the complete node order of one element',
      );
    }
    insertAdjacency(adjacency.get(a.elementId)!, {
      elementId: b.elementId,
      elementOrder: elementOrder.get(b.elementId)!,
      requiredFlip,
      edgeLo: edge.lo,
      edgeHi: edge.hi,
    });
    insertAdjacency(adjacency.get(b.elementId)!, {
      elementId: a.elementId,
      elementOrder: elementOrder.get(a.elementId)!,
      requiredFlip,
      edgeLo: edge.lo,
      edgeHi: edge.hi,
    });
  }

  const parity = new Map<number, FlipParity>();
  for (const root of sortedElements) {
    if (parity.has(root.id)) continue;
    parity.set(root.id, 0);
    const queue = [root.id];
    let queueIndex = 0;
    let contradiction: { from: number; to: number; edgeLo: number; edgeHi: number } | undefined;

    while (queueIndex < queue.length) {
      const current = queue[queueIndex++];
      const currentParity = parity.get(current)!;
      for (const link of adjacency.get(current)!) {
        const expected = (currentParity ^ link.requiredFlip) as FlipParity;
        const assigned = parity.get(link.elementId);
        if (assigned === undefined) {
          parity.set(link.elementId, expected);
          queue.push(link.elementId);
        } else if (assigned !== expected && !contradiction) {
          contradiction = {
            from: current,
            to: link.elementId,
            edgeLo: link.edgeLo,
            edgeHi: link.edgeHi,
          };
        }
      }
    }

    if (contradiction) {
      const fromFirst =
        elementOrder.get(contradiction.from)! < elementOrder.get(contradiction.to)!;
      const first = fromFirst ? contradiction.from : contradiction.to;
      const second = fromFirst ? contradiction.to : contradiction.from;
      errors.push(
        `Non-orientable element patch detected at shared edge ` +
        `${contradiction.edgeLo}-${contradiction.edgeHi} between Elements ${first} and ${second}; ` +
        'no consistent winding assignment exists',
      );
    }
  }

  return { errors, warnings };
}
