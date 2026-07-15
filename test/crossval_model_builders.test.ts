import { describe, expect, it } from 'vitest';
import { crossvalCases, CrossvalCaseDefinition } from '../benchmarks/crossval/cases.js';
import {
  appliedResultant, buildCrossvalModel, ForceMomentResultant,
} from '../benchmarks/crossval/modelBuilders.js';

const fineResultants: Record<string, ForceMomentResultant> = {
  'square-clamped-mitc4-half': { force: [0,0,-500], moment: [-250,125,0] },
  'square-clamped-mitc4-thin': { force: [0,0,-1000], moment: [-500,500,0] },
  'square-ss-mitc4-thick': { force: [0,0,-1000], moment: [-500,500,0] },
  'square-ss-mitc4-very-thin': { force: [0,0,-1000], moment: [-500,500,0] },
  'square-ss-dkt': { force: [0,0,-1000], moment: [-500,500,0] },
  'square-clamped-dkt': { force: [0,0,-1000], moment: [-500,500,0] },
  'strip-ss-mitc4': { force: [0,0,-2000], moment: [-1000,2000,0] },
  'strip-clamped-mitc4': { force: [0,0,-1000], moment: [-500,2000,0] },
  'strip-mixed-edge': { force: [0,0,-2000], moment: [-1000,2000,0] },
  'strip-edge-moment-dkt': { force: [0,0,0], moment: [0,100,0] },
  'strip-body-load': {
    force: [0,0,-3080.3399999998664],
    moment: [-1540.1700000000199,3080.339999999998,0],
  },
  'strip-settlement': { force: [0,0,0], moment: [0,0,0] },
  'l-plate-mitc4': { force: [0,0,-750], moment: [-312.5,312.5,0] },
  'l-plate-dkt': { force: [0,0,-1000], moment: [-500,500,0] },
  'polygon-point-supports': { force: [0,0,-750], moment: [-375,375,0] },
  'polygon-dkt': { force: [0,0,-750], moment: [-375,375,0] },
  'folded-mitc4': {
    force: [0,704.416026402753,-61.62841671622839],
    moment: [-250,30.81420835811049,352.20801320138054],
  },
  'folded-point-mitc4': {
    force: [0,0,-1000], moment: [-433.01270189221935,500,0],
  },
  'rotated-square': {
    force: [0,500,-866.0254037844782], moment: [-500,433.01270189222055,250],
  },
  'rotated-strip': {
    force: [0,642.7876096865392,-766.0444431189776],
    moment: [-500,1532.0888862379552,1285.5752193730784],
  },
  'mat-pedestal-winkler': { force: [0,0,-1000], moment: [-500,500,0] },
  'mat-springs': { force: [0,0,-1000], moment: [-500,500,0] },
  'mat-settlement-mitc4': { force: [0,0,0], moment: [0,0,0] },
  'square-mixed': { force: [0,0,-1000], moment: [-500,500,0] },
};

function loadLabel(definition: CrossvalCaseDefinition): string {
  if (definition.variant === 'pedestalPatch') return 'pedestal patch';
  if (definition.load === 'point') return 'point force';
  if (definition.load === 'edgeMoment') return 'edge moment';
  if (definition.load === 'line') return 'line force';
  if (definition.load === 'body') return 'body acceleration';
  if (definition.load === 'settlement') return 'zero-load settlement';
  return 'pressure';
}

