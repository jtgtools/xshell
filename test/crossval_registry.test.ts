import { describe, expect, it } from 'vitest';
import { assertCrossvalRegistry, crossvalCases, tolerancesForCase } from '../benchmarks/crossval/cases.js';
import { requiredReferenceQuantities } from '../tools/reference/common/types.js';
import { readFileSync, readdirSync } from 'fs';
import { assertFixtureMatchesCase } from '../benchmarks/crossval/fixture.js';
import { REFERENCE_GENERATOR_ID } from '../tools/reference/common/version.js';
import { assertConverged } from '../tools/reference/common/convergence.js';

describe('strict cross-validation registry', () => {
  it('contains exactly 24 unique cases and fixtures', () => {
    expect(()=>assertCrossvalRegistry(crossvalCases)).not.toThrow();
    expect(crossvalCases).toHaveLength(24);
    expect(new Set(crossvalCases.map(c => c.name)).size).toBe(24);
    expect(new Set(crossvalCases.map(c => c.fixture)).size).toBe(24);
  });

  it('references every remaining fixture exactly once', () => {
    const files=readdirSync('benchmarks/reference')
      .filter(name=>name.endsWith('.json'))
      .map(name=>`benchmarks/reference/${name}`)
      .sort();
    expect(files).toEqual(crossvalCases.map(definition=>definition.fixture).sort());
  });

  it('rejects incomplete or duplicate runtime registries', () => {
    expect(()=>assertCrossvalRegistry(crossvalCases.slice(1))).toThrow(/exactly 24/);
    expect(()=>assertCrossvalRegistry([...crossvalCases.slice(0,23),crossvalCases[0]])).toThrow(/unique/);
  });

  it('requires every strict quantity and two increasing refinements', () => {
    for (const c of crossvalCases) {
      expect(c.requiredQuantities).toEqual(requiredReferenceQuantities);
      expect(c.xshellRefinements[1]).toBeGreaterThan(c.xshellRefinements[0]);
      expect(c.referenceRefinements[1]).toBeGreaterThan(c.referenceRefinements[0]);
    }
  });

  it('uses the original strict tolerances without exceptions', () => {
    for (const definition of crossvalCases) {
      expect(tolerancesForCase(definition)).toEqual({
        displacement: .02, rotation: .02,
        reactionForce: .01, reactionMoment: .01,
        resultants: .05, stressTop: .05, stressBot: .05,
        vonMisesTop: .05, vonMisesBot: .05,
      });
    }
  });

  it('contains the required pedestal and full/half symmetry cases', () => {
    expect(crossvalCases.find(c => c.name === 'mat-springs')).toBeDefined();
    expect(crossvalCases.find(c => c.name === 'mat-pedestal-winkler')).toMatchObject({
      variant: 'pedestalPatch', support: 'winkler', load: 'pressure', thickness: .1,
      xshellRefinements: [60, 80], referenceRefinements: [80, 100],
    });
    expect(crossvalCases.find(c => c.name === 'square-clamped-mitc4-half')).toMatchObject({
      variant: 'clampedHalfX', support: 'clamped', load: 'pressure',
    });
    expect(crossvalCases.find(c => c.name === 'square-clamped-mitc4-thin')?.tags)
      .toContain('symmetry-full');
  });

  it('covers all roadmap axes', () => {
    const tags = new Set(crossvalCases.flatMap(c => c.tags));
    for (const tag of [
      'square', 'strip', 'l-plate', 'polygon', 'folded', 'mat',
      'MITC4', 'DKT', 'mixed', 'thin', 'thick', 'ss', 'clamped',
      'mixed-edge', 'point-supports', 'springs', 'winkler',
      'pressure', 'point-load', 'line-load', 'edge-moment', 'body-load',
      'settlement', 'rotated',
    ]) expect(tags.has(tag), tag).toBe(true);
  });

  it('uses a non-conflicting cantilever settlement model', () => {
    const settlement=crossvalCases.find(c=>c.name==='mat-settlement-mitc4')!;
    expect(settlement.support).toBe('mixedEdge');
    expect(settlement.load).toBe('settlement');
  });

  it('binds all 24 frozen fixtures to the registry with five node and field probes', () => {
    for(const definition of crossvalCases){
      const fixture=assertFixtureMatchesCase(JSON.parse(readFileSync(definition.fixture,'utf8')),definition);
      assertConverged(fixture.referenceConvergence,fixture.tolerances,definition.name);
      expect(fixture.tolerances).toEqual(tolerancesForCase(definition));
      expect(fixture.probes.filter(probe=>probe.kind==='node'),definition.name).toHaveLength(5);
      expect(fixture.probes.filter(probe=>probe.kind==='element'),definition.name).toHaveLength(5);
      expect(fixture.probes.filter(probe=>probe.kind==='aggregate'),definition.name).toHaveLength(1);
    }
  });

  it('rejects stale or copied fixture provenance', () => {
    const definition=crossvalCases[0];
    const fixture=JSON.parse(readFileSync(definition.fixture,'utf8'));
    fixture.metadata.generator=REFERENCE_GENERATOR_ID;
    expect(()=>assertFixtureMatchesCase(fixture,definition)).not.toThrow();
    fixture.metadata.caseName='copied-case';
    fixture.metadata.generator='stale-generator';
    fixture.model={...fixture.model,thickness:999};
    expect(()=>assertFixtureMatchesCase(fixture,definition)).toThrow(/caseName|generator|model/);
  });
});
