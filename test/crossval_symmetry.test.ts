import { describe, expect, it } from 'vitest';
import { CaseResult, Element } from '../core/types.js';
import { crossvalCases } from '../benchmarks/crossval/cases.js';
import { buildCrossvalModel, CrossvalModel } from '../benchmarks/crossval/modelBuilders.js';
import { aggregateSolveReactions } from '../benchmarks/crossval/reactions.js';
import { analyzeCrossvalModel } from '../benchmarks/crossval/runner.js';
import {
  familyScaledError, reflectXAxial, reflectXPolar, reflectXTensor2,
} from '../benchmarks/crossval/symmetry.js';
import { Vec3 } from '../tools/reference/common/types.js';

interface AveragedElement {
  membrane: { xx: number; yy: number; xy: number };
  bending: { xx: number; yy: number; xy: number };
  shear: [number, number];
  stressTop: { xx: number; yy: number; xy: number };
  stressBot: { xx: number; yy: number; xy: number };
}

function elementCentroid(model: CrossvalModel, element: Element): Vec3 {
  return element.nodeIds.reduce<Vec3>((sum, nodeId) => {
    const node=model.nodes[nodeId];
    return [sum[0]+node.x/element.nodeIds.length,sum[1]+node.y/element.nodeIds.length,sum[2]+node.z/element.nodeIds.length];
  }, [0,0,0]);
}

function coordinateKey([x,y,z]: Vec3): string {
  return `${x.toFixed(12)},${y.toFixed(12)},${z.toFixed(12)}`;
}

function averagedElement(result: CaseResult, elementId: number): AveragedElement {
  const gaussPoints=result.elementResults?.find(item=>item.elementId===elementId)?.gaussPoints;
  if(!gaussPoints?.length)throw new Error(`Missing element result ${elementId}`);
  const average=(values:number[])=>values.reduce((sum,value)=>sum+value,0)/values.length;
  return {
    membrane:{xx:average(gaussPoints.map(gp=>gp.Nx)),yy:average(gaussPoints.map(gp=>gp.Ny)),xy:average(gaussPoints.map(gp=>gp.Nxy))},
    bending:{xx:average(gaussPoints.map(gp=>gp.Mx)),yy:average(gaussPoints.map(gp=>gp.My)),xy:average(gaussPoints.map(gp=>gp.Mxy))},
    shear:[average(gaussPoints.map(gp=>gp.Qx)),average(gaussPoints.map(gp=>gp.Qy))],
    stressTop:{xx:average(gaussPoints.map(gp=>gp.sigmaTop.xx)),yy:average(gaussPoints.map(gp=>gp.sigmaTop.yy)),xy:average(gaussPoints.map(gp=>gp.sigmaTop.xy))},
    stressBot:{xx:average(gaussPoints.map(gp=>gp.sigmaBot.xx)),yy:average(gaussPoints.map(gp=>gp.sigmaBot.yy)),xy:average(gaussPoints.map(gp=>gp.sigmaBot.xy))},
  };
}

function reconstructedFullReactions(result: CaseResult, model: CrossvalModel): {force:Vec3;moment:Vec3} {
  const force:Vec3=[0,0,0],moment:Vec3=[0,0,0];
  const add=(point:Vec3,appliedForce:Vec3,appliedMoment:Vec3):void=>{
    for(let i=0;i<3;i++)force[i]+=appliedForce[i];
    moment[0]+=point[1]*appliedForce[2]-point[2]*appliedForce[1]+appliedMoment[0];
    moment[1]+=point[2]*appliedForce[0]-point[0]*appliedForce[2]+appliedMoment[1];
    moment[2]+=point[0]*appliedForce[1]-point[1]*appliedForce[0]+appliedMoment[2];
  };
  for(const reaction of result.reactions){
    const node=model.nodes[reaction.nodeId],point:Vec3=[node.x,node.y,node.z];
    const direction=reaction.direction??([0,1,2].map(index=>index===reaction.dof%3?1:0) as Vec3);
    const vector=direction.map(value=>value*reaction.value) as Vec3;
    const reactionForce:Vec3=reaction.dof<3?vector:[0,0,0];
    const reactionMoment:Vec3=reaction.dof<3?[0,0,0]:vector;
    add(point,reactionForce,reactionMoment);
    add([1-point[0],point[1],point[2]],reflectXPolar(reactionForce),reflectXAxial(reactionMoment));
  }
  return {force,moment};
}

