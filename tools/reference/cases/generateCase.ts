import { BoundaryCondition, Element, Load, Node } from '../../../core/types.js';
import { CrossvalCaseDefinition, tolerancesForCase } from '../../../benchmarks/crossval/cases.js';
import { appliedResultant, buildCrossvalModel, CrossvalModel } from '../../../benchmarks/crossval/modelBuilders.js';
import { execFileSync, spawnSync } from 'child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { parseDat, ParsedStress } from '../common/datParser.js';
import { ReferenceFixture, ReferenceQuantities, ReferenceQuantityName, requiredReferenceQuantities, Vec3 } from '../common/types.js';
import { integrateShellResultants, quadraticSurfaceSlopes, rotationFromSlopes, selectNearestSurfaceSamples, transformStressBetweenBases } from '../common/normalize.js';
import { assertReferenceFixture } from '../common/fixtureValidation.js';
import { REFERENCE_CONVENTIONS, REFERENCE_GENERATOR_ID, REFERENCE_SOLVER, REFERENCE_SOLVER_VERSION } from '../common/version.js';
import { assertConverged, convergenceByScalar } from '../common/convergence.js';

export { REFERENCE_GENERATOR_ID } from '../common/version.js';

function refDot(a:Vec3,b:Vec3):number{return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
function refCross(a:Vec3,b:Vec3):Vec3{return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];}
function refNormalize(value:Vec3):Vec3{const length=Math.hypot(...value);if(length<1e-15)throw new Error('Cannot normalize reference basis vector');return value.map(component=>component/length) as Vec3;}
function referenceNormal(element:Element,model:CrossvalModel):Vec3{
  const [a,b,c]=element.nodeIds.map(id=>model.nodes[id]);
  return refNormalize(refCross([b.x-a.x,b.y-a.y,b.z-a.z],[c.x-a.x,c.y-a.y,c.z-a.z]));
}
function referenceVonMises(stress:{xx:number;yy:number;xy:number}):number{
  return Math.sqrt(stress.xx**2-stress.xx*stress.yy+stress.yy**2+3*stress.xy**2);
}

function elementArea(element: Element, nodes: Node[]): number {
  const p = element.nodeIds.map(id => nodes[id]);
  const triangle = (a: Node, b: Node, c: Node): number => {
    const ab = [b.x-a.x,b.y-a.y,b.z-a.z], ac = [c.x-a.x,c.y-a.y,c.z-a.z];
    const cross = [
      ab[1]*ac[2]-ab[2]*ac[1],
      ab[2]*ac[0]-ab[0]*ac[2],
      ab[0]*ac[1]-ab[1]*ac[0],
    ];
    return .5 * Math.hypot(...cross);
  };
  return element.type === 'DKT' ? triangle(p[0],p[1],p[2]) : triangle(p[0],p[1],p[2]) + triangle(p[0],p[2],p[3]);
}

function springSections(model: CrossvalModel, firstId: number,topology:ReturnType<typeof referenceTopology>): string[] {
  const springs: Array<{ nodeId: number; dof: number; stiffness: number }> = [];
  for (const bc of model.bcs) {
    if ('type' in bc && bc.type === 'spring') springs.push({ nodeId: bc.nodeId, dof: bc.dof + 1, stiffness: bc.stiffness });
  }
  const foundation = new Map<number, number>();
  for (const element of model.elements) {
    if (!element.foundation?.kNormal) continue;
    const ids=topology.connectivity[element.id];
    const share = element.foundation.kNormal * elementArea(element, model.nodes) / ids.length;
    for (const nodeId of ids) foundation.set(nodeId, (foundation.get(nodeId) ?? 0) + share);
  }
  for (const [nodeId, stiffness] of foundation) springs.push({ nodeId, dof: 3, stiffness });
  return springs.flatMap((spring, index) => {
    const name = `SP${index + 1}`, id = firstId + index;
    return [
      `*ELEMENT, TYPE=SPRING1, ELSET=${name}\n${id}, ${spring.nodeId + 1}`,
      `*SPRING, ELSET=${name}\n${spring.dof}\n${spring.stiffness.toExponential(12)}`,
    ];
  });
}

function prescribedSections(bcs: BoundaryCondition[],midsides:Array<{id:number;a:number;b:number}>): string[] {
  const prescribed=bcs.filter(bc=>!('type' in bc));
  const rows = prescribed.map(bc => {
    if ('type' in bc) throw new Error('unreachable');
    return `${bc.nodeId + 1}, ${bc.dof + 1}, ${bc.dof + 1}, ${bc.value}`;
  });
  const byDof=new Map(prescribed.map(bc=>['type' in bc?'':`${bc.nodeId},${bc.dof}`,bc]));
  for(const mid of midsides)for(let dof=0;dof<6;dof++){
    const left=byDof.get(`${mid.a},${dof}`),right=byDof.get(`${mid.b},${dof}`);
    if(left&&!('type' in left)&&right&&!('type' in right)&&left.value===right.value)rows.push(`${mid.id+1}, ${dof+1}, ${dof+1}, ${left.value}`);
  }
  return rows.length ? [`*BOUNDARY\n${rows.join('\n')}`] : [];
}

