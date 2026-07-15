#!/usr/bin/env node
import { existsSync, readFileSync } from 'fs';
import { analyze } from '../../api.js';
import { CaseResult } from '../../core/types.js';
import { ReferenceFixture, ReferenceProbe, ReferenceQuantities, requiredReferenceQuantities } from '../../tools/reference/common/types.js';
import { compareScalar, convergencePassed } from './compare.js';
import { assertCrossvalRegistry, crossvalCases, CrossvalCaseDefinition } from './cases.js';
import { buildCrossvalModel, CrossvalModel } from './modelBuilders.js';
import { recoverCanonicalPatch, recoverGeometricRotation } from './recovery.js';
import { applyMutationToModel, applyMutationToQuantities, CrossvalMutation } from './mutations.js';
import { assertFixtureMatchesCase } from './fixture.js';
import { aggregateSolveReactions } from './reactions.js';
import { absoluteTolerance, assertConverged, convergenceByScalar } from '../../tools/reference/common/convergence.js';

export interface ReportRow {
  caseName:string; quantity:string; actual:number; reference:number;
  ratio:number; relativeError:number; tolerance:number; status:'PASS'|'FAIL'; note:string;
}

function nearestNode(model:CrossvalModel,probe:ReferenceProbe):number{
  return [...model.nodes].sort((a,b)=>Math.hypot(a.x-(probe.x??0),a.y-(probe.y??0),a.z-(probe.z??0))-Math.hypot(b.x-(probe.x??0),b.y-(probe.y??0),b.z-(probe.z??0)))[0].id;
}

function actualProbe(probe:ReferenceProbe,result:CaseResult,model:CrossvalModel,mutation?:CrossvalMutation):ReferenceQuantities{
  if(probe.kind==='aggregate'){
    return applyMutationToQuantities(aggregateSolveReactions(result,model),mutation);
  }
  if(probe.kind==='node'){
    const id=nearestNode(model,probe),base=6*id;
    return applyMutationToQuantities({displacement:[result.displacements[base],result.displacements[base+1],result.displacements[base+2]],rotation:recoverGeometricRotation(probe,result,model)},mutation);
  }
  return applyMutationToQuantities(recoverCanonicalPatch(probe,result,model),mutation);
}

function flatten(value:unknown,prefix=''):Array<{key:string;value:number}>{
  if(typeof value==='number')return [{key:prefix,value}];
  if(Array.isArray(value))return value.flatMap((item,index)=>flatten(item,`${prefix}.${index}`));
  if(value&&typeof value==='object')return Object.entries(value).flatMap(([key,item])=>flatten(item,prefix?`${prefix}.${key}`:key));
  return [];
}

export function compareFixtureProbes(
  caseName:string,fixture:ReferenceFixture,actualQuantities:ReferenceQuantities[],
):ReportRow[]{
  const rows:ReportRow[]=[];
  fixture.probes.forEach((probe,index)=>{
    for(const name of requiredReferenceQuantities){
      if(probe.quantities[name]===undefined)continue;
      const referenceValues=flatten(probe.quantities[name],`${probe.id}.${name}`);
      const actualValues=new Map(flatten(actualQuantities[index]?.[name],`${probe.id}.${name}`).map(item=>[item.key,item.value]));
      const tolerance=fixture.tolerances[name];
      for(const reference of referenceValues){
        const actual=actualValues.get(reference.key);
        if(actual===undefined){rows.push({caseName,quantity:reference.key,actual:Number.NaN,reference:reference.value,ratio:Number.NaN,relativeError:Number.POSITIVE_INFINITY,tolerance,status:'FAIL',note:'actual quantity missing'});continue;}
        const comparison=compareScalar(actual,reference.value,tolerance,absoluteTolerance(name,reference.key));
        rows.push({caseName,quantity:reference.key,actual,reference:reference.value,ratio:comparison.ratio,relativeError:comparison.relErr,tolerance,status:comparison.passed?'PASS':'FAIL',note:comparison.passed?'':'outside tolerance'});
      }
    }
  });
  return rows;
}

export function compareFixtureConvergence(
  caseName:string,fixture:ReferenceFixture,coarse:ReferenceQuantities[],fine:ReferenceQuantities[],
):ReportRow[]{
  const rows:ReportRow[]=[];
  for(const name of requiredReferenceQuantities){
    const tolerance=fixture.tolerances[name],changes=convergenceByScalar(coarse,fine,name,tolerance);
    for(const [key,change] of Object.entries(changes))if(!convergencePassed(change,tolerance))rows.push({caseName,quantity:`convergence.${name}.${key}`,actual:change,reference:tolerance/3,ratio:change/(tolerance/3),relativeError:change/(tolerance/3),tolerance:0,status:'FAIL',note:'xshell refinement not converged'});
  }
  return rows;
}

