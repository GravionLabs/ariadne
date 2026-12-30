# ADR 0036: The Marketplace gets the extension without a stored token

- Status: Proposed
- Date: 2026-12-30
- Issues: #831
- Amends: [ADR 0032](0032-marketplace-publishing.md)

## Context

ADR 0032 publishes to the Visual Studio Marketplace with the secret `VSCE_PAT`, a token for all organizations of Azure
DevOps. Microsoft ends these tokens on 2027-01-27. The Marketplace offers trusted publishing for GitHub Actions instead.

## Decision

1. **The Marketplace step uses trusted publishing** (`vsce publish --oidc`). A policy of the publisher names this
   repository and `ci.yml`, GitHub gives the run an identity, and no token is stored. `VSCE_PAT` is gone.
2. **The repository variable `PUBLISH_MARKETPLACE` switches the step on**, because there is no secret left whose absence
   could skip it.
3. **A refusal of the Marketplace does not stop Open VSX.** The job is red all the same.
4. Open VSX keeps `OVSX_PAT`.

## Consequences

- Renaming `ci.yml` or the repository breaks the policy.
- The job `vsix-publish` has the permission `id-token: write`.

## Alternatives

- **A Microsoft Entra identity.** It needs an Azure subscription and is documented for Azure Pipelines only.
