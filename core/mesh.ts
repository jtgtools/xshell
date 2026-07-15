import { ValidationError } from './errors.js';
import { Node, Element, Material, MeshInput, ValidationResult } from './types.js';
import { computeLocalBasis, subtract, norm, dot, cross } from './transform.js';
import { SpatialHash } from './spatialHash.js';
import { isOrthotropic } from './constitutive.js';
import { checkMeshOrientation } from './quality.js';

// Q4 shape function derivatives for Jacobian calculation
function getQ4Derivatives(xi: number, eta: number): { dNdxi: number[]; dNdeta: number[] } {
  const xiSigns = [-1, 1, 1, -1];
  const etaSigns = [-1, -1, 1, 1];

  const dNdxi = new Array(4);
  const dNdeta = new Array(4);

  for (let i = 0; i < 4; i++) {
    dNdxi[i] = xiSigns[i] * (1 + eta * etaSigns[i]) / 4;
    dNdeta[i] = etaSigns[i] * (1 + xi * xiSigns[i]) / 4;
  }

  return { dNdxi, dNdeta };
}

// Jacobian evaluation points (Gauss points + MITC4 tying points) with their
// Q4 shape-function derivatives — all constants, precomputed once.
const JACOBIAN_EVAL_POINTS = [
  { xi: -1 / Math.sqrt(3), eta: -1 / Math.sqrt(3), name: 'Gauss point' },
  { xi:  1 / Math.sqrt(3), eta: -1 / Math.sqrt(3), name: 'Gauss point' },
  { xi:  1 / Math.sqrt(3), eta:  1 / Math.sqrt(3), name: 'Gauss point' },
  { xi: -1 / Math.sqrt(3), eta:  1 / Math.sqrt(3), name: 'Gauss point' },
  { xi:  0, eta: -1, name: 'Tying point A' },
  { xi:  0, eta:  1, name: 'Tying point B' },
  { xi: -1, eta:  0, name: 'Tying point C' },
  { xi:  1, eta:  0, name: 'Tying point D' },
].map((pt) => ({ ...pt, ...getQ4Derivatives(pt.xi, pt.eta) }));

/**
 * Validates the mesh configuration for structural and geometric errors.
 */
