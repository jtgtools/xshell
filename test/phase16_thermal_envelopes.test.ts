import { describe, expect, it } from 'vitest';
import { analyze } from '../api.js';
import { BoundaryCondition, Material } from '../core/types.js';
import { generateRectMesh } from '../core/mesh.js';
import { temperatureToStrain } from '../core/thermal.js';

const E = 30e9;
const nu = 0.2;
const alpha = 1.0e-5;
const thickness = 0.1;
const material: Material = { E, nu, alpha };

function allFixed(nodeCount: number): BoundaryCondition[] {
  const result: BoundaryCondition[] = [];
  for (let nodeId = 0; nodeId < nodeCount; nodeId++) {
    for (let dof = 0; dof < 6; dof++) {
      result.push({ nodeId, dof: dof as 0 | 1 | 2 | 3 | 4 | 5, value: 0 });
    }
  }
  return result;
}

describe('temperature actions', () => {
  it.each(['MITC4', 'DKT'] as const)(
    'uniform temperature change gives free expansion and zero resultants (%s)',
    async type => {
      const mesh = generateRectMesh(1, 1, 1, 1, type, material, thickness);
      const boundaryConditions: BoundaryCondition[] = [];
      // Remove out-of-plane and drilling modes without restraining membrane expansion.
      for (const node of mesh.nodes) {
        for (const dof of [2, 3, 4, 5] as const) {
          boundaryConditions.push({ nodeId: node.id, dof, value: 0 });
        }
      }
      boundaryConditions.push(
        { nodeId: 0, dof: 0, value: 0 },
        { nodeId: 0, dof: 1, value: 0 },
        { nodeId: 1, dof: 1, value: 0 },
      );
      const deltaT = 30;
      const result = await analyze({
        model: { ...mesh, boundaryConditions },
        loadCases: [{
          id: 'T',
          loads: [{
            type: 'temperature',
            elementIds: mesh.elements.map(element => element.id),
            deltaTTop: deltaT,
          }],
        }],
        options: { worker: 'off', solver: 'direct', resultDetail: 'elements' },
      });
      const thermalExpansion = alpha * deltaT;
      for (const node of mesh.nodes) {
        expect(result.loadCases.T.displacements[6 * node.id])
          .toBeCloseTo(thermalExpansion * node.x, 10);
        expect(result.loadCases.T.displacements[6 * node.id + 1])
          .toBeCloseTo(thermalExpansion * node.y, 10);
      }
      const forceScale = E * thermalExpansion * thickness;
      for (const element of result.loadCases.T.elementResults!) {
        for (const point of element.gaussPoints) {
          expect(Math.abs(point.Nx) / forceScale).toBeLessThan(1e-9);
          expect(Math.abs(point.Ny) / forceScale).toBeLessThan(1e-9);
          expect(Math.abs(point.Nxy) / forceScale).toBeLessThan(1e-9);
          expect(Math.abs(point.Mx)).toBeLessThan(1e-7);
          expect(Math.abs(point.My)).toBeLessThan(1e-7);
        }
      }
    }
  );

  it.each(['MITC4', 'DKT'] as const)(
    'a free thermal gradient develops curvature with negligible moments (%s)',
    async type => {
      const nx = 2;
      const mesh = generateRectMesh(1, 1, nx, nx, type, material, thickness);
      const delta = 20;
      const curvature = alpha * delta / thickness;
      const xCorner = nx;
      const yCorner = nx * (nx + 1);
      const boundaryConditions: BoundaryCondition[] = [
        { nodeId: 0, dof: 0, value: 0 },
        { nodeId: 0, dof: 1, value: 0 },
        { nodeId: xCorner, dof: 1, value: 0 },
        { nodeId: 0, dof: 2, value: 0 },
        { nodeId: xCorner, dof: 2, value: 0 },
        { nodeId: yCorner, dof: 2, value: 0 },
        { nodeId: 0, dof: 5, value: 0 },
      ];
      const result = await analyze({
        model: { ...mesh, boundaryConditions },
        loadCases: [{
          id: 'TG',
          loads: [{
            type: 'temperature',
            elementIds: mesh.elements.map(element => element.id),
            deltaTTop: delta / 2,
            deltaTBottom: -delta / 2,
          }],
          settlements: [
            { nodeId: xCorner, dof: 2, value: -0.5 * curvature },
            { nodeId: yCorner, dof: 2, value: -0.5 * curvature },
          ],
        }],
        options: { worker: 'off', solver: 'direct', resultDetail: 'elements' },
      });
      const momentScale = E * thickness ** 3 * curvature / 12;
      for (const element of result.loadCases.TG.elementResults!) {
        for (const point of element.gaussPoints) {
          expect(Math.abs(point.Mx) / momentScale).toBeLessThan(1e-7);
          expect(Math.abs(point.My) / momentScale).toBeLessThan(1e-7);
          expect(Math.abs(point.Mxy) / momentScale).toBeLessThan(1e-7);
        }
      }
    }
  );

  it('fully restrained uniform temperature produces the analytic compression resultant', async () => {
    const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', material, thickness);
    const deltaT = 25;
    const result = await analyze({
      model: { ...mesh, boundaryConditions: allFixed(mesh.nodes.length) },
      loadCases: [{
        id: 'T',
        loads: [{ type: 'temperature', elementIds: [0], deltaTTop: deltaT }],
      }],
      options: { worker: 'off', resultDetail: 'elements' },
    });
    const expected = -E * alpha * deltaT * thickness / (1 - nu);
    for (const point of result.loadCases.T.elementResults![0].gaussPoints) {
      expect(point.Nx).toBeCloseTo(expected, 6);
      expect(point.Ny).toBeCloseTo(expected, 6);
      expect(point.Nxy).toBeCloseTo(0, 8);
      expect(point.Mx).toBeCloseTo(0, 8);
      expect(point.My).toBeCloseTo(0, 8);
    }
  });

  it('through-thickness gradient produces the analytic restrained thermal moment', async () => {
    const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', material, thickness);
    const delta = 20;
    const result = await analyze({
      model: { ...mesh, boundaryConditions: allFixed(mesh.nodes.length) },
      loadCases: [{
        id: 'TG',
        loads: [{
          type: 'temperature',
          elementIds: [0],
          deltaTTop: delta / 2,
          deltaTBottom: -delta / 2,
        }],
      }],
      options: { worker: 'off', resultDetail: 'elements' },
    });
    const expectedMoment = -E * thickness ** 2 * alpha * delta / (12 * (1 - nu));
    for (const point of result.loadCases.TG.elementResults![0].gaussPoints) {
      expect(point.Nx).toBeCloseTo(0, 8);
      expect(point.Ny).toBeCloseTo(0, 8);
      expect(point.Mx).toBeCloseTo(expectedMoment, 6);
      expect(point.My).toBeCloseTo(expectedMoment, 6);
    }
  });

  it('combines thermal strains and equivalent forces using load-case factors', async () => {
    const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', material, thickness);
    const elementIds = [0];
    const result = await analyze({
      model: { ...mesh, boundaryConditions: allFixed(mesh.nodes.length) },
      loadCases: [
        { id: 'T10', loads: [{ type: 'temperature', elementIds, deltaTTop: 10 }] },
        { id: 'T20', loads: [{ type: 'temperature', elementIds, deltaTTop: 20 }] },
      ],
      combinations: [{ id: 'TC', factors: { T10: 1.5, T20: -0.25 } }],
      options: { worker: 'off', resultDetail: 'elements', solver: 'direct' },
    });
    const effectiveTemperature = 1.5 * 10 - 0.25 * 20;
    const expected = -E * alpha * effectiveTemperature * thickness / (1 - nu);
    expect(result.combinations.TC.elementResults![0].gaussPoints[0].Nx).toBeCloseTo(expected, 6);
    expect(result.metadata.numericFactorizations).toBe(1);
  });

  it('rotates orthotropic expansion coefficients into local engineering strains', () => {
    const theta = Math.PI / 4;
    const ortho = {
      type: 'orthotropic' as const,
      E1: 30e9, E2: 10e9, nu12: 0.2, G12: 5e9,
      alpha1: 2e-6, alpha2: 10e-6,
    };
    const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', ortho, thickness);
    mesh.elements[0].materialAngle = theta;
    const state = temperatureToStrain(mesh.elements[0], 1, 1);
    expect(state.membrane[0]).toBeCloseTo(6e-6, 14);
    expect(state.membrane[1]).toBeCloseTo(6e-6, 14);
    expect(state.membrane[2]).toBeCloseTo(-8e-6, 14);
  });
});