function boundaryConditionsForStep(model:CrossvalModel):BoundaryCondition[]{
  if(!model.settlements?.length)return model.bcs;
  const values=new Map<string,number>();
  for(const settlement of model.settlements){
    const key=`${settlement.nodeId},${settlement.dof}`;
    const prescribed=model.bcs.find(bc=>!('type' in bc)&&bc.nodeId===settlement.nodeId&&bc.dof===settlement.dof);
    if(!prescribed||'type' in prescribed)throw new Error(`Settlement ${key} does not match a prescribed boundary condition`);
    if(prescribed.value!==0)throw new Error(`Settlement ${key} requires a zero model-prescribed value`);
    if(values.has(key))throw new Error(`Duplicate settlement ${key}`);
    values.set(key,settlement.value);
  }
  return model.bcs.map(bc=>{
    if('type' in bc)return bc;
    const value=values.get(`${bc.nodeId},${bc.dof}`);
    return value===undefined?bc:{...bc,value};
  });
}

function loadSections(
  loads: Load[],model: CrossvalModel,topology:ReturnType<typeof referenceTopology>,
  workEquivalentPressure:boolean,
): string[] {
  const pressure: string[] = [], cload = new Map<string, number>();
  let gravity: readonly [number, number, number] | undefined;
  const add = (nodeId: number, dof: number, value: number): void => {
    const key = `${nodeId + 1},${dof + 1}`;
    cload.set(key, (cload.get(key) ?? 0) + value);
  };
  for (const load of loads) {
    if (load.type === 'pressure') {
      for(const elementId of load.elementIds){
        if(workEquivalentPressure){
          const element=model.elements[elementId],ids=topology.connectivity[element.id];
          const weights=element.type==='MITC4'?[-1/12,-1/12,-1/12,-1/12,1/3,1/3,1/3,1/3]:[0,0,0,1/3,1/3,1/3];
          const force=referenceNormal(element,model).map(value=>value*load.value*elementArea(element,model.nodes)) as Vec3;
          ids.forEach((nodeId,index)=>force.forEach((value,dof)=>add(nodeId,dof,value*weights[index])));
        }else pressure.push(`${elementId + 1}, P, ${load.value}`);
      }
    }else if(load.type==='nodal'){
      load.force?.forEach((value,dof)=>add(load.nodeId,dof,value));
      load.moment?.forEach((value,dof)=>add(load.nodeId,dof+3,value));
    }else if(load.type==='line'){
      for(let segment=0;segment<load.nodeIds.length-1;segment++){
        const nodeId1=load.nodeIds[segment],nodeId2=load.nodeIds[segment+1];
        const a=model.nodes[nodeId1],b=model.nodes[nodeId2],length=Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z);
        const key=nodeId1<nodeId2?`${nodeId1},${nodeId2}`:`${nodeId2},${nodeId1}`;
        const midpoint=topology.midpoints.get(key);
        if(midpoint===undefined)throw new Error(`Line load edge ${key} is not part of the reference topology`);
        const distributed=[...load.forcePerLength,...(load.momentPerLength??[0,0,0])];
        for(let dof=0;dof<6;dof++){
          add(nodeId1,dof,distributed[dof]*length/6);
          add(midpoint,dof,distributed[dof]*2*length/3);
          add(nodeId2,dof,distributed[dof]*length/6);
        }
      }
    }else if(load.type==='bodyAcceleration'){
      if(load.elementIds!==undefined)throw new Error('CalculiX cross-validation GRAV requires whole-model body acceleration');
      gravity=load.acceleration;
    }else{
      throw new Error(`Unsupported CalculiX cross-validation load type ${load.type}`);
    }
  }
  const sections: string[] = [];
  if (pressure.length) sections.push(`*DLOAD\n${pressure.join('\n')}`);
  if (gravity) {
    const magnitude = Math.hypot(...gravity);
    sections.push(`*DLOAD\nEALL, GRAV, ${magnitude}, ${gravity[0]/magnitude}, ${gravity[1]/magnitude}, ${gravity[2]/magnitude}`);
  }
  if (cload.size) sections.push(`*CLOAD\n${[...cload].map(([key,value]) => `${key}, ${value}`).join('\n')}`);
  return sections;
}

