import { CaseResult, Element, GaussPointResult, StressTensor2D } from '../../core/types.js';
import { Basis, computeLocalBasis, cross, dot, normalize, Vec3 } from '../../core/transform.js';
import { principalStresses, vonMises } from '../../postprocess/principal.js';
import { ReferenceProbe, ReferenceQuantities, ShellResultants } from '../../tools/reference/common/types.js';
import { quadraticSurfaceSlopes, rotationFromSlopes, selectNearestSurfaceSamples } from '../../tools/reference/common/normalize.js';
import { CrossvalModel } from './modelBuilders.js';

type Tensor2 = {xx:number;yy:number;xy:number};
type ResultantKey = 'Nx'|'Ny'|'Nxy'|'Mx'|'My'|'Mxy';

export function transformSymmetric2D(tensor:Tensor2,c11:number,c12:number,c21:number,c22:number):Tensor2{
  const {xx,yy,xy}=tensor;
  return {
    xx:c11*c11*xx+2*c11*c12*xy+c12*c12*yy,
    yy:c21*c21*xx+2*c21*c22*xy+c22*c22*yy,
    xy:c11*c21*xx+(c11*c22+c12*c21)*xy+c12*c22*yy,
  };
}

export function transformVector2D(vector:[number,number],c11:number,c12:number,c21:number,c22:number):[number,number]{
  return [c11*vector[0]+c12*vector[1],c21*vector[0]+c22*vector[1]];
}

export function fitPlaneGradient(samples:Array<{x:number;y:number;value:number;weight:number}>):{dx:number;dy:number}{
  if(samples.length<3)throw new Error('At least three samples are required for a plane gradient');
  const a=Array.from({length:3},()=>Array(3).fill(0) as number[]),b=Array(3).fill(0) as number[];
  for(const sample of samples){
    const q=[1,sample.x,sample.y];
    for(let i=0;i<3;i++){
      b[i]+=sample.weight*q[i]*sample.value;
      for(let j=0;j<3;j++)a[i][j]+=sample.weight*q[i]*q[j];
    }
  }
  const m=a.map((row,i)=>[...row,b[i]]);
  for(let k=0;k<3;k++){
    let pivot=k;for(let i=k+1;i<3;i++)if(Math.abs(m[i][k])>Math.abs(m[pivot][k]))pivot=i;
    [m[k],m[pivot]]=[m[pivot],m[k]];
    if(Math.abs(m[k][k])<1e-20)throw new Error('Moment-gradient recovery is singular');
    for(let i=k+1;i<3;i++){const factor=m[i][k]/m[k][k];for(let j=k;j<=3;j++)m[i][j]-=factor*m[k][j];}
  }
  const x=Array(3).fill(0) as number[];
  for(let i=2;i>=0;i--){let rhs=m[i][3];for(let j=i+1;j<3;j++)rhs-=m[i][j]*x[j];x[i]=rhs/m[i][i];}
  return {dx:x[1],dy:x[2]};
}

function basisFor(element:Element,model:CrossvalModel):Basis{
  return computeLocalBasis(element.nodeIds.map(id=>{
    const node=model.nodes[id];
    return [node.x,node.y,node.z] as Vec3;
  }),element);
}

function canonicalBasis(normal:Vec3):Basis{
  const seed:Vec3=Math.abs(normal[0])<.9?[1,0,0]:[0,1,0];
  const e1=normalize([seed[0]-dot(seed,normal)*normal[0],seed[1]-dot(seed,normal)*normal[1],seed[2]-dot(seed,normal)*normal[2]]);
  return {e1,e2:cross(normal,e1),e3:normal};
}

function elementArea(element:Element,model:CrossvalModel):number{
  const p=element.nodeIds.map(id=>model.nodes[id]);
  const tri=(a:typeof p[number],b:typeof p[number],c:typeof p[number])=>.5*Math.hypot(
    (b.y-a.y)*(c.z-a.z)-(b.z-a.z)*(c.y-a.y),
    (b.z-a.z)*(c.x-a.x)-(b.x-a.x)*(c.z-a.z),
    (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x),
  );
  return element.nodeIds.length===3?tri(p[0],p[1],p[2]):tri(p[0],p[1],p[2])+tri(p[0],p[2],p[3]);
}

