# Ariadne — Agent Instructions

Ariadne documents sagas and flows and never runs them: the viewer offers events, the host sends them (`docs/adr/0034-the-viewer-offers-the-events-of-an-instance-s-current-state-the-host-sends-them.md`).

## Repo rules

- Packages never import from `apps/`, and `@ariadne/core` has no framework dependency.
- Native features (file open/save) go behind a `FileStorage` interface; the web build must work without a native host.
- A disabled lint rule or an `oxlint-disable-next-line` names its reason.
- Add or update an ADR in `docs/adr/` for an architectural change.
- **Work goes into `release/next`, never straight into `main`**, as a squash merge. Every push to `main` is a release; only the release PR and hotfixes go there (`docs/adr/0027-release-branch.md`).

## Verify

Before a commit, run the tests of what you changed (`pnpm --filter <name> test`), then format, lint and type check of the changed files. The checks of the pull request run the rest.