export function validateMesh(nodes: Node[], elements: Element[]): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. Node ID Uniqueness + density (DOF numbering is 6·nodeId into vectors
  // of length 6·N — non-dense ids would silently index out of range; see §3.1)
  const nodeIds = new Set<number>();
  const outOfRangeIds: number[] = [];
  for (const node of nodes) {
    if (nodeIds.has(node.id)) {
      errors.push(`Duplicate Node ID found: ${node.id}`);
    }
    nodeIds.add(node.id);
    if (!Number.isInteger(node.id) || node.id < 0 || node.id >= nodes.length) {
      outOfRangeIds.push(node.id);
    }
  }
  if (outOfRangeIds.length > 0) {
    const shown = outOfRangeIds.slice(0, 10).join(', ');
    const more = outOfRangeIds.length > 10 ? ` (+${outOfRangeIds.length - 10} more)` : '';
    errors.push(`Node ids must be dense integers 0..${nodes.length - 1} (DOF numbering is 6·nodeId); out of range: ${shown}${more}`);
  }

  // 2. Element ID Uniqueness + duplicate connectivity (same node set in any
  // order — duplicated elements silently double the stiffness)
  const elementIds = new Set<number>();
  const connectivity = new Map<string, number>();
  for (const el of elements) {
    if (elementIds.has(el.id)) {
      errors.push(`Duplicate Element ID found: ${el.id}`);
    }
    elementIds.add(el.id);

    const key = [...el.nodeIds].sort((a, b) => a - b).join(',');
    const prev = connectivity.get(key);
    if (prev !== undefined) {
      errors.push(`Duplicate elements: Element ${el.id} connects the same nodes as Element ${prev} (stiffness would be silently doubled)`);
    } else {
      connectivity.set(key, el.id);
    }
  }

  // Cache nodes by ID for fast lookup
  const nodeMap = new Map<number, Node>();
  for (const node of nodes) {
    nodeMap.set(node.id, node);
  }

  // 3. Coincident nodes — spatial hash, O(N) expected (spec §7.2).
  // Tolerance is relative to the model scale with an absolute floor: a fixed
  // 1e-12 m is meaningless for meshes in millimeters or kilometers.
  if (nodes.length > 1) {
    let diag2 = 0;
    {
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const n of nodes) {
        if (n.x < minX) minX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.z < minZ) minZ = n.z;
        if (n.x > maxX) maxX = n.x;
        if (n.y > maxY) maxY = n.y;
        if (n.z > maxZ) maxZ = n.z;
      }
      diag2 = (maxX - minX) ** 2 + (maxY - minY) ** 2 + (maxZ - minZ) ** 2;
    }
    const bboxDiag = Math.sqrt(diag2);
    const tol = Math.max(1e-12, 1e-9 * bboxDiag);
    // Aim for ~1 node per cell. Shell meshes are (near-)planar, so scale the
    // cell size for a surface distribution: √N cells across the diagonal
    // (diag/cbrt(N) would pack ~N^(1/3) nodes per cell on a flat mesh).
    // Never below the tolerance — the ±1-cell sweep must cover it;
    // diag/√N ≥ 1e-9·diag for any N < 10^18.
    const cellSize = Math.max(tol, bboxDiag / Math.sqrt(nodes.length));

    const hash = new SpatialHash(nodes, cellSize);
    const tol2 = tol * tol;
    const MAX_COINCIDENT_REPORTS = 100;
    let reported = 0;
    hash.forEachNeighborPair((i, j) => {
      const n1 = nodes[i];
      const n2 = nodes[j];
      const d2 = (n1.x - n2.x) ** 2 + (n1.y - n2.y) ** 2 + (n1.z - n2.z) ** 2;
      if (d2 < tol2) {
        errors.push(`Coincident nodes found: Node ${n1.id} and Node ${n2.id} are too close (distance = ${Math.sqrt(d2).toExponential()} m, tolerance = ${tol.toExponential()} m)`);
        if (++reported >= MAX_COINCIDENT_REPORTS) {
          errors.push(`(further coincident-node reports suppressed after ${MAX_COINCIDENT_REPORTS})`);
          return true;
        }
      }
      return false;
    });
  }

  // 3b. Free nodes (referenced by no element) — guaranteed singular DOFs
  // unless every DOF is constrained/sprung, which validateMesh cannot see,
  // so this is a warning rather than an error.
  {
    const referenced = new Set<number>();
    for (const el of elements) {
      for (const nid of el.nodeIds) referenced.add(nid);
    }
    const free: number[] = [];
    for (const node of nodes) {
      if (!referenced.has(node.id)) free.push(node.id);
    }
    if (free.length > 0) {
      const shown = free.slice(0, 20).join(', ');
      const more = free.length > 20 ? ` (+${free.length - 20} more)` : '';
      warnings.push(`${free.length} node(s) referenced by no element: ${shown}${more} — their DOFs are singular unless fully constrained`);
    }
  }

  // 4. Element Checks
  for (const el of elements) {
    // 4.1 Referenced nodeIds exist
    const elNodes: Node[] = [];
    let missingNode = false;
    for (const nid of el.nodeIds) {
      const node = nodeMap.get(nid);
      if (!node) {
        errors.push(`Element ${el.id} references non-existent Node ID: ${nid}`);
        missingNode = true;
      } else {
        elNodes.push(node);
      }
    }
    if (missingNode) continue; // Skip further checks for this element if it has missing nodes

    // 4.2 Type and node count matching
    if (el.type === 'MITC4') {
      if (el.nodeIds.length !== 4) {
        errors.push(`MITC4 Element ${el.id} must have exactly 4 nodes, got ${el.nodeIds.length}`);
        continue;
      }
    } else if (el.type === 'DKT') {
      if (el.nodeIds.length !== 3) {
        errors.push(`DKT Element ${el.id} must have exactly 3 nodes, got ${el.nodeIds.length}`);
        continue;
      }
    } else {
      errors.push(`Element ${el.id} has unsupported type: ${el.type}`);
      continue;
    }

    // 4.3 Element edge lengths and aspect ratio
    const coords = elNodes.map((n) => [n.x, n.y, n.z] as [number, number, number]);
    const numNodes = el.type === 'MITC4' ? 4 : 3;
    const edgeLengths: number[] = [];

    for (let i = 0; i < numNodes; i++) {
      const p1 = coords[i];
      const p2 = coords[(i + 1) % numNodes];
      edgeLengths.push(norm(subtract(p2, p1)));
    }

    const minEdge = Math.min(...edgeLengths);
    const maxEdge = Math.max(...edgeLengths);

    if (minEdge < 1e-12) {
      errors.push(`Element ${el.id} has degenerate edge of length < 1e-12 m`);
      continue;
    }

    const aspectRatio = maxEdge / minEdge;
    if (aspectRatio > 100) {
      warnings.push(`Element ${el.id} aspect ratio is high: ${aspectRatio.toFixed(1)} (recommended < 100)`);
    }

    // 4.4 Coplanarity check (MITC4 only, ε_planarity = 1e-4)
    let localBasis;
    try {
      localBasis = computeLocalBasis(coords, el);
    } catch (err: any) {
      errors.push(`Element ${el.id} local basis computation failed: ${err.message}`);
      continue;
    }

    if (el.type === 'MITC4') {
      const [x1, x2, x3, x4] = coords;
      const centroid: [number, number, number] = [
        (x1[0] + x2[0] + x3[0] + x4[0]) / 4,
        (x1[1] + x2[1] + x3[1] + x4[1]) / 4,
        (x1[2] + x2[2] + x3[2] + x4[2]) / 4,
      ];

      // Max distance to plane
      let maxDist = 0;
      for (const pt of coords) {
        const dist = Math.abs(dot(subtract(pt, centroid), localBasis.e3));
        if (dist > maxDist) maxDist = dist;
      }

      const planarityTol = 1e-4 * minEdge;
      if (maxDist > planarityTol) {
        errors.push(
          `MITC4 Element ${el.id} is non-coplanar: maximum node distance to plane is ${maxDist.toExponential()} m, tolerance is ${planarityTol.toExponential()} m`
        );
      }
    }

    // 4.5 Area Check
    let area = 0;
    if (el.type === 'DKT') {
      const [x1, x2, x3] = coords;
      const v12 = subtract(x2, x1);
      const v13 = subtract(x3, x1);
      area = 0.5 * norm(cross(v12, v13));
    } else { // MITC4
      const [x1, x2, x3, x4] = coords;
      // Area of triangle 1-2-3
      const a123 = 0.5 * norm(cross(subtract(x2, x1), subtract(x3, x1)));
      // Area of triangle 1-3-4
      const a134 = 0.5 * norm(cross(subtract(x3, x1), subtract(x4, x1)));
      area = a123 + a134;

      // Check for concave quad or self-intersection
      const a124 = 0.5 * norm(cross(subtract(x2, x1), subtract(x4, x1)));
      const a234 = 0.5 * norm(cross(subtract(x3, x2), subtract(x4, x2)));
      // For a convex quad, the sum of any opposite triangle splits should be equal
      if (Math.abs(area - (a124 + a234)) > 1e-7 * area) {
        errors.push(`MITC4 Element ${el.id} is degenerate, self-intersecting, or concave`);
      }
    }

    if (area < 1e-18) {
      errors.push(`Element ${el.id} area is zero or near-zero: ${area.toExponential()} m² (minimum is 1e-18 m²)`);
      continue;
    }

    // 4.5b Stiffness modifiers and foundation sanity
    if (el.modifiers) {
      for (const key of ['membrane', 'bending', 'shear'] as const) {
        const v = el.modifiers[key];
        if (v !== undefined && !(v > 0)) {
          errors.push(`Element ${el.id} stiffness modifier '${key}' must be > 0, got ${v}`);
        }
      }
    }
    if (el.foundation !== undefined && !(el.foundation.kNormal >= 0)) {
      errors.push(`Element ${el.id} foundation.kNormal must be >= 0, got ${el.foundation.kNormal}`);
    }

    // 4.5c Orthotropic material sanity (roadmap item 06)
    if (isOrthotropic(el.material)) {
      const m = el.material;
      if (!(m.E1 > 0)) errors.push(`Element ${el.id} orthotropic material E1 must be > 0, got ${m.E1}`);
      if (!(m.E2 > 0)) errors.push(`Element ${el.id} orthotropic material E2 must be > 0, got ${m.E2}`);
      if (!(m.G12 > 0)) errors.push(`Element ${el.id} orthotropic material G12 must be > 0, got ${m.G12}`);
      if (m.G13 !== undefined && !(m.G13 > 0)) errors.push(`Element ${el.id} orthotropic material G13 must be > 0, got ${m.G13}`);
      if (m.G23 !== undefined && !(m.G23 > 0)) errors.push(`Element ${el.id} orthotropic material G23 must be > 0, got ${m.G23}`);
      if (m.E1 > 0 && m.E2 > 0) {
        const nu21 = (m.nu12 * m.E2) / m.E1;
        const denom = 1 - m.nu12 * nu21;
        if (!(denom > 0)) {
          errors.push(
            `Element ${el.id} orthotropic material is unstable: 1 - nu12*nu21 = ${denom} must be > 0 ` +
            `(nu12=${m.nu12}, nu21=${nu21.toFixed(6)} derived from nu12*E2/E1)`
          );
        }
      }
    }

    // 4.6 Jacobian Determinant checks for MITC4
    if (el.type === 'MITC4') {
      // Transform node coordinates to local 2D frame
      const localX: number[] = new Array(4);
      const localY: number[] = new Array(4);
      for (let i = 0; i < 4; i++) {
        localX[i] = dot(localBasis.e1, coords[i]);
        localY[i] = dot(localBasis.e2, coords[i]);
      }

      let minDetJ = Infinity;
      let maxDetJ = -Infinity;

      for (const pt of JACOBIAN_EVAL_POINTS) {
        const { dNdxi, dNdeta } = pt;
        let dx_dxi = 0;
        let dy_dxi = 0;
        let dx_deta = 0;
        let dy_deta = 0;

        for (let i = 0; i < 4; i++) {
          dx_dxi += dNdxi[i] * localX[i];
          dy_dxi += dNdxi[i] * localY[i];
          dx_deta += dNdeta[i] * localX[i];
          dy_deta += dNdeta[i] * localY[i];
        }

        const detJ = dx_dxi * dy_deta - dx_deta * dy_dxi;
        if (detJ < minDetJ) minDetJ = detJ;
        if (detJ > maxDetJ) maxDetJ = detJ;

        if (detJ <= 0) {
          errors.push(`MITC4 Element ${el.id} has non-positive Jacobian determinant ${detJ.toExponential()} at ${pt.name} (xi=${pt.xi.toFixed(3)}, eta=${pt.eta.toFixed(3)}). Nodes may be ordered clockwise.`);
          break; // Stop evaluating this element
        }
      }

      // Check condition number / shape warnings if appropriate
      if (minDetJ > 0 && maxDetJ / minDetJ > 1000) {
        warnings.push(`MITC4 Element ${el.id} Jacobian condition number is high: ${(maxDetJ / minDetJ).toFixed(1)} (distorted element)`);
      }
    }
  }

  // Winding is meaningful only after basic connectivity is known to be safe.
  // Invalid connectivity keeps its original targeted diagnostics and never
  // enters the packed-edge topology checker.
  const orientationSafe =
    elementIds.size === elements.length &&
    connectivity.size === elements.length &&
    elements.every((el) => {
      const expectedNodeCount = el.type === 'DKT' ? 3 : el.type === 'MITC4' ? 4 : -1;
      return el.nodeIds.length === expectedNodeCount &&
        new Set(el.nodeIds).size === expectedNodeCount &&
        el.nodeIds.every((nodeId) =>
          Number.isInteger(nodeId) &&
          nodeId >= 0 &&
          nodeId < nodes.length &&
          nodeMap.has(nodeId)
        );
    });

  if (orientationSafe) {
    const orientation = checkMeshOrientation(elements, nodes.length);
    errors.push(...orientation.errors);
    warnings.push(...orientation.warnings);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Generates a structured rectangular mesh with MITC4 or DKT elements.
 */
export function generateRectMesh(
  width: number,
  height: number,
  nx: number,
  ny: number,
  elementType: 'MITC4' | 'DKT',
  material: Material,
  thickness: number,
  z?: number
): { nodes: Node[]; elements: Element[] } {
  const z0 = z ?? 0;
  const nNodesX = nx + 1;
  const nNodesY = ny + 1;

  const nodes: Node[] = [];
  for (let j = 0; j < nNodesY; j++) {
    for (let i = 0; i < nNodesX; i++) {
      nodes.push({
        id: j * nNodesX + i,
        x: (i / nx) * width,
        y: (j / ny) * height,
        z: z0,
      });
    }
  }

  const elements: Element[] = [];
  let elId = 0;

  if (elementType === 'MITC4') {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const n0 = j * nNodesX + i;
        const n1 = j * nNodesX + i + 1;
        const n2 = (j + 1) * nNodesX + i + 1;
        const n3 = (j + 1) * nNodesX + i;
        elements.push({
          id: elId++,
          type: 'MITC4',
          nodeIds: [n0, n1, n2, n3],
          material: { ...material },
          thickness,
        });
      }
    }
  } else {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const n0 = j * nNodesX + i;
        const n1 = j * nNodesX + i + 1;
        const n2 = (j + 1) * nNodesX + i + 1;
        const n3 = (j + 1) * nNodesX + i;
        // Consistent diagonal: split along n0→n2
        elements.push({
          id: elId++,
          type: 'DKT',
          nodeIds: [n0, n1, n2],
          material: { ...material },
          thickness,
        });
        elements.push({
          id: elId++,
          type: 'DKT',
          nodeIds: [n0, n2, n3],
          material: { ...material },
          thickness,
        });
      }
    }
  }

  return { nodes, elements };
}

/**
 * Validates and imports mesh data from a serializable input format.
 */
export function importMesh(input: MeshInput): { nodes: Node[]; elements: Element[] } {
  const result = validateMesh(input.nodes, input.elements);
  if (!result.valid) {
    throw new ValidationError(`Mesh validation failed:\n  ${result.errors.join('\n  ')}`);
  }
  return { nodes: input.nodes, elements: input.elements };
}