function referenceTopology(model:CrossvalModel):{nodes:Node[];quads:string[];tris:string[];midsides:Array<{id:number;a:number;b:number}>;connectivity:number[][];midpoints:Map<string,number>}{
  const nodes=model.nodes.map(node=>({...node})),midpoints=new Map<string,number>(),midsides:Array<{id:number;a:number;b:number}>=[],quads:string[]=[],tris:string[]=[],connectivity:number[][]=[];
  const midpoint=(a:number,b:number):number=>{
    const key=a<b?`${a},${b}`:`${b},${a}`,existing=midpoints.get(key);
    if(existing!==undefined)return existing;
    const na=model.nodes[a],nb=model.nodes[b],id=nodes.length;
    nodes.push({id,x:(na.x+nb.x)/2,y:(na.y+nb.y)/2,z:(na.z+nb.z)/2});
    midsides.push({id,a,b});
    midpoints.set(key,id);return id;
  };
  for(const element of model.elements){
    if(element.type==='MITC4'){
      const [a,b,c,d]=element.nodeIds,ids=[a,b,c,d,midpoint(a,b),midpoint(b,c),midpoint(c,d),midpoint(d,a)];
      quads.push(`${element.id+1}, ${ids.map(id=>id+1).join(', ')}`);
      connectivity[element.id]=ids;
    }else{
      const [a,b,c]=element.nodeIds,ids=[a,b,c,midpoint(a,b),midpoint(b,c),midpoint(c,a)];
      tris.push(`${element.id+1}, ${ids.map(id=>id+1).join(', ')}`);
      connectivity[element.id]=ids;
    }
  }
  return {nodes,quads,tris,midsides,connectivity,midpoints};
}

export function buildCalculixDeck(definition: CrossvalCaseDefinition, model: CrossvalModel): string {
  const sections: string[] = [];
  const topology=referenceTopology(model);
  sections.push(`*NODE, NSET=NALL\n${topology.nodes.map(node => `${node.id+1}, ${node.x}, ${node.y}, ${node.z}`).join('\n')}`);
  if (topology.quads.length) sections.push(`*ELEMENT, TYPE=S8R, ELSET=EQUAD\n${topology.quads.join('\n')}`);
  if (topology.tris.length) sections.push(`*ELEMENT, TYPE=S6, ELSET=ETRI\n${topology.tris.join('\n')}`);
  const elementIds = model.elements.map(element => element.id + 1);
  const elementSetLines: string[] = [];
  for (let i = 0; i < elementIds.length; i += 16) elementSetLines.push(elementIds.slice(i, i + 16).join(', '));
  sections.push(`*ELSET, ELSET=EALL\n${elementSetLines.join('\n')}`);
  sections.push(...springSections(model, model.elements.length + 1,topology));
  sections.push(`*MATERIAL, NAME=MAT\n*ELASTIC\n200000000000, 0.3\n*DENSITY\n7850`);
  sections.push(`*SHELL SECTION, ELSET=EALL, MATERIAL=MAT\n${definition.thickness}`);
  sections.push(...prescribedSections(boundaryConditionsForStep(model),topology.midsides));
  sections.push('*STEP\n*STATIC');
  sections.push(...loadSections(model.loads,model,topology,definition.variant==='pedestalPatch'));
  sections.push('*NODE PRINT, NSET=NALL\nU');
  sections.push('*NODE PRINT, NSET=NALL\nRF');
  sections.push('*EL PRINT, ELSET=EALL\nS');
  sections.push('*END STEP');
  return sections.join('\n') + '\n';
}

export interface CalculixRun {
  displacements: ReturnType<typeof parseDat>['displacements'];
  reactions: ReturnType<typeof parseDat>['reactions'];
  stresses: ParsedStress[];
  referenceNodes: Node[];
  command: string;
  solverVersion?:string;
  displacementByNode?: Map<number,Vec3>;
  stressesByElement?: Map<number,ParsedStress[]>;
  constrainedDofs?: Set<string>;
  appliedLoads?: Map<number,Vec3>;
}

export function parseCalculixVersion(output:string):string{
  const match=output.match(/\bversion\s+(\d+\.\d+)\b/i)??output.match(/\b(\d+\.\d+)\b/);
  if(!match)throw new Error('Could not determine the CalculiX version from ccx -v output');
  return match[1];
}

export function parseCalculixVersionResult(output:string,status:number|null):string{
  if(status!==0&&status!==201)throw new Error(`CalculiX version check exited with status ${status}`);
  return parseCalculixVersion(output);
}

const detectedVersions=new Map<string,string>();
function detectCalculixVersion(ccx:string):string{
  const cached=detectedVersions.get(ccx);
  if(cached)return cached;
  const result=spawnSync(ccx,['-v'],{stdio:'pipe',timeout:30000});
  if(result.error)throw result.error;
  const output=new TextDecoder().decode(result.stdout);
  const version=parseCalculixVersionResult(output,result.status);
  if(version!==REFERENCE_SOLVER_VERSION)throw new Error(`CalculiX ${REFERENCE_SOLVER_VERSION} is required for strict fixtures; found ${version}`);
  detectedVersions.set(ccx,version);
  return version;
}

