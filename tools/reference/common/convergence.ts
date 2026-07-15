import { ReferenceQuantities, ReferenceQuantityName, requiredReferenceQuantities } from './types.js';

export function absoluteTolerance(name:ReferenceQuantityName,key=''):number{
  if(name==='displacement')return 1e-8;
  if(name==='rotation')return 1e-5;
  if(name==='reactionForce')return 1;
  if(name==='reactionMoment')return 1;
  if(name==='resultants'){
    const component=key.split('.').at(-1)??'';
    if(component.startsWith('M'))return 5e-1;
    if(component.startsWith('Q'))return 10;
    return 5;
  }
  if(name==='stressTop'||name==='stressBot')return 5e4;
  return 1;
}

function flatten(value:unknown,prefix:string):Array<{key:string;value:number}>{
  if(typeof value==='number')return [{key:prefix,value}];
  if(Array.isArray(value))return value.flatMap((item,index)=>flatten(item,`${prefix}.${index}`));
  if(value&&typeof value==='object')return Object.entries(value).flatMap(([key,item])=>flatten(item,`${prefix}.${key}`));
  return [];
}

export function convergenceByScalar(
  coarse:ReferenceQuantities[],fine:ReferenceQuantities[],name:ReferenceQuantityName,tolerance:number,
):Record<string,number>{
  const a=coarse.flatMap((quantities,index)=>flatten(quantities[name],`${index}`));
  const b=new Map(fine.flatMap((quantities,index)=>flatten(quantities[name],`${index}`)).map(item=>[item.key,item.value]));
  if(!a.length||a.length!==b.size)throw new Error(`Cannot compare convergence for ${name}`);
  return Object.fromEntries(a.map(item=>{
    const final=b.get(item.key);
    if(final===undefined)throw new Error(`Missing fine convergence scalar ${name}.${item.key}`);
    const denominator=Math.max(Math.abs(final),absoluteTolerance(name,item.key)/tolerance);
    return [item.key,Math.abs(item.value-final)/denominator];
  }));
}

export function assertConverged(
  convergence:Record<ReferenceQuantityName,Record<string,number>>,
  tolerances:Record<ReferenceQuantityName,number>,
  context:string,
):void{
  const failures:string[]=[];
  for(const name of requiredReferenceQuantities){
    const limit=tolerances[name]/3;
    for(const [key,change] of Object.entries(convergence[name]))if(change>limit)failures.push(`${name}.${key}=${change} > ${limit}`);
  }
  if(failures.length)throw new Error(`${context}: reference meshes are not independently converged: ${failures.join('; ')}`);
}
