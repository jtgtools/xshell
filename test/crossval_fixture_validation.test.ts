import { describe, expect, it } from 'vitest';
import { assertReferenceFixture, validateReferenceFixture } from '../tools/reference/common/fixtureValidation.js';
import { FixtureModel, ReferenceFixture, ReferenceProbe, requiredReferenceQuantities } from '../tools/reference/common/types.js';

function scalarKeys(value:unknown,prefix:string):string[]{
  if(typeof value==='number')return [prefix];
  if(Array.isArray(value))return value.flatMap((item,index)=>scalarKeys(item,`${prefix}.${index}`));
  if(value&&typeof value==='object')return Object.entries(value).flatMap(([key,item])=>scalarKeys(item,`${prefix}.${key}`));
  return [];
}

function convergenceFor(probes:ReferenceProbe[]):ReferenceFixture['referenceConvergence']{
  return Object.fromEntries(requiredReferenceQuantities.map(name=>[
    name,
    Object.fromEntries(probes.flatMap((probe,index)=>probe.quantities[name]===undefined?[]:scalarKeys(probe.quantities[name],String(index))).map(key=>[key,.001])),
  ])) as ReferenceFixture['referenceConvergence'];
}

function validFixture(): ReferenceFixture {
  const tolerance = Object.fromEntries(requiredReferenceQuantities.map(name => [name, 0.05])) as ReferenceFixture['tolerances'];
  const probes:ReferenceProbe[] = [
    { id: 'node', kind: 'node', x: .5, y: .5, z: 0, quantities: { displacement: [0, 0, -1e-4], rotation: [1e-4, -2e-4, 0] } },
    { id: 'support', kind: 'aggregate', quantities: { reactionForce: [0, 0, 1000], reactionMoment: [500, -500, 0] } },
    {
      id: 'element', kind: 'element', elementId: 1, x: .5, y: .5, z: 0,
      quantities: {
        resultants: { Nx: 1, Ny: 2, Nxy: 3, Mx: 4, My: 5, Mxy: 6, Qx: 7, Qy: 8 },
        stressTop: { xx: 1, yy: 2, xy: 3 },
        stressBot: { xx: -1, yy: -2, xy: -3 },
        vonMisesTop: 4,
        vonMisesBot: 4,
      },
    },
  ];
  return {
    schemaVersion: 1,
    metadata: {
      caseName: 'schema-smoke',
      generator: 'tools/reference/generateAll.ts@strict-v12',
      generated: '2026-07-13',
      solver: 'CalculiX',
      solverVersion: '2.23',
      provenance: 'ccx -i schema-smoke',
      elementType: 'S8R',
      xshellElementType: 'MITC4',
      units: 'SI',
      referenceMeshes: ['8', '12'],
      conventions: 'tools/reference/CONVENTIONS.md',
    },
    model: {
      name: 'schema-smoke',
      fixture: 'benchmarks/reference/schema-smoke.json',
      geometry: 'square',
      elementType: 'MITC4',
      support: 'ss',
      load: 'pressure',
      thickness: 0.01,
      xshellRefinements: [8, 12],
      referenceRefinements: [8, 12],
      requiredQuantities: [...requiredReferenceQuantities],
      tags: ['square', 'MITC4'],
    },
    tolerances: tolerance,
    referenceConvergence: convergenceFor(probes),
    probes,
  };
}

