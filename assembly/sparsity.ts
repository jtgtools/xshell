import { InternalError } from '../core/errors.js';
import { Node, Element } from '../core/types.js';

export interface CSRMatrix {
  nrows: number;
  data: Float64Array;      // non-zero values
  indices: Int32Array;     // column indices
  indptr: Int32Array;      // row start pointers, length nrows+1
}

export interface ElementSparsityMap {
  elementId: number;
  mapping: Int32Array;     // length = ndof_el * ndof_el; maps local index (i * ndof + j) to CSR data index
}

/**
 * Pre-computes the CSR sparsity pattern and element mapping offsets.
 */
export function buildSparsityPattern(
  nodes: Node[],
  elements: Element[]
): { csr: CSRMatrix; elementMaps: ElementSparsityMap[] } {
  const nNodes = nodes.length;
  const nDof = 6 * nNodes;

  // 1. Collect all row-column DOF connections from all elements
  // Max potential entries: MITC4 has 576 entries, DKT has 324 entries
  // Include every diagonal explicitly. This lets a free control/master node
  // acquire stiffness through a nodal spring or an MPC transformation even
  // when it is not referenced directly by a shell element.
  let totalEntries = nDof;
  for (const el of elements) {
    const ndof = el.type === 'MITC4' ? 24 : 18;
    totalEntries += ndof * ndof;
  }

  // To store keys: key = row * 4294967296 + col
  // We use Float64Array because safe integer limit is 9e15 and max key is ~ (6*N_nodes)*4e9
  const keys = new Float64Array(totalEntries);
  let keyIdx = 0;
  for (let dof = 0; dof < nDof; dof++) {
    keys[keyIdx++] = dof * 4294967296 + dof;
  }

  for (const el of elements) {
    const nodeIds = el.nodeIds;
    const nNodesEl = nodeIds.length;

    // Enumerate all global DOFs connected by this element
    const globalDofs = new Int32Array(nNodesEl * 6);
    for (let i = 0; i < nNodesEl; i++) {
      const nid = nodeIds[i];
      for (let d = 0; d < 6; d++) {
        globalDofs[i * 6 + d] = 6 * nid + d;
      }
    }

    const nDofEl = globalDofs.length;
    for (let i = 0; i < nDofEl; i++) {
      const r = globalDofs[i];
      for (let j = 0; j < nDofEl; j++) {
        const c = globalDofs[j];
        keys[keyIdx++] = r * 4294967296 + c;
      }
    }
  }

  // 2. Sort the keys to group by row, then col
  keys.sort();

  // 3. Remove duplicates to get unique row-col connections
  let uniqueCount = 0;
  for (let i = 0; i < keys.length; i++) {
    if (i === 0 || keys[i] !== keys[i - 1]) {
      uniqueCount++;
    }
  }

  const uniqueKeys = new Float64Array(uniqueCount);
  let uniqIdx = 0;
  for (let i = 0; i < keys.length; i++) {
    if (i === 0 || keys[i] !== keys[i - 1]) {
      uniqueKeys[uniqIdx++] = keys[i];
    }
  }

  // 4. Build CSR arrays
  const data = new Float64Array(uniqueCount);
  const indices = new Int32Array(uniqueCount);
  const indptr = new Int32Array(nDof + 1);

  indptr[0] = 0;
  let currentGlobalRow = 0;

  for (let idx = 0; idx < uniqueCount; idx++) {
    const key = uniqueKeys[idx];
    const r = Math.floor(key / 4294967296);
    const c = key % 4294967296;

    while (currentGlobalRow < r) {
      indptr[currentGlobalRow + 1] = idx;
      currentGlobalRow++;
    }

    indices[idx] = c;
  }

  while (currentGlobalRow < nDof) {
    indptr[currentGlobalRow + 1] = uniqueCount;
    currentGlobalRow++;
  }

  const csr: CSRMatrix = {
    nrows: nDof,
    data,
    indices,
    indptr,
  };

  // 5. Pre-compute scatter mapping for each element
  const elementMaps: ElementSparsityMap[] = [];

  for (const el of elements) {
    const nodeIds = el.nodeIds;
    const nNodesEl = nodeIds.length;

    const globalDofs = new Int32Array(nNodesEl * 6);
    for (let i = 0; i < nNodesEl; i++) {
      const nid = nodeIds[i];
      for (let d = 0; d < 6; d++) {
        globalDofs[i * 6 + d] = 6 * nid + d;
      }
    }

    const nDofEl = globalDofs.length;
    const mapping = new Int32Array(nDofEl * nDofEl);

    for (let i = 0; i < nDofEl; i++) {
      const r = globalDofs[i];
      const rowStart = indptr[r];
      const rowEnd = indptr[r + 1];

      for (let j = 0; j < nDofEl; j++) {
        const c = globalDofs[j];

        // Find c in indices[rowStart...rowEnd] using binary search
        let low = rowStart;
        let high = rowEnd - 1;
        let foundIdx = -1;

        while (low <= high) {
          const mid = (low + high) >> 1;
          const midCol = indices[mid];

          if (midCol === c) {
            foundIdx = mid;
            break;
          } else if (midCol < c) {
            low = mid + 1;
          } else {
            high = mid - 1;
          }
        }

        if (foundIdx === -1) {
          throw new InternalError(`Sparsity mapping error: connection row ${r}, col ${c} not pre-allocated`);
        }

        mapping[i * nDofEl + j] = foundIdx;
      }
    }

    elementMaps.push({
      elementId: el.id,
      mapping,
    });
  }

  return { csr, elementMaps };
}
