# Baseline Evidence

Each run of `npm run evidence:baseline` creates a timestamped run folder
(e.g. `20260802T124000-3e1628912345/`) containing `summary.json` and one
stdout/stderr log pair per command. Interpretation rules:

- **Hardware and toolchain are part of every performance observation.** Timings
  are tied to the platform, CPU, memory, and Node/npm versions recorded in
  `summary.json`; they are never universal thresholds.
- **Timeouts are not passes.** A command that exceeds its budget is recorded as
  `timeout` and makes the run exit nonzero.
- **Missing Playwright/browser infrastructure is an infrastructure error.** It is
  recorded as `infrastructureError`, not as a silent pass.
- **No baseline result implies production safety.** Evidence records what was
  measured on the audited baseline; it does not change the baseline's
  experimental status.
- **Generated run folders are retained as evidence, not routinely edited.**

A run exits nonzero when any required command is not `pass`, but the summary is
always written first so partial progress survives later failures.
