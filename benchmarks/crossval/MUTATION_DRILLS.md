# Strict Cross-Validation Mutation Drills

The runner has explicit mutation hooks so these drills never edit production
files or frozen fixtures. Each command must exit nonzero.

PowerShell commands:

```powershell
$env:CROSSVAL_MUTATION='rotation-sign'; npm run crossval
$env:CROSSVAL_MUTATION='pressure-direction'; npm run crossval
$env:CROSSVAL_MUTATION='recovery-scale'; npm run crossval
```

The `rotation-sign` hook reverses recovered `rx/ry/rz`; `pressure-direction`
reverses pressure before assembly; and `recovery-scale` halves resultants and
surface stresses to represent a stiffness/recovery mismatch. On 2026-07-15 the
full 24-case production-path drills produced 137, 851, and 1100 strict failures
respectively. Each drill used the same fixture binding, direct solve, recovery,
and comparison path as the normal campaign.

If a mutation produces zero failures, strengthen the matrix before accepting the
campaign. Tolerances and frozen fixtures must never be changed to accommodate a
mutation.
