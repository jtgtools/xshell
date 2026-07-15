import {
  ReferenceFixture,
  ReferenceQuantityName,
  requiredReferenceQuantities,
} from './types.js';
import {
  REFERENCE_CONVENTIONS,
  REFERENCE_GENERATOR_ID,
  REFERENCE_SOLVER,
  REFERENCE_SOLVER_VERSION,
} from './version.js';

type JsonObject = Record<string, unknown>;

const quantityNames = [...requiredReferenceQuantities];
const quantitySet = new Set<string>(quantityNames);
const geometryNames = ['square', 'strip', 'lPlate', 'polygon', 'folded', 'mat'] as const;
const elementTypeNames = ['MITC4', 'DKT', 'mixed'] as const;
const supportNames = ['ss', 'clamped', 'mixedEdge', 'pointSupports', 'springs', 'winkler'] as const;
const loadNames = ['pressure', 'point', 'line', 'edgeMoment', 'body', 'settlement'] as const;
const variantNames = ['clampedHalfX', 'pedestalPatch'] as const;
const resultantFields = ['Nx', 'Ny', 'Nxy', 'Mx', 'My', 'Mxy', 'Qx', 'Qy'] as const;
const stressFields = ['xx', 'yy', 'xy'] as const;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function exactKeys(
  value: JsonObject,
  required: readonly string[],
  optional: readonly string[],
  path: string,
  errors: string[],
): void {
  const allowed = new Set([...required, ...optional]);
  for (const key of required) if (!(key in value)) errors.push(`${path}.${key} is required`);
  for (const key of Object.keys(value)) if (!allowed.has(key)) errors.push(`${path}.${key} is not allowed`);
}

function oneOf(value: unknown, allowed: readonly string[], path: string, errors: string[]): void {
  if (!allowed.includes(value as string)) errors.push(`${path} must be one of ${allowed.join(', ')}`);
}

function finiteVector(value: unknown, length: number, path: string, errors: string[]): void {
  if (!Array.isArray(value) || value.length !== length || !value.every(finite)) {
    errors.push(`${path} must be a finite length-${length} vector`);
  }
}

function finiteObject(value: unknown, fields: readonly string[], path: string, errors: string[]): void {
  if (!isObject(value)) {
    errors.push(`${path} must be an object`);
    return;
  }
  exactKeys(value, fields, [], path, errors);
  for (const field of fields) if (!finite(value[field])) errors.push(`${path}.${field} must be finite`);
}

function validateQuantities(value: unknown, path: string, errors: string[]): Set<ReferenceQuantityName> {
  const present = new Set<ReferenceQuantityName>();
  if (!isObject(value)) {
    errors.push(`${path} must be an object`);
    return present;
  }
  if (Object.keys(value).length === 0) errors.push(`${path} must not be empty`);
  for (const [key, quantity] of Object.entries(value)) {
    if (!quantitySet.has(key)) {
      errors.push(`${path}.${key} is not a supported quantity`);
      continue;
    }
    present.add(key as ReferenceQuantityName);
    if (key === 'displacement' || key === 'rotation' || key === 'reactionForce' || key === 'reactionMoment') {
      finiteVector(quantity, 3, `${path}.${key}`, errors);
    } else if (key === 'resultants') {
      finiteObject(quantity, resultantFields, `${path}.${key}`, errors);
    } else if (key === 'stressTop' || key === 'stressBot') {
      finiteObject(quantity, stressFields, `${path}.${key}`, errors);
    } else if (!finite(quantity)) {
      errors.push(`${path}.${key} must be finite`);
    }
  }
  return present;
}

