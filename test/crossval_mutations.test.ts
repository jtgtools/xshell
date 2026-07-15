import { describe, expect, it } from 'vitest';
import { crossvalCases } from '../benchmarks/crossval/cases.js';
import { buildCrossvalModel } from '../benchmarks/crossval/modelBuilders.js';
import { applyMutationToModel, applyMutationToQuantities } from '../benchmarks/crossval/mutations.js';

describe('cross-validation mutation drills', () => {
  it('reverses pressure without mutating the source model', () => {
    const definition=crossvalCases.find(item=>item.load==='pressure')!;
    const source=buildCrossvalModel(definition,2);
    const mutated=applyMutationToModel(source,'pressure-direction');
    const originalPressure=source.loads.find(load=>load.type==='pressure')!;
    const reversedPressure=mutated.loads.find(load=>load.type==='pressure')!;
    expect(reversedPressure.value).toBe(-originalPressure.value);
    expect(source.loads.find(load=>load.type==='pressure')!.value).toBe(originalPressure.value);
  });

  it('reverses signed rotations and creates a recovery mismatch', () => {
    const quantities={
      rotation:[1,-2,3] as [number,number,number],
      resultants:{Nx:2,Ny:4,Nxy:6,Mx:8,My:10,Mxy:12,Qx:14,Qy:16},
      stressTop:{xx:20,yy:22,xy:24},stressBot:{xx:-20,yy:-22,xy:-24},
      vonMisesTop:26,vonMisesBot:28,
    };
    expect(applyMutationToQuantities(quantities,'rotation-sign').rotation).toEqual([-1,2,-3]);
    const recovery=applyMutationToQuantities(quantities,'recovery-scale');
    expect(recovery.resultants!.Mx).toBe(4);
    expect(recovery.stressTop!.xx).toBe(10);
    expect(recovery.vonMisesBot).toBe(14);
  });
});
