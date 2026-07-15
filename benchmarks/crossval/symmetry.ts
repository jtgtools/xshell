import { Vec3 } from '../../tools/reference/common/types.js';

export interface Tensor2 {
  xx: number;
  yy: number;
  xy: number;
}

export const reflectXPolar = ([x,y,z]: Vec3): Vec3 => [-x,y,z];

export const reflectXAxial = ([x,y,z]: Vec3): Vec3 => [x,-y,-z];

export const reflectXTensor2 = ({xx,yy,xy}: Tensor2): Tensor2 => ({xx,yy,xy:-xy});

export function familyScaledError(a: readonly number[], b: readonly number[]): number {
  const scale = Math.max(...a.map(Math.abs), ...b.map(Math.abs));
  const error = Math.max(...a.map((value, index) => Math.abs(value - b[index])));
  return scale === 0 ? (error === 0 ? 0 : Infinity) : error / scale;
}
