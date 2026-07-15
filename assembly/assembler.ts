import { ValidationError } from '../core/errors.js';
import { Node, Element } from '../core/types.js';
import { Basis, Vec3, computeLocalBasis, transformBlockLocalToGlobal, dot, cross, norm, subtract } from '../core/transform.js';
import { prepareModel } from '../core/model.js';
import { CSRMatrix, ElementSparsityMap, buildSparsityPattern } from './sparsity.js';
import { computeMITC4PlateStiffness } from '../elements/mitc4/stiffness.js';
import { computeMITC4MembraneStiffness } from '../elements/mitc4/membrane.js';
import { computeDKTPlateStiffness } from '../elements/dkt/stiffness.js';
import { computeAllmanMembraneStiffness } from '../elements/dkt/membrane.js';

/**
 * Adds the consistent Winkler foundation matrix k·∫NᵀN dA to the element's
 * LOCAL stiffness, acting on the local transverse displacement (uz) DOFs.
 * Called before the local→global transformation, so the reaction acts along
 * the element normal e_3 for any element orientation.
 *
 * `gaussActiveMask`, when given (roadmap item 05's active-set loop), skips the
 * contribution of inactive Gauss points (lifted-off soil) entirely — point
 * order MUST match assembly/contact.ts::evaluateFoundationGaussDisplacements.
 */
function addWinklerFoundation(
  kLocal: Float64Array,
  coords: Vec3[],
  el: Element,
  basis: Basis,
  gaussActiveMask?: boolean[]
): void {
  const kf = el.foundation!.kNormal;
  if (!(kf >= 0)) {
    throw new ValidationError(`Element ${el.id}: foundation.kNormal must be >= 0, got ${kf}`);
  }
  if (kf === 0) return;

  if (el.type === 'MITC4') {
    const xy = coords.map((c) => [dot(basis.e1, c), dot(basis.e2, c)] as [number, number]);
    const gp = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
    const xiSigns = [-1, 1, 1, -1];
    const etaSigns = [-1, -1, 1, 1];

    let gpIdx = 0;
    for (const xi of gp) {
      for (const eta of gp) {
        if (gaussActiveMask && !gaussActiveMask[gpIdx++]) continue;
        const N = new Array<number>(4);
        let dx_dxi = 0, dy_dxi = 0, dx_deta = 0, dy_deta = 0;
        for (let i = 0; i < 4; i++) {
          N[i] = (1 + xi * xiSigns[i]) * (1 + eta * etaSigns[i]) / 4;
          const dNdxi = xiSigns[i] * (1 + eta * etaSigns[i]) / 4;
          const dNdeta = etaSigns[i] * (1 + xi * xiSigns[i]) / 4;
          dx_dxi += dNdxi * xy[i][0];
          dy_dxi += dNdxi * xy[i][1];
          dx_deta += dNdeta * xy[i][0];
          dy_deta += dNdeta * xy[i][1];
        }
        const detJ = dx_dxi * dy_deta - dx_deta * dy_dxi;

        for (let i = 0; i < 4; i++) {
          for (let j = 0; j < 4; j++) {
            kLocal[(6 * i + 2) * 24 + (6 * j + 2)] += kf * N[i] * N[j] * detJ;
          }
        }
      }
    }
  } else {
    const area = 0.5 * norm(cross(subtract(coords[1], coords[0]), subtract(coords[2], coords[0])));
    const pts: [number, number, number, number][] = [
      [2 / 3, 1 / 6, 1 / 6, 1 / 3],
      [1 / 6, 2 / 3, 1 / 6, 1 / 3],
      [1 / 6, 1 / 6, 2 / 3, 1 / 3],
    ];
    let gpIdx = 0;
    for (const [L1, L2, L3, wgt] of pts) {
      if (gaussActiveMask && !gaussActiveMask[gpIdx++]) continue;
      const N = [L1, L2, L3];
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          kLocal[(6 * i + 2) * 18 + (6 * j + 2)] += kf * N[i] * N[j] * wgt * area;
        }
      }
    }
  }
}

