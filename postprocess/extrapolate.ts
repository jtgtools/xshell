import { Node, Element, GaussPointResult, StressTensor2D, StressTensor3D, NodeResult } from '../core/types.js';
import { computeLocalBasis, transformStressLocalToGlobal3D } from '../core/transform.js';
import { prepareModel } from '../core/model.js';
import { computeNodeResults } from './principal.js';

interface TensorAccumulator {
  xx: number; yy: number; zz: number;
  xy: number; yz: number; xz: number;
  count: number;
}

function newAccumulator(): TensorAccumulator {
  return { xx: 0, yy: 0, zz: 0, xy: 0, yz: 0, xz: 0, count: 0 };
}

function accumulate(acc: TensorAccumulator, t: StressTensor3D): void {
  acc.xx += t.xx; acc.yy += t.yy; acc.zz += t.zz;
  acc.xy += t.xy; acc.yz += t.yz; acc.xz += t.xz;
  acc.count++;
}

function average(acc: TensorAccumulator): StressTensor3D {
  const n = acc.count > 0 ? acc.count : 1;
  return {
    xx: acc.xx / n, yy: acc.yy / n, zz: acc.zz / n,
    xy: acc.xy / n, yz: acc.yz / n, xz: acc.xz / n,
  };
}

/**
 * Nodal stress recovery, v1 scheme: element-centroid averaging in the GLOBAL
 * frame, using the full 3×3 symmetric tensor (§5.3). Each node receives the
 * mean of the global-frame element-average stresses of all elements sharing it.
 */
export function extrapolateToNodes(
  nodes: Node[],
  elements: Element[],
  elementGaussResults: Map<number, GaussPointResult[]>
): NodeResult[] {
  const nodeSigmaTop: Map<number, TensorAccumulator> = new Map();
  const nodeSigmaBot: Map<number, TensorAccumulator> = new Map();
  const model = prepareModel(nodes, elements);

  for (const node of nodes) {
    nodeSigmaTop.set(node.id, newAccumulator());
    nodeSigmaBot.set(node.id, newAccumulator());
  }

  for (const el of elements) {
    const gps = elementGaussResults.get(el.id);
    if (!gps || gps.length === 0) continue;

    const basis = computeLocalBasis(model.getElementCoords(el), el);

    // Average the Gauss point results in LOCAL frame (per element)
    const avgLocalTop: StressTensor2D = { xx: 0, yy: 0, xy: 0 };
    const avgLocalBot: StressTensor2D = { xx: 0, yy: 0, xy: 0 };

    for (const gp of gps) {
      avgLocalTop.xx += gp.sigmaTop.xx;
      avgLocalTop.yy += gp.sigmaTop.yy;
      avgLocalTop.xy += gp.sigmaTop.xy;
      avgLocalBot.xx += gp.sigmaBot.xx;
      avgLocalBot.yy += gp.sigmaBot.yy;
      avgLocalBot.xy += gp.sigmaBot.xy;
    }

    const nGp = gps.length;
    avgLocalTop.xx /= nGp;
    avgLocalTop.yy /= nGp;
    avgLocalTop.xy /= nGp;
    avgLocalBot.xx /= nGp;
    avgLocalBot.yy /= nGp;
    avgLocalBot.xy /= nGp;

    // Transform to the full global-frame tensor and accumulate at each node
    const globalTop = transformStressLocalToGlobal3D(avgLocalTop, basis);
    const globalBot = transformStressLocalToGlobal3D(avgLocalBot, basis);

    for (const nid of el.nodeIds) {
      accumulate(nodeSigmaTop.get(nid)!, globalTop);
      accumulate(nodeSigmaBot.get(nid)!, globalBot);
    }
  }

  const nodeResults: NodeResult[] = [];
  for (const node of nodes) {
    const sigmaTop = average(nodeSigmaTop.get(node.id)!);
    const sigmaBot = average(nodeSigmaBot.get(node.id)!);

    nodeResults.push({
      nodeId: node.id,
      sigmaTop, sigmaBot,
      ...computeNodeResults(sigmaTop, sigmaBot),
    });
  }

  return nodeResults;
}
