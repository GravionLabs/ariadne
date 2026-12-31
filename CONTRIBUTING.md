# Contributing to Ariadne

Ariadne is a saga diagram editor (Angular + Foblex f-flow), a VS Code extension and a command line,
all working on `*.saga.yaml` files. It documents sagas; it never runs them. [`AGENTS.md`](AGENTS.md)
is the short version of the rules below, for coding agents;
what only some tasks need is in `docs/agents-md-refs/`, and `scripts/agents-md.spec.mjs` keeps each of
these files within 8,000 characters.

## Setup

You need Node.js (the major version in [`.nvmrc`](.nvmrc)) and pnpm, which corepack provides at the
version pinned in `package.json` (`packageManager`). Node.js 26 no longer bundles corepack: install it once with
`npm install -g corepack`. The project itself uses pnpm only; npm is just the way to get corepack.

```sh
npm install -g corepack   # Node.js 26 and later only: it does not ship corepack
corepack enable
pnpm install
```

Or open the repository in the [dev container](.devcontainer/README.md) (VS Code or GitHub
Codespaces), which has all of this, the .NET SDK and xvfb, like CI.

**pnpm only. Never npm or yarn.** There is one lockfile (`pnpm-lock.yaml`), and the install scripts
of dependencies are allowed one by one in `allowBuilds` in `pnpm-workspace.yaml`; another package
manager would ignore both.

## The workspace

```
apps/       web (the Angular editor), server, cli, vscode, viewer-demo
packages/   core, export, masstransit, editor-protocol, viewer
```

