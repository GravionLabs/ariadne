# ADR 0038: npm gets the viewer and the command without a stored token

- Status: Accepted
- Date: 2026-12-31
- Issues: #859
- Amends: [ADR 0017](0017-saga-viewer.md) (how the viewer is published)
- Builds on: [ADR 0036](0036-marketplace-trusted-publishing.md)

## Context

ADR 0017 wanted to publish the viewer with a stored npm token, which was never created. Nothing published the command
`@gravionlabs/ariadne`. npm offers trusted publishing for GitHub Actions, as the Marketplace does.

## Decision

1. **The job `npm-publish` of `ci.yml` publishes both packages by trusted publishing**, after the release. GitHub gives
   the run an identity, npm trusts this repository and `ci.yml`, and no token is stored. The job has `id-token: write`
   and installs no dependencies.
2. **It publishes the files that were packed and tested** by `viewer-package` and `cli-package`; nothing is built again.
   They get a provenance attestation, and a publish that cannot make one fails.
3. **The repository variable `PUBLISH_NPM` switches it on** for both packages.
4. **A version that npm has is skipped** (`scripts/publish-npm.mjs`), so the job can run again. When npm does not answer
   clearly, the job fails instead of guessing.
5. **One run of the job per package.** When one fails, it is red, the other is still tried, and the release stays.

## Consequences

- Renaming `ci.yml` or the repository breaks the trust.
- npm knows a trusted publisher only for a package that exists, so the owner publishes the first version of each by
  hand (CONTRIBUTING.md, "Publishing to npm").

## Alternatives

- **A granular access token as a secret.** It has to be stored and renewed, and whoever gets it can publish.