function centroid(element:Element,model:CrossvalModel):Vec3{
  return element.nodeIds.reduce<Vec3>((s,id)=>[
    s[0]+model.nodes[id].x/element.nodeIds.length,
    s[1]+model.nodes[id].y/element.nodeIds.length,
    s[2]+model.nodes[id].z/element.nodeIds.length,
  ],[0,0,0]);
}

export function recoverGeometricRotation(probe:ReferenceProbe,result:CaseResult,model:CrossvalModel):Vec3{
  const target:Vec3=[probe.x??0,probe.y??0,probe.z??0];
  const nearest=[...model.elements].sort((a,b)=>{
    const ca=centroid(a,model),cb=centroid(b,model);
    return Math.hypot(ca[0]-target[0],ca[1]-target[1],ca[2]-target[2])-Math.hypot(cb[0]-target[0],cb[1]-target[1],cb[2]-target[2]);
  })[0];
  const basis=canonicalBasis(basisFor(nearest,model).e3);
  const samples=selectNearestSurfaceSamples(model.nodes.map(node=>{
    const offset:Vec3=[node.x-target[0],node.y-target[1],node.z-target[2]],base=6*node.id;
    const displacement:Vec3=[result.displacements[base],result.displacements[base+1],result.displacements[base+2]];
    return {x:dot(offset,basis.e1),y:dot(offset,basis.e2),plane:dot(offset,basis.e3),w:dot(displacement,basis.e3)};
  }).filter(sample=>Math.abs(sample.plane)<1e-8));
  const {dwDx,dwDy}=quadraticSurfaceSlopes(samples),local=rotationFromSlopes(dwDx,dwDy);
  return [
    local[0]*basis.e1[0]+local[1]*basis.e2[0],
    local[0]*basis.e1[1]+local[1]*basis.e2[1],
    local[0]*basis.e1[2]+local[1]*basis.e2[2],
  ];
}

function recoverElement(points:GaussPointResult[],from:Basis,to:Basis):Required<Pick<ReferenceQuantities,'resultants'|'stressTop'|'stressBot'>>{
  if(!points.length)throw new Error('Cannot recover an element with no Gauss points');
  const c11=dot(to.e1,from.e1),c12=dot(to.e1,from.e2),c21=dot(to.e2,from.e1),c22=dot(to.e2,from.e2);
  const avg=(key:keyof GaussPointResult)=>points.reduce((sum,point)=>sum+(point[key] as number),0)/points.length;
  const tensor=(xx:ResultantKey,yy:ResultantKey,xy:ResultantKey)=>transformSymmetric2D({xx:avg(xx),yy:avg(yy),xy:avg(xy)},c11,c12,c21,c22);
  const membrane=tensor('Nx','Ny','Nxy'),bending=tensor('Mx','My','Mxy');
  const shear=transformVector2D([avg('Qx'),avg('Qy')],c11,c12,c21,c22);
  const stress=(face:'sigmaTop'|'sigmaBot'):StressTensor2D=>{
    const local={
      xx:points.reduce((s,p)=>s+p[face].xx,0)/points.length,
      yy:points.reduce((s,p)=>s+p[face].yy,0)/points.length,
      xy:points.reduce((s,p)=>s+p[face].xy,0)/points.length,
    };
    return transformSymmetric2D(local,c11,c12,c21,c22);
  };
  return {
    resultants:{Nx:membrane.xx,Ny:membrane.yy,Nxy:membrane.xy,Mx:bending.xx,My:bending.yy,Mxy:bending.xy,Qx:shear[0],Qy:shear[1]},
    stressTop:stress('sigmaTop'),stressBot:stress('sigmaBot'),
  };
}