describe('strict reference fixture validation', () => {
  it('accepts a complete strict-v12 fixture', () => {
    expect(validateReferenceFixture(validFixture())).toEqual([]);
  });

  it('accepts a typed rotated fixture model', () => {
    const fixture=validFixture();
    const model:FixtureModel={...fixture.model,rotationDeg:30};
    expect(validateReferenceFixture({...fixture,model})).toEqual([]);
  });

  it('accepts only the registered optional model variants', () => {
    const fixture=validFixture() as any;
    fixture.model.variant='clampedHalfX';
    expect(validateReferenceFixture(fixture)).toEqual([]);
    fixture.model.variant='unknown';
    expect(validateReferenceFixture(fixture)).toContain(
      'model.variant must be one of clampedHalfX, pedestalPatch',
    );
  });

  it('rejects missing provenance and stale schema versions', () => {
    const fixture = validFixture() as any;
    fixture.metadata.provenance = '';
    fixture.schemaVersion = 2;
    expect(validateReferenceFixture(fixture)).toEqual(expect.arrayContaining([
      'schemaVersion must be 1',
      'metadata.provenance must be a non-empty string',
    ]));
  });

  it('pins the strict generator, solver version, provenance command, and conventions document', () => {
    const fixture = validFixture() as any;
    fixture.metadata.generator = 'stale-generator';
    fixture.metadata.solver = 'OtherFEA';
    fixture.metadata.solverVersion = '9.9';
    fixture.metadata.provenance = 'copied-result';
    fixture.metadata.conventions = 'other-conventions.md';
    expect(validateReferenceFixture(fixture)).toEqual(expect.arrayContaining([
      'metadata.generator must be tools/reference/generateAll.ts@strict-v12',
      'metadata.solver must be CalculiX',
      'metadata.solverVersion must be 2.23',
      'metadata.provenance must be ccx -i schema-smoke',
      'metadata.conventions must be tools/reference/CONVENTIONS.md',
    ]));
  });

  it('rejects truncated vectors and missing exact scalar fields', () => {
    const fixture = validFixture() as any;
    fixture.probes[0].quantities.displacement = [0];
    delete fixture.probes[2].quantities.resultants.Qy;
    delete fixture.probes[2].quantities.stressTop.xy;
    expect(validateReferenceFixture(fixture)).toEqual(expect.arrayContaining([
      'probes[0].quantities.displacement must be a finite length-3 vector',
      'probes[2].quantities.resultants.Qy is required',
      'probes[2].quantities.resultants.Qy must be finite',
      'probes[2].quantities.stressTop.xy is required',
      'probes[2].quantities.stressTop.xy must be finite',
    ]));
  });

  it('rejects unknown fields and quantities on the wrong probe kind', () => {
    const fixture = validFixture() as any;
    fixture.extra = true;
    fixture.probes[0].elementId = 1;
    fixture.probes[0].quantities.reactionForce = [0, 0, 1];
    expect(validateReferenceFixture(fixture)).toEqual(expect.arrayContaining([
      'fixture.extra is not allowed',
      'probes[0].elementId is not allowed',
      'probes[0].quantities.reactionForce is not valid for a node probe',
    ]));
  });

  it('requires all strict tolerances, convergence families, and probe quantities', () => {
    const fixture = validFixture() as any;
    delete fixture.tolerances.rotation;
    delete fixture.referenceConvergence.stressBot;
    delete fixture.probes[2].quantities.vonMisesBot;
    expect(validateReferenceFixture(fixture)).toEqual(expect.arrayContaining([
      'tolerances.rotation is required',
      'referenceConvergence.stressBot is required',
      'probes must include strict quantity vonMisesBot',
    ]));
  });

  it('requires strictly positive tolerances', () => {
    const fixture=validFixture() as any;
    fixture.tolerances.rotation=0;
    expect(validateReferenceFixture(fixture)).toContain('tolerances.rotation must be a positive finite number');
  });

  it('requires convergence evidence for every probe scalar and no others', () => {
    const fixture = validFixture() as any;
    delete fixture.referenceConvergence.displacement['0.2'];
    fixture.referenceConvergence.rotation.unbound = .001;
    expect(validateReferenceFixture(fixture)).toEqual(expect.arrayContaining([
      'referenceConvergence.displacement.0.2 is required',
      'referenceConvergence.rotation.unbound is not allowed',
    ]));
  });

  it('throws with the fixture path in the message', () => {
    const fixture = validFixture() as any;
    fixture.probes[0].x = Number.NaN;
    expect(() => assertReferenceFixture(fixture, 'benchmarks/reference/schema-smoke.json')).toThrow(
      /benchmarks\/reference\/schema-smoke\.json: probes\[0\]\.x must be finite/,
    );
  });
});
