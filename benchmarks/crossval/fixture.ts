import { assertReferenceFixture } from '../../tools/reference/common/fixtureValidation.js';
import { ReferenceFixture, requiredReferenceQuantities } from '../../tools/reference/common/types.js';
import { REFERENCE_GENERATOR_ID } from '../../tools/reference/common/version.js';
import { CrossvalCaseDefinition, tolerancesForCase } from './cases.js';

export function assertFixtureMatchesCase(value:unknown,definition:CrossvalCaseDefinition):ReferenceFixture{
  const fixture=assertReferenceFixture(value,definition.fixture),errors:string[]=[];
  const expectedElementType=definition.elementType==='MITC4'?'S8R':definition.elementType==='DKT'?'S6':'S8R+S6';
  if(fixture.metadata.caseName!==definition.name)errors.push(`caseName ${fixture.metadata.caseName} does not match ${definition.name}`);
  if(fixture.metadata.generator!==REFERENCE_GENERATOR_ID)errors.push(`generator ${fixture.metadata.generator} does not match ${REFERENCE_GENERATOR_ID}`);
  if(fixture.metadata.elementType!==expectedElementType)errors.push(`elementType ${fixture.metadata.elementType} does not match ${expectedElementType}`);
  if(fixture.metadata.xshellElementType!==definition.elementType)errors.push(`xshellElementType ${fixture.metadata.xshellElementType} does not match ${definition.elementType}`);
  if(fixture.metadata.referenceMeshes.join(',')!==definition.referenceRefinements.join(','))errors.push('referenceMeshes do not match the registry');
  if(JSON.stringify(fixture.model)!==JSON.stringify(definition))errors.push('model does not match the registry');
  const policy=tolerancesForCase(definition);
  if(requiredReferenceQuantities.some(name=>fixture.tolerances[name]!==policy[name]))errors.push('tolerances do not match the immutable case policy');
  if(errors.length)throw new Error(`${definition.fixture}: stale or copied fixture: ${errors.join('; ')}`);
  return fixture;
}
