import { generateRectMesh } from '../../core/mesh.js';
import {
  BoundaryCondition, Element, Load, Material, Node, SupportSettlement, Vec3,
} from '../../core/types.js';
import { CrossvalCaseDefinition } from './cases.js';

export interface CrossvalModel {
  nodes: Node[];
  elements: Element[];
  bcs: BoundaryCondition[];
  loads: Load[];
  settlements?: SupportSettlement[];
}

export interface ForceMomentResultant { force: [number,number,number]; moment: [number,number,number] }

export function appliedResultant(model: CrossvalModel): ForceMomentResultant {
  const force: [number,number,number]=[0,0,0], moment: [number,number,number]=[0,0,0];
  const add=(f:Vec3,r:Vec3,m:Vec3=[0,0,0])=>{
    for(let i=0;i<3;i++) force[i]+=f[i];
    moment[0]+=r[1]*f[2]-r[2]*f[1]+m[0];
    moment[1]+=r[2]*f[0]-r[0]*f[2]+m[1];
    moment[2]+=r[0]*f[1]-r[1]*f[0]+m[2];
  };
  for(const load of model.loads){
    if(load.type==='nodal'){
      const n=model.nodes[load.nodeId];
      add(load.force??[0,0,0],[n.x,n.y,n.z],load.moment??[0,0,0]);
    } else if(load.type==='line'){
      for(let segment=0;segment<load.nodeIds.length-1;segment++){
        const a=model.nodes[load.nodeIds[segment]],b=model.nodes[load.nodeIds[segment+1]],length=Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z);
        add(
          load.forcePerLength.map(value=>value*length) as [number,number,number],
          [(a.x+b.x)/2,(a.y+b.y)/2,(a.z+b.z)/2],
          (load.momentPerLength?.map(value=>value*length)??[0,0,0]) as [number,number,number],
        );
      }
    } else if(load.type==='pressure'){
      for(const elementId of load.elementIds){
        const el=model.elements[elementId],p=el.nodeIds.map(id=>model.nodes[id]);
        const ab=[p[1].x-p[0].x,p[1].y-p[0].y,p[1].z-p[0].z],ac=[p[2].x-p[0].x,p[2].y-p[0].y,p[2].z-p[0].z];
        const cross:[number,number,number]=[ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]];
        const first=.5*Math.hypot(...cross); let area=first;
        if(el.nodeIds.length===4){const ad=[p[3].x-p[0].x,p[3].y-p[0].y,p[3].z-p[0].z],c2=[ac[1]*ad[2]-ac[2]*ad[1],ac[2]*ad[0]-ac[0]*ad[2],ac[0]*ad[1]-ac[1]*ad[0]];area+=.5*Math.hypot(...c2);}
        const norm=Math.hypot(...cross),e3=cross.map(v=>v/norm) as [number,number,number];
        const centroid=el.nodeIds.reduce<[number,number,number]>((s,id)=>[s[0]+model.nodes[id].x/el.nodeIds.length,s[1]+model.nodes[id].y/el.nodeIds.length,s[2]+model.nodes[id].z/el.nodeIds.length],[0,0,0]);
        add(e3.map(v=>v*load.value*area) as [number,number,number],centroid);
      }
    } else if(load.type==='bodyAcceleration'){
      const elements=load.elementIds?.map(elementId=>model.elements[elementId])??model.elements;
      for(const el of elements){
        const area=elementAreaForResultant(el,model.nodes),centroid=el.nodeIds.reduce<[number,number,number]>((s,id)=>[s[0]+model.nodes[id].x/el.nodeIds.length,s[1]+model.nodes[id].y/el.nodeIds.length,s[2]+model.nodes[id].z/el.nodeIds.length],[0,0,0]);
        const rho=el.material.rho??0,mass=rho*el.thickness*area;
        add(load.acceleration.map(v=>v*mass) as [number,number,number],centroid);
      }
    } else {
      throw new Error(`Unsupported cross-validation load type ${load.type}`);
    }
  }
  const clean = (value: number): number => {
    const integer = Math.round(value);
    return Math.abs(value - integer) <= 1e-12 * Math.max(1, Math.abs(value)) ? integer : value;
  };
  return {force:force.map(clean) as [number,number,number],moment:moment.map(clean) as [number,number,number]};
}

function elementAreaForResultant(element: Element,nodes:Node[]):number{
  const p=element.nodeIds.map(id=>nodes[id]);
  const tri=(a:Node,b:Node,c:Node)=>.5*Math.hypot((b.y-a.y)*(c.z-a.z)-(b.z-a.z)*(c.y-a.y),(b.z-a.z)*(c.x-a.x)-(b.x-a.x)*(c.z-a.z),(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x));
  return element.nodeIds.length===3?tri(p[0],p[1],p[2]):tri(p[0],p[1],p[2])+tri(p[0],p[2],p[3]);
}

const material: Material = { E: 200e9, nu: 0.3, rho: 7850 };

