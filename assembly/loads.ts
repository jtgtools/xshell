import { ValidationError } from '../core/errors.js';
import {
  Element, Load, LoadCase, LoadCombination, Node, Vec3,
} from '../core/types.js';
import {
  Basis, computeLocalBasis, dot, cross, norm, subtract, transformVectorLocalToGlobal,
} from '../core/transform.js';
import { prepareModel, PreparedModel } from '../core/model.js';
import { addThermalState, temperatureToStrain, ThermalStrainState } from '../core/thermal.js';
import { computeMITC4PlateStiffness } from '../elements/mitc4/stiffness.js';
import { computeMITC4MembraneStiffness } from '../elements/mitc4/membrane.js';
import { computeDKTPlateStiffness } from '../elements/dkt/stiffness.js';
import { computeAllmanMembraneStiffness } from '../elements/dkt/membrane.js';

function getQ4ShapeFunctions(xi: number, eta: number): number[] {
  return [
    (1 - xi) * (1 - eta) / 4,
    (1 + xi) * (1 - eta) / 4,
    (1 + xi) * (1 + eta) / 4,
    (1 - xi) * (1 + eta) / 4,
  ];
}

function getQ4Derivatives(xi: number, eta: number): { dNdxi: number[]; dNdeta: number[] } {
  const xiSigns = [-1, 1, 1, -1];
  const etaSigns = [-1, -1, 1, 1];
  const dNdxi = new Array<number>(4);
  const dNdeta = new Array<number>(4);
  for (let i = 0; i < 4; i++) {
    dNdxi[i] = xiSigns[i] * (1 + eta * etaSigns[i]) / 4;
    dNdeta[i] = etaSigns[i] * (1 + xi * xiSigns[i]) / 4;
  }
  return { dNdxi, dNdeta };
}

function jacobianDeterminant(localCoords: [number, number][], xi: number, eta: number): number {
  const { dNdxi, dNdeta } = getQ4Derivatives(xi, eta);
  let dxDxi = 0, dyDxi = 0, dxDeta = 0, dyDeta = 0;
  for (let i = 0; i < 4; i++) {
    const [x, y] = localCoords[i];
    dxDxi += dNdxi[i] * x;
    dyDxi += dNdxi[i] * y;
    dxDeta += dNdeta[i] * x;
    dyDeta += dNdeta[i] * y;
  }
  const det = dxDxi * dyDeta - dxDeta * dyDxi;
  if (det <= 0) throw new ValidationError(`Jacobian determinant is non-positive (${det}) at (${xi}, ${eta})`);
  return det;
}

/** Adds a uniform global translational load per unit element area. */
function addElementSurfaceVector(
  F: Float64Array,
  el: Element,
  coords: [number, number, number][],
  vector: Vec3,
  knownBasis?: Basis
): void {
  if (el.type === 'MITC4') {
    const basis = knownBasis ?? computeLocalBasis(coords, el);
    const local = coords.map(c => [dot(basis.e1, c), dot(basis.e2, c)] as [number, number]);
    const gp = [-1 / Math.sqrt(3), 1 / Math.sqrt(3)];
    for (const xi of gp) {
      for (const eta of gp) {
        const detJ = jacobianDeterminant(local, xi, eta);
        const N = getQ4ShapeFunctions(xi, eta);
        for (let i = 0; i < 4; i++) {
          const base = 6 * el.nodeIds[i];
          const scale = N[i] * detJ;
          F[base] += vector[0] * scale;
          F[base + 1] += vector[1] * scale;
          F[base + 2] += vector[2] * scale;
        }
      }
    }
    return;
  }

  const area = 0.5 * norm(cross(subtract(coords[1], coords[0]), subtract(coords[2], coords[0])));
  // Three-point integration of the linear triangle. This reduces to area/3 per node.
  const pts: [number, number, number, number][] = [
    [2 / 3, 1 / 6, 1 / 6, 1 / 3],
    [1 / 6, 2 / 3, 1 / 6, 1 / 3],
    [1 / 6, 1 / 6, 2 / 3, 1 / 3],
  ];
  for (const [L1, L2, L3, weight] of pts) {
    const N = [L1, L2, L3];
    for (let i = 0; i < 3; i++) {
      const base = 6 * el.nodeIds[i];
      const scale = N[i] * weight * area;
      F[base] += vector[0] * scale;
      F[base + 1] += vector[1] * scale;
      F[base + 2] += vector[2] * scale;
    }
  }
}

