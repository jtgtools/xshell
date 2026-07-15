import { describe, expect, it } from 'vitest';
import {
  aggregateReactionMoment, integrateShellResultants, quadraticSurfaceSlopes, rotationFromSlopes,
  selectNearestSurfaceSamples, transformStressBetweenBases, vonMisesPlaneStress,
} from '../tools/reference/common/normalize.js';

describe('CalculiX to xshell normalization', () => {
  it('maps transverse displacement slopes to signed RHR rotations', () => {
    expect(rotationFromSlopes(2, 3)).toEqual([3, -2, 0]);
  });

  it('computes aggregate reaction moment as r cross F', () => {
    expect(aggregateReactionMoment([
      { position: [2, 0, 0], force: [0, 0, 5] },
      { position: [0, 3, 0], force: [0, 0, 7] },
    ])).toEqual([21, -10, 0]);
  });

  it('integrates membrane, bending, and shear resultants with top tension positive', () => {
    const t = 0.2;
    const result = integrateShellResultants([
      { z: -t / 2, weight: t / 2, xx: -100, yy: -40, xy: -20, xz: 5, yz: -7 },
      { z: t / 2, weight: t / 2, xx: 100, yy: 40, xy: 20, xz: 5, yz: -7 },
    ]);
    expect(result.Nx).toBeCloseTo(0);
    expect(result.Mx).toBeCloseTo(2);
    expect(result.My).toBeCloseTo(0.8);
    expect(result.Mxy).toBeCloseTo(0.4);
    expect(result.Qx).toBeCloseTo(1);
    expect(result.Qy).toBeCloseTo(-1.4);
    expect(result.stressTop.xx).toBe(100);
    expect(result.stressBot.xx).toBe(-100);
  });

  it('integrates two-point Gauss stresses and extrapolates them to the shell faces', () => {
    const t=.2,a=1/Math.sqrt(3);
    const result=integrateShellResultants([
      {z:-a*t/2,weight:t/2,xx:-100*a,yy:0,xy:0,xz:5,yz:0},
      {z:a*t/2,weight:t/2,xx:100*a,yy:0,xy:0,xz:5,yz:0},
    ],{bottomZ:-t/2,topZ:t/2});
    expect(result.Mx).toBeCloseTo(100*t*t/6);
    expect(result.stressBot.xx).toBeCloseTo(-100);
    expect(result.stressTop.xx).toBeCloseTo(100);
  });

  it('computes plane-stress von Mises', () => {
    expect(vonMisesPlaneStress({ xx: 100, yy: 0, xy: 0 })).toBeCloseTo(100);
    expect(vonMisesPlaneStress({ xx: 0, yy: 0, xy: 10 })).toBeCloseTo(Math.sqrt(300));
  });

  it('recovers slopes at a fixed point from a quadratic displacement surface', () => {
    const samples=[] as Array<{x:number;y:number;w:number}>;
    for(const x of [-1,0,1])for(const y of [-1,0,1])samples.push({x,y,w:2+3*x-4*y+5*x*x+6*x*y-2*y*y});
    expect(quadraticSurfaceSlopes(samples)).toEqual({dwDx:3,dwDy:-4});
  });

  it('keeps a complete distance shell in the slope-recovery sample', () => {
    const samples=Array.from({length:15},(_,index)=>({x:index/20,y:0}));
    samples.push({x:1,y:0},{x:-1,y:0},{x:0,y:1},{x:0,y:-1});
    samples.push({x:2,y:0});
    expect(selectNearestSurfaceSamples(samples)).toHaveLength(19);
  });

  it('transforms element-local shell stress into a target surface basis', () => {
    const a=Math.PI/6,c=Math.cos(a),s=Math.sin(a);
    const local={e1:[1,0,0] as [number,number,number],e2:[0,c,s] as [number,number,number],e3:[0,-s,c] as [number,number,number]};
    const transformed=transformStressBetweenBases({xx:0,yy:10,zz:0,xy:0,xz:0,yz:4},local,{e1:[1,0,0],e2:[0,1,0],e3:[0,0,1]});
    expect(transformed.yy).toBeCloseTo(10*c*c-8*c*s);
    expect(transformed.zz).toBeCloseTo(10*s*s+8*c*s);
    expect(transformed.yz).toBeCloseTo(10*c*s+4*(c*c-s*s));
  });
});
