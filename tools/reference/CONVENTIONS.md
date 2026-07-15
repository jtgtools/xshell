# CalculiX Reference Conventions

All frozen fixtures use SI units and xshell signs.

- CalculiX node and element ids are 1-based; xshell ids are 0-based.
- Global translations and forces retain their Cartesian component signs.
- CalculiX NODE PRINT does not expose shell rotation DOFs. Reference rotations
  are reconstructed from the converged transverse displacement surface using
  rx = +dw/dy and ry = -dw/dx. The online runner reconstructs the same geometric
  normal rotation from xshell translations rather than comparing it with the
  independent Mindlin section-rotation DOFs.
- Positive xshell pressure acts along the element +e3. Each generated deck
  records the CalculiX pressure sign used to create the same global vector.
- CalculiX `RF` is an external-force table, not a pure reaction table: it sums
  reactions and applied concentrated/distributed nodal contributions. The
  adapter independently assembles the S8R/S6 equivalent nodal loads and
  subtracts them at constrained DOFs. Nodal/foundation spring reactions are
  recovered from CalculiX displacements because spring forces are not boundary
  reactions. Aggregate moments are computed about the origin as `sum(r cross F)`;
  where CalculiX cannot print constrained shell moments, the independent global
  static-equilibrium oracle from the prescribed load resultant supplies the
  aggregate rotational contribution.
- Raw EL PRINT integration-point stresses are transformed to the xshell local
  e1,e2,e3 basis. They are not taken from extrapolated FRD output.
- CalculiX 2.23 `*EL PRINT` defaults to its shell-local basis. Without an
  `*ORIENTATION`, local x is the global-x projection onto the shell (global z is
  the fallback when x is within 0.1 degrees of the shell normal), local y is
  `z cross x`, and local z is the shell normal. The adapter reproduces that
  basis before transforming each S8R/S6 tensor into the canonical patch basis.
  In particular, treating the S6 output as global would mix its transverse
  shear into membrane resultants on spatially rotated plates.
- MITC4 regions use CalculiX S8R references. DKT regions use S6 references.
  Midside nodes are shared across element boundaries, including mixed meshes.
- S8R section stresses use two-point Gauss integration at
  z/t = +/-1/(2 sqrt(3)); S6 section stresses use three-point Gauss integration
  at z/t = 0 and +/-sqrt(3/5)/2. Resultants use the matching Gauss weights,
  while face stresses are polynomially extrapolated to z/t = +/-1/2.
- +z is the top face. Resultants use N=integral(sigma dz),
  M=integral(z sigma dz), and Q=integral(tau dz), so positive Mx tensions
  the top face in local x.
- Every strict fixture has five signed node probes, five interior field probes,
  and one aggregate reaction probe. Field probes avoid nodal point loads,
  re-entrant corners, and fold lines. The `mat-pedestal-winkler` case uses a
  mesh-aligned `0.2 m` square pressure footprint on a `0.1 m` thick mat; its
  center field probe is offset from the footprint edge.
- Reference and xshell convergence are checked per scalar at one third of the
  comparison tolerance. Near zero, dimensioned SI floors prevent cancellation
  noise from being treated as a relative error: displacement `1e-8 m`, rotation
  `1e-5 rad`, reaction force `1 N`, reaction moment `1 N m`, membrane resultant
  `5 N/m`, bending resultant `0.5 N m/m`, transverse shear `10 N/m`, and surface
  stress `50 kPa`. Values within a floor are treated as zero, so component signs
  are enforced outside that explicit dimensional zero band.
- Uniform line tractions on quadratic reference edges use the work-equivalent
  corner/midside weights `L/6, 2L/3, L/6`.
- The online campaign forces the sparse direct solver. At the largest settlement
  strip, PCG met its global residual criterion but left support reactions poorly
  equilibrated; iterative-solver accuracy remains covered by its dedicated tests.
- Every case uses the same immutable comparison policy: 2% for displacement and
  rotation, 1% for reaction force and moment, and 5% for resultants, top/bottom
  stress, and top/bottom von Mises. There are no case-specific exceptions or
  deviation waivers.
