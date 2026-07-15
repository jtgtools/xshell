export interface ParsedDisplacement {
  nodeId: number;
  ux: number; uy: number; uz: number;
}

export interface ParsedReaction {
  nodeId: number;
  fx: number; fy: number; fz: number;
}

export interface ParsedStress {
  elementId: number; integrationPoint: number;
  xx: number; yy: number; zz: number; xy: number; xz: number; yz: number;
}

export function parseDat(datText: string): { displacements: ParsedDisplacement[]; reactions: ParsedReaction[]; stresses: ParsedStress[] } {
  const displacements: ParsedDisplacement[] = [];
  const reactions: ParsedReaction[] = [];
  const stresses: ParsedStress[] = [];
  const lines = datText.split('\n');
  let mode: 'none' | 'displacement' | 'reaction' | 'stress' = 'none';

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    const lower = line.toLowerCase();
    if (lower.startsWith('displacements')) { mode = 'displacement'; continue; }
    if (lower.startsWith('forces')) { mode = 'reaction'; continue; }
    if (lower.startsWith('stresses')) { mode = 'stress'; continue; }

    if (line.startsWith('S T E P') || line.startsWith('INCREMENT') || line.startsWith('*')) {
      mode = 'none'; continue;
    }

    if (mode === 'displacement') {
      const parts = line.split(/\s+/);
      if (parts.length >= 4 && /^\d+$/.test(parts[0])) {
        displacements.push({
          nodeId: parseInt(parts[0], 10),
          ux: parseFloat(parts[1]),
          uy: parseFloat(parts[2]),
          uz: parseFloat(parts[3]),
        });
      }
    }

    if (mode === 'reaction') {
      const parts = line.split(/\s+/);
      if (parts.length >= 4 && /^\d+$/.test(parts[0])) {
        reactions.push({
          nodeId: parseInt(parts[0], 10),
          fx: parseFloat(parts[1]),
          fy: parseFloat(parts[2]),
          fz: parseFloat(parts[3]),
        });
      }
    }

    if (mode === 'stress') {
      const parts = line.split(/\s+/);
      if (parts.length >= 8 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
        const values = parts.slice(2, 8).map(Number);
        if (values.every(Number.isFinite)) stresses.push({
          elementId: Number(parts[0]), integrationPoint: Number(parts[1]),
          xx: values[0], yy: values[1], zz: values[2],
          xy: values[3], xz: values[4], yz: values[5],
        });
      }
    }
  }

  return { displacements, reactions, stresses };
}
