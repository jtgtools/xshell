import { describe, it, expect } from 'vitest';
import { Node, Element, IsotropicMaterial } from '../core/types.js';
import { computeLocalBasis } from '../core/transform.js';
import { resolveElementCoords } from '../core/model.js';
import { computeMITC4PlateStiffness } from '../elements/mitc4/stiffness.js';
import { computeMITC4MembraneStiffness } from '../elements/mitc4/membrane.js';
import { recoverMITC4GaussPointResults } from '../elements/mitc4/stress.js';

describe('Phase 3: MITC4 Element stiffness and rigid body modes', () => {
  it('passes rigid body mode checks for a flat MITC4 element', () => {
    // Unit square in XY plane
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 1, y: 1, z: 0 },
      { id: 3, x: 0, y: 1, z: 0 },
    ];
    const element: Element = {
      id: 0,
      type: 'MITC4',
      nodeIds: [0, 1, 2, 3],
      material: { E: 2e11, nu: 0.3 },
      thickness: 0.01,
    };

    const coords = resolveElementCoords(nodes, element);
    const basis = computeLocalBasis(coords, element);
    const kPlate = computeMITC4PlateStiffness(coords, element, basis);
    const kMembrane = computeMITC4MembraneStiffness(coords, element, basis, 0.02);

    // Sum local stiffness matrices
    const kTotal = new Float64Array(24 * 24);
    for (let i = 0; i < 576; i++) {
      kTotal[i] = kPlate[i] + kMembrane[i];
    }

    // Define 6 rigid body modes
    const rbm = new Array(6).fill(0).map(() => new Float64Array(24));

    for (let i = 0; i < 4; i++) {
      const x = nodes[i].x;
      const y = nodes[i].y;

      // 1. Translation in X
      rbm[0][6 * i + 0] = 1.0;

      // 2. Translation in Y
      rbm[1][6 * i + 1] = 1.0;

      // 3. Translation in Z
      rbm[2][6 * i + 2] = 1.0;

      // 4. Rotation about X (right-hand rule)
      // γ_yz = ∂uz/∂y - rx = 1 - rx = 0 → rx = +1
      rbm[3][6 * i + 2] = y;
      rbm[3][6 * i + 3] = 1.0;

      // 5. Rotation about Y (right-hand rule)
      // γ_xz = ∂uz/∂x + ry = -1 + ry = 0 → ry = +1
      rbm[4][6 * i + 2] = -x;
      rbm[4][6 * i + 4] = 1.0;

      // 6. Rotation about Z (drilling)
      rbm[5][6 * i + 0] = -y;
      rbm[5][6 * i + 1] = x;
      rbm[5][6 * i + 5] = 1.0;
    }

    // Multiply K * rbm, result must be zero vector for physical modes (0 to 4)
    // For mode 5 (drilling rotation), the diagonal penalty will create an unbalanced force
    // of exactly K_drill_ii * 1.0 at each node's rz DOF (indices 5, 11, 17, 23).
    const { E, nu } = element.material as IsotropicMaterial;
    const t = element.thickness;
    const G = E / (2 * (1 + nu));
    const Ae = 1.0; // Area of unit square element
    const kDrillVal = (0.02 * G * t * Ae) / 4; // 0.02 * 7.6923e10 * 0.01 * 1 / 4 = 3.84615e6

    for (let m = 0; m < 6; m++) {
      const f = new Float64Array(24);
      for (let i = 0; i < 24; i++) {
        let sum = 0;
        for (let j = 0; j < 24; j++) {
          sum += kTotal[i * 24 + j] * rbm[m][j];
        }
        f[i] = sum;
      }

      if (m < 5) {
        // Physical rigid body modes 0-4 must be zero
        for (let i = 0; i < 24; i++) {
          expect(f[i]).toBeCloseTo(0.0, 3);
        }
      } else {
        // Z-rotation (drilling) mode
        // The in-plane translation part should be zero (forces at DOFs 0, 1, 6, 7, 12, 13, 18, 19)
        // The forces at rz (DOFs 5, 11, 17, 23) should be exactly kDrillVal
        for (let i = 0; i < 24; i++) {
          const localDof = i % 6;
          if (localDof === 5) {
            expect(f[i]).toBeCloseTo(kDrillVal, 3);
          } else {
            expect(f[i]).toBeCloseTo(0.0, 3);
          }
        }
      }
    }
  });

  it('correctly recovers bending moments and stresses under pure bending', () => {
    const nodes: Node[] = [
      { id: 0, x: 0, y: 0, z: 0 },
      { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 1, y: 1, z: 0 },
      { id: 3, x: 0, y: 1, z: 0 },
    ];
    const element: Element = {
      id: 0,
      type: 'MITC4',
      nodeIds: [0, 1, 2, 3],
      material: { E: 1.2e11, nu: 0.0 }, // Poisson nu = 0 to simplify checking
      thickness: 0.1,
    };

    // Apply pure curvature κ_x = ∂ry/∂x = 0.02 (right-hand rule)
    // Integrating: ry = 0.02 * x
    // Kirchhoff: ry = -∂w/∂x → w = -0.01 * x^2 (concave down: tension on top)
    const displacements = new Float64Array(24);
    for (let i = 0; i < 4; i++) {
      const x = nodes[i].x;
      displacements[6 * i + 2] = -0.01 * x ** 2; // uz
      displacements[6 * i + 4] = 0.02 * x;       // ry
    }

    const coords = resolveElementCoords(nodes, element);
    const basis = computeLocalBasis(coords, element);
    const gpResults = recoverMITC4GaussPointResults(coords, element, basis, displacements);

    // Bending factor = E*t^3 / 12 = 1.2e11 * 0.1^3 / 12 = 1e7
    // Curvature κ_x = 0.02, κ_y = 0, κ_xy = 0
    // Momest: Mx = D_b * κ_x = 1e7 * 0.02 = 2e5
    // Top stress σ_x(top) = +6 * Mx / t^2 = 6 * 2e5 / 0.01 = 1.2e8
    // Bottom stress σ_x(bot) = -1.2e8
    expect(gpResults.length).toBe(4);
    for (const gp of gpResults) {
      expect(gp.Mx).toBeCloseTo(200000.0, 1);
      expect(gp.My).toBeCloseTo(0.0, 1);
      expect(gp.Mxy).toBeCloseTo(0.0, 1);

      expect(gp.sigmaTop.xx).toBeCloseTo(120000000.0, 1);
      expect(gp.sigmaBot.xx).toBeCloseTo(-120000000.0, 1);
    }
  });
});
