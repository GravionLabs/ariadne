# Ariadne — Agent Instructions

Saga/flow diagram editor: Angular + Foblex f-flow, a web app, a container and a VS Code extension; diagrams stored as local YAML files. Documentation only (no execution; the viewer offers events, the host sends them: ADR 0034).

- **Package manager: pnpm only.** Never npm/yarn.
- pnpm workspace: the Angular app is `apps/web`, shared libraries go to `packages/*` (see `docs/adr/0006-typescript-monorepo.md`). Run `build`, `test`, `lint` and `format` from the root; packages never import from `apps/`, and `@ariadne/core` has no framework dependency.
- Lint and format: oxlint (type-aware, `.oxlintrc.json`) lints `.ts`/`.js`, ESLint only the Angular `.html` templates, oxfmt formats (`.oxfmtrc.json`); one root config each. Templates live in `.html` files (an inline `template:` outside specs fails `pnpm lint`). A disabled rule or an `oxlint-disable-next-line` names its reason. See CONTRIBUTING.md, "Code style".
- Native features (file open/save) go behind a `FileStorage` interface; the web build must work without a native host.
- Work is tracked as Epic → Feature → PBI → Task (Bug → Task) using GitHub **native sub-issues**, not markdown checklists. Issue templates are inherited from `GravionLabs/.github`.
- Add/update an ADR in `docs/adr/` for architectural changes. The `PR checks` workflow asks for one when a pull request changes a path of `governance.adrPaths` in `.agents/config.json` (the workspace, the container, the file format schema) or closes an issue labelled `needs-decision`; the label `skip-adr` skips it. A new ADR takes the next free number and a `Status:` line.
- **Work goes into `release/next`, never straight into `main`.** Cut the branch `<type>/<nr>-<slug>` from `release/next` and open the PR into `release/next` (squash; the PR title is the commit and a Conventional Commit; `Closes #<nr>` in the body). `main` is released code: every push to it is a release, and it only receives the release PR from `release/next` (merge commit, merged by a person) or a hotfix. See `docs/adr/0027-release-branch.md`.
- Never stack a PR on another feature branch: it is lost when the parent is squash-merged (#332, #336). The `PR base` workflow enforces a base of `main` or `release/*`.

## Verify

Before a commit, run the tests of what you changed (`pnpm --filter <name> test`) and format, lint and type check of the changed files. The checks of the pull request run the full set below; all of them must pass before a merge. Run it here only when the change is about these checks themselves or a person asks for it, once and never two at the same time. When a check of the pull request fails, run that test or step here before you push the fix.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm lint
pnpm format:check
```

`pnpm format` fixes the formatting. One package only: `pnpm --filter <name> test` (e.g. `@ariadne/core`, `@ariadne/web`, `ariadne-vscode`).