describe('full/half symmetry equivalence', () => {
  it('implements exact X-reflection transforms and family scaling', () => {
    expect(reflectXPolar([1,2,3])).toEqual([-1,2,3]);
    expect(reflectXAxial([1,2,3])).toEqual([1,-2,-3]);
    expect(reflectXTensor2({xx:1,yy:2,xy:3})).toEqual({xx:1,yy:2,xy:-3});
    expect(familyScaledError([0,0],[0,0])).toBe(0);
    expect(familyScaledError([1,2],[1,2.2])).toBeCloseTo(.2/2.2, 15);
  });

  it('matches the full direct solve and reconstructs its reactions', async () => {
    const fullDefinition=crossvalCases.find(definition=>definition.name==='square-clamped-mitc4-thin')!;
    const halfDefinition=crossvalCases.find(definition=>definition.name==='square-clamped-mitc4-half')!;
    const fullModel=buildCrossvalModel(fullDefinition,16),halfModel=buildCrossvalModel(halfDefinition,16);
    const [fullResult,halfResult]=await Promise.all([
      analyzeCrossvalModel(fullDefinition,fullModel),
      analyzeCrossvalModel(halfDefinition,halfModel),
    ]);
    const families=Object.fromEntries([
      'displacement','rotation','membrane','bending','shear','stressTop','stressBot',
      'reactionForce','reactionMoment',
    ].map(name=>[name,{actual:[] as number[],expected:[] as number[]}])) as Record<string,{actual:number[];expected:number[]}>;
    const add=(family:string,actual:readonly number[],expected:readonly number[]):void=>{
      families[family].actual.push(...actual);
      families[family].expected.push(...expected);
    };

    const fullNodes=new Map(fullModel.nodes.map(node=>[coordinateKey([node.x,node.y,node.z]),node]));
    for(const halfNode of halfModel.nodes){
      const left=fullNodes.get(coordinateKey([halfNode.x,halfNode.y,halfNode.z]));
      const right=fullNodes.get(coordinateKey([1-halfNode.x,halfNode.y,halfNode.z]));
      if(!left||!right)throw new Error(`Missing full node corresponding to half node ${halfNode.id}`);
      const halfBase=6*halfNode.id,leftBase=6*left.id,rightBase=6*right.id;
      const displacement=Array.from(halfResult.displacements.slice(halfBase,halfBase+3)) as Vec3;
      const rotation=Array.from(halfResult.displacements.slice(halfBase+3,halfBase+6)) as Vec3;
      add('displacement',displacement,Array.from(fullResult.displacements.slice(leftBase,leftBase+3)));
      add('displacement',reflectXPolar(displacement),Array.from(fullResult.displacements.slice(rightBase,rightBase+3)));
      add('rotation',rotation,Array.from(fullResult.displacements.slice(leftBase+3,leftBase+6)));
      add('rotation',reflectXAxial(rotation),Array.from(fullResult.displacements.slice(rightBase+3,rightBase+6)));
    }

    const fullElements=new Map(fullModel.elements.map(element=>[coordinateKey(elementCentroid(fullModel,element)),element]));
    const tensorValues=(value:{xx:number;yy:number;xy:number})=>[value.xx,value.yy,value.xy];
    for(const halfElement of halfModel.elements){
      const centroid=elementCentroid(halfModel,halfElement);
      const left=fullElements.get(coordinateKey(centroid));
      const right=fullElements.get(coordinateKey([1-centroid[0],centroid[1],centroid[2]]));
      if(!left||!right)throw new Error(`Missing full element corresponding to half element ${halfElement.id}`);
      const half=averagedElement(halfResult,halfElement.id);
      const fullLeft=averagedElement(fullResult,left.id),fullRight=averagedElement(fullResult,right.id);
      for(const family of ['membrane','bending','stressTop','stressBot'] as const){
        add(family,tensorValues(half[family]),tensorValues(fullLeft[family]));
        add(family,tensorValues(reflectXTensor2(half[family])),tensorValues(fullRight[family]));
      }
      add('shear',half.shear,fullLeft.shear);
      add('shear',[-half.shear[0],half.shear[1]],fullRight.shear);
    }

    const fullReaction=aggregateSolveReactions(fullResult,fullModel);
    const reconstructed=reconstructedFullReactions(halfResult,halfModel);
    add('reactionForce',reconstructed.force,fullReaction.reactionForce);
    add('reactionMoment',reconstructed.moment,fullReaction.reactionMoment);
    for(const [family,values] of Object.entries(families)){
      expect(familyScaledError(values.actual,values.expected),family).toBeLessThanOrEqual(1e-8);
    }
  }, 30_000);
});
