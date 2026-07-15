import { CaseResult, Element, Node, ReactionForce } from '../../core/types.js';
import { ReferenceQuantities } from '../../tools/reference/common/types.js';
import { CrossvalModel } from './modelBuilders.js';

type Vec3 = [number, number, number];

function cross(a:Vec3,b:Vec3):Vec3 {
  return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
}

function normal(element:Element,nodes:Node[]):Vec3 {
  const [a,b,c]=element.nodeIds.map(id=>nodes[id]);
  const n=cross([b.x-a.x,b.y-a.y,b.z-a.z],[c.x-a.x,c.y-a.y,c.z-a.z]);
  const length=Math.hypot(...n);
  if(length<1e-15)throw new Error(`Cannot aggregate foundation reaction for degenerate element ${element.id}`);
  return n.map(value=>value/length) as Vec3;
}

function addForce(force:Vec3,node:Node,reactionForce:Vec3,reactionMoment:Vec3):void {
  for(let i=0;i<3;i++)reactionForce[i]+=force[i];
  reactionMoment[0]+=node.y*force[2]-node.z*force[1];
  reactionMoment[1]+=node.z*force[0]-node.x*force[2];
  reactionMoment[2]+=node.x*force[1]-node.y*force[0];
}

function addReportedReaction(
  reaction:ReactionForce,nodes:Node[],reactionForce:Vec3,reactionMoment:Vec3,
):void {
  const direction=reaction.direction??([0,1,2].map(index=>index===reaction.dof%3?1:0) as Vec3);
  const vector=direction.map(value=>value*reaction.value) as Vec3;
  if(reaction.dof<3)addForce(vector,nodes[reaction.nodeId],reactionForce,reactionMoment);
  else for(let i=0;i<3;i++)reactionMoment[i]+=vector[i];
}

function addNodalAndLineSprings(
  result:CaseResult,model:CrossvalModel,reactionForce:Vec3,reactionMoment:Vec3,
):void {
  for(const bc of model.bcs){
    if(!('type' in bc))continue;
    if(bc.type==='spring'){
      const value=-bc.stiffness*result.displacements[6*bc.nodeId+bc.dof];
      const vector:[number,number,number]=[0,0,0];
      vector[bc.dof%3]=value;
      if(bc.dof<3)addForce(vector,model.nodes[bc.nodeId],reactionForce,reactionMoment);
      else for(let i=0;i<3;i++)reactionMoment[i]+=vector[i];
      continue;
    }
    for(let segment=0;segment<bc.nodeIds.length-1;segment++){
      const i=bc.nodeIds[segment],j=bc.nodeIds[segment+1],ni=model.nodes[i],nj=model.nodes[j];
      const delta:Vec3=[nj.x-ni.x,nj.y-ni.y,nj.z-ni.z],length=Math.hypot(...delta);
      for(let dof=0;dof<3;dof++){
        const c=bc.k[dof]*length/6;
        if(c===0)continue;
        const ui=result.displacements[6*i+dof],uj=result.displacements[6*j+dof];
        const fi:Vec3=[0,0,0],fj:Vec3=[0,0,0];
        fi[dof]=-c*(2*ui+uj);fj[dof]=-c*(ui+2*uj);
        addForce(fi,ni,reactionForce,reactionMoment);addForce(fj,nj,reactionForce,reactionMoment);
      }
      if(bc.kRotAxis){
        const t=delta.map(value=>value/length) as Vec3;
        const qi=t.reduce((sum,value,dof)=>sum+value*result.displacements[6*i+3+dof],0);
        const qj=t.reduce((sum,value,dof)=>sum+value*result.displacements[6*j+3+dof],0);
        const c=bc.kRotAxis*length/6;
        for(let dof=0;dof<3;dof++)reactionMoment[dof]+=-c*((2*qi+qj)+(qi+2*qj))*t[dof];
      }
    }
  }
}

function addFoundation(
  result:CaseResult,model:CrossvalModel,reactionForce:Vec3,reactionMoment:Vec3,
):void {
  for(const element of model.elements){
    const k=element.foundation?.kNormal;
    if(!k)continue;
    const coords=element.nodeIds.map(id=>model.nodes[id]),e3=normal(element,model.nodes);
    const nodalW=element.nodeIds.map(id=>{
      const base=6*id;
      return result.displacements[base]*e3[0]+result.displacements[base+1]*e3[1]+result.displacements[base+2]*e3[2];
    });
    const nodalForce=new Array(element.nodeIds.length).fill(0) as number[];
    if(element.type==='MITC4'){
      const gp=[-1/Math.sqrt(3),1/Math.sqrt(3)],xiSigns=[-1,1,1,-1],etaSigns=[-1,-1,1,1];
      for(const xi of gp)for(const eta of gp){
        const N=new Array<number>(4),dxDxi:Vec3=[0,0,0],dxDeta:Vec3=[0,0,0];
        for(let i=0;i<4;i++){
          N[i]=(1+xi*xiSigns[i])*(1+eta*etaSigns[i])/4;
          const dXi=xiSigns[i]*(1+eta*etaSigns[i])/4,dEta=etaSigns[i]*(1+xi*xiSigns[i])/4;
          dxDxi[0]+=dXi*coords[i].x;dxDxi[1]+=dXi*coords[i].y;dxDxi[2]+=dXi*coords[i].z;
          dxDeta[0]+=dEta*coords[i].x;dxDeta[1]+=dEta*coords[i].y;dxDeta[2]+=dEta*coords[i].z;
        }
        const detJ=Math.hypot(...cross(dxDxi,dxDeta)),w=N.reduce((sum,value,index)=>sum+value*nodalW[index],0);
        for(let i=0;i<4;i++)nodalForce[i]+=-k*N[i]*w*detJ;
      }
    }else{
      const a=coords[0],b=coords[1],c=coords[2];
      const area=.5*Math.hypot(...cross([b.x-a.x,b.y-a.y,b.z-a.z],[c.x-a.x,c.y-a.y,c.z-a.z]));
      for(const N of [[2/3,1/6,1/6],[1/6,2/3,1/6],[1/6,1/6,2/3]]){
        const w=N.reduce((sum,value,index)=>sum+value*nodalW[index],0);
        for(let i=0;i<3;i++)nodalForce[i]+=-k*N[i]*w*area/3;
      }
    }
    element.nodeIds.forEach((nodeId,index)=>addForce(e3.map(value=>value*nodalForce[index]) as Vec3,model.nodes[nodeId],reactionForce,reactionMoment));
  }
}

export function aggregateSolveReactions(
  result:CaseResult,model:CrossvalModel,
):Required<Pick<ReferenceQuantities,'reactionForce'|'reactionMoment'>> {
  const reactionForce:Vec3=[0,0,0],reactionMoment:Vec3=[0,0,0];
  for(const reaction of result.reactions)addReportedReaction(reaction,model.nodes,reactionForce,reactionMoment);
  addNodalAndLineSprings(result,model,reactionForce,reactionMoment);
  addFoundation(result,model,reactionForce,reactionMoment);
  return {reactionForce,reactionMoment};
}
