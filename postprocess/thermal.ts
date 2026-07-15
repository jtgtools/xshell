import { InternalError } from '../core/errors.js';
import { Element, ElementResult } from '../core/types.js';
import { ThermalStrainState } from '../core/thermal.js';
import { contractD3, getBendingD, getMembraneD } from '../core/constitutive.js';

/**
 * Converts displacement-derived resultants to mechanical resultants by
 * subtracting each element's initial thermal membrane strain and curvature.
 */
export function applyThermalResultCorrections(
  elements: Element[],
  elementResults: ElementResult[],
  thermalStrains: ReadonlyMap<number, ThermalStrainState>
): void {
  if (thermalStrains.size === 0) return;
  const elementById = new Map(elements.map(element => [element.id, element]));
  for (const result of elementResults) {
    const thermal = thermalStrains.get(result.elementId);
    if (!thermal) continue;
    const element = elementById.get(result.elementId);
    if (!element) throw new InternalError(`Thermal recovery references unknown element ${result.elementId}`);
    const thickness = element.thickness;
    const [nx0, ny0, nxy0] = contractD3(
      getMembraneD(element),
      thermal.membrane[0], thermal.membrane[1], thermal.membrane[2]
    );
    const thermalN = [nx0 * thickness, ny0 * thickness, nxy0 * thickness];
    const thermalM = contractD3(
      getBendingD(element),
      thermal.curvature[0], thermal.curvature[1], thermal.curvature[2]
    );

    for (const point of result.gaussPoints) {
      point.Nx -= thermalN[0];
      point.Ny -= thermalN[1];
      point.Nxy -= thermalN[2];
      point.Mx -= thermalM[0];
      point.My -= thermalM[1];
      point.Mxy -= thermalM[2];
      point.sigmaTop = {
        xx: 6 * point.Mx / thickness ** 2 + point.Nx / thickness,
        yy: 6 * point.My / thickness ** 2 + point.Ny / thickness,
        xy: 6 * point.Mxy / thickness ** 2 + point.Nxy / thickness,
      };
      point.sigmaBot = {
        xx: -6 * point.Mx / thickness ** 2 + point.Nx / thickness,
        yy: -6 * point.My / thickness ** 2 + point.Ny / thickness,
        xy: -6 * point.Mxy / thickness ** 2 + point.Nxy / thickness,
      };
    }
  }
}