function addThermalEquivalentLoad(
  F: Float64Array,
  element: Element,
  model: PreparedModel,
  state: ThermalStrainState
): void {
  const coords = model.getElementCoords(element);
  const basis = computeLocalBasis(coords, element);
  const origin = coords[0];
  const local = coords.map(coord => {
    const relative = subtract(coord, origin);
    return [dot(basis.e1, relative), dot(basis.e2, relative)] as [number, number];
  });
  const ndof = 6 * element.nodeIds.length;
  const membraneDisplacement = new Float64Array(ndof);
  const bendingDisplacement = new Float64Array(ndof);
  const [ex, ey, gammaXY] = state.membrane;
  const [kx, ky, kxy] = state.curvature;
  for (let node = 0; node < element.nodeIds.length; node++) {
    const [x, y] = local[node];
    membraneDisplacement[6 * node] = ex * x + 0.5 * gammaXY * y;
    membraneDisplacement[6 * node + 1] = ey * y + 0.5 * gammaXY * x;
    bendingDisplacement[6 * node + 2] =
      -0.5 * kx * x * x - 0.5 * ky * y * y - 0.5 * kxy * x * y;
    bendingDisplacement[6 * node + 3] = -ky * y - 0.5 * kxy * x;
    bendingDisplacement[6 * node + 4] = kx * x + 0.5 * kxy * y;
  }

  const hasMembrane = state.membrane.some(value => value !== 0);
  const hasCurvature = state.curvature.some(value => value !== 0);
  const membraneK = hasMembrane
    ? (element.type === 'MITC4'
      ? computeMITC4MembraneStiffness(coords, element, basis)
      : computeAllmanMembraneStiffness(coords, element, basis))
    : undefined;
  const plateK = hasCurvature
    ? (element.type === 'MITC4'
      ? computeMITC4PlateStiffness(coords, element, basis)
      : computeDKTPlateStiffness(coords, element, basis))
    : undefined;
  const localForce = new Float64Array(ndof);
  for (let row = 0; row < ndof; row++) {
    let value = 0;
    for (let col = 0; col < ndof; col++) {
      if (membraneK) value += membraneK[row * ndof + col] * membraneDisplacement[col];
      if (plateK) value += plateK[row * ndof + col] * bendingDisplacement[col];
    }
    localForce[row] = value;
  }

  for (let node = 0; node < element.nodeIds.length; node++) {
    const globalNode = element.nodeIds[node];
    const force = transformVectorLocalToGlobal([
      localForce[6 * node], localForce[6 * node + 1], localForce[6 * node + 2],
    ], basis);
    const moment = transformVectorLocalToGlobal([
      localForce[6 * node + 3], localForce[6 * node + 4], localForce[6 * node + 5],
    ], basis);
    for (let axis = 0; axis < 3; axis++) {
      F[6 * globalNode + axis] += force[axis];
      F[6 * globalNode + 3 + axis] += moment[axis];
    }
  }
}

export interface AssembledLoadCase {
  force: Float64Array;
  thermalStrains: Map<number, ThermalStrainState>;
}

export interface PreparedLoadAssembler {
  assemble(loads: Load[]): Float64Array;
  assembleCase(loads: Load[]): AssembledLoadCase;
}

