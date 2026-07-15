import { analyzeSingle as solve } from '../utils/analyzeSingle.js';
import { generateRectMesh } from '../../core/mesh.js';
import { IsotropicMaterial, BoundaryCondition, Load } from '../../core/types.js';
import { BenchmarkResult } from '../utils/report.js';
import { navierSsPlateCenter } from '../utils/analytical.js';

const a = 1.0;
const pressure = 1000;
const material: IsotropicMaterial = { E: 200e9, nu: 0.3 };
const thickness = 0.01;
const D = material.E * thickness ** 3 / (12 * (1 - material.nu ** 2));

function ssBCs(nx: number, ny: number): BoundaryCondition[] {
  const nNodesX = nx + 1;
  const nNodesY = ny + 1;
  const bcs: BoundaryCondition[] = [];
  for (let j = 0; j < nNodesY; j++) {
    for (let i = 0; i < nNodesX; i++) {
      const onEdge = i === 0 || i === nx || j === 0 || j === ny;
      if (onEdge) {
        const nid = j * nNodesX + i;
        bcs.push({ nodeId: nid, dof: 2, value: 0 });
        bcs.push({ nodeId: nid, dof: 5, value: 0 });
      }
    }
  }
  // The bending reference permits free in-plane motion, but the full shell
  // matrix still needs its three membrane rigid-body modes removed.
  bcs.push({ nodeId: 0, dof: 0, value: 0 });
  bcs.push({ nodeId: 0, dof: 1, value: 0 });
  bcs.push({ nodeId: nx, dof: 1, value: 0 });
  return bcs;
}

export async function runSsPlate(elementType: 'MITC4' | 'DKT', nx: number): Promise<BenchmarkResult> {
  const ny = nx;
  try {
    const { nodes, elements } = generateRectMesh(a, a, nx, ny, elementType, material, thickness, 0);
    const bcs = ssBCs(nx, ny);
    const loads: Load[] = [{ type: 'pressure', elementIds: elements.map(e => e.id), value: pressure }];
    const result = await solve(nodes, elements, bcs, loads);
    const centerId = Math.floor(ny / 2) * (nx + 1) + Math.floor(nx / 2);
    const wCenter = result.displacements[6 * centerId + 2];
    const wAnalytical = Math.abs(navierSsPlateCenter(a, pressure, D, material.nu, 99, 99));
    const ratio = Math.abs(wCenter) / Math.abs(wAnalytical);
    const tol = nx >= 32 ? 0.01 : nx >= 16 ? 0.03 : nx >= 8 ? 0.08 : 0.15;
    const passed = Math.abs(ratio - 1) < tol;
    return {
      name: 'SS plate', elementType, meshSize: `${nx}×${ny}`, passed,
      metrics: [{ key: 'w_center', value: wCenter, reference: wAnalytical, ratio }],
      errors: passed ? [] : [`ratio=${ratio.toFixed(4)}, tol=${tol}`],
    };
  } catch (e: any) {
    return {
      name: 'SS plate', elementType, meshSize: `${nx}×${ny}`, passed: false,
      metrics: [], errors: [e?.message ?? String(e)],
    };
  }
}

export async function runSsPlateSuite(elementType: 'MITC4' | 'DKT'): Promise<BenchmarkResult[]> {
  return Promise.all([4, 8, 16, 32].map(nx => runSsPlate(elementType, nx)));
}
