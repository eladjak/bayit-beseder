# Bayit BeSeder contributor workflow

## Before editing

- Record a measurable user outcome, the acceptance check, and who will verify it.
- Identify the base revision, affected files, and the smallest reversible change.
- Define the rollback target and how to confirm recovery without undoing unrelated work.

## Local verification

- Run `bun run lint`, `bun run test`, and `bun run build`.
- For browser flows, use `bun run test:e2e` with the local setup in [README.md](README.md#testing).
- Use the checks in [.github/workflows/checks.yml](.github/workflows/checks.yml).
- For docs-only changes, validate links and diff scope and run the applicable automated checks.
- Record each check and its result. Flag anything blocked and the reason.

## Review and release

- Require green automated checks for the candidate and one review by someone who did not build it.
- For sensitive changes, require that reviewer's explicit approval of the final revision and a restorable backup where data changes.
- For an authorized release, see [Deployment in README.md](README.md#deployment) and [vercel.json](vercel.json).
- The authorized releaser verifies the acceptance journey on phone and desktop in preview or live and records the revision and observations.
- After deployment, verify the live result. If it fails, use the scoped rollback and verify recovery.

## Authority and privacy

- Keep sign-in, contact data, keys, deployment, messages, live databases, and payments within the existing authorization.
- Use approved test environments and synthetic data for verification.
- Keep secrets, personal details, and private infrastructure out of changes and evidence.
- Escalate when the next step requires authority outside the task.