function assembleLoads(
  F: Float64Array,
  thermalStrains: Map<number, ThermalStrainState>,
  loads: Load[],
  model: PreparedModel,
  allElementIds: number[]
): void {
  for (const load of loads) {
    switch (load.type) {
      case 'nodal': {
        const base = 6 * load.nodeId;
        if (load.force) {
          F[base] += load.force[0];
          F[base + 1] += load.force[1];
          F[base + 2] += load.force[2];
        }
        if (load.moment) {
          F[base + 3] += load.moment[0];
          F[base + 4] += load.moment[1];
          F[base + 5] += load.moment[2];
        }
        break;
      }

      case 'pressure': {
        for (const elementId of load.elementIds) {
          const element = model.getElement(elementId);
          if (!element) throw new ValidationError(`Pressure load references unknown element ${elementId}`);
          const coords = model.getElementCoords(element);
          const basis = computeLocalBasis(coords, element);
          addElementSurfaceVector(F, element, coords, [
            load.value * basis.e3[0],
            load.value * basis.e3[1],
            load.value * basis.e3[2],
          ], basis);
        }
        break;
      }

      case 'surfaceTraction': {
        for (const elementId of load.elementIds) {
          const element = model.getElement(elementId);
          if (!element) throw new ValidationError(`Surface traction references unknown element ${elementId}`);
          addElementSurfaceVector(F, element, model.getElementCoords(element), load.traction);
        }
        break;
      }

      case 'line': {
        for (let segment = 0; segment < load.nodeIds.length - 1; segment++) {
          const node1 = model.getNode(load.nodeIds[segment]);
          const node2 = model.getNode(load.nodeIds[segment + 1]);
          const dx = node2.x - node1.x, dy = node2.y - node1.y, dz = node2.z - node1.z;
          const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (length < 1e-18) throw new ValidationError(`Zero-length segment in line load`);
          const scale = length / 2;
          for (const nodeId of [node1.id, node2.id]) {
            const base = 6 * nodeId;
            F[base] += load.forcePerLength[0] * scale;
            F[base + 1] += load.forcePerLength[1] * scale;
            F[base + 2] += load.forcePerLength[2] * scale;
            if (load.momentPerLength) {
              F[base + 3] += load.momentPerLength[0] * scale;
              F[base + 4] += load.momentPerLength[1] * scale;
              F[base + 5] += load.momentPerLength[2] * scale;
            }
          }
        }
        break;
      }

      case 'bodyAcceleration': {
        for (const elementId of load.elementIds ?? allElementIds) {
          const element = model.getElement(elementId);
          if (!element) throw new ValidationError(`Body acceleration references unknown element ${elementId}`);
          const rho = element.material.rho;
          if (rho === undefined) {
            throw new ValidationError(`Body acceleration requires material.rho on element ${element.id}`);
          }
          const scale = rho * element.thickness;
          addElementSurfaceVector(F, element, model.getElementCoords(element), [
            load.acceleration[0] * scale,
            load.acceleration[1] * scale,
            load.acceleration[2] * scale,
          ]);
        }
        break;
      }

      case 'temperature': {
        const bottom = load.deltaTBottom ?? load.deltaTTop;
        for (const elementId of load.elementIds) {
          const element = model.getElement(elementId);
          if (!element) throw new ValidationError(`Temperature load references unknown element ${elementId}`);
          const state = temperatureToStrain(element, load.deltaTTop, bottom);
          addThermalState(thermalStrains, elementId, state);
          addThermalEquivalentLoad(F, element, model, state);
        }
        break;
      }
    }
  }
}

/** Prepares O(1) model lookups once for any number of load cases. */
export function prepareLoadAssembler(nodes: Node[], elements: Element[]): PreparedLoadAssembler {
  const model = prepareModel(nodes, elements);
  const allElementIds = elements.map(element => element.id);
  const assembleCase = (loads: Load[]): AssembledLoadCase => {
    const force = new Float64Array(6 * nodes.length);
    const thermalStrains = new Map<number, ThermalStrainState>();
    assembleLoads(force, thermalStrains, loads, model, allElementIds);
    return { force, thermalStrains };
  };
  return {
    assemble: loads => assembleCase(loads).force,
    assembleCase,
  };
}

/** One-shot convenience for tests and standalone assembly use. */
export function assembleLoadVector(nodes: Node[], elements: Element[], loads: Load[]): Float64Array {
  return prepareLoadAssembler(nodes, elements).assemble(loads);
}