describe('cross-validation model builders', () => {
  it('builds dense valid models at both refinements', () => {
    for (const definition of crossvalCases) {
      for (const refinement of definition.xshellRefinements) {
        const model = buildCrossvalModel(definition, refinement);
        expect(model.nodes.map(n => n.id)).toEqual(model.nodes.map((_, i) => i));
        expect(model.elements.map(e => e.id)).toEqual(model.elements.map((_, i) => i));
        for (const element of model.elements) {
          expect(element.nodeIds.every(id => id >= 0 && id < model.nodes.length)).toBe(true);
        }
        expect(model.elements.length).toBeGreaterThan(0);
        expect(model.bcs.length).toBeGreaterThan(0);
      }
    }
  }, 30_000);

  it('preserves signed load conventions', () => {
    const pressure = crossvalCases.find(c => c.load === 'pressure')!;
    const pressureModel = buildCrossvalModel(pressure, pressure.xshellRefinements[0]);
    expect(pressureModel.loads.some(load => load.type === 'pressure' && load.value < 0)).toBe(true);

    const settlement = crossvalCases.find(c => c.load === 'settlement')!;
    const settlementModel = buildCrossvalModel(settlement, settlement.xshellRefinements[0]);
    expect(settlementModel.settlements?.some(value => value.dof === 2 && value.value < 0)).toBe(true);
    expect(settlementModel.bcs.every(bc => 'type' in bc || bc.value === 0)).toBe(true);
  });

  it('emits only API-v2 load and settlement shapes', () => {
    const pointDefinition=crossvalCases.find(item=>item.name==='square-clamped-dkt')!;
    const point=buildCrossvalModel(pointDefinition,pointDefinition.xshellRefinements[0]);
    const center=[...point.nodes].sort((a,b)=>(a.x-.5)**2+(a.y-.5)**2-((b.x-.5)**2+(b.y-.5)**2))[0].id;
    expect(point.loads).toContainEqual({type:'nodal',nodeId:center,force:[0,0,-1000]});

    const momentDefinition=crossvalCases.find(item=>item.name==='strip-edge-moment-dkt')!;
    const edgeMoment=buildCrossvalModel(momentDefinition,momentDefinition.xshellRefinements[0]);
    const edgeMomentNodes=edgeMoment.nodes.filter(node=>node.x===Math.max(...edgeMoment.nodes.map(item=>item.x)));
    expect(edgeMoment.loads[0]).toMatchObject({type:'nodal',moment:[0,100/edgeMomentNodes.length,0]});

    const lineDefinition=crossvalCases.find(item=>item.name==='strip-clamped-mitc4')!;
    const line=buildCrossvalModel(lineDefinition,lineDefinition.xshellRefinements[0]);
    const maxX=Math.max(...line.nodes.map(node=>node.x));
    const edgeIds=line.nodes.filter(node=>node.x===maxX).sort((a,b)=>a.y-b.y).map(node=>node.id);
    expect(line.loads).toContainEqual({type:'line',nodeIds:edgeIds,forcePerLength:[0,0,-1000]});

    const bodyDefinition=crossvalCases.find(item=>item.name==='strip-body-load')!;
    const body=buildCrossvalModel(bodyDefinition,bodyDefinition.xshellRefinements[0]);
    expect(body.loads).toEqual([{type:'bodyAcceleration',acceleration:[0,0,-9.81]}]);

    const settlementDefinition=crossvalCases.find(item=>item.name==='mat-settlement-mitc4')!;
    const settlement=buildCrossvalModel(settlementDefinition,settlementDefinition.xshellRefinements[0]);
    expect(settlement.settlements?.length).toBeGreaterThan(0);
    expect(settlement.bcs.every(bc=>'type' in bc||bc.value===0)).toBe(true);

    for(const definition of crossvalCases){
      const model=buildCrossvalModel(definition,definition.xshellRefinements[0]);
      for(const load of model.loads){
        expect(['nodal','pressure','line','bodyAcceleration']).toContain(load.type);
        expect(load).not.toHaveProperty('nodeId1');
        expect(load).not.toHaveProperty('nodeId2');
        if(load.type==='nodal'){
          expect(load).not.toHaveProperty('dof');
          expect(load).not.toHaveProperty('value');
          expect(load.force??load.moment).toHaveLength(3);
        }
      }
    }
  });

  it('preserves all fine-model applied resultants to 12 significant digits', () => {
    expect(Object.keys(fineResultants)).toEqual(crossvalCases.map(definition=>definition.name));
    for(const definition of crossvalCases){
      const actual=appliedResultant(buildCrossvalModel(definition,definition.xshellRefinements[1]));
      const expected=fineResultants[definition.name];
      for(const family of ['force','moment'] as const)for(let component=0;component<3;component++){
        const tolerance=5e-12*Math.max(1,Math.abs(expected[family][component]));
        expect(
          Math.abs(actual[family][component]-expected[family][component]),
          `${definition.name} (${loadLabel(definition)}) ${family}[${component}]`,
        ).toBeLessThanOrEqual(tolerance);
      }
    }
  });

  it('keeps polygon point supports at fixed physical anchors across refinements', () => {
    const definition = crossvalCases.find(c => c.name === 'polygon-point-supports')!;
    for (const refinement of definition.referenceRefinements) {
      const model = buildCrossvalModel(definition, refinement);
      const supportCoords = model.bcs
        .filter(bc => !('type' in bc) && bc.dof === 2 && bc.value === 0)
        .map(bc => {
          if('type' in bc)throw new Error('Expected a prescribed support');
          const node = model.nodes[bc.nodeId];
          return [node.x, node.y];
        })
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      expect(supportCoords).toEqual([[0,.5],[.5,0],[.5,1],[1,.5]]);
    }
  });

  it('keeps polygon geometry and pressure resultant identical across refinements', () => {
    const definition = crossvalCases.find(c => c.name === 'polygon-point-supports')!;
    const resultants = definition.referenceRefinements.map(refinement => appliedResultant(buildCrossvalModel(definition, refinement)));
    for (let i=0;i<3;i++) {
      expect(resultants[0].force[i]).toBeCloseTo(resultants[1].force[i], 9);
      expect(resultants[0].moment[i]).toBeCloseTo(resultants[1].moment[i], 9);
    }
  });

  it('keeps nodal springs discrete and refinement-independent', () => {
    const definition = crossvalCases.find(c => c.name === 'mat-springs')!;
    for (const refinement of definition.referenceRefinements) {
      const model = buildCrossvalModel(definition, refinement);
      const springs = model.bcs.filter(bc => 'type' in bc && bc.type === 'spring');
      expect(springs).toHaveLength(25);
      expect(springs.every(spring => spring.stiffness === 1e6)).toBe(true);
      const expected: number[][]=[];
      for(let ix=0;ix<=4;ix++)for(let iy=0;iy<=4;iy++)expected.push([ix/4,iy/4]);
      expect(springs.map(spring => {
        const node=model.nodes[spring.nodeId];
        return [node.x,node.y];
      }).sort((a,b)=>a[0]-b[0]||a[1]-b[1])).toEqual(expected);
    }
  });

  it('keeps the pedestal footprint and resultant refinement-independent', () => {
    const definition = crossvalCases.find(c => c.name === 'mat-pedestal-winkler')!;
    expect(definition.thickness).toBe(.1);
    for (const refinement of [...definition.xshellRefinements, ...definition.referenceRefinements]) {
      const model = buildCrossvalModel(definition, refinement);
      const loaded = model.loads.filter(load => load.type === 'pressure');
      const area = loaded.flatMap(load => load.elementIds).length / refinement ** 2;
      expect(model.elements.every(element => element.thickness === .1)).toBe(true);
      expect(model.elements.every(element => element.foundation?.kNormal === 2e7)).toBe(true);
      expect(area).toBeCloseTo(.04, 12);
      expect(appliedResultant(model).force).toEqual([0, 0, -1000]);
    }
  });

  it('uses matching full/half element sizes and exact X symmetry restraints', () => {
    const full = crossvalCases.find(c => c.name === 'square-clamped-mitc4-thin')!;
    const half = crossvalCases.find(c => c.name === 'square-clamped-mitc4-half')!;
    const fullModel = buildCrossvalModel(full, 48);
    const halfModel = buildCrossvalModel(half, 48);
    expect(Math.max(...halfModel.nodes.map(n => n.x))).toBe(.5);
    expect(halfModel.elements.length).toBe(fullModel.elements.length / 2);
    const symmetry = halfModel.nodes.filter(n => n.x === .5 && n.y > 0 && n.y < 1);
    for (const node of symmetry) {
      const dofs = halfModel.bcs.filter(bc => !('type' in bc) && bc.nodeId === node.id)
        .map(bc => 'type' in bc ? -1 : bc.dof);
      expect(dofs.sort()).toEqual([0, 4, 5]);
    }
  });

  it('rotates line-load vectors with spatially rotated models', () => {
    const definition=crossvalCases.find(c=>c.name==='rotated-strip')!;
    const model=buildCrossvalModel(definition,definition.xshellRefinements[0]);
    const load=model.loads.find(item=>item.type==='line');
    expect(load?.type).toBe('line');
    if(load?.type==='line'){
      const a=definition.rotationDeg!*Math.PI/180;
      expect(load.forcePerLength[1]).toBeCloseTo(1000*Math.sin(a));
      expect(load.forcePerLength[2]).toBeCloseTo(-1000*Math.cos(a));
    }
  });

  it('keeps a representative minority of split cells in mixed meshes', () => {
    const definition=crossvalCases.find(c=>c.name==='square-mixed')!;
    const model=buildCrossvalModel(definition,16);
    const fraction=model.elements.filter(element=>element.type==='DKT').length/model.elements.length;
    expect(fraction).toBeGreaterThan(.2);
    expect(fraction).toBeLessThan(.5);
  });
});
