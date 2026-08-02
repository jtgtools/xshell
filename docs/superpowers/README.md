# XShell Hardening Program Documentation

This directory contains the approved design, normative specifications, implementation plans, and machine-readable traceability for remediating and professionalizing `@jtgtools/xshell` from audited baseline commit `b331208`.

## Approved specification set

1. [`specs/2026-08-02-xshell-staged-hardening-design.md`](specs/2026-08-02-xshell-staged-hardening-design.md) — master architecture, decisions, scope, and staged roadmap.
2. [`specs/2026-08-02-xshell-system-requirements.md`](specs/2026-08-02-xshell-system-requirements.md) — 121 numbered requirements covering safety, API, numerical behavior, solvers, contact, results, verification, performance, release, and documentation.
3. [`specs/2026-08-02-xshell-numerical-contracts.md`](specs/2026-08-02-xshell-numerical-contracts.md) — mathematical contracts, tolerances, objective drilling formulation, DKT availability, solver/contact/equilibrium rules.
4. [`specs/2026-08-02-xshell-api-validation-contract.md`](specs/2026-08-02-xshell-api-validation-contract.md) — field-by-field runtime schema and error behavior.
5. [`specs/2026-08-02-xshell-verification-master-plan.md`](specs/2026-08-02-xshell-verification-master-plan.md) — test hierarchy, mandatory defect regressions, cross-validation and CalculiX protocols, CI, evidence, and gates.
6. [`specs/2026-08-02-xshell-release-governance.md`](specs/2026-08-02-xshell-release-governance.md) — source control, review, versioning, artifacts, claims, deviations, and release authority.

All six specifications were approved on 2026-08-02.

## Implementation plans

1. [`plans/2026-08-02-xshell-stage-0-baseline-plan.md`](plans/2026-08-02-xshell-stage-0-baseline-plan.md) — reproducible baseline, line endings, pinned toolchain, traceability, evidence capture, CI, and Stage 0 closure.
2. [`plans/2026-08-02-xshell-stage-1-production-safety-plan.md`](plans/2026-08-02-xshell-stage-1-production-safety-plan.md) — exhaustive validation, typed errors, finite integrity, MITC4 drilling objectivity, contact fixed-point correctness, and safety prerelease gate.
3. [`plans/2026-08-02-xshell-stage-2-professional-v1-plan.md`](plans/2026-08-02-xshell-stage-2-professional-v1-plan.md) — schema v2, support forces, equilibrium, exact IDs, IC(0)-PCG, resource controls, isolated cross-validation, professional documentation, and v1.0 gate.
4. [`plans/2026-08-02-xshell-stage-3-certification-evidence-plan.md`](plans/2026-08-02-xshell-stage-3-certification-evidence-plan.md) — pinned CalculiX regeneration, second-source evidence, mutation testing, extended contact/equilibrium/performance campaigns, reproducibility, independent review, and assurance bundle.

Planning quality and coverage evidence: [`plans/2026-08-02-xshell-plan-quality-report.md`](plans/2026-08-02-xshell-plan-quality-report.md).

Implementation order is strictly Stage 0 → Stage 1 → Stage 2 → Stage 3. A later plan may not be executed while an earlier stage has an unpassed blocking gate.

## Machine-readable traceability

- [`traceability/audit-findings-map.csv`](traceability/audit-findings-map.csv)
- [`traceability/requirements.csv`](traceability/requirements.csv)
- [`traceability/verification-matrix.csv`](traceability/verification-matrix.csv)
- [`traceability/risks.csv`](traceability/risks.csv)
- [`traceability/release-gates.csv`](traceability/release-gates.csv)
- [`plans/requirements-to-plan.csv`](plans/requirements-to-plan.csv) — maps all 121 normative requirements to implementation tasks.
- [`plans/verification-to-plan.csv`](plans/verification-to-plan.csv) — maps all 64 verification items to the tasks that create and execute them.
- [`plans/release-gates-to-plan.csv`](plans/release-gates-to-plan.csv) — maps all 40 blocking gates to prerequisite work and stage closure tasks.
- [`plans/audit-findings-to-plan.csv`](plans/audit-findings-to-plan.csv) — maps all 21 audit findings directly to their implementation tasks.
- [`plans/risks-to-plan.csv`](plans/risks-to-plan.csv) — maps all 30 registered risks to controlling requirements and implementation tasks.

## Execution rule

Each plan requires either `superpowers:subagent-driven-development` or `superpowers:executing-plans`. Implement one task at a time, preserve the specified red/green evidence, run the exact verification commands, stop at stated failure conditions, and commit only the files assigned to that task.
