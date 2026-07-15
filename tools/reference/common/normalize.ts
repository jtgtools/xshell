import { PlaneStress, ShellResultants, Vec3 } from './types.js';

type Basis3={e1:Vec3;e2:Vec3;e3:Vec3};
type Stress3={xx:number;yy:number;zz:number;xy:number;xz:number;yz:number};

export function transformStressBetweenBases(stress:Stress3,from:Basis3,to:Basis3):Stress3{
  const axes=[from.e1,from.e2,from.e3],targets=[to.e1,to.e2,to.e3];
  const tensor=[[stress.xx,stress.xy,stress.xz],[stress.xy,stress.yy,stress.yz],[stress.xz,stress.yz,stress.zz]];
  const dot=(a:Vec3,b:Vec3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const component=(a:Vec3,b:Vec3)=>{
    const ca=axes.map(axis=>dot(a,axis)),cb=axes.map(axis=>dot(b,axis));
    return ca.reduce((sum,ai,i)=>sum+ai*cb.reduce((inner,bj,j)=>inner+tensor[i][j]*bj,0),0);
  };
  return {
    xx:component(targets[0],targets[0]),yy:component(targets[1],targets[1]),zz:component(targets[2],targets[2]),
    xy:component(targets[0],targets[1]),xz:component(targets[0],targets[2]),yz:component(targets[1],targets[2]),
  };
}

export function rotationFromSlopes(dwDx: number, dwDy: number): Vec3 {
  return [dwDy, -dwDx, 0];
}

export function selectNearestSurfaceSamples<T extends {x:number;y:number}>(samples:T[],minimum=16):T[]{
  const sorted=[...samples].sort((a,b)=>Math.hypot(a.x,a.y)-Math.hypot(b.x,b.y));
  if(!sorted.length)return [];
  const cutoff=Math.hypot(sorted[Math.min(minimum,sorted.length)-1].x,sorted[Math.min(minimum,sorted.length)-1].y);
  const epsilon=1e-12*Math.max(1,cutoff);
  return sorted.filter(sample=>Math.hypot(sample.x,sample.y)<=cutoff+epsilon);
}

export function quadraticSurfaceSlopes(samples:Array<{x:number;y:number;w:number}>):{dwDx:number;dwDy:number}{
  if(samples.length<6)throw new Error('At least six samples are required for quadratic slope recovery');
  const n=6,a=Array.from({length:n},()=>Array(n).fill(0) as number[]),b=Array(n).fill(0) as number[];
  for(const sample of samples){
    const q=[1,sample.x,sample.y,sample.x*sample.x,sample.x*sample.y,sample.y*sample.y];
    for(let i=0;i<n;i++){b[i]+=q[i]*sample.w;for(let j=0;j<n;j++)a[i][j]+=q[i]*q[j];}
  }
  const m=a.map((row,i)=>[...row,b[i]]);
  for(let k=0;k<n;k++){
    let pivot=k;for(let i=k+1;i<n;i++)if(Math.abs(m[i][k])>Math.abs(m[pivot][k]))pivot=i;
    [m[k],m[pivot]]=[m[pivot],m[k]];
    if(Math.abs(m[k][k])<1e-20)throw new Error('Quadratic slope recovery is singular');
    for(let i=k+1;i<n;i++){const factor=m[i][k]/m[k][k];for(let j=k;j<=n;j++)m[i][j]-=factor*m[k][j];}
  }
  const x=Array(n).fill(0) as number[];
  for(let i=n-1;i>=0;i--){let rhs=m[i][n];for(let j=i+1;j<n;j++)rhs-=m[i][j]*x[j];x[i]=rhs/m[i][i];}
  return {dwDx:x[1],dwDy:x[2]};
}

export function aggregateReactionMoment(
  reactions: Array<{ position: Vec3; force: Vec3 }>,
  origin: Vec3 = [0, 0, 0],
): Vec3 {
  return reactions.reduce<Vec3>((sum, item) => {
    const x = item.position[0] - origin[0];
    const y = item.position[1] - origin[1];
    const z = item.position[2] - origin[2];
    const [fx, fy, fz] = item.force;
    return [
      sum[0] + y * fz - z * fy,
      sum[1] + z * fx - x * fz,
      sum[2] + x * fy - y * fx,
    ];
  }, [0, 0, 0]);
}

export interface ThroughThicknessStress {
  z: number;
  weight: number;
  xx: number; yy: number; xy: number;
  xz: number; yz: number;
}

export interface IntegratedShellResult extends ShellResultants {
  stressTop: PlaneStress;
  stressBot: PlaneStress;
}

export function integrateShellResultants(
  points: ThroughThicknessStress[],
  surfaces?: {bottomZ:number;topZ:number},
): IntegratedShellResult {
  if (points.length < 2) throw new Error('At least two through-thickness stress points are required');
  const sorted = [...points].sort((a, b) => a.z - b.z);
  const interpolate=(key:'xx'|'yy'|'xy',z:number)=>sorted.reduce((sum,point,i)=>{
    let basis=1;
    for(let j=0;j<sorted.length;j++)if(j!==i)basis*=(z-sorted[j].z)/(point.z-sorted[j].z);
    return sum+point[key]*basis;
  },0);
  const bottomZ=surfaces?.bottomZ??sorted[0].z,topZ=surfaces?.topZ??sorted.at(-1)!.z;
  const result: IntegratedShellResult = {
    Nx: 0, Ny: 0, Nxy: 0, Mx: 0, My: 0, Mxy: 0, Qx: 0, Qy: 0,
    stressBot: { xx: interpolate('xx',bottomZ), yy: interpolate('yy',bottomZ), xy: interpolate('xy',bottomZ) },
    stressTop: { xx: interpolate('xx',topZ), yy: interpolate('yy',topZ), xy: interpolate('xy',topZ) },
  };
  for (const point of sorted) {
    result.Nx += point.xx * point.weight;
    result.Ny += point.yy * point.weight;
    result.Nxy += point.xy * point.weight;
    result.Mx += point.xx * point.z * point.weight;
    result.My += point.yy * point.z * point.weight;
    result.Mxy += point.xy * point.z * point.weight;
    result.Qx += point.xz * point.weight;
    result.Qy += point.yz * point.weight;
  }
  return result;
}

export function vonMisesPlaneStress(stress: PlaneStress): number {
  return Math.sqrt(stress.xx * stress.xx - stress.xx * stress.yy + stress.yy * stress.yy + 3 * stress.xy * stress.xy);
}