function isFiniteVector(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
}

function duplicateValues(values: number[]): number[] {
  const seen = new Set<number>();
  const duplicates = new Set<number>();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return [...duplicates];
}

/** Validates every load and combination before any large allocation or solve. */
export function validateLoadDefinitions(
  nodes: Node[],
  elements: Element[],
  loadCases: LoadCase[],
  combinations: LoadCombination[]
): void {
  const errors: string[] = [];
  const nodeIds = new Set(nodes.map(node => node.id));
  const elementById = new Map(elements.map(element => [element.id, element]));
  const allElementIds = elements.map(element => element.id);
  let edgeKeys: Set<string> | undefined;
  const getEdgeKeys = (): Set<string> => {
    if (edgeKeys) return edgeKeys;
    edgeKeys = new Set<string>();
    for (const element of elements) {
      for (let i = 0; i < element.nodeIds.length; i++) {
        const a = element.nodeIds[i], b = element.nodeIds[(i + 1) % element.nodeIds.length];
        edgeKeys.add(a < b ? `${a}:${b}` : `${b}:${a}`);
      }
    }
    return edgeKeys;
  };

  if (loadCases.length === 0) errors.push('At least one load case is required');
  const resultIds = new Set<string>();
  const caseIds = new Set<string>();
  const reservedRecordKeys = new Set(['__proto__', 'prototype', 'constructor']);
  for (const loadCase of loadCases) {
    const label = `Load case ${JSON.stringify(loadCase.id)}`;
    const validId = typeof loadCase.id === 'string' && loadCase.id.length > 0 && loadCase.id.trim() === loadCase.id;
    if (!validId) errors.push(`${label}: id must be a non-empty trimmed string`);
    if (reservedRecordKeys.has(loadCase.id)) errors.push(`${label}: id is reserved`);
    if (resultIds.has(loadCase.id)) errors.push(`${label}: duplicate result id`);
    resultIds.add(loadCase.id);
    caseIds.add(loadCase.id);
    if (!Array.isArray(loadCase.loads)) {
      errors.push(`${label}: loads must be an array`);
      continue;
    }

    const loadIds = new Set<string>();
    loadCase.loads.forEach((load, loadIndex) => {
      const context = `${label}, load ${load.id ? JSON.stringify(load.id) : loadIndex}`;
      if (load.id) {
        if (loadIds.has(load.id)) errors.push(`${context}: duplicate load id within the case`);
        loadIds.add(load.id);
      }
      if (!['nodal', 'pressure', 'surfaceTraction', 'line', 'bodyAcceleration', 'temperature'].includes(load.type)) {
        errors.push(`${context}: unknown load type ${JSON.stringify((load as any).type)}`);
        return;
      }

      if (load.type === 'nodal') {
        if (!nodeIds.has(load.nodeId)) errors.push(`${context}: unknown node ${load.nodeId}`);
        if (!load.force && !load.moment) errors.push(`${context}: nodal load requires force and/or moment`);
        if (load.force && !isFiniteVector(load.force)) errors.push(`${context}: force must contain three finite values`);
        if (load.moment && !isFiniteVector(load.moment)) errors.push(`${context}: moment must contain three finite values`);
        return;
      }

      if (load.type === 'line') {
        if (!Array.isArray(load.nodeIds)) {
          errors.push(`${context}: nodeIds must be an array`);
          return;
        }
        if (load.nodeIds.length < 2) errors.push(`${context}: line load requires at least two nodes`);
        if (!isFiniteVector(load.forcePerLength)) errors.push(`${context}: forcePerLength must contain three finite values`);
        if (load.momentPerLength && !isFiniteVector(load.momentPerLength)) {
          errors.push(`${context}: momentPerLength must contain three finite values`);
        }
        for (const nodeId of load.nodeIds) if (!nodeIds.has(nodeId)) errors.push(`${context}: unknown node ${nodeId}`);
        for (let i = 0; i < load.nodeIds.length - 1; i++) {
          const a = load.nodeIds[i], b = load.nodeIds[i + 1];
          const edge = a < b ? `${a}:${b}` : `${b}:${a}`;
          if (!getEdgeKeys().has(edge)) errors.push(`${context}: nodes ${a}-${b} do not form a mesh edge`);
        }
        return;
      }

      const targetIds = load.type === 'bodyAcceleration'
        ? (load.elementIds ?? allElementIds)
        : load.elementIds;
      if (!Array.isArray(targetIds)) {
        errors.push(`${context}: elementIds must be an array`);
        return;
      }
      if (targetIds.length === 0) errors.push(`${context}: elementIds must not be empty`);
      for (const duplicate of duplicateValues(targetIds)) errors.push(`${context}: duplicate element ${duplicate}`);
      for (const elementId of targetIds) {
        const element = elementById.get(elementId);
        if (!element) errors.push(`${context}: unknown element ${elementId}`);
        else if (load.type === 'bodyAcceleration' && element.material.rho === undefined) {
          errors.push(`${context}: element ${elementId} material is missing rho`);
        } else if (load.type === 'temperature') {
          const material = element.material;
          if (!('type' in material) && material.alpha === undefined) {
            errors.push(`${context}: element ${elementId} material is missing alpha`);
          } else if ('type' in material && (material.alpha1 === undefined || material.alpha2 === undefined)) {
            errors.push(`${context}: orthotropic element ${elementId} material is missing alpha1 or alpha2`);
          }
        }
      }
      if (load.type === 'pressure' && !Number.isFinite(load.value)) errors.push(`${context}: pressure value must be finite`);
      if (load.type === 'surfaceTraction' && !isFiniteVector(load.traction)) {
        errors.push(`${context}: traction must contain three finite values`);
      }
      if (load.type === 'bodyAcceleration' && !isFiniteVector(load.acceleration)) {
        errors.push(`${context}: acceleration must contain three finite values`);
      }
      if (load.type === 'temperature' &&
          (!Number.isFinite(load.deltaTTop) ||
           (load.deltaTBottom !== undefined && !Number.isFinite(load.deltaTBottom)))) {
        errors.push(`${context}: deltaTTop and deltaTBottom must be finite`);
      }
    });
  }

  for (const combination of combinations) {
    const label = `Load combination ${JSON.stringify(combination.id)}`;
    const validId = typeof combination.id === 'string' && combination.id.length > 0 && combination.id.trim() === combination.id;
    if (!validId) errors.push(`${label}: id must be a non-empty trimmed string`);
    if (reservedRecordKeys.has(combination.id)) errors.push(`${label}: id is reserved`);
    if (resultIds.has(combination.id)) errors.push(`${label}: duplicate result id`);
    resultIds.add(combination.id);
    if (!combination.factors || typeof combination.factors !== 'object' || Array.isArray(combination.factors)) {
      errors.push(`${label}: factors must be an object keyed by load-case id`);
      continue;
    }
    const factors = Object.entries(combination.factors);
    if (factors.length === 0) errors.push(`${label}: at least one load-case factor is required`);
    for (const [caseId, factor] of factors) {
      if (!caseIds.has(caseId)) errors.push(`${label}: unknown load case ${JSON.stringify(caseId)}`);
      if (!Number.isFinite(factor)) errors.push(`${label}: factor for ${JSON.stringify(caseId)} must be finite`);
    }
  }

  if (errors.length > 0) {
    throw new ValidationError(
      `Load definition validation failed:\n  ${errors.join('\n  ')}`,
      { issues: errors }
    );
  }
}

export function combineLoadVectors(
  caseVectors: Map<string, Float64Array>,
  combination: LoadCombination,
  nDof: number
): Float64Array {
  const combined = new Float64Array(nDof);
  for (const [caseId, factor] of Object.entries(combination.factors)) {
    if (factor === 0) continue;
    const vector = caseVectors.get(caseId);
    if (!vector) throw new ValidationError(`Unknown load case ${JSON.stringify(caseId)} in combination ${JSON.stringify(combination.id)}`);
    for (let i = 0; i < nDof; i++) combined[i] += factor * vector[i];
  }
  return combined;
}