function compact(nodes: Node[], elements: Element[]): { nodes: Node[]; elements: Element[] } {
  const used = new Set(elements.flatMap(element => element.nodeIds));
  const kept = nodes.filter(node => used.has(node.id));
  const remap = new Map(kept.map((node, index) => [node.id, index]));
  return {
    nodes: kept.map((node, id) => ({ ...node, id })),
    elements: elements.map((element, id) => ({
      ...element, id, nodeIds: element.nodeIds.map(nodeId => remap.get(nodeId)!),
    })),
  };
}

function mixedElements(elements: Element[]): Element[] {
  const result: Element[] = [];
  for (const element of elements) {
    if (element.type !== 'MITC4' || element.id % 4 !== 3) result.push({ ...element, id: result.length });
    else {
      const [a, b, c, d] = element.nodeIds;
      result.push({ ...element, id: result.length, type: 'DKT', nodeIds: [a, b, c] });
      result.push({ ...element, id: result.length, type: 'DKT', nodeIds: [a, c, d] });
    }
  }
  return result;
}

function boundaryNodeIds(elements: Element[]): number[] {
  const edges = new Map<string, { count: number; ids: [number, number] }>();
  for (const element of elements) {
    for (let i = 0; i < element.nodeIds.length; i++) {
      const a = element.nodeIds[i], b = element.nodeIds[(i + 1) % element.nodeIds.length];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const entry = edges.get(key);
      if (entry) entry.count++;
      else edges.set(key, { count: 1, ids: [a, b] });
    }
  }
  return [...new Set([...edges.values()].filter(edge => edge.count === 1).flatMap(edge => edge.ids))];
}

function addPrescribed(bcs: BoundaryCondition[], nodeId: number, dof: 0|1|2|3|4|5, value: number): void {
  const existing = bcs.find(bc => !('type' in bc) && bc.nodeId === nodeId && bc.dof === dof);
  if (existing && !('type' in existing)) existing.value = value;
  else bcs.push({ nodeId, dof, value });
}

function rotate(nodes: Node[], degrees: number): void {
  const angle = degrees * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  for (const node of nodes) {
    const y = node.y, z = node.z;
    node.y = c * y - s * z;
    node.z = s * y + c * z;
  }
}