function referenceConstrainedDofs(
  model:CrossvalModel,midsides:Array<{id:number;a:number;b:number}>,
):Set<string>{
  const result=new Set<string>(),prescribed=model.bcs.filter(bc=>!('type' in bc));
  for(const bc of prescribed){
    if('type' in bc)continue;
    result.add(`${bc.nodeId+1},${bc.dof}`);
  }
  const byDof=new Map(prescribed.map(bc=>['type' in bc?'':`${bc.nodeId},${bc.dof}`,bc]));
  for(const mid of midsides)for(let dof=0;dof<6;dof++){
    const left=byDof.get(`${mid.a},${dof}`),right=byDof.get(`${mid.b},${dof}`);
    if(left&&!('type' in left)&&right&&!('type' in right)&&left.value===right.value)result.add(`${mid.id+1},${dof}`);
  }
  return result;
}

function appliedReferenceLoads(model:CrossvalModel,topology:ReturnType<typeof referenceTopology>):Map<number,Vec3>{
  const loads=new Map<number,Vec3>();
  const add=(nodeId:number,force:readonly [number,number,number]):void=>{
    const current=loads.get(nodeId+1)??[0,0,0];
    loads.set(nodeId+1,[current[0]+force[0],current[1]+force[1],current[2]+force[2]]);
  };
  const shellWeights=(element:Element):number[]=>element.type==='MITC4'?[-1/12,-1/12,-1/12,-1/12,1/3,1/3,1/3,1/3]:[0,0,0,1/3,1/3,1/3];
  for(const load of model.loads){
    if(load.type==='nodal'){
      if(load.force)add(load.nodeId,load.force);
      continue;
    }
    if(load.type==='line'){
      for(let segment=0;segment<load.nodeIds.length-1;segment++){
        const nodeId1=load.nodeIds[segment],nodeId2=load.nodeIds[segment+1];
        const a=model.nodes[nodeId1],b=model.nodes[nodeId2],length=Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z);
        const key=nodeId1<nodeId2?`${nodeId1},${nodeId2}`:`${nodeId2},${nodeId1}`;
        const midpoint=topology.midpoints.get(key);
        if(midpoint===undefined)throw new Error(`Line load edge ${key} is not part of the reference topology`);
        add(nodeId1,load.forcePerLength.map(value=>value*length/6) as Vec3);
        add(midpoint,load.forcePerLength.map(value=>value*2*length/3) as Vec3);
        add(nodeId2,load.forcePerLength.map(value=>value*length/6) as Vec3);
      }
      continue;
    }
    if(load.type!=='pressure'&&load.type!=='bodyAcceleration')throw new Error(`Unsupported reference load type ${load.type}`);
    const elements=load.type==='pressure'
      ? load.elementIds.map(elementId=>model.elements[elementId])
      : load.elementIds?.map(elementId=>model.elements[elementId])??model.elements;
    for(const element of elements){
      const area=elementArea(element,model.nodes),ids=topology.connectivity[element.id],weights=shellWeights(element);
      const vector=load.type==='pressure'
        ? referenceNormal(element,model).map(value=>value*load.value*area) as Vec3
        : load.acceleration.map(value=>value*((element.material.rho??0)*element.thickness*area)) as Vec3;
      ids.forEach((nodeId,index)=>add(nodeId,vector.map(value=>value*weights[index]) as Vec3));
    }
  }
  return loads;
}

export function runCalculix(definition: CrossvalCaseDefinition, model: CrossvalModel): CalculixRun {
  const ccx = process.env.CCX ?? 'ccx';
  const solverVersion=detectCalculixVersion(ccx);
  const root = process.env.TEMP ?? process.cwd();
  const directory = join(root, `ccx_${definition.name}`);
  if (!existsSync(directory)) mkdirSync(directory, { recursive: true });
  const input = join(directory, `${definition.name}.inp`),topology=referenceTopology(model),referenceNodes=topology.nodes;
  writeFileSync(input, buildCalculixDeck(definition, model), 'utf8');
  execFileSync(ccx, ['-i', definition.name], { cwd: directory, stdio: 'pipe', timeout: 300000 });
  const parsed = parseDat(readFileSync(join(directory, `${definition.name}.dat`), 'utf8'));
  return {
    ...parsed,referenceNodes,command:`ccx -i ${definition.name}`,solverVersion,
    constrainedDofs:referenceConstrainedDofs(model,topology.midsides),
    appliedLoads:appliedReferenceLoads(model,topology),
  };
}

function globalDisplacement(run: CalculixRun, nodeId: number): Vec3 {
  if(!run.displacementByNode)run.displacementByNode=new Map(run.displacements.map(value=>[value.nodeId,[value.ux,value.uy,value.uz] as Vec3]));
  const value=run.displacementByNode.get(nodeId+1);
  if (!value) throw new Error(`Missing CalculiX displacement for node ${nodeId + 1}`);
  return value;
}