export function recoverCanonicalPatch(probe:ReferenceProbe,result:CaseResult,model:CrossvalModel):ReferenceQuantities{
  const target:Vec3=[probe.x??0,probe.y??0,probe.z??0];
  const nearest=[...model.elements].sort((a,b)=>{
    const ca=centroid(a,model),cb=centroid(b,model);
    return Math.hypot(ca[0]-target[0],ca[1]-target[1],ca[2]-target[2])-Math.hypot(cb[0]-target[0],cb[1]-target[1],cb[2]-target[2]);
  })[0];
  const canonical=canonicalBasis(basisFor(nearest,model).e3);
  const compatible=model.elements.map(element=>{
    const basis=basisFor(element,model),c=centroid(element,model);
    return {element,basis,distance:Math.hypot(c[0]-target[0],c[1]-target[1],c[2]-target[2])};
  }).filter(item=>dot(item.basis.e3,canonical.e3)>.999).sort((a,b)=>a.distance-b.distance);
  if(!result.elementResults)throw new Error('Cross-validation recovery requires full element results');
  const resultById=new Map(result.elementResults.map(entry=>[entry.elementId,entry]));
  const recoverItem=(item:typeof compatible[number])=>{
    const entry=resultById.get(item.element.id);
    if(!entry)throw new Error(`Missing xshell element result ${item.element.id}`);
    return {item,values:recoverElement(entry.gaussPoints,item.basis,canonical),weight:elementArea(item.element,model)};
  };
  const selected=compatible.filter(item=>item.distance<=.075);
  const patch=(selected.length?selected:compatible.slice(0,1)).map(recoverItem);
  if(!patch.length)throw new Error('No compatible xshell recovery patch');
  const weight=patch.reduce((sum,item)=>sum+item.weight,0);
  const averageResultant=(key:keyof ShellResultants)=>patch.reduce((sum,item)=>sum+item.values.resultants[key]*item.weight,0)/weight;
  const resultants:ShellResultants={
    Nx:averageResultant('Nx'),Ny:averageResultant('Ny'),Nxy:averageResultant('Nxy'),
    Mx:averageResultant('Mx'),My:averageResultant('My'),Mxy:averageResultant('Mxy'),
    Qx:averageResultant('Qx'),Qy:averageResultant('Qy'),
  };
  if(patch.some(item=>item.item.element.type==='DKT')){
    const gradientCandidates=compatible.filter(item=>item.distance<=.15);
    const gradientPatch=(gradientCandidates.length>=6?gradientCandidates:compatible.slice(0,12)).map(recoverItem);
    const samples=(key:'Mx'|'My'|'Mxy')=>gradientPatch.map(entry=>{
      const c=centroid(entry.item.element,model),offset:Vec3=[c[0]-target[0],c[1]-target[1],c[2]-target[2]];
      return {x:dot(offset,canonical.e1),y:dot(offset,canonical.e2),value:entry.values.resultants[key],weight:entry.weight};
    });
    const mx=fitPlaneGradient(samples('Mx')),my=fitPlaneGradient(samples('My')),mxy=fitPlaneGradient(samples('Mxy'));
    resultants.Qx=mx.dx+mxy.dy;
    resultants.Qy=mxy.dx+my.dy;
  }
  const stress=(face:'stressTop'|'stressBot')=>({
    xx:patch.reduce((sum,item)=>sum+item.values[face].xx*item.weight,0)/weight,
    yy:patch.reduce((sum,item)=>sum+item.values[face].yy*item.weight,0)/weight,
    xy:patch.reduce((sum,item)=>sum+item.values[face].xy*item.weight,0)/weight,
  });
  const stressTop=stress('stressTop'),stressBot=stress('stressBot');
  const topPrincipal=principalStresses(stressTop),botPrincipal=principalStresses(stressBot);
  return {resultants,stressTop,stressBot,vonMisesTop:vonMises(topPrincipal.sigma1,topPrincipal.sigma2),vonMisesBot:vonMises(botPrincipal.sigma1,botPrincipal.sigma2)};
}