export function buildCrossvalModel(definition: CrossvalCaseDefinition, refinement: number): CrossvalModel {
  if (definition.variant === 'clampedHalfX' && refinement % 2 !== 0) {
    throw new Error('clampedHalfX requires an even refinement');
  }
  const width = definition.variant === 'clampedHalfX' ? .5 : definition.geometry === 'strip' ? 2 : 1;
  const height = 1;
  const ny = refinement;
  const nx = definition.variant === 'clampedHalfX'
    ? refinement / 2
    : definition.geometry === 'strip' ? 2 * refinement : refinement;
  const baseType = definition.elementType === 'DKT' ? 'DKT' : 'MITC4';
  let mesh = generateRectMesh(width, height, nx, ny, baseType, material, definition.thickness, 0);

  if (definition.geometry === 'lPlate') {
    mesh = compact(mesh.nodes, mesh.elements.filter(element => {
      const pts = element.nodeIds.map(id => mesh.nodes[id]);
      const x = pts.reduce((s, n) => s + n.x, 0) / pts.length;
      const y = pts.reduce((s, n) => s + n.y, 0) / pts.length;
      return !(x > .5 && y > .5);
    }));
  } else if (definition.geometry === 'polygon') {
    mesh = compact(mesh.nodes, mesh.elements.filter(element => {
      const pts = element.nodeIds.map(id => mesh.nodes[id]);
      const x = pts.reduce((s, n) => s + n.x, 0) / pts.length;
      const y = pts.reduce((s, n) => s + n.y, 0) / pts.length;
      return (x >= .25 && x <= .75) || (y >= .25 && y <= .75);
    }));
  } else if (definition.geometry === 'folded') {
    mesh.nodes = mesh.nodes.map(node => node.y <= .5 ? node : ({ ...node, z: node.y - .5, y: .5 }));
  }
  if (definition.elementType === 'mixed') mesh.elements = mixedElements(mesh.elements);
  if (definition.support === 'winkler') {
    mesh.elements = mesh.elements.map(element => ({ ...element, foundation: { kNormal: 2e7 } }));
  }

  const boundary = boundaryNodeIds(mesh.elements);
  const bcs: BoundaryCondition[] = [];
  const first = boundary[0], second = boundary[1] ?? first;
  if (definition.variant === 'clampedHalfX') {
    for (const node of mesh.nodes) {
      if (node.x === 0 || node.y === 0 || node.y === 1) {
        for (let dof = 0; dof < 6; dof++) addPrescribed(bcs, node.id, dof as 0|1|2|3|4|5, 0);
      }
      if (node.x === .5) {
        for (const dof of [0, 4, 5] as const) addPrescribed(bcs, node.id, dof, 0);
      }
    }
  } else if (definition.support === 'clamped') {
    for (const nodeId of boundary) for (let dof = 0; dof < 6; dof++) addPrescribed(bcs, nodeId, dof as 0|1|2|3|4|5, 0);
  } else if (definition.support === 'mixedEdge') {
    const minX = Math.min(...mesh.nodes.map(node => node.x));
    for (const node of mesh.nodes.filter(node => Math.abs(node.x - minX) < 1e-10)) {
      for (let dof = 0; dof < 6; dof++) addPrescribed(bcs, node.id, dof as 0|1|2|3|4|5, 0);
    }
  } else if (definition.support === 'springs') {
    const anchors: [number,number][] = [];
    for (let ix=0;ix<=4;ix++) for (let iy=0;iy<=4;iy++) anchors.push([ix/4,iy/4]);
    for (const [x,y] of anchors) {
      const node = [...mesh.nodes].sort((a,b) => (a.x-x)**2+(a.y-y)**2 - ((b.x-x)**2+(b.y-y)**2))[0];
      bcs.push({ type: 'spring', nodeId: node.id, dof: 2, stiffness: 1e6 });
    }
    addPrescribed(bcs, first, 0, 0); addPrescribed(bcs, first, 1, 0); addPrescribed(bcs, first, 5, 0); addPrescribed(bcs, second, 1, 0);
  } else if (definition.support === 'pointSupports') {
    const anchors: [number,number][] = [[0,.5],[.5,0],[.5,1],[1,.5]];
    for (const [x,y] of anchors) {
      const node = [...mesh.nodes].sort((a,b) => (a.x-x)**2+(a.y-y)**2 - ((b.x-x)**2+(b.y-y)**2))[0];
      addPrescribed(bcs, node.id, 2, 0);
    }
    addPrescribed(bcs, first, 0, 0); addPrescribed(bcs, first, 1, 0); addPrescribed(bcs, first, 5, 0); addPrescribed(bcs, second, 1, 0);
  } else if (definition.support === 'winkler') {
    addPrescribed(bcs, first, 0, 0); addPrescribed(bcs, first, 1, 0); addPrescribed(bcs, first, 5, 0); addPrescribed(bcs, second, 1, 0);
  } else {
    for (const nodeId of boundary) addPrescribed(bcs, nodeId, 2, 0);
    addPrescribed(bcs, first, 0, 0); addPrescribed(bcs, first, 1, 0); addPrescribed(bcs, first, 5, 0); addPrescribed(bcs, second, 1, 0);
  }

  const loads: Load[] = [];
  const settlements: SupportSettlement[] = [];
  if (definition.load === 'pressure') {
    if (definition.variant === 'pedestalPatch') {
      const inFootprint = (element: Element) => element.nodeIds.every(id => {
        const { x, y } = mesh.nodes[id];
        return x >= .4 - 1e-12 && x <= .6 + 1e-12 &&
          y >= .4 - 1e-12 && y <= .6 + 1e-12;
      });
      loads.push({
        type: 'pressure',
        elementIds: mesh.elements.filter(inFootprint).map(element=>element.id),
        value: -25_000,
      });
    } else {
      loads.push({ type: 'pressure', elementIds: mesh.elements.map(element=>element.id), value: -1000 });
    }
  } else if (definition.load === 'body') {
    loads.push({ type: 'bodyAcceleration', acceleration: [0, 0, -9.81] });
  } else if (definition.load === 'point') {
    const center = [...mesh.nodes].sort((a, b) => (a.x-.5)**2+(a.y-.5)**2 - ((b.x-.5)**2+(b.y-.5)**2))[0];
    loads.push({ type: 'nodal', nodeId: center.id, force: [0, 0, -1000] });
  } else if (definition.load === 'line') {
    const maxX = Math.max(...mesh.nodes.map(node => node.x));
    const edge = mesh.nodes.filter(node => Math.abs(node.x - maxX) < 1e-10).sort((a,b) => a.y-b.y);
    const angle=(definition.rotationDeg??0)*Math.PI/180;
    const force:[number,number,number]=[0,1000*Math.sin(angle),-1000*Math.cos(angle)];
    loads.push({ type: 'line', nodeIds: edge.map(node=>node.id), forcePerLength: force });
  } else if (definition.load === 'edgeMoment') {
    const maxX = Math.max(...mesh.nodes.map(node => node.x));
    const edge = mesh.nodes.filter(node => Math.abs(node.x - maxX) < 1e-10);
    for (const node of edge) loads.push({ type: 'nodal', nodeId: node.id, moment: [0, 100 / edge.length, 0] });
  } else {
    const maxX = Math.max(...mesh.nodes.map(node => node.x));
    for (const node of mesh.nodes.filter(node => Math.abs(node.x - maxX) < 1e-10)) {
      addPrescribed(bcs, node.id, 2, 0);
      settlements.push({nodeId:node.id,dof:2,value:-1e-3});
    }
  }
  if (definition.rotationDeg) rotate(mesh.nodes, definition.rotationDeg);
  return {
    nodes: mesh.nodes, elements: mesh.elements, bcs, loads,
    ...(settlements.length&&{settlements}),
  };
}
