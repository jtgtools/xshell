import { assertCrossvalRegistry, crossvalCases } from '../../benchmarks/crossval/cases.js';
import { generateFixtureForCase, REFERENCE_GENERATOR_ID } from './cases/generateCase.js';
import { existsSync, readFileSync } from 'fs';
import { assertReferenceFixture } from './common/fixtureValidation.js';
import { assertConverged } from './common/convergence.js';

async function main() {
  assertCrossvalRegistry(crossvalCases);
  const start = Date.now();
  const failures:string[]=[];
  const requested=(process.env.REFERENCE_CASES??'').split(',').map(value=>value.trim()).filter(Boolean);
  const selected=requested.length?crossvalCases.filter(definition=>requested.includes(definition.name)):crossvalCases;
  if(requested.length&&selected.length!==new Set(requested).size)throw new Error(`Unknown REFERENCE_CASES selection: ${requested.filter(name=>!selected.some(definition=>definition.name===name)).join(', ')}`);
  for (const definition of selected) {
    if(existsSync(definition.fixture)&&process.env.REFERENCE_FORCE!=='1'){
      try{
        const fixture=assertReferenceFixture(JSON.parse(readFileSync(definition.fixture,'utf8')),definition.fixture);
        assertConverged(fixture.referenceConvergence,fixture.tolerances,definition.name);
        const expectedElementType=definition.elementType==='MITC4'?'S8R':definition.elementType==='DKT'?'S6':'S8R+S6';
        if(fixture.metadata.referenceMeshes.join(',')===definition.referenceRefinements.join(',')
          && fixture.metadata.generator===REFERENCE_GENERATOR_ID
          && fixture.metadata.elementType===expectedElementType
          && JSON.stringify(fixture.model)===JSON.stringify(definition)){
          console.log(`Keeping validated fixture ${definition.name}`);
          continue;
        }
      }catch(error){console.log(`Regenerating invalid fixture ${definition.name}: ${error instanceof Error?error.message:String(error)}`);}
    }
    console.log(`Generating ${definition.name}...`);
    try{generateFixtureForCase(definition);}
    catch(error){
      const message=error instanceof Error?error.message:String(error);
      failures.push(`${definition.name}: ${message}`);
      console.error(`FAILED ${definition.name}: ${message}`);
    }
  }
  console.log(`Generated ${selected.length} strict fixtures in ${(Date.now() - start) / 1000}s`);
  if(failures.length)throw new Error(`${failures.length} reference fixture(s) failed:\n${failures.join('\n')}`);
}

main().catch(e => { console.error(e); process.exit(1); });