function validateMetadata(value: unknown, errors: string[]): void {
  if (!isObject(value)) {
    errors.push('metadata must be an object');
    return;
  }
  const fields = [
    'caseName', 'generator', 'generated', 'solver', 'solverVersion', 'provenance',
    'elementType', 'xshellElementType', 'units', 'referenceMeshes', 'conventions',
  ];
  exactKeys(value, fields, [], 'metadata', errors);
  for (const key of ['caseName', 'generator', 'generated', 'solver', 'solverVersion', 'provenance', 'conventions']) {
    if (!nonEmpty(value[key])) errors.push(`metadata.${key} must be a non-empty string`);
  }
  if(value.generator!==REFERENCE_GENERATOR_ID)errors.push(`metadata.generator must be ${REFERENCE_GENERATOR_ID}`);
  if(value.solver!==REFERENCE_SOLVER)errors.push(`metadata.solver must be ${REFERENCE_SOLVER}`);
  if(value.solverVersion!==REFERENCE_SOLVER_VERSION)errors.push(`metadata.solverVersion must be ${REFERENCE_SOLVER_VERSION}`);
  if(nonEmpty(value.caseName)&&nonEmpty(value.provenance)&&value.provenance!==`ccx -i ${value.caseName}`)errors.push(`metadata.provenance must be ccx -i ${value.caseName}`);
  if(value.conventions!==REFERENCE_CONVENTIONS)errors.push(`metadata.conventions must be ${REFERENCE_CONVENTIONS}`);
  oneOf(value.elementType, ['S8R', 'S6', 'S8R+S6'], 'metadata.elementType', errors);
  oneOf(value.xshellElementType, elementTypeNames, 'metadata.xshellElementType', errors);
  if (value.units !== 'SI') errors.push('metadata.units must be SI');
  if (!Array.isArray(value.referenceMeshes) || value.referenceMeshes.length !== 2 || !value.referenceMeshes.every(nonEmpty)) {
    errors.push('metadata.referenceMeshes must be a length-2 string vector');
  }
}

function validateModel(value: unknown, errors: string[]): void {
  if (!isObject(value)) {
    errors.push('model must be an object');
    return;
  }
  const fields = [
    'name', 'fixture', 'geometry', 'elementType', 'support', 'load', 'thickness',
    'xshellRefinements', 'referenceRefinements', 'requiredQuantities', 'tags',
  ];
  exactKeys(value, fields, ['rotationDeg', 'variant'], 'model', errors);
  for (const key of ['name', 'fixture']) if (!nonEmpty(value[key])) errors.push(`model.${key} must be a non-empty string`);
  oneOf(value.geometry, geometryNames, 'model.geometry', errors);
  oneOf(value.elementType, elementTypeNames, 'model.elementType', errors);
  oneOf(value.support, supportNames, 'model.support', errors);
  oneOf(value.load, loadNames, 'model.load', errors);
  if (!finite(value.thickness) || value.thickness <= 0) errors.push('model.thickness must be positive and finite');
  if (value.rotationDeg !== undefined && !finite(value.rotationDeg)) errors.push('model.rotationDeg must be finite');
  if (value.variant !== undefined) oneOf(value.variant, variantNames, 'model.variant', errors);
  for (const key of ['xshellRefinements', 'referenceRefinements']) {
    const refinements = value[key];
    if (!Array.isArray(refinements) || refinements.length !== 2 || !refinements.every(item => Number.isInteger(item) && item > 0)) {
      errors.push(`model.${key} must be a positive integer pair`);
    } else if (refinements[1] <= refinements[0]) {
      errors.push(`model.${key} must be increasing`);
    }
  }
  const required = value.requiredQuantities;
  if (!Array.isArray(required) || required.length !== quantityNames.length
    || quantityNames.some(name => !required.includes(name))) {
    errors.push('model.requiredQuantities must contain every strict quantity exactly once');
  } else if (new Set(required).size !== required.length) {
    errors.push('model.requiredQuantities must contain every strict quantity exactly once');
  }
  if (!Array.isArray(value.tags) || value.tags.length === 0 || !value.tags.every(nonEmpty)) {
    errors.push('model.tags must be a non-empty string array');
  }
}

function validateTolerances(value: unknown, errors: string[]): void {
  if (!isObject(value)) {
    errors.push('tolerances must be an object');
    return;
  }
  exactKeys(value, quantityNames, [], 'tolerances', errors);
  for (const name of quantityNames) {
    if (!finite(value[name]) || value[name] <= 0) errors.push(`tolerances.${name} must be a positive finite number`);
  }
}

function scalarKeys(value:unknown,prefix:string):string[]{
  if(typeof value==='number')return [prefix];
  if(Array.isArray(value))return value.flatMap((item,index)=>scalarKeys(item,`${prefix}.${index}`));
  if(isObject(value))return Object.entries(value).flatMap(([key,item])=>scalarKeys(item,`${prefix}.${key}`));
  return [];
}

