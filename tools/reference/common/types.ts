import type { Vec3 } from '../../../core/transform.js';
export type { Vec3 };

export type ReferenceQuantityName =
  | 'displacement'
  | 'rotation'
  | 'reactionForce'
  | 'reactionMoment'
  | 'resultants'
  | 'stressTop'
  | 'stressBot'
  | 'vonMisesTop'
  | 'vonMisesBot';

export const requiredReferenceQuantities: readonly ReferenceQuantityName[] = [
  'displacement', 'rotation', 'reactionForce', 'reactionMoment',
  'resultants', 'stressTop', 'stressBot', 'vonMisesTop', 'vonMisesBot',
];

export interface ResultantQuantity {
  Nx: number;
  Ny: number;
  Nxy: number;
  Mx: number;
  My: number;
  Mxy: number;
  Qx: number;
  Qy: number;
}

export type ShellResultants = ResultantQuantity;

export interface StressQuantity {
  xx: number;
  yy: number;
  xy: number;
}

export type PlaneStress = StressQuantity;

export interface ReferenceQuantities {
  displacement?: [number, number, number];
  rotation?: [number, number, number];
  reactionForce?: [number, number, number];
  reactionMoment?: [number, number, number];
  resultants?: ResultantQuantity;
  stressTop?: StressQuantity;
  stressBot?: StressQuantity;
  vonMisesTop?: number;
  vonMisesBot?: number;
}

export type ReferenceProbeKind = 'node' | 'element' | 'aggregate';

export interface ReferenceProbe {
  id: string;
  kind: ReferenceProbeKind;
  x?: number;
  y?: number;
  z?: number;
  elementId?: number;
  xi?: number;
  eta?: number;
  quantities: ReferenceQuantities;
}

export type QuantityTolerance = { [K in ReferenceQuantityName]: number };

export interface FixtureModel {
  name: string;
  fixture: string;
  geometry: string;
  elementType: 'MITC4' | 'DKT' | 'mixed';
  support: string;
  load: string;
  thickness: number;
  rotationDeg?: number;
  variant?: 'clampedHalfX' | 'pedestalPatch';
  xshellRefinements: [number, number];
  referenceRefinements: [number, number];
  requiredQuantities: readonly ReferenceQuantityName[];
  tags: string[];
}

export interface ReferenceFixture {
  schemaVersion: 1;
  metadata: {
    caseName: string;
    generator: string;
    generated: string;
    solver: string;
    solverVersion: string;
    provenance: string;
    elementType: string;
    xshellElementType: 'MITC4' | 'DKT' | 'mixed';
    units: 'SI';
    referenceMeshes: [string, string];
    conventions: string;
  };
  model: FixtureModel;
  tolerances: QuantityTolerance;
  probes: ReferenceProbe[];
  referenceConvergence: Record<ReferenceQuantityName, Record<string, number>>;
}