function centerElement(model: CrossvalModel, centroid: Vec3): Element {
  return [...model.elements].sort((a, b) => {
    const ca = a.nodeIds.reduce<Vec3>((s,id) => [s[0]+model.nodes[id].x,s[1]+model.nodes[id].y,s[2]+model.nodes[id].z], [0,0,0]).map(v => v/a.nodeIds.length) as Vec3;
    const cb = b.nodeIds.reduce<Vec3>((s,id) => [s[0]+model.nodes[id].x,s[1]+model.nodes[id].y,s[2]+model.nodes[id].z], [0,0,0]).map(v => v/b.nodeIds.length) as Vec3;
    return Math.hypot(ca[0]-centroid[0],ca[1]-centroid[1],ca[2]-centroid[2]) - Math.hypot(cb[0]-centroid[0],cb[1]-centroid[1],cb[2]-centroid[2]);
  })[0];
}

export function calculixStressBasis(element:Element,model:CrossvalModel){
  const e3=referenceNormal(element,model);
  const globalX:Vec3=[1,0,0],globalZ:Vec3=[0,0,1];
  const seed=Math.abs(refDot(globalX,e3))>Math.cos(.1*Math.PI/180)?globalZ:globalX;
  const projection=refDot(seed,e3);
  const e1=refNormalize([
    seed[0]-projection*e3[0],
    seed[1]-projection*e3[1],
    seed[2]-projection*e3[2],
  ]);
  return {e1,e2:refCross(e3,e1),e3};
}

export function probePoints(definition:CrossvalCaseDefinition):Vec3[]{
  const points:Vec3[]=definition.variant==='clampedHalfX'
    ? [[.125,.25,0],[.375,.25,0],[.25,.5,0],[.125,.75,0],[.375,.75,0]]
    : definition.variant==='pedestalPatch'
      ? [[.2,.2,0],[.8,.2,0],[.5,.5,0],[.2,.8,0],[.8,.8,0]]
      : definition.geometry==='mat'&&definition.load==='settlement'
        ? [[.5,.25,0],[.75,.25,0],[.5,.5,0],[.5,.75,0],[.75,.75,0]]
        : definition.geometry==='strip'
    ? [[.25,.25,0],[.75,.5,0],[1,.5,0],[1.5,.75,0],[2,.5,0]]
    : definition.geometry==='lPlate'
      ? [[.25,.25,0],[.5,.25,0],[.75,.25,0],[.25,.5,0],[.25,.75,0]]
      : definition.geometry==='polygon'
        ? [[.125,.5,0],[.5,.125,0],[.5,.5,0],[.5,.875,0],[.875,.5,0]]
        : definition.geometry==='folded'
          ? [[.25,.25,0],[.5,.375,0],[.75,.25,0],[.25,.5,.25],[.75,.5,.25]]
          : [[.25,.25,0],[.75,.25,0],[.5,.5,0],[.25,.75,0],[.75,.75,0]];
  if(definition.geometry==='mat'&&definition.load==='point')points[2]=[.5,.375,0];
  if(!definition.rotationDeg)return points;
  const a=definition.rotationDeg*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  return points.map(([x,y,z])=>[x,c*y-s*z,s*y+c*z]);
}

export function fieldProbePoints(definition:CrossvalCaseDefinition):Vec3[]{
  const points=definition.geometry==='mat'&&definition.load==='settlement'
    ? [[.25,.25,0],[.75,.25,0],[.5,.5,0],[.25,.75,0],[.75,.75,0]] as Vec3[]
    : probePoints(definition).map(point=>[...point] as Vec3);
  const transformed=([x,y,z]:Vec3):Vec3=>{
    if(!definition.rotationDeg)return [x,y,z];
    const a=definition.rotationDeg*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
    return [x,c*y-s*z,s*y+c*z];
  };
  if(definition.geometry==='strip'){
    points[4]=transformed([1.75,.5,0]);
    if(definition.load==='settlement')points[3]=transformed([1.25,.75,0]);
  }
  if(definition.geometry==='folded')points[1]=transformed([.5,.25,0]);
  if(definition.variant==='pedestalPatch')points[2]=transformed([.5,.3,0]);
  if(definition.load==='point'&&definition.geometry==='square')points[2]=transformed([.5,.25,0]);
  if(definition.load==='point'&&definition.geometry==='mat')points[2]=transformed([.5,.375,0]);
  return points;
}

function nearestNodeId(model:CrossvalModel,target:Vec3):number{
  return [...model.nodes].sort((a,b)=>Math.hypot(a.x-target[0],a.y-target[1],a.z-target[2])-Math.hypot(b.x-target[0],b.y-target[1],b.z-target[2]))[0].id;
}

