import { describe, expect, it } from 'vitest';
import { parseDat } from '../tools/reference/common/datParser.js';

describe('CalculiX .dat parser', () => {
  it('keeps displacement mode across the blank line after the header', () => {
    const parsed = parseDat(`
 displacements (vx,vy,vz) for set NALL and time  0.1000000E+01

         1  1.000000E-01  2.000000E-01  3.000000E-01
         2  4.000000E-01  5.000000E-01  6.000000E-01

 forces (fx,fy,fz) for set NALL and time  0.1000000E+01

         1  -1.000000E+00  0.000000E+00  1.000000E+00
`);

    expect(parsed.displacements).toEqual([
      { nodeId: 1, ux: 0.1, uy: 0.2, uz: 0.3 },
      { nodeId: 2, ux: 0.4, uy: 0.5, uz: 0.6 },
    ]);
    expect(parsed.reactions).toEqual([
      { nodeId: 1, fx: -1, fy: 0, fz: 1 },
    ]);
  });

  it('parses signed shell integration-point stresses', () => {
    const parsed = parseDat(`
 stresses (elem, integ.pnt.,sxx,syy,szz,sxy,sxz,syz) for set EPROBE and time 1.0

  7  1  -1.0E+06  2.0E+06  0.0  -3.0E+05  4.0E+04  -5.0E+04
  7  2   1.0E+06 -2.0E+06  0.0   3.0E+05  4.0E+04  -5.0E+04
`);
    expect(parsed.stresses).toEqual([
      { elementId: 7, integrationPoint: 1, xx: -1e6, yy: 2e6, zz: 0, xy: -3e5, xz: 4e4, yz: -5e4 },
      { elementId: 7, integrationPoint: 2, xx: 1e6, yy: -2e6, zz: 0, xy: 3e5, xz: 4e4, yz: -5e4 },
    ]);
  });
});