The [README](README.md#project-layout) describes each of them. The rules that keep it healthy
([ADR 0006](docs/adr/0006-typescript-monorepo.md)):

- packages never import from `apps/`;
- `@ariadne/core` has no framework dependency;
- native features (opening and saving files) go behind the `FileStorage` interface, so the web
  build works without VS Code.

## Scripts

Run these from the root; they run across the workspace.

| Command          | What it does                                                      |
| ---------------- | ----------------------------------------------------------------- |
| `pnpm build`     | builds every package and app                                      |
| `pnpm test`      | unit tests of every package and app                               |
| `pnpm lint`      | oxlint, ESLint (templates), the lint probe, then `pnpm typecheck` |
| `pnpm typecheck` | TypeScript in every package, specs included                       |
| `pnpm format`    | oxfmt, fixing files (`format:check` checks)                       |
| `pnpm start`     | the web app on http://localhost:4200                              |

One package: `pnpm --filter <name> <script>`, e.g. `pnpm --filter @ariadne/core test`.

## Running each app

- **Web:** `pnpm start`, then open `docs/examples/order.saga.yaml` with **Open…**.
- **Server and container:** `pnpm --filter @ariadne/web build` and `pnpm --filter @ariadne/server build`,
  then `ARIADNE_ROOT=$PWD/apps/web/dist/ariadne/browser node apps/server/dist/server.mjs` from the
  root (port 8080; `ARIADNE_ROOT` is the folder of the built app).
  `docker compose up` runs the published image; see [docs/self-hosting.md](docs/self-hosting.md)
  and [ADR 0014](docs/adr/0014-server-and-container.md).
- **CLI:** `pnpm --filter @gravionlabs/ariadne build`, then `node apps/cli/dist/ariadne.mjs --help`.
- **VS Code extension:** see [`apps/vscode/DEVELOPING.md`](apps/vscode/DEVELOPING.md).
- **The viewer and its demos:** see [`packages/viewer/README.md`](packages/viewer/README.md).

## Tests

Every change comes with tests, and the tests of what you changed are green before every commit. CI runs
the whole suite on the pull request.

- **Unit tests:** Vitest in the packages, the server, the CLI and the extension; the Angular apps
  (`apps/web`, `apps/viewer-demo`) run `ng test`. `pnpm test` runs them all.
- **Web smoke test:** `pnpm --filter @ariadne/web smoke` builds the web app, serves it and takes it through
  its main path in Chromium (`apps/web/capture/app.smoke.ts`; once before: `capture:install`). CI runs it on
  every pull request and keeps the Playwright trace of a failure as the artifact `smoke-trace`.
- **VS Code integration tests:** `pnpm --filter ariadne-vscode test:integration` opens a real VS
  Code; on Linux without a display use `test:integration:ci` (xvfb). Tests wait for conditions,
  never for time; see "Flaky tests" in `apps/vscode/DEVELOPING.md`.
- **Viewer package test:** `pnpm --filter @gravionlabs/ariadne-viewer test:package` packs the viewer and uses it
  from a clean project.
- **C# compiles:** `pnpm --filter @gravionlabs/ariadne build && scripts/compile-generated.sh` compiles the
  generated C# and the hand-written sample sagas (`samples/sagas`, `samples/library`) against
  MassTransit. It needs the .NET 10 SDK (the `generated-csharp` job in
  [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs it; you only need it when you change
  the generator or a sample).

## The images of the user guide

The screenshots and GIFs in `docs/images/guide` are made by a script, so that they stay current when the
interface changes. After a change that shows (a button, a panel, a colour), re-capture them and commit the ones
that changed:

```sh
pnpm --filter @ariadne/web capture:install   # once: Chromium (needs sudo for its system libraries)
sudo apt-get install -y ffmpeg fonts-dejavu  # once, for GIFs and the one font every picture uses
pnpm --filter @ariadne/web capture           # builds the app, serves it, writes docs/images/guide
```

The captures are in `apps/web/capture` (`*.capture.ts`, one test for each image, named after it), with their
helpers in `helpers.ts`. A capture that cannot find something the interface no longer has fails: that is the
signal that the guide needs a look. They are not part of `pnpm test`.

## Work tracking

Work is tracked in GitHub issues as **Epic → Feature → PBI → Task** (a **Bug** has Tasks), linked as
native **sub-issues**, not markdown checklists. Closing a child updates its parent. The templates
come from `GravionLabs/.github`. Start from an issue; if there is none, open one.

The title of an issue starts with its level: `[Epic]`, `[Feature]`, `[PBI]`, `[Task]` or `[Bug]`, then the
summary (`[PBI] feat: short summary`). The shared `issues.yml` workflow of `GravionLabs/ci` sets the prefix from the level label when an issue is opened or edited.
Every issue and pull request is also an item of the project board; set its **Level** there too.

## Branches and commits

- Branches: `feature/<issue>-<slug>` (and `fix/<slug>` for fixes).
- [Conventional Commits](https://www.conventionalcommits.org/) (`feat`, `fix`, `docs`, `test`,
  `refactor`, `chore`, `ci`, `perf`) that reference the issue: `feat: short summary (#123)`.
- One logical change per commit, with green tests.
- Pull requests are squash-merged and the PR title is kept. It becomes the release note and decides
  the version: `fix:` is a patch release, `feat:` a minor one, `feat!:` (or any type with `!`) a
  major one ([ADR 0015](docs/adr/0015-versioning-and-releases.md)). Put `Closes #<issue>` in the PR
  body.
- Work goes into `release/next`: cut your branch from it and open the pull request into it. `main`
  is released code (every push to it is a release) and only receives the release pull request from
  `release/next`, merged with a merge commit by a maintainer, or a hotfix
  ([ADR 0027](docs/adr/0027-release-branch.md)). The issue closes when its pull request is merged
  into `release/next`.
- After a hotfix, and after any other merge into `main` such as a Renovate pull request, merge
  `main` back into `release/next` with a merge commit. The job `main-ahead` of the `Release branch`
  workflow checks it (`scripts/main-ahead.mjs`): it lists the commits `release/next` lacks in one
  comment on the release pull request, and fails no check.
- Do not stack PRs on other feature branches. A PR merged into a branch that is then squash-merged
  is lost (this happened to #332 and #336). Wait for the parent to merge, then open the next PR from
  `release/next`. The `PR base` check fails otherwise.

## ADRs

An architectural change gets an ADR in `docs/adr/NNNN-title.md`, in the format of the existing ones
(status, date, issues, context, decision, consequences). Examples of what counts: a new package, a
new dependency that shapes the code, a change to the file format or to a protocol. `NNNN` is the next free number;
`scripts/adr-numbers.spec.mjs` fails when two records share one.

The `PR checks` workflow enforces part of this: a pull request that changes one of the paths listed
under `governance.adrPaths` in `.agents/config.json`, or that closes an issue labelled
`needs-decision`, must add or change an ADR. The label `skip-adr` on the pull request skips the check
when no decision is involved. The same workflow checks that the title is a Conventional Commit and
that the body closes an issue that is ready (`Closes #<issue>`, not labelled `needs-decision` or
`needs-refinement`, not blocked by an open issue).

## Publishing the extension

A release on `main` publishes the `.vsix` to the Visual Studio Marketplace and to Open VSX (job `vsix-publish` in
`ci.yml`, [ADR 0032](docs/adr/0032-marketplace-publishing.md),
[ADR 0036](docs/adr/0036-marketplace-trusted-publishing.md)). One-time setup, by a maintainer:

1. Register the publisher `gravionlabs` on the [Marketplace](https://marketplace.visualstudio.com/manage) and the
   namespace `gravionlabs` on [Open VSX](https://open-vsx.org) (`ovsx create-namespace gravionlabs -p <token>`).
2. Marketplace: on the page of the publisher, under **Trusted Publishing**, create a policy with the repository owner
   `GravionLabs`, the repository `ariadne` and the workflow file `ci.yml`, and leave the environment empty. No token is
   needed. Then set the repository variable `PUBLISH_MARKETPLACE` to `true`.
3. Open VSX: create the repository secret `OVSX_PAT` (an Open VSX access token).

A store that is not set up is skipped. When the Marketplace refuses the first version because it does not know the
extension yet, upload the `.vsix` of the release once on the page of the publisher. A 0.x version is published as a **pre-release**; from 1.0.0 on it is
a stable release. The `CHANGELOG.md` in the package is generated by git-cliff when the package is built.

## Publishing to npm

While the repository variable `PUBLISH_NPM` is `true`, a release on `main` publishes the viewer
(`@gravionlabs/ariadne-viewer`) and the command (`@gravionlabs/ariadne`) to npm, with provenance and without a stored
token (job `npm-publish` in `ci.yml`, [ADR 0038](docs/adr/0038-npm-trusted-publishing.md)). One-time setup, by the owner
of the npm scope `@gravionlabs`, for each of the two packages:

1. Publish the first version by hand, because npm takes a trusted publisher only for a package that exists. Take the
   file of a release: `ariadne-cli-<version>.tgz` from the GitHub release for the command, and the artifact
   `viewer-package` of the same `CI` run for the viewer. Then `npm publish <file> --access public`.
2. In the settings of the package on npmjs.com, add the **Trusted Publisher** GitHub Actions with the organization
   `GravionLabs`, the repository `ariadne` and the workflow file `ci.yml`, leave the environment empty, and allow
   `npm publish`. npm wants the first publish through it within 2 days, so do this shortly before a release.

Then set the repository variable `PUBLISH_NPM` to `true`. The setup is right when the next release has published both.

A version that npm has already is skipped. When a publish fails, its job is red, and the release and the other package
stay: fix the cause and run the failed job again.

## Code style

oxfmt, oxlint, ESLint and the type check of every package, specs included, run in CI (`pnpm format:check`, `pnpm lint`). oxlint
(`.oxlintrc.json`) lints every `.ts` and `.js` file, type-aware, with the Angular class rules of `@angular-eslint/eslint-plugin`
loaded as a JS plugin; ESLint (`eslint.config.mjs`) lints only the Angular templates, because oxlint cannot parse them. So a
component keeps its template in a `.html` file: an inline `template:` outside a spec is a lint error. `lint-probe/` holds a
component and a template that break known rules; `node lint-probe/check.mjs` (part of `pnpm lint`) fails when oxlint or ESLint
stops reporting one, for example after an update of the JS plugin. A rule that is off or lowered says why in `.oxlintrc.json`;
an `oxlint-disable-next-line` comment names its reason too (ADR 0006 of GravionLabs/skills). Beyond that, write code that
reads like the code around it: same naming, same comment density, same idioms.

## Dependencies

A new dependency is a review item. If a package has an install script, it is added to `allowBuilds`
in `pnpm-workspace.yaml` as `true` or `false` with a comment on why, and the reviewer checks that
the script is needed.
