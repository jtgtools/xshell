export interface ScalarComparison {
  actual: number;
  reference: number;
  absErr: number;
  relErr: number;
  ratio: number;
  tolerance: number;
  passed: boolean;
}

export interface FlatQuantity {
  key: string;
  value: number;
}

export function compareScalar(actual: number, reference: number, tolerance: number, absoluteFloor = 1e-12): ScalarComparison {
  if (!Number.isFinite(actual) || !Number.isFinite(reference)) {
    return { actual, reference, absErr: Infinity, relErr: Infinity, ratio: NaN, tolerance, passed: false };
  }

  const absErr = Math.abs(actual - reference);
  if (Math.abs(reference) < absoluteFloor / Math.max(tolerance, Number.EPSILON)) {
    return {
      actual,
      reference,
      absErr,
      relErr: absErr <= absoluteFloor ? 0 : Infinity,
      ratio: actual === reference ? 1 : NaN,
      tolerance,
      passed: absErr <= absoluteFloor,
    };
  }

  const relErr = absErr / Math.abs(reference);
  return { actual, reference, absErr, relErr, ratio: actual / reference, tolerance, passed: relErr <= tolerance };
}

export function convergencePassed(change: number, tolerance: number): boolean {
  return change <= tolerance / 3;
}

export function flattenQuantity(prefix: string, value: unknown): FlatQuantity[] {
  if (typeof value === 'number') return [{ key: prefix, value }];
  if (Array.isArray(value)) {
    const names = ['ux', 'uy', 'uz'];
    const rotationNames = ['rx', 'ry', 'rz'];
    const forceNames = ['fx', 'fy', 'fz'];
    const momentNames = ['mx', 'my', 'mz'];
    const selected = prefix.endsWith('.rotation')
      ? rotationNames
      : prefix.endsWith('.reactionForce')
        ? forceNames
        : prefix.endsWith('.reactionMoment')
          ? momentNames
          : names;

    return value.map((entry, index) => ({ key: `${prefix}.${selected[index] ?? index}`, value: Number(entry) }));
  }

  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).map(([key, entry]) => ({ key: `${prefix}.${key}`, value: Number(entry) }));
  }

  return [];
}