export function recoveredRotation(run:CalculixRun,model:CrossvalModel,element:Element,target:Vec3):Vec3{
  const basis=calculixStressBasis(element,model);
  const samples=selectNearestSurfaceSamples(model.nodes.map(node=>{
    const r:Vec3=[node.x-target[0],node.y-target[1],node.z-target[2]],d=globalDisplacement(run,node.id);
    return {x:r[0]*basis.e1[0]+r[1]*basis.e1[1]+r[2]*basis.e1[2],y:r[0]*basis.e2[0]+r[1]*basis.e2[1]+r[2]*basis.e2[2],plane:r[0]*basis.e3[0]+r[1]*basis.e3[1]+r[2]*basis.e3[2],w:d[0]*basis.e3[0]+d[1]*basis.e3[1]+d[2]*basis.e3[2]};
  }).filter(sample=>Math.abs(sample.plane)<1e-8));
  const {dwDx,dwDy}=quadraticSurfaceSlopes(samples);
  const localRotation = rotationFromSlopes(dwDx,dwDy);
  return [
    localRotation[0]*basis.e1[0]+localRotation[1]*basis.e2[0],
    localRotation[0]*basis.e1[1]+localRotation[1]*basis.e2[1],
    localRotation[0]*basis.e1[2]+localRotation[1]*basis.e2[2],
  ];
}

function fieldQuantities(run: CalculixRun, model: CrossvalModel, element: Element, target:Vec3): ReferenceQuantities {
  const basis=calculixStressBasis(element,model);
  const integratedFor=(candidate:Element)=>{
    const cbasis=calculixStressBasis(candidate,model);
    if(!run.stressesByElement){
      run.stressesByElement=new Map();
      for(const stress of run.stresses){
        const rows=run.stressesByElement.get(stress.elementId)??[];rows.push(stress);run.stressesByElement.set(stress.elementId,rows);
      }
      for(const rows of run.stressesByElement.values())rows.sort((a,b)=>a.integrationPoint-b.integrationPoint);
    }
    const raw=run.stressesByElement.get(candidate.id+1)??[];
    if(raw.length<2)throw new Error(`Element ${candidate.id} has insufficient shell stress rows`);
    const transform=(stress:ParsedStress)=>{
      const transformed=transformStressBetweenBases(stress,cbasis,basis);
      return {xx:transformed.xx,yy:transformed.yy,xy:transformed.xy,xz:transformed.xz,yz:transformed.yz};
    };
    const average=(values:ParsedStress[])=>values.map(transform).reduce((sum,v)=>({xx:sum.xx+v.xx/values.length,yy:sum.yy+v.yy/values.length,xy:sum.xy+v.xy/values.length,xz:sum.xz+v.xz/values.length,yz:sum.yz+v.yz/values.length}),{xx:0,yy:0,xy:0,xz:0,yz:0});
    const layerCount=raw.length%2===0?2:raw.length%3===0?3:0;
    if(!layerCount)throw new Error(`Element ${candidate.id} has unsupported shell stress layout with ${raw.length} rows`);
    const perLayer=raw.length/layerCount,layers=Array.from({length:layerCount},(_,index)=>average(raw.slice(index*perLayer,(index+1)*perLayer)));
    const surfaces={bottomZ:-candidate.thickness/2,topZ:candidate.thickness/2};
    if(layerCount===2){
      const a=1/Math.sqrt(3);
      return integrateShellResultants([
        {...layers[0],z:-a*candidate.thickness/2,weight:candidate.thickness/2},
        {...layers[1],z:a*candidate.thickness/2,weight:candidate.thickness/2},
      ],surfaces);
    }
    const a=Math.sqrt(3/5);
    return integrateShellResultants([
      {...layers[0],z:-a*candidate.thickness/2,weight:5*candidate.thickness/18},
      {...layers[1],z:0,weight:4*candidate.thickness/9},
      {...layers[2],z:a*candidate.thickness/2,weight:5*candidate.thickness/18},
    ],surfaces);
  };
  const compatible=model.elements.map(candidate=>{
    const cbasis=calculixStressBasis(candidate,model);
    const c=candidate.nodeIds.reduce<Vec3>((s,id)=>[s[0]+model.nodes[id].x/candidate.nodeIds.length,s[1]+model.nodes[id].y/candidate.nodeIds.length,s[2]+model.nodes[id].z/candidate.nodeIds.length],[0,0,0]);
    return {candidate,cbasis,c,distance:Math.hypot(c[0]-target[0],c[1]-target[1],c[2]-target[2])};
  }).filter(item=>refDot(item.cbasis.e3,basis.e3)>.999).sort((a,b)=>a.distance-b.distance);
  const selected=compatible.filter(item=>item.distance<=.075);
  const patch=(selected.length?selected:compatible.slice(0,1)).map(item=>({values:integratedFor(item.candidate),weight:elementArea(item.candidate,model.nodes)}));
  if(!patch.length)throw new Error(`No compatible stress patch at element ${element.id}`);
  const patchWeight=patch.reduce((sum,item)=>sum+item.weight,0);
  const avg=(key:'Nx'|'Ny'|'Nxy'|'Mx'|'My'|'Mxy'|'Qx'|'Qy')=>patch.reduce((sum,item)=>sum+item.values[key]*item.weight,0)/patchWeight;
  const avgStress=(face:'stressTop'|'stressBot')=>({xx:patch.reduce((s,p)=>s+p.values[face].xx*p.weight,0)/patchWeight,yy:patch.reduce((s,p)=>s+p.values[face].yy*p.weight,0)/patchWeight,xy:patch.reduce((s,p)=>s+p.values[face].xy*p.weight,0)/patchWeight});
  const stressTop=avgStress('stressTop'),stressBot=avgStress('stressBot');
  return {
    resultants:{Nx:avg('Nx'),Ny:avg('Ny'),Nxy:avg('Nxy'),Mx:avg('Mx'),My:avg('My'),Mxy:avg('Mxy'),Qx:avg('Qx'),Qy:avg('Qy')},
    stressTop,stressBot,vonMisesTop:referenceVonMises(stressTop),vonMisesBot:referenceVonMises(stressBot),
  };
}