function expectedConvergenceKeys(probes:unknown,name:ReferenceQuantityName):string[]{
  if(!Array.isArray(probes))return [];
  return probes.flatMap((probe,index)=>{
    if(!isObject(probe)||!isObject(probe.quantities)||probe.quantities[name]===undefined)return [];
    return scalarKeys(probe.quantities[name],String(index));
  });
}

function validateConvergence(value: unknown, probes:unknown, errors: string[]): void {
  if (!isObject(value)) {
    errors.push('referenceConvergence must be an object');
    return;
  }
  exactKeys(value, quantityNames, [], 'referenceConvergence', errors);
  for (const name of quantityNames) {
    const scalars = value[name];
    if (!isObject(scalars)) {
      errors.push(`referenceConvergence.${name} must be a scalar map`);
      continue;
    }
    const expected=expectedConvergenceKeys(probes,name);
    exactKeys(scalars,expected,[],`referenceConvergence.${name}`,errors);
    for (const [key, change] of Object.entries(scalars)) {
      if (!finite(change) || change < 0) errors.push(`referenceConvergence.${name}.${key} must be non-negative and finite`);
    }
  }
}

function validateProbes(value: unknown, errors: string[]): void {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push('probes must be a non-empty array');
    return;
  }
  const ids = new Set<string>();
  const covered = new Set<ReferenceQuantityName>();
  value.forEach((probe, index) => {
    const path = `probes[${index}]`;
    if (!isObject(probe)) {
      errors.push(`${path} must be an object`);
      return;
    }
    if (!nonEmpty(probe.id)) errors.push(`${path}.id must be a non-empty string`);
    else if (ids.has(probe.id)) errors.push(`${path}.id must be unique`);
    else ids.add(probe.id);
    oneOf(probe.kind, ['node', 'element', 'aggregate'], `${path}.kind`, errors);
    const locationFields = probe.kind === 'element' ? ['x', 'y', 'z', 'elementId'] : probe.kind === 'node' ? ['x', 'y', 'z'] : [];
    exactKeys(probe, ['id', 'kind', ...locationFields, 'quantities'], [], path, errors);
    for (const field of locationFields) {
      if (field === 'elementId') {
        if (!Number.isInteger(probe[field]) || (probe[field] as number) < 0) errors.push(`${path}.elementId must be a non-negative integer`);
      } else if (!finite(probe[field])) errors.push(`${path}.${field} must be finite`);
    }
    const quantities = validateQuantities(probe.quantities, `${path}.quantities`, errors);
    const allowed = probe.kind === 'node'
      ? new Set<ReferenceQuantityName>(['displacement', 'rotation'])
      : probe.kind === 'element'
        ? new Set<ReferenceQuantityName>(['resultants', 'stressTop', 'stressBot', 'vonMisesTop', 'vonMisesBot'])
        : new Set<ReferenceQuantityName>(['reactionForce', 'reactionMoment']);
    for (const quantity of quantities) {
      if (!allowed.has(quantity)) errors.push(`${path}.quantities.${quantity} is not valid for a ${String(probe.kind)} probe`);
      covered.add(quantity);
    }
  });
  for (const name of quantityNames) if (!covered.has(name)) errors.push(`probes must include strict quantity ${name}`);
}

export function validateReferenceFixture(value: unknown): string[] {
  const errors: string[] = [];
  if (!isObject(value)) return ['fixture must be an object'];
  exactKeys(value, ['schemaVersion', 'metadata', 'model', 'tolerances', 'referenceConvergence', 'probes'], [], 'fixture', errors);
  if (value.schemaVersion !== 1) errors.push('schemaVersion must be 1');
  validateMetadata(value.metadata, errors);
  validateModel(value.model, errors);
  validateTolerances(value.tolerances, errors);
  validateProbes(value.probes, errors);
  validateConvergence(value.referenceConvergence, value.probes, errors);
  return errors;
}

export function assertReferenceFixture(value: unknown, source: string): ReferenceFixture {
  const errors = validateReferenceFixture(value);
  if (errors.length) throw new Error(`${source}: ${errors.join('; ')}`);
  return value as ReferenceFixture;
}
