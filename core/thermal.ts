import { ValidationError } from './errors.js';
import { Element } from './types.js';

export type Strain3 = [number, number, number];

export interface ThermalStrainState {
  /** Mid-plane engineering strain [ex, ey, gammaXY]. */
  membrane: Strain3;
  /** Thermal curvature [kx, ky, kxy] in the engine's shell convention. */
  curvature: Strain3;
}

function localExpansionCoefficients(element: Element): Strain3 {
  const material = element.material;
  if (!('type' in material)) {
    if (material.alpha === undefined) {
      throw new ValidationError(`Temperature load requires material.alpha on element ${element.id}`);
    }
    return [material.alpha, material.alpha, 0];
  }
  if (material.alpha1 === undefined || material.alpha2 === undefined) {
    throw new ValidationError(`Temperature load requires material.alpha1 and alpha2 on orthotropic element ${element.id}`);
  }
  const theta = element.materialAngle ?? 0;
  const c = Math.cos(theta), s = Math.sin(theta);
  const a1 = material.alpha1, a2 = material.alpha2;
  return [
    a1 * c * c + a2 * s * s,
    a1 * s * s + a2 * c * c,
    2 * (a1 - a2) * s * c,
  ];
}

/** Converts top/bottom temperature changes into mid-plane strain and curvature. */
export function temperatureToStrain(
  element: Element,
  deltaTTop: number,
  deltaTBottom: number
): ThermalStrainState {
  const alpha = localExpansionCoefficients(element);
  const midTemperature = (deltaTTop + deltaTBottom) / 2;
  const gradient = (deltaTTop - deltaTBottom) / element.thickness;
  return {
    membrane: [
      alpha[0] * midTemperature,
      alpha[1] * midTemperature,
      alpha[2] * midTemperature,
    ],
    curvature: [
      alpha[0] * gradient,
      alpha[1] * gradient,
      alpha[2] * gradient,
    ],
  };
}

export function addThermalState(
  target: Map<number, ThermalStrainState>,
  elementId: number,
  addition: ThermalStrainState,
  scale = 1
): void {
  const current = target.get(elementId);
  if (!current) {
    target.set(elementId, {
      membrane: addition.membrane.map(value => scale * value) as Strain3,
      curvature: addition.curvature.map(value => scale * value) as Strain3,
    });
    return;
  }
  for (let i = 0; i < 3; i++) {
    current.membrane[i] += scale * addition.membrane[i];
    current.curvature[i] += scale * addition.curvature[i];
  }
}