export function aggregateCalculixReactions(run:CalculixRun,model:CrossvalModel):Required<Pick<ReferenceQuantities,'reactionForce'|'reactionMoment'>>{
  const reactionForce:Vec3=[0,0,0],reactionMoment:Vec3=[0,0,0];
  for(const reaction of run.reactions){
    const node=run.referenceNodes[reaction.nodeId-1];
    if(!node)throw new Error(`CalculiX reaction references unknown node ${reaction.nodeId}`);
    const raw:Vec3=[reaction.fx,reaction.fy,reaction.fz],applied=run.appliedLoads?.get(reaction.nodeId)??[0,0,0];
    const force=raw.map((value,dof)=>!run.constrainedDofs||run.constrainedDofs.has(`${reaction.nodeId},${dof}`)?value-applied[dof]:0) as Vec3;
    for(let i=0;i<3;i++)reactionForce[i]+=force[i];
    reactionMoment[0]+=node.y*force[2]-node.z*force[1];
    reactionMoment[1]+=node.z*force[0]-node.x*force[2];
    reactionMoment[2]+=node.x*force[1]-node.y*force[0];
  }
  return {reactionForce,reactionMoment};
}

function elasticCalculixReactions(run:CalculixRun,model:CrossvalModel):Required<Pick<ReferenceQuantities,'reactionForce'|'reactionMoment'>>{
  const reactionForce:Vec3=[0,0,0],reactionMoment:Vec3=[0,0,0];
  const add=(node:Node,force:Vec3):void=>{
    for(let i=0;i<3;i++)reactionForce[i]+=force[i];
    reactionMoment[0]+=node.y*force[2]-node.z*force[1];
    reactionMoment[1]+=node.z*force[0]-node.x*force[2];
    reactionMoment[2]+=node.x*force[1]-node.y*force[0];
  };
  for(const bc of model.bcs){
    if(!('type' in bc)||bc.type!=='spring')continue;
    if(bc.dof>=3)throw new Error('CalculiX reference reaction extraction does not support rotational nodal springs');
    const displacement=globalDisplacement(run,bc.nodeId),force:Vec3=[0,0,0],dof=bc.dof as 0|1|2;
    force[dof]=-bc.stiffness*displacement[dof];
    add(model.nodes[bc.nodeId],force);
  }
  const foundation=new Map<number,number>();
  const topology=referenceTopology(model);
  for(const element of model.elements){
    if(!element.foundation?.kNormal)continue;
    const ids=topology.connectivity[element.id],share=element.foundation.kNormal*elementArea(element,model.nodes)/ids.length;
    for(const nodeId of ids)foundation.set(nodeId,(foundation.get(nodeId)??0)+share);
  }
  for(const [nodeId,stiffness] of foundation){
    const displacement=globalDisplacement(run,nodeId);
    add(run.referenceNodes[nodeId],[0,0,-stiffness*displacement[2]]);
  }
  return {reactionForce,reactionMoment};
}

function reactionQuantities(run: CalculixRun, model: CrossvalModel): Pick<ReferenceQuantities,'reactionForce'|'reactionMoment'> {
  const calculix=aggregateCalculixReactions(run,model);
  const elasticReaction=elasticCalculixReactions(run,model);
  const applied=appliedResultant(model);
  const elastic=model.bcs.some(bc=>'type' in bc&&(bc.type==='spring'||bc.type==='lineSpring'))||model.elements.some(element=>element.foundation?.kNormal);
  const constrainedRotation=model.bcs.some(bc=>!('type' in bc)&&bc.dof>=3);
  const reactionForce=calculix.reactionForce.map((value,index)=>value+elasticReaction.reactionForce[index]) as Vec3;
  const reactionMoment=calculix.reactionMoment.map((value,index)=>value+elasticReaction.reactionMoment[index]) as Vec3;
  return {
    reactionForce,
    // CalculiX NODE PRINT exposes shell support forces but not rotational RF.
    // Use their r x F moment when complete; otherwise use exact global
    // equilibrium for the aggregate rotational contribution.
    reactionMoment:elastic||!constrainedRotation?reactionMoment:applied.moment.map(value=>-value) as Vec3,
  };
}

