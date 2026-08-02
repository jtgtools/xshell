# Stage 0 Closure Record

- Source commit (audited baseline): `b3312083b43f689fa85773b60a0e7c9cbf98145a`
- Immutable tag: `xshell-audited-baseline-2026-08-02`
- Closure commit: `13aaab9` (to be finalized at merge)
- Approved on: `2026-08-02`

## Gate Evidence

| Gate | Name | Evidence path |
|------|------|---------------|
| G0-01 | Baseline tag resolves to approved commit | `docs/baseline/AUDITED_BASELINE.md`, `docs/baseline/source-manifest.json` |
| G0-02 | Line-ending checker passes | `scripts/check-line-endings.mjs` + `test/line_endings.test.ts` |
| G0-03 | Toolchain checker passes | `scripts/check-toolchain.mjs`, `.nvmrc`, `docs/baseline/toolchain.json` |
| G0-04 | Evidence manifest checker passes | `benchmarks/baseline/fixture-manifest.json` |
| G0-05 | Traceability checker passes | `scripts/check-traceability.mjs` + `docs/superpowers/traceability/*.csv` |
| G0-06 | Required CI workflow/job names exist | `.github/workflows/ci.yml`, `.github/workflows/evidence.yml`, `docs/governance/branch-protection.md` |
| G0-07 | Baseline summary exists and classifies every command | `docs/baseline/results/20260802T075601-c2f32752873b/summary.json` |

`npm run gate:stage0` reports ALL PASS (7/7).

## Baseline Commands and Statuses

From `docs/baseline/results/20260802T075601-c2f32752873b/summary.json`
(win32 x64, Node v24.15.0, npm 11.12.1, 12 CPUs, 15.7 GB):

- typecheck: pass
- build: pass
- tests: pass (292 tests)
- benchmark-accuracy: pass (29/29)
- benchmark-assert: pass
- crossval: pass
- package-smoke: pass
- browser-smoke: pass

## Known Baseline Defects Carried Into Stage 1

The following stop-ship defects from the audit remain open and are owned by
Stage 1 (see `docs/superpowers/traceability/audit-findings-map.csv`):

- P0-01 non-finite input can produce successful non-finite results
- P0-02 invalid DOFs alias adjacent node DOFs
- P0-03 drilling stabilization uses objective penalty, not compatible spin
- P0-04 contact loop returns normal results when convergence is not reached
- P0-05 native TypeErrors escape validation

Stage 0 does not fix any of these; it records them and pins the audited
baseline they exist in.

## Production Change Statement

No production numerical behavior changed during Stage 0. The diff
`b331208..HEAD` touches only repository controls, manifests, evidence,
documentation, tests, and CI. Line-ending normalization was proven
byte-equivalent at the Git-object level (`git add --renormalize` produced an
empty content diff; `git diff --ignore-space-at-eol` is empty).

## Deferred Items

- CODEOWNERS activation: `.github/CODEOWNERS` carries a placeholder pending
  confirmed GitHub handles (maintainer, numerical, solver, API, quality
  reviewers). Branch protection is documented but not enforced until handles
  are confirmed.

## Approver and Reviewer Fields

- Approver: Not yet signed
- Reviewer: Not yet signed
