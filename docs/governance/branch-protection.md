# Branch Protection

Required repository settings on `main` (activate in GitHub settings when the
repository is public):

- require pull request;
- require one approval generally and independent numerical approval for
  Class A/B changes;
- dismiss stale approvals;
- require `static`, `unit`, `accuracy`, and `package-smoke`;
- require conversation resolution;
- prohibit force pushes and branch deletion;
- administrators do not bypass required checks for release branches.

CODEOWNERS-based review is not activated yet: it requires confirmed GitHub
handles for the repository maintainer, numerical reviewer, solver reviewer,
API reviewer, and quality reviewer. Until those handles are confirmed, the
CODEOWNERS file carries a placeholder and is not enforced.