function extractNodeRun(run: CalculixRun, model: CrossvalModel, target:Vec3): ReferenceQuantities {
  const element = centerElement(model,target);
  const nodeId = nearestNodeId(model,target);
  return { displacement: globalDisplacement(run,nodeId),rotation:recoveredRotation(run,model,element,target) };
}

function extractFieldRun(run: CalculixRun, model: CrossvalModel, target:Vec3): ReferenceQuantities {
  return fieldQuantities(run,model,centerElement(model,target),target);
}

function convergenceProbeValues(
  nodeExtracted:ReferenceQuantities[],fieldExtracted:ReferenceQuantities[],
  reaction:Pick<ReferenceQuantities,'reactionForce'|'reactionMoment'>,
):ReferenceQuantities[]{
  return [
    ...nodeExtracted.map(value=>({displacement:value.displacement,rotation:value.rotation})),
    reaction,
    ...fieldExtracted.map(value=>({
      resultants:value.resultants,stressTop:value.stressTop,stressBot:value.stressBot,
      vonMisesTop:value.vonMisesTop,vonMisesBot:value.vonMisesBot,
    })),
  ];
}

export function generateFixtureForCase(definition: CrossvalCaseDefinition): ReferenceFixture {
  const coarseModel = buildCrossvalModel(definition, definition.referenceRefinements[0]);
  const fineModel = buildCrossvalModel(definition, definition.referenceRefinements[1]);
  const nodeTargets=probePoints(definition),fieldTargets=fieldProbePoints(definition);
  const coarseRun=runCalculix(definition,coarseModel),fineRun=runCalculix(definition,fineModel);
  const coarseNodes=nodeTargets.map(target=>extractNodeRun(coarseRun,coarseModel,target));
  const fineNodes=nodeTargets.map(target=>extractNodeRun(fineRun,fineModel,target));
  const coarseFields=fieldTargets.map(target=>extractFieldRun(coarseRun,coarseModel,target));
  const fineFields=fieldTargets.map(target=>extractFieldRun(fineRun,fineModel,target));
  const coarseProbeValues=convergenceProbeValues(coarseNodes,coarseFields,reactionQuantities(coarseRun,coarseModel));
  const fineReaction=reactionQuantities(fineRun,fineModel),fineProbeValues=convergenceProbeValues(fineNodes,fineFields,fineReaction);
  const tolerances=tolerancesForCase(definition);
  const convergence=Object.fromEntries(requiredReferenceQuantities.map(name=>[name,convergenceByScalar(coarseProbeValues,fineProbeValues,name,tolerances[name])])) as ReferenceFixture['referenceConvergence'];
  assertConverged(convergence,tolerances,definition.name);
  const fixture: ReferenceFixture = {
    schemaVersion:1,
    metadata:{caseName:definition.name,generator:REFERENCE_GENERATOR_ID,generated:new Date().toISOString().slice(0,10),solver:REFERENCE_SOLVER,solverVersion:fineRun.solverVersion??REFERENCE_SOLVER_VERSION,provenance:fineRun.command,elementType:definition.elementType==='MITC4'?'S8R':definition.elementType==='DKT'?'S6':'S8R+S6',xshellElementType:definition.elementType,units:'SI',referenceMeshes:definition.referenceRefinements.map(String) as [string,string],conventions:REFERENCE_CONVENTIONS},
    model:{...definition},
    tolerances,
    referenceConvergence:convergence,
    probes:[
      ...nodeTargets.map((target,index)=>({
        id:`node-${index+1}`,kind:'node' as const,x:target[0],y:target[1],z:target[2],
        quantities:{displacement:fineNodes[index].displacement,rotation:fineNodes[index].rotation},
      })),
      {id:'support',kind:'aggregate',quantities:fineReaction},
      ...fieldTargets.map((target,index)=>({
        id:`element-${index+1}`,kind:'element' as const,elementId:centerElement(fineModel,target).id,x:target[0],y:target[1],z:target[2],
        quantities:{resultants:fineFields[index].resultants,stressTop:fineFields[index].stressTop,stressBot:fineFields[index].stressBot,vonMisesTop:fineFields[index].vonMisesTop,vonMisesBot:fineFields[index].vonMisesBot},
      })),
    ],
  };
  assertReferenceFixture(fixture,definition.name);
  const directory='benchmarks/reference'; if(!existsSync(directory)) mkdirSync(directory,{recursive:true});
  writeFileSync(join(directory,`${definition.name}.json`),JSON.stringify(fixture,null,2)+'\n','utf8');
  return fixture;
}