export function validateFixtureForRun(value:unknown,definition:CrossvalCaseDefinition):ReferenceFixture{
  const fixture=assertFixtureMatchesCase(value,definition);
  assertConverged(fixture.referenceConvergence,fixture.tolerances,definition.name);
  return fixture;
}

export async function analyzeCrossvalModel(
  definition:CrossvalCaseDefinition,
  model:CrossvalModel,
):Promise<CaseResult>{
  const result=await analyze({
    model:{
      nodes:model.nodes,
      elements:model.elements,
      boundaryConditions:model.bcs,
    },
    loadCases:[{
      id:definition.name,
      loads:model.loads,
      ...(model.settlements&&{settlements:model.settlements}),
    }],
    options:{worker:'off',solver:'direct',resultDetail:'full'},
  });
  const caseResult=result.loadCases[definition.name];
  if(!caseResult)throw new Error(`Analysis did not return named load case ${definition.name}`);
  if(!caseResult.elementResults)throw new Error(`Analysis did not return full element results for ${definition.name}`);
  return caseResult;
}

export async function runCase(definition:CrossvalCaseDefinition,mutation?:CrossvalMutation):Promise<ReportRow[]>{
  if(!existsSync(definition.fixture))throw new Error(`Missing strict fixture ${definition.fixture}`);
  const fixture=validateFixtureForRun(JSON.parse(readFileSync(definition.fixture,'utf8')),definition);
  const coarseModel=applyMutationToModel(buildCrossvalModel(definition,definition.xshellRefinements[0]),mutation),fineModel=applyMutationToModel(buildCrossvalModel(definition,definition.xshellRefinements[1]),mutation);
  const [coarseResult,fineResult]=await Promise.all([
    analyzeCrossvalModel(definition,coarseModel),
    analyzeCrossvalModel(definition,fineModel),
  ]);
  const coarse=fixture.probes.map(probe=>actualProbe(probe,coarseResult,coarseModel,mutation));
  const fine=fixture.probes.map(probe=>actualProbe(probe,fineResult,fineModel,mutation));
  const rows=compareFixtureConvergence(definition.name,fixture,coarse,fine);
  rows.push(...compareFixtureProbes(definition.name,fixture,fine));
  return rows;
}

function printReport(rows:ReportRow[],caseCount:number):void{
  const visible=process.env.CROSSVAL_FAILURES_ONLY==='1'?rows.filter(row=>row.status==='FAIL'):rows;
  console.log('# xshell Strict Cross-Validation Report\n');
  console.log('| Case | Quantity | xshell | CalculiX | Ratio | Rel Err | Tol | Status | Note |');
  console.log('|---|---|---:|---:|---:|---:|---:|---|---|');
  for(const row of visible)console.log(`| ${row.caseName} | ${row.quantity} | ${Number.isFinite(row.actual)?row.actual.toExponential(5):'-'} | ${Number.isFinite(row.reference)?row.reference.toExponential(5):'-'} | ${Number.isFinite(row.ratio)?row.ratio.toExponential(5):'-'} | ${Number.isFinite(row.relativeError)?row.relativeError.toExponential(3):'-'} | ${row.tolerance} | ${row.status} | ${row.note} |`);
  const failed=rows.filter(row=>row.status==='FAIL').length;
  console.log(`\n**Result: ${caseCount} cases, ${failed} strict failures**`);
}

async function main():Promise<void>{
  assertCrossvalRegistry(crossvalCases);
  const requested=(process.env.CROSSVAL_CASES??'').split(',').map(value=>value.trim()).filter(Boolean);
  const selected=requested.length?crossvalCases.filter(definition=>requested.includes(definition.name)):crossvalCases;
  if(requested.length&&selected.length!==new Set(requested).size)throw new Error(`Unknown CROSSVAL_CASES selection: ${requested.filter(name=>!selected.some(definition=>definition.name===name)).join(', ')}`);
  const mutation=process.env.CROSSVAL_MUTATION as CrossvalMutation|undefined;
  if(mutation&&!['rotation-sign','pressure-direction','recovery-scale'].includes(mutation))throw new Error(`Unknown CROSSVAL_MUTATION: ${mutation}`);
  const rows:ReportRow[]=[];
  for(const definition of selected){
    console.error(`Cross-validating ${definition.name}...`);
    try{rows.push(...await runCase(definition,mutation));}
    catch(error){rows.push({caseName:definition.name,quantity:'case',actual:Number.NaN,reference:Number.NaN,ratio:Number.NaN,relativeError:Number.POSITIVE_INFINITY,tolerance:0,status:'FAIL',note:error instanceof Error?error.message:String(error)});}
  }
  printReport(rows,selected.length);
  if(rows.some(row=>row.status==='FAIL'))process.exitCode=1;
}

if(!process.env.VITEST)main().catch(error=>{console.error(error);process.exitCode=1;});
