import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import {
  analyzeCrossvalModel, compareFixtureConvergence, compareFixtureProbes, runCase,
  validateFixtureForRun,
} from '../benchmarks/crossval/runner.js';
import { crossvalCases } from '../benchmarks/crossval/cases.js';
import { assertReferenceFixture } from '../tools/reference/common/fixtureValidation.js';
import { ReferenceQuantities } from '../tools/reference/common/types.js';
import { buildCrossvalModel } from '../benchmarks/crossval/modelBuilders.js';
import { recoverGeometricRotation } from '../benchmarks/crossval/recovery.js';
import { CaseResult } from '../core/types.js';
import { calculixStressBasis } from '../tools/reference/cases/generateCase.js';

describe('cross-validation runner failure policy', () => {
  const definition=crossvalCases[0];
  const fixture=assertReferenceFixture(JSON.parse(readFileSync(definition.fixture,'utf8')),definition.fixture);
  const actual=():ReferenceQuantities[]=>structuredClone(fixture.probes.map(probe=>probe.quantities));
  const solveResult=(displacements:Float64Array):CaseResult=>({
    displacements,reactions:[],elementResults:[],nodeResults:[],metadata:{} as CaseResult['metadata'],
  });

  it('returns the named load-case result from the analysis API', async () => {
    const model=buildCrossvalModel(definition,2);
    const result=await analyzeCrossvalModel(definition,model);
    expect(result.metadata.resultId).toBe(definition.name);
    expect(result.metadata.resultType).toBe('loadCase');
    expect(result.elementResults).toHaveLength(model.elements.length);
  });

  it('rejects missing and stale fixtures before solving', async () => {
    await expect(runCase({...definition,fixture:'benchmarks/reference/does-not-exist.json'})).rejects.toThrow(/Missing strict fixture/);
    await expect(runCase({...definition,fixture:crossvalCases[1].fixture})).rejects.toThrow(/stale or copied fixture/);
  });

  it('recovers geometric normal rotation on a rotated surface from a complete distance shell', () => {
    const definition=crossvalCases.find(item=>item.name==='rotated-square')!;
    const model=buildCrossvalModel(definition,4),displacements=new Float64Array(model.nodes.length*6);
    const angle=definition.rotationDeg!*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
    const target:[number,number,number]=[.5,.5*c,.5*s],e3:[number,number,number]=[0,-s,c];
    for(const node of model.nodes){
      const x=node.x-target[0],y=c*(node.y-target[1])+s*(node.z-target[2]);
      const w=2*x+3*y+10*(x*x+y*y)**2;
      displacements[6*node.id]=w*e3[0];
      displacements[6*node.id+1]=w*e3[1];
      displacements[6*node.id+2]=w*e3[2];
      displacements[6*node.id+3]=100;
      displacements[6*node.id+4]=200;
    }
    const probe={id:'slope',kind:'node' as const,x:target[0],y:target[1],z:target[2],quantities:{rotation:[3,-2*c,-2*s] as [number,number,number]}};
    const recovered=recoverGeometricRotation(probe,solveResult(displacements),model);
    expect(recovered[0]).toBeCloseTo(3,10);
    expect(recovered[1]).toBeCloseTo(-2*c,10);
    expect(recovered[2]).toBeCloseTo(-2*s,10);
  });

  it('recovers geometric rotation from the selected face of a folded shell', () => {
    const definition=crossvalCases.find(item=>item.name==='folded-mitc4')!;
    const model=buildCrossvalModel(definition,4),element=model.elements.at(-1)!;
    const basis=calculixStressBasis(element,model),target=element.nodeIds.reduce<[number,number,number]>((sum,id)=>[
      sum[0]+model.nodes[id].x/element.nodeIds.length,
      sum[1]+model.nodes[id].y/element.nodeIds.length,
      sum[2]+model.nodes[id].z/element.nodeIds.length,
    ],[0,0,0]);
    const displacements=new Float64Array(model.nodes.length*6);
    for(const node of model.nodes){
      const offset:[number,number,number]=[node.x-target[0],node.y-target[1],node.z-target[2]];
      const x=offset[0]*basis.e1[0]+offset[1]*basis.e1[1]+offset[2]*basis.e1[2];
      const y=offset[0]*basis.e2[0]+offset[1]*basis.e2[1]+offset[2]*basis.e2[2],w=2*x+3*y;
      displacements[6*node.id]=w*basis.e3[0];
      displacements[6*node.id+1]=w*basis.e3[1];
      displacements[6*node.id+2]=w*basis.e3[2];
    }
    const probe={id:'fold-slope',kind:'node' as const,x:target[0],y:target[1],z:target[2],quantities:{rotation:[0,0,0] as [number,number,number]}};
    const recovered=recoverGeometricRotation(probe,solveResult(displacements),model);
    for(let i=0;i<3;i++)expect(recovered[i]).toBeCloseTo(3*basis.e1[i]-2*basis.e2[i],10);
  });

  it('reports a missing actual scalar instead of silently omitting it', () => {
    const values=actual();
    delete (values.find(value=>value.resultants)!.resultants as unknown as Record<string,number>).Qy;
    const rows=compareFixtureProbes(definition.name,fixture,values);
    expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({quantity:expect.stringMatching(/resultants\.Qy$/),status:'FAIL',note:'actual quantity missing'})]));
  });

  it('reports tolerance failures through the same runner comparison path', () => {
    const values=actual(),node=values.find(value=>value.displacement)!.displacement!;
    node[2]=Math.abs(node[2])>1e-12?node[2]*2:1;
    const rows=compareFixtureProbes(definition.name,fixture,values);
    expect(rows.some(row=>row.status==='FAIL'&&row.note==='outside tolerance')).toBe(true);
  });

  it('rejects unconverged frozen reference evidence before solving', () => {
    const unconverged=structuredClone(fixture);
    const key=Object.keys(unconverged.referenceConvergence.displacement)[0];
    unconverged.referenceConvergence.displacement[key]=unconverged.tolerances.displacement;
    expect(()=>validateFixtureForRun(unconverged,definition)).toThrow(/reference meshes are not independently converged/);
  });

  it('reports unconverged xshell scalars through the runner gate', () => {
    const fine=actual(),coarse=actual();
    coarse.find(value=>value.displacement)!.displacement![2]+=1;
    expect(compareFixtureConvergence(definition.name,fixture,coarse,fine)).toEqual(
      expect.arrayContaining([expect.objectContaining({status:'FAIL',note:'xshell refinement not converged'})]),
    );
  });

  // Each mutation solves two models and can exceed Vitest's default under parallel load.
  it('turns a production-path rotation mutation into strict failures', async () => {
    const rows=await runCase(definition,'rotation-sign');
    expect(rows.some(row=>row.status==='FAIL'&&row.quantity.includes('.rotation.'))).toBe(true);
  },10_000);

  it('turns a production-path pressure mutation into strict failures', async () => {
    const rows=await runCase(definition,'pressure-direction');
    expect(rows.some(row=>row.status==='FAIL'&&row.quantity.includes('.displacement.'))).toBe(true);
  },10_000);

  it('turns a production-path recovery mutation into strict failures', async () => {
    const rows=await runCase(definition,'recovery-scale');
    expect(rows.some(row=>row.status==='FAIL'&&row.quantity.includes('.resultants.'))).toBe(true);
  },10_000);
});
