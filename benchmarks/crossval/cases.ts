import { QuantityTolerance, ReferenceQuantityName, requiredReferenceQuantities } from '../../tools/reference/common/types.js';

export type CrossvalGeometry = 'square' | 'strip' | 'lPlate' | 'polygon' | 'folded' | 'mat';
export type CrossvalElementType = 'MITC4' | 'DKT' | 'mixed';
export type CrossvalSupport = 'ss' | 'clamped' | 'mixedEdge' | 'pointSupports' | 'springs' | 'winkler';
export type CrossvalLoad = 'pressure' | 'point' | 'line' | 'edgeMoment' | 'body' | 'settlement';
export type CrossvalVariant = 'clampedHalfX' | 'pedestalPatch';

export interface CrossvalCaseDefinition {
  name: string;
  fixture: string;
  geometry: CrossvalGeometry;
  elementType: CrossvalElementType;
  support: CrossvalSupport;
  load: CrossvalLoad;
  thickness: number;
  rotationDeg?: number;
  variant?: CrossvalVariant;
  xshellRefinements: [number, number];
  referenceRefinements: [number, number];
  requiredQuantities: readonly ReferenceQuantityName[];
  tags: string[];
}

function c(
  name: string,
  geometry: CrossvalGeometry,
  elementType: CrossvalElementType,
  support: CrossvalSupport,
  load: CrossvalLoad,
  thickness: number,
  tags: string[],
  rotationDeg?: number,
  variant?: CrossvalVariant,
): CrossvalCaseDefinition {
  let xshellRefinements:[number,number]=elementType==='mixed'||load==='settlement'||thickness<=.001?[96,128]:[48,64];
  const referenceBase:[number,number]=thickness<=.001?[96,128]:[48,64];
  let referenceRefinements:[number,number]=support==='springs'?[96,128]
    : elementType==='DKT'
      ? geometry==='polygon'?[96,128]:geometry==='square'||geometry==='folded'?[64,96]:[48,64]
      : elementType==='mixed'?(geometry==='square'?[96,128]:[48,64]):referenceBase;
  if(new Set([
    'square-clamped-dkt','strip-edge-moment-dkt','strip-settlement','l-plate-mitc4',
    'polygon-point-supports','folded-mitc4','folded-point-mitc4','rotated-strip',
  ]).has(name))referenceRefinements=[96,128];
  if(name==='mat-settlement-mitc4')referenceRefinements=[64,96];
  if(name==='mat-pedestal-winkler'){
    xshellRefinements=[60,80];
    referenceRefinements=[80,100];
  }
  return {
    name, fixture: `benchmarks/reference/${name}.json`, geometry, elementType,
    support, load, thickness,
    ...(rotationDeg !== undefined && { rotationDeg }),
    ...(variant !== undefined && { variant }),
    xshellRefinements,
    referenceRefinements,
    requiredQuantities: requiredReferenceQuantities, tags,
  };
}

export const crossvalCases: CrossvalCaseDefinition[] = [
  c('square-clamped-mitc4-half', 'square', 'MITC4', 'clamped', 'pressure', .01, ['square','MITC4','thin','clamped','pressure','symmetry-half'], undefined, 'clampedHalfX'),
  c('square-clamped-mitc4-thin', 'square', 'MITC4', 'clamped', 'pressure', .01, ['square','MITC4','thin','clamped','pressure','symmetry-full']),
  c('square-ss-mitc4-thick', 'square', 'MITC4', 'ss', 'pressure', .1, ['square','MITC4','thick','ss','pressure']),
  c('square-ss-mitc4-very-thin', 'square', 'MITC4', 'ss', 'pressure', .001, ['square','MITC4','thin','ss','pressure']),
  c('square-ss-dkt', 'square', 'DKT', 'ss', 'pressure', .01, ['square','DKT','thin','ss','pressure']),
  c('square-clamped-dkt', 'square', 'DKT', 'clamped', 'point', .01, ['square','DKT','clamped','point-load']),
  c('strip-ss-mitc4', 'strip', 'MITC4', 'ss', 'pressure', .01, ['strip','MITC4','ss','pressure']),
  c('strip-clamped-mitc4', 'strip', 'MITC4', 'clamped', 'line', .01, ['strip','MITC4','clamped','line-load']),
  c('strip-mixed-edge', 'strip', 'MITC4', 'mixedEdge', 'pressure', .01, ['strip','MITC4','mixed-edge','pressure']),
  c('strip-edge-moment-dkt', 'strip', 'DKT', 'mixedEdge', 'edgeMoment', .01, ['strip','DKT','mixed-edge','edge-moment']),
  c('strip-body-load', 'strip', 'MITC4', 'clamped', 'body', .02, ['strip','MITC4','clamped','body-load']),
  c('strip-settlement', 'strip', 'MITC4', 'clamped', 'settlement', .02, ['strip','MITC4','clamped','settlement']),
  c('l-plate-mitc4', 'lPlate', 'MITC4', 'mixedEdge', 'pressure', .01, ['l-plate','MITC4','mixed-edge','pressure']),
  c('l-plate-dkt', 'lPlate', 'DKT', 'clamped', 'point', .01, ['l-plate','DKT','clamped','point-load']),
  c('polygon-point-supports', 'polygon', 'MITC4', 'pointSupports', 'pressure', .01, ['polygon','MITC4','point-supports','pressure']),
  c('polygon-dkt', 'polygon', 'DKT', 'clamped', 'pressure', .01, ['polygon','DKT','clamped','pressure']),
  c('folded-mitc4', 'folded', 'MITC4', 'clamped', 'pressure', .01, ['folded','MITC4','clamped','pressure','rotated'], 40),
  c('folded-point-mitc4', 'folded', 'MITC4', 'mixedEdge', 'point', .01, ['folded','MITC4','mixed-edge','point-load','rotated'], 30),
  c('rotated-square', 'square', 'MITC4', 'clamped', 'pressure', .01, ['square','MITC4','clamped','pressure','rotated'], 30),
  c('rotated-strip', 'strip', 'DKT', 'mixedEdge', 'line', .01, ['strip','DKT','mixed-edge','line-load','rotated'], 40),
  c('mat-pedestal-winkler', 'mat', 'MITC4', 'winkler', 'pressure', .1, ['mat','MITC4','winkler','pressure','pedestal','thick'], undefined, 'pedestalPatch'),
  c('mat-springs', 'mat', 'MITC4', 'springs', 'pressure', .2, ['mat','MITC4','springs','pressure','thick']),
  c('mat-settlement-mitc4', 'mat', 'MITC4', 'mixedEdge', 'settlement', .15, ['mat','MITC4','mixed-edge','settlement','thick']),
  c('square-mixed', 'square', 'mixed', 'ss', 'pressure', .01, ['square','mixed','ss','pressure','thin']),
];

export function tolerancesForCase(_definition:CrossvalCaseDefinition):QuantityTolerance{
  return {
    displacement:.02,
    rotation:.02,
    reactionForce:.01,
    reactionMoment:.01,
    resultants:.05,
    stressTop:.05,
    stressBot:.05,
    vonMisesTop:.05,
    vonMisesBot:.05,
  };
}

export function assertCrossvalRegistry(definitions:readonly CrossvalCaseDefinition[]):void{
  if(definitions.length!==24)throw new Error(`Strict cross-validation registry must contain exactly 24 cases; found ${definitions.length}`);
  if(new Set(definitions.map(definition=>definition.name)).size!==definitions.length
    ||new Set(definitions.map(definition=>definition.fixture)).size!==definitions.length){
    throw new Error('Strict cross-validation registry case names and fixtures must be unique');
  }
}
