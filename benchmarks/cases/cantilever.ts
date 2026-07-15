import { analyzeSingle as solve } from '../utils/analyzeSingle.js';
import { generateRectMesh } from '../../core/mesh.js';
import { IsotropicMaterial, BoundaryCondition, Load } from '../../core/types.js';
import { BenchmarkResult } from '../utils/report.js';
import { beamTipDeflection } from '../utils/analytical.js';

const L = 10.0;
const b = 1.0;
const t = 0.1;
const P = 100;
const material: IsotropicMaterial = { E: 200e9, nu: 0.3 };
const G = material.E / (2 * (1 + material.nu));

export async function runCantilever(
  elementType: 'MITC4' | 'DKT',
  mode: 'inPlane' | 'outOfPlane',
): Promise<BenchmarkResult> {
  try {
    const nx = 40, ny = 2;
    const { nodes, elements } = generateRectMesh(L, b, nx, ny, elementType, material, t, 0);
    const nNodesX = nx + 1;

    const bcs: BoundaryCondition[] = [];
    for (let j = 0; j < ny + 1; j++) {
      const nodeId = j * nNodesX + 0;
      for (let d = 0; d < 6; d++) {
        bcs.push({ nodeId, dof: d as 0 | 1 | 2 | 3 | 4 | 5, value: 0 });
      }
    }

    const nTipNodes = ny + 1;
    const loads: Load[] = [];
    for (let j = 0; j < nTipNodes; j++) {
      const nodeId = j * nNodesX + nx;
      if (mode === 'inPlane') {
        loads.push({ type: 'nodal', nodeId, force: [0, P / nTipNodes, 0] });
      } else {
        loads.push({ type: 'nodal', nodeId, force: [0, 0, -P / nTipNodes] });
      }
    }

    const result = await solve(nodes, elements, bcs, loads);

    const centerTipId = 1 * nNodesX + nx;
    const offset = 6 * centerTipId;
    let tipDisp: number;
    let I: number;
    let key: string;

    if (mode === 'inPlane') {
      tipDisp = result.displacements[offset + 1];
      I = b ** 3 * t / 12;
      key = 'uy_tip';
    } else {
      tipDisp = result.displacements[offset + 2];
      I = b * t ** 3 / 12;
      key = 'uz_tip';
    }

    const A = b * t;
    const analytical = beamTipDeflection(L, P, material.E, I, G, A, true);
    const ratio = Math.abs(tipDisp) / Math.abs(analytical);
    const passed = Math.abs(ratio - 1) < 0.05;

    return {
      name: `Cantilever ${mode}`,
      elementType,
      meshSize: `${nx}×${ny}`,
      passed,
      metrics: [{ key, value: tipDisp, reference: analytical, ratio }],
      errors: passed ? [] : [`ratio=${ratio.toFixed(4)}`],
    };
  } catch (e: any) {
    return {
      name: `Cantilever ${mode !== undefined ? mode : 'unknown'}`,
      elementType,
      meshSize: '-',
      passed: false,
      metrics: [],
      errors: [e?.message ?? String(e)],
    };
  }
}
