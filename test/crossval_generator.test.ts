import { describe, expect, it } from 'vitest';
import { crossvalCases } from '../benchmarks/crossval/cases.js';
import { buildCrossvalModel } from '../benchmarks/crossval/modelBuilders.js';
import { buildCalculixDeck, CalculixRun, calculixStressBasis, fieldProbePoints, parseCalculixVersion, parseCalculixVersionResult, probePoints, recoveredRotation } from '../tools/reference/cases/generateCase.js';

describe('CalculiX deck generation', () => {
  it('extracts the actual CalculiX executable version', () => {
    expect(parseCalculixVersion('CalculiX Version 2.23')).toBe('2.23');
    expect(()=>parseCalculixVersion('unknown solver output')).toThrow(/version/);
    expect(parseCalculixVersionResult('This is Version 2.23',201)).toBe('2.23');
    expect(()=>parseCalculixVersionResult('This is Version 2.23',1)).toThrow(/status 1/);
  });

  it('defines five spatial probes per case, including the response maximum locations', () => {
    for(const definition of crossvalCases){
      const points=probePoints(definition);
      expect(points).toHaveLength(5);
      expect(new Set(points.map(point=>point.join(','))).size).toBe(5);
    }
    const square=crossvalCases.find(definition=>definition.name==='square-clamped-mitc4-thin')!;
    expect(probePoints(square)).toContainEqual([.5,.5,0]);
    const strip=crossvalCases.find(definition=>definition.geometry==='strip'&&!definition.rotationDeg)!;
    expect(probePoints(strip)).toContainEqual([2,.5,0]);
  });

  it('uses stable half-domain, pedestal, and settlement probes', () => {
    const half=crossvalCases.find(definition=>definition.name==='square-clamped-mitc4-half')!;
    const pedestal=crossvalCases.find(definition=>definition.name==='mat-pedestal-winkler')!;
    const settlement=crossvalCases.find(definition=>definition.name==='mat-settlement-mitc4')!;
    expect(probePoints(half)).toEqual([
      [.125,.25,0], [.375,.25,0], [.25,.5,0], [.125,.75,0], [.375,.75,0],
    ]);
    expect(probePoints(settlement)).toEqual([
      [.5,.25,0], [.75,.25,0], [.5,.5,0], [.5,.75,0], [.75,.75,0],
    ]);
    expect(fieldProbePoints(settlement)).toEqual([
      [.25,.25,0], [.75,.25,0], [.5,.5,0], [.25,.75,0], [.75,.75,0],
    ]);
    expect(probePoints(pedestal)).toEqual([
      [.2,.2,0], [.8,.2,0], [.5,.5,0], [.2,.8,0], [.8,.8,0],
    ]);
    expect(fieldProbePoints(pedestal)).toEqual([
      [.2,.2,0], [.8,.2,0], [.5,.3,0], [.2,.8,0], [.8,.8,0],
    ]);
  });

  it('emits one-based shells, signed loads, BCs, and strict output requests', () => {
    const definition = crossvalCases[0];
    const model = buildCrossvalModel(definition, definition.referenceRefinements[0]);
    const deck = buildCalculixDeck(definition, model);
    expect(deck).toContain('*NODE, NSET=NALL');
    expect(deck).toMatch(/\*ELEMENT, TYPE=S8R/);
    expect(deck).toContain('*BOUNDARY');
    expect(deck).toContain(', P, -1000');
    expect(deck).toContain('*NODE PRINT, NSET=NALL\nU');
    expect(deck).toContain('*NODE PRINT, NSET=NALL\nRF');
    expect(deck).toContain('*EL PRINT, ELSET=EALL\nS');
    for (const line of deck.split('\n').filter(line => /^\d+(,\s*\d+){16,}$/.test(line))) {
      expect(line.split(',').length).toBeLessThanOrEqual(16);
    }
  });

  it('uses work-equivalent S8R nodal loads for the pedestal pressure patch', () => {
    const definition=crossvalCases.find(item=>item.name==='mat-pedestal-winkler')!;
    const model=buildCrossvalModel(definition,20);
    const deck=buildCalculixDeck(definition,model);
    expect(deck).not.toContain(', P, -25000');
    const block=deck.split('*CLOAD\n')[1]?.split('\n*')[0]??'';
    const loads=block.split('\n').map(line=>line.split(',').map(Number)).filter(row=>row.length===3&&row.every(Number.isFinite));
    expect(loads.reduce((sum,[,dof,value])=>sum+(dof===3?value:0),0)).toBeCloseTo(-1000,10);
    expect(loads.some(([,dof,value])=>dof===3&&value>0)).toBe(true);
    expect(loads.some(([,dof,value])=>dof===3&&value<0)).toBe(true);
  });

  it('uses work-equivalent quadratic edge loads', () => {
    const definition=crossvalCases.find(item=>item.name==='strip-clamped-mitc4')!;
    const model=buildCrossvalModel(definition,2),deck=buildCalculixDeck(definition,model);
    const nodeBlock=deck.split('*NODE, NSET=NALL\n')[1].split('\n*')[0];
    const nodes=new Map(nodeBlock.split('\n').map(line=>line.split(',').map(Number)).map(([id,x,y,z])=>[id,[x,y,z]]));
    const loadBlock=deck.split('*CLOAD\n')[1]?.split('\n*')[0]??'';
    const loads=new Map(loadBlock.split('\n').map(line=>line.split(',').map(Number)).filter(row=>row.length===3).map(([id,dof,value])=>[`${id},${dof}`,value]));
    const nodeAt=(x:number,y:number)=>[...nodes].find(([,point])=>point[0]===x&&point[1]===y)![0];
    const zLoad=(x:number,y:number)=>loads.get(`${nodeAt(x,y)},3`);
    expect(zLoad(2,0)).toBeCloseTo(-1000*.5/6,10);
    expect(zLoad(2,.25)).toBeCloseTo(-1000*.5*2/3,10);
    expect(zLoad(2,.5)).toBeCloseTo(-1000*.5/3,10);
    expect([...loads].reduce((sum,[key,value])=>sum+(key.endsWith(',3')?value:0),0)).toBeCloseTo(-1000,10);
  });

  it('adapts API-v2 moments, gravity, and settlements without changing the step physics', () => {
    const momentDefinition=crossvalCases.find(item=>item.name==='strip-edge-moment-dkt')!;
    const momentModel=buildCrossvalModel(momentDefinition,4);
    const momentDeck=buildCalculixDeck(momentDefinition,momentModel);
    const momentBlock=momentDeck.split('*CLOAD\n')[1]?.split('\n*')[0]??'';
    const momentRows=momentBlock.split('\n').map(line=>line.split(',').map(Number));
    expect(momentRows.reduce((sum,[,dof,value])=>sum+(dof===5?value:0),0)).toBeCloseTo(100,12);

    const bodyDefinition=crossvalCases.find(item=>item.name==='strip-body-load')!;
    const bodyDeck=buildCalculixDeck(bodyDefinition,buildCrossvalModel(bodyDefinition,4));
    expect(bodyDeck).toContain('*DLOAD\nEALL, GRAV, 9.81, 0, 0, -1');

    const settlementDefinition=crossvalCases.find(item=>item.name==='mat-settlement-mitc4')!;
    const settlementModel=buildCrossvalModel(settlementDefinition,4);
    const settlement=settlementModel.settlements![0];
    const prescribed=settlementModel.bcs.find(bc=>
      !('type' in bc)&&bc.nodeId===settlement.nodeId&&bc.dof===settlement.dof
    );
    expect(prescribed&&'value' in prescribed?prescribed.value:undefined).toBe(0);
    expect(buildCalculixDeck(settlementDefinition,settlementModel)).toContain(
      `${settlement.nodeId+1}, ${settlement.dof+1}, ${settlement.dof+1}, ${settlement.value}`,
    );
  });

  it('translates nodal and Winkler springs to SPRING1 elements', () => {
    for (const support of ['springs', 'winkler'] as const) {
      const definition = crossvalCases.find(c => c.support === support)!;
      const model = buildCrossvalModel(definition, definition.referenceRefinements[0]);
      const deck = buildCalculixDeck(definition, model);
      expect(deck).toContain('TYPE=SPRING1');
      expect(deck).toContain('*SPRING');
      const springBlocks = deck.split('*SPRING').slice(1);
      for (const block of springBlocks) expect(block.split('\n')[2]).toMatch(/[.][0-9]+e[+-][0-9]+/i);
    }
  });

  it('distributes Winkler springs to higher-order midside nodes', () => {
    const definition=crossvalCases.find(c=>c.support==='winkler')!;
    const model=buildCrossvalModel(definition,definition.referenceRefinements[0]);
    const deck=buildCalculixDeck(definition,model);
    const springNodes=new Set(
      [...deck.matchAll(/\*ELEMENT, TYPE=SPRING1, ELSET=[^\n]+\n\d+,\s*(\d+)/g)]
        .map(match=>Number(match[1])),
    );
    expect(springNodes.size).toBeGreaterThan(model.nodes.length);
    expect(Math.max(...springNodes)).toBeGreaterThan(model.nodes.length);
  });

  it('uses higher-order CalculiX S6 references for triangular regions', () => {
    const definition=crossvalCases.find(c=>c.elementType==='DKT')!;
    const model=buildCrossvalModel(definition,definition.referenceRefinements[0]);
    const deck=buildCalculixDeck(definition,model);
    expect(deck).toContain('*ELEMENT, TYPE=S6');
    expect(deck).toMatch(/\*ELEMENT, TYPE=S6[\s\S]*\n\d+(, \d+){6}/);
  });

  it('interprets S6 DAT stresses in the shell element basis', () => {
    const definition=crossvalCases.find(c=>c.name==='rotated-strip')!;
    const model=buildCrossvalModel(definition,definition.referenceRefinements[0]);
    const element=model.elements[1];
    const basis=calculixStressBasis(element,model);
    expect(basis.e1[0]).toBeCloseTo(1);
    expect(basis.e1[1]).toBeCloseTo(0);
    expect(basis.e1[2]).toBeCloseTo(0);
    expect(basis.e3[1]).not.toBeCloseTo(0);
    expect(basis.e3[2]).not.toBeCloseTo(1);
  });

  it('recovers CalculiX geometric rotation on a rotated surface from a complete distance shell', () => {
    const definition=crossvalCases.find(item=>item.name==='rotated-square')!;
    const model=buildCrossvalModel(definition,4),angle=definition.rotationDeg!*Math.PI/180;
    const c=Math.cos(angle),s=Math.sin(angle),target:[number,number,number]=[.5,.5*c,.5*s],e3:[number,number,number]=[0,-s,c];
    const displacements=model.nodes.map(node=>{
      const x=node.x-target[0],y=c*(node.y-target[1])+s*(node.z-target[2]);
      const w=2*x+3*y+10*(x*x+y*y)**2;
      return {nodeId:node.id+1,ux:w*e3[0],uy:w*e3[1],uz:w*e3[2]};
    });
    const run:CalculixRun={displacements,reactions:[],stresses:[],referenceNodes:model.nodes,command:'test'};
    const recovered=recoveredRotation(run,model,model.elements[0],target);
    expect(recovered[0]).toBeCloseTo(3,10);
    expect(recovered[1]).toBeCloseTo(-2*c,10);
    expect(recovered[2]).toBeCloseTo(-2*s,10);
  });

  it('recovers CalculiX geometric rotation from the selected face of a folded shell', () => {
    const definition=crossvalCases.find(item=>item.name==='folded-mitc4')!;
    const model=buildCrossvalModel(definition,4),element=model.elements.at(-1)!;
    const basis=calculixStressBasis(element,model),target=element.nodeIds.reduce<[number,number,number]>((sum,id)=>[
      sum[0]+model.nodes[id].x/element.nodeIds.length,
      sum[1]+model.nodes[id].y/element.nodeIds.length,
      sum[2]+model.nodes[id].z/element.nodeIds.length,
    ],[0,0,0]);
    const displacements=model.nodes.map(node=>{
      const offset:[number,number,number]=[node.x-target[0],node.y-target[1],node.z-target[2]];
      const x=offset[0]*basis.e1[0]+offset[1]*basis.e1[1]+offset[2]*basis.e1[2];
      const y=offset[0]*basis.e2[0]+offset[1]*basis.e2[1]+offset[2]*basis.e2[2],w=2*x+3*y;
      return {nodeId:node.id+1,ux:w*basis.e3[0],uy:w*basis.e3[1],uz:w*basis.e3[2]};
    });
    const run:CalculixRun={displacements,reactions:[],stresses:[],referenceNodes:model.nodes,command:'test'};
    const recovered=recoveredRotation(run,model,element,target);
    for(let i=0;i<3;i++)expect(recovered[i]).toBeCloseTo(3*basis.e1[i]-2*basis.e2[i],10);
  });

  it('propagates clamped boundary conditions to higher-order midside nodes', () => {
    const definition=crossvalCases.find(c=>c.support==='clamped'&&c.elementType==='MITC4')!;
    const model=buildCrossvalModel(definition,definition.referenceRefinements[0]);
    const firstMidsideNode=model.nodes.length+1;
    const deck=buildCalculixDeck(definition,model);
    expect(deck).toContain(`${firstMidsideNode}, 1, 1, 0`);
    expect(deck).toContain(`${firstMidsideNode}, 6, 6, 0`);
  });
});
