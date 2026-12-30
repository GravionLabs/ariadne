# ADR 0019: Dependency updates and supply chain: Renovate, reviewed install scripts, code scanning

- Status: accepted
- Date: 2026-10-04
- Issues: #285, #310, #311, #312, #362, #522, #697, #744
- Amended: 2026-12-18 (#697): two grouped pull requests from the shared preset instead of the groups below, and the GitHub App "GravionLabs CI" instead of `RENOVATE_TOKEN`
- Amended: 2026-12-30 (#838): pnpm exempts `@gravionlabs/helix-*` from the release age, as the shared preset does
- Builds on: [ADR 0006](0006-typescript-monorepo.md), [ADR 0015](0015-versioning-and-releases.md)

## Context

Ariadne has about sixty direct dependencies in a pnpm workspace (Angular, NgRx, Foblex, CodeMirror, tree-sitter,
the VS Code test tooling) and the GitHub Actions of its workflows. Left alone, they age; updated one by one, they
are a daily chore; updated blindly, they break things that only a real VS Code or a real build shows.

## Decision

### Renovate, grouped, gated by CI, merged by a person (#310)

- **Renovate** (`.github/renovate.json5`) updates npm packages and GitHub Actions. It was chosen over Dependabot
  for its pnpm workspace support and its grouping. There is no `.github/dependabot.yml`.
- **Weekly** (before 6 am on Monday, Europe/Zurich), with a monthly lockfile maintenance and `pnpmDedupe`. Ranges in
  `package.json` are bumped to the new version (`rangeStrategy: bump`).
- **Security updates are not scheduled.** `vulnerabilityAlerts` and `osvVulnerabilityAlerts` open a pull request
  (label `security`) as soon as a vulnerability is known. This also covers what a separate `pnpm audit` job would.
- **Commits are `chore(deps): …`**, so they stay out of the release notes (ADR 0015).
- **No automerge.** CI is the gate (build, unit tests, the integration tests in a real VS Code, the `.vsix` test,
  the generated-C# check), and a person merges. **Majors** come in their own grouped pull request, labelled `major`.

### Groups

Since #697 (2026-12-18) there are **at most two pull requests a week**, from the shared preset
`github>GravionLabs/ci:release-next` (GravionLabs/ci#365): `all non-major dependencies` (every minor, patch, pin and
digest update and every security fix) and `all major dependencies`, both against `release/next` (ADR 0027). Before,
ten groups of this repository (angular, ngrx, foblex, codemirror, vscode tooling, tree-sitter, oxc, build and test
tooling, types, github-actions) opened up to ten pull requests; packages that must move together now always share a
pull request, because there are only two.

The configuration sets no `groupName` of its own: a later rule would split the preset's groups again. A version the
repository must not take is held with `allowedVersions`, or with `enabled: false` when no newer version at all may
come in:

- `@types/vscode <1.97.0`: never newer than `engines.vscode` (`^1.96.0`) of the `.vsix`; raise both by hand.
- `typescript <6.1.0`: the peer range of Angular 22 (#521, below).
- `node` 22 of the CLI (#744, below): no update of `engines.node` in `apps/cli/package.json`, nor of the
  `node-version` of `actions/setup-node` in `ci.yml` (job `cli-package`); raise both by hand.

`tree-sitter-c-sharp` and `web-tree-sitter` must stay compatible (the `.vsix` test checks their WebAssembly); the
oxc tools are pinned exactly and the lint probe of `pnpm lint` shows a rule the Angular JS plugin no longer reports.
`GravionLabs/ci/*` is not pinned to a SHA: it follows the major tag `@v1` (below).

### Install scripts are reviewed (#311)

A package that runs a script when it is installed runs code on every developer machine and CI runner. In
`pnpm-workspace.yaml`:

- `allowBuilds` lists every package with an install script as `true` (may run) or `false` (may not), with a one-line
  reason. Today the ones that run are the prebuilt-binary selectors of the Angular build (`@parcel/watcher`, `esbuild`,
  `lmdb`, `msgpackr-extract`); the two that do not are packages whose native part Ariadne does not use
  (`tree-sitter-c-sharp`, `@vscode/vsce-sign`).
- **`strictDepBuilds: true`** makes `pnpm install` fail (`ERR_PNPM_IGNORED_BUILDS`) when a package with a script is in
  neither list, in CI too (`--frozen-lockfile`). pnpm 12 does this by default; the setting is explicit so a change of
  the default cannot loosen it. The alternative, skipping unknown scripts with a warning, hides a new package that
  would not work, or one that should not run.
- **Reviewing a package that wants to build:** read the script (what does it download or compile, from where?); check
  whether a prebuilt binary or WebAssembly makes it unnecessary (then `false`); if it is needed, `true`, with the reason.
  Replace the `set this to true or false` line pnpm leaves in `allowBuilds` after a failed install with the decision
  and the reason. A Renovate pull request that fails on this needs a person, not a rerun.

The `allowBuilds` list was reviewed again for pnpm 12 (#521): `pnpm install` with `strictDepBuilds` passes and no
package with an install script was added, so the decisions above are unchanged.

### Updates held back (#521)

Renovate rules in `.github/renovate.json5` keep one update out until its reason is gone:

- **TypeScript `<6.1`**: Angular 22.2 (`@angular/compiler-cli`, `@angular/build`) declares the peer range
  `typescript >=6.0 <6.1`. Raise it with the Angular release that allows 7.

The Node.js holds of #521 (`@types/node` `<25`, the `node` Docker image `<23`) ended with the move to Node.js 26 (#476):
`.nvmrc`, CI, both Dockerfiles, `@types/node` and `engines` are on 26.

**The exception is the CLI (#744).** The `ariadne` command is installed on users' machines, so `engines.node` of
`apps/cli/package.json` (and of the packed tarball) is `>=22`, the `target` of its esbuild bundle and the version the
pages name. The job `cli-package` also installs and runs the tarball on Node 22: the types are those of Node 26, so only
that run finds a newer API. The job `cli-package-platforms` installs and runs the same tarball on Windows and macOS,
on the Node.js of the repository (#774). `apps/cli/src/skill.spec.ts` fails when the versions differ. Developing the repository
stays on Node 26.

Node.js 26 images (`node:26-alpine`, `javascript-node:5-26-trixie`) do not bundle corepack, so `RUN corepack enable`
failed (#531). Corepack stays the way pnpm is provided: both Dockerfiles run `npm install -g corepack@<exact version>`
before `corepack enable`. The version is an `ARG COREPACK_VERSION` with a `# renovate:` annotation, which a
`customManagers` regex rule in `.github/renovate.json5` updates (the Dockerfile manager does not see an `npm install`
pin). The pin is the newest version at least as old as the minimum release age (pnpm's default of 1440 minutes): 0.36.0,
published 2026-08-28; it installs the `packageManager` pnpm (12.23.0). On a local Node.js 26, run
`npm install -g corepack` once.

Two more facts of the Node.js 26 images (#531). The `javascript-node` image already ships a pnpm shim in the global npm
bin, so `npm install -g corepack` stops with `EEXIST`; the dev container Dockerfile uses `--force`, and corepack then
takes over the `pnpm` and `pnpx` names. And the Node.js 26 binary links `libatomic.so.1`, which a bare `alpine` image
lacks: the runtime stage of the production Dockerfile installs `libatomic` next to `libstdc++`.

Releases younger than the minimum release age (at the time: eslint 10.15.0, Playwright 1.65.1) were not taken and no
exclusion was used; Renovate picks them up once they are old enough.

Since #592 the minimum release age is 7 days on both sides (owner decision after the audit of GravionLabs/ci#239).
`.github/renovate.json5` extends the shared preset `github>GravionLabs/ci` (`minimumReleaseAge: '7 days'` with
`internalChecksFilter: 'strict'`, actions pinned to commit SHAs) and sets no age of its own, so Renovate opens no pull
request for a younger release; security fixes from `vulnerabilityAlerts` are exempt, so a fix is not delayed.
`pnpm-workspace.yaml` sets `minimumReleaseAge: 10080` (minutes), so an install takes no younger release either; a
version that must come in earlier is named under `minimumReleaseAgeExclude`, with the date to remove it. Helix (`@gravionlabs/helix-*`), our own design system, is exempt in every version.

### Code scanning (#312)

- **CodeQL** (`.github/workflows/codeql.yml`) scans `javascript-typescript` and `actions` (the workflows themselves,
  where an injection through `${{ … }}` in a `run:` step is the classic mistake) on pull requests, on `main` and weekly.
  It runs the `security-extended` queries (`.github/codeql/codeql-config.yml`), which is more than the default suite
  and still security only. The weekly run matters: new queries find old code.
- **Advanced setup, not the default setup**, so the languages, the queries and the ignored paths are reviewed and
  versioned with the code. `dist`, `node_modules`, `samples/generated` (C# that is generated and not shipped) and `docs`
  are not scanned.
- **No build**: JavaScript and TypeScript are analysed from source (`build-mode: none`).
- The repository is public (#522): code scanning, secret scanning and push protection are free. This replaces the
  "out of scope" decision of #362, which kept them off while the repository was private.
- A finding is fixed, filed as a bug under #285 when it is not small, or dismissed in the Security tab with a reason
  when it is a false positive.

### Review of the supply chain before publishing packages (#522)

The review of November 2026, with the repository public and npm, Marketplace and NuGet publishing coming (#502).

- **Versions.** `renovatebot/github-action` v46.3.13 and `github/codeql-action` v4.39.3 were already the newest
  majors, pinned by commit SHA. The Renovate version is stated in `renovate.yml` (`renovate-version: 44.239.1`) and
  kept current by a custom manager; the configuration passes `renovate-config-validator --strict` and uses no
  deprecated option.
- **Rate limits.** The preset's `prConcurrentLimit: 2`, which the two groups fill. (Before #697: `prHourlyLimit: 10`, `prConcurrentLimit: 20`.)
- **`minimumReleaseAge: '3 days'` is kept** (#534) for every update, with `internalChecksFilter: 'strict'`; security
  fixes are exempt. Three days is long enough for most compromised releases to be pulled and short enough not to
  starve the weekly run. (Raised to 7 days with #592, see above.)
- **Ecosystems.** npm, GitHub Actions, Dockerfile, `compose.yaml`, the dev container, `.nvmrc` and NuGet
  (`*.csproj`, so the coming `dotnet/` folder of #506) come from `config:recommended`; a custom manager adds the
  .NET SDK of `setup-dotnet`. The inline project of `scripts/compile-generated.sh` (`MassTransit 8.*`) is a floating
  range and needs no update. A dry run (`workflow_dispatch`, `dry-run`) lists the managers.
- **CodeQL** keeps `security-extended` for `javascript-typescript` and `actions`; `csharp` is added to the matrix
  with #506 (a comment marks the place). One open alert (`actions/unpinned-tag`, number 31) concerns the
  `GravionLabs/ci@v1` exception above: dismiss it as "won't fix" with that reason.
- **Dependency review** (`.github/workflows/dependency-review.yml`) fails a pull request on a new dependency with a
  high severity vulnerability or a license outside the allow list (permissive licenses, MPL-2.0, PSF-2.0). Exception: `@vscode/vsce-sign` and its platform variants
  (VS Code extension packaging dev tooling, Microsoft proprietary license, not shipped) are exempt from the license
  check through `allow-dependencies-licenses`, by purl without version. The same applies to
  `@fontsource-variable/inter` (OFL-1.1), the font of the site theme `@gravionlabs/helix-starlight`
  ([ADR 0033](0033-documentation-site-astro-starlight.md)). `robust-predicates` is exempt too (#759): its own license
  is the Unlicense, which is allowed, but the dependency graph reports `LicenseRef-scancode-public-domain AND
  Unlicense`. It comes with `mermaid` (`d3` > `delaunator`), a dev dependency of `@ariadne/export` that only the parse
  test of the Mermaid export uses, and is not shipped.
- **Secret scanning and push protection are on**; **Dependabot alerts are on** as a second source next to
  `osvVulnerabilityAlerts`, **Dependabot security updates stay off** (Renovate opens those pull requests, two
  bots on one vulnerability would collide); **private vulnerability reporting is on** and `SECURITY.md` says how to
  report.

**Settings that need the owner's rights** (state of 2026-11-14 read with `gh api`, final state wanted):

- [x] Secret scanning: enabled. [x] Push protection: enabled.
- [x] Scan the history once for secrets (Security > Secret scanning) and revoke every finding. Checked 2026-11-15: no open alert.
- [x] Dependabot alerts: enabled. [x] Dependabot security updates: disabled (final state).
- [x] Private vulnerability reporting: enabled.
- [x] Code scanning alert 31 (`actions/unpinned-tag`): dismissed as "won't fix" with the reason above.
- [x] Ruleset `main` (id 24478507): add the required checks `Analyze (javascript-typescript)`, `Analyze (actions)` and
      `Dependency review` next to `Lint, build, test` and `pr-checks / PR checks`. Add them once the workflows have run on
      the release branch.
- [x] Renovate dry run (2026-11-15): run the `renovate` workflow by hand (`workflow_dispatch`, input `dry-run`) and confirm the
      detected managers: npm, github-actions, dockerfile, docker-compose, devcontainer, `.nvmrc`, nuget and the two custom
      managers. Result: all detected except nuget, which has no files yet (no `.csproj`); it is found once the .NET
      exporter lands.
- [x] `RENOVATE_TOKEN` (replaced by the CI app with #697; delete the secret and revoke the token; checked 2026-11-15 by the owner): check scopes (contents, pull requests and workflows write, issues write for the dashboard, on
      this repository only) and the expiry; prefer a fine-grained token that expires within a year, and note the
      expiry date here (not the value). Not readable through the API.

### Actions are pinned to commit SHAs (#367)

A tag (`actions/checkout@v4`) or a branch (`GravionLabs/ci/node/setup@main`) can be moved by whoever owns the
repository of the action, and the next run of a workflow would run the new code with the repository's token.
Every `uses:` in `.github/workflows` is therefore a full commit SHA with the version in a comment
(`actions/checkout@<sha> # v4.4.0`), which CodeQL's `actions/unpinned-tag` query checks. `helpers:pinGitHubActionDigests`
(since #592 through the preset `github>GravionLabs/ci`) makes Renovate update the SHA and the comment together, so
pinning costs a reviewed pull request, not a manual step.

**The exception is GravionLabs/ci (#479).** The organisation's own actions and reusable workflows are referenced at
the moving major tag, `GravionLabs/ci/...@v1`: the release job of ci moves `v1` to every 1.x release, and its
reusable workflows call their own actions at `@v1` too. `@main` reached every merge into ci, breaking or not; a SHA
pin was moved by nobody (Renovate left ci alone) and fell dozens of commits behind. With `@v1` fixes and features
arrive without a pull request, and a breaking change of ci becomes `v2`, which Renovate proposes (`pinDigests: false`
for `GravionLabs/ci`). The trust is the same as for the repository itself: the same organisation owns both.
Third-party actions stay pinned to a SHA.

### Installed APM skills are not dependencies (#546)

The templates under `.agents/skills/**` (for example a `package.json` with `zod` 3) belong to installed APM skills,
not to this repository. Renovate ignores `.agents/skills/**` (`ignorePaths`), and a Dependabot alert on such a file is
dismissed as "not used". The installed files are never edited by hand; a skill is updated through `apm`.

### The configuration is checked

`renovate-config-validator --strict` runs in CI when the configuration changes (`.github/workflows/renovate-config.yml`),
so a typo does not silently stop the updates.

## Consequences

- Renovate runs from `.github/workflows/renovate.yml` (weekly, or by hand) instead of the Renovate GitHub app, which
  the owner did not want to install. It runs as the GitHub App "GravionLabs CI" (secrets `CI_APP_ID`,
  `CI_APP_PRIVATE_KEY`), with a token scoped to this repository: Contents, Issues, Pull requests, Workflows and
  **Commit statuses** write. Without the last one Renovate pushes its branch, fails to set `renovate/stability-days`
  and aborts with `repository-changed`, which kept it from opening any pull request from 2026-11 on (#697,
  GravionLabs/ci#358). Pull requests opened with `GITHUB_TOKEN` would not start CI. The step
  `GravionLabs/ci/renovate/check-result@v1` fails a run that does not end with `done`.
- A new package family needs nothing: it joins one of the two groups.
- Every week there are at most two pull requests. The Dependency Dashboard issue lists what is
  waiting.