/**
 * Assembles the global stiffness matrix by scattering element stiffnesses
 * into the pre-allocated CSR structure using element mapping offsets.
 * Returns the assembled CSR matrix (data modified in place).
 */
export function assembleGlobalStiffness(
  nodes: Node[],
  elements: Element[],
  csr: CSRMatrix,
  elementMaps: ElementSparsityMap[],
  options?: { drillingPenalty?: number; foundationGaussActive?: Map<number, boolean[]> }
): CSRMatrix {
  const beta = options?.drillingPenalty ?? 0.02;
  const foundationGaussActive = options?.foundationGaussActive;
  const model = prepareModel(nodes, elements);
  const mapById = new Map<number, Int32Array>();
  for (const m of elementMaps) {
    mapById.set(m.elementId, m.mapping);
  }

  // Zero out the data array
  csr.data.fill(0);

  // Scratch buffers reused across elements (each is fully overwritten before use)
  const kLocalBuf = new Float64Array(24 * 24);
  const kGlobalBuf = new Float64Array(24 * 24);
  const blockLocal = new Float64Array(36);
  const blockGlobal = new Float64Array(36);

  for (const el of elements) {
    const mapping = mapById.get(el.id);
    if (!mapping) {
      throw new ValidationError(`No sparsity map found for element ${el.id}`);
    }

    const coords = model.getElementCoords(el);
    const basis = computeLocalBasis(coords, el);

    let kLocal: Float64Array;

    if (el.type === 'MITC4') {
      const kPlate = computeMITC4PlateStiffness(coords, el, basis);
      const kMembrane = computeMITC4MembraneStiffness(coords, el, basis, beta);
      const elDof = 24;
      kLocal = kLocalBuf;
      for (let i = 0; i < elDof * elDof; i++) {
        kLocal[i] = kPlate[i] + kMembrane[i];
      }
    } else if (el.type === 'DKT') {
      const kPlate = computeDKTPlateStiffness(coords, el, basis);
      const kMembrane = computeAllmanMembraneStiffness(coords, el, basis);
      const elDof = 18;
      kLocal = kLocalBuf;
      for (let i = 0; i < elDof * elDof; i++) {
        kLocal[i] = kPlate[i] + kMembrane[i];
      }
    } else {
      throw new ValidationError(`Unknown element type: ${(el as any).type}`);
    }

    if (el.foundation) {
      addWinklerFoundation(kLocal, coords, el, basis, foundationGaussActive?.get(el.id));
    }

    // Transform from local to global frame
    const ndof = el.type === 'MITC4' ? 24 : 18;
    const nnodes = el.nodeIds.length;

    // Build per-node 6x6 blocks and transform each
    const kGlobal = kGlobalBuf;

    for (let i = 0; i < nnodes; i++) {
      for (let j = 0; j < nnodes; j++) {
        // Extract the 6x6 block connecting node i to node j
        for (let r = 0; r < 6; r++) {
          for (let c = 0; c < 6; c++) {
            blockLocal[r * 6 + c] = kLocal[(6 * i + r) * ndof + (6 * j + c)];
          }
        }

        transformBlockLocalToGlobal(blockLocal, basis, blockGlobal);

        // Place back into the global matrix
        for (let r = 0; r < 6; r++) {
          for (let c = 0; c < 6; c++) {
            kGlobal[(6 * i + r) * ndof + (6 * j + c)] = blockGlobal[r * 6 + c];
          }
        }
      }
    }

    // Scatter kGlobal into CSR using the element mapping
    for (let idx = 0; idx < ndof * ndof; idx++) {
      const csrIdx = mapping[idx];
      csr.data[csrIdx] += kGlobal[idx];
    }
  }

  return csr;
}

/**
 * Convenience function to build sparsity and assemble in one call.
 */
export function buildAndAssemble(
  nodes: Node[],
  elements: Element[],
  options?: { drillingPenalty?: number }
): CSRMatrix {
  const { csr, elementMaps } = buildSparsityPattern(nodes, elements);
  return assembleGlobalStiffness(nodes, elements, csr, elementMaps, options);
}
