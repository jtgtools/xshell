import { describe, expect, it } from 'vitest';
import { fitPlaneGradient, transformSymmetric2D, transformVector2D } from '../benchmarks/crossval/recovery.js';

describe('cross-validation canonical recovery', () => {
  it('rotates symmetric tensors with signed shear preserved', () => {
    const rotated = transformSymmetric2D({xx:10,yy:20,xy:3}, 0, 1, -1, 0);
    expect(rotated.xx).toBeCloseTo(20);
    expect(rotated.yy).toBeCloseTo(10);
    expect(rotated.xy).toBeCloseTo(-3);
  });

  it('rotates transverse-shear vectors as ordinary vectors', () => {
    expect(transformVector2D([4,7],0,1,-1,0)).toEqual([7,-4]);
  });

  it('recovers exact moment gradients for equilibrium shear', () => {
    const samples=[];
    for(const x of [-1,0,1])for(const y of [-1,0,1])samples.push({x,y,value:2+3*x-4*y,weight:1});
    expect(fitPlaneGradient(samples)).toEqual({dx:3,dy:-4});
  });
});
