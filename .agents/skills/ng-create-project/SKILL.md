---
name: ng-create-project
description: 'Scaffold an Angular 22.3+ app or workspace with the pinned CLI (Vitest through ng test), strict TypeScript and oxlint/oxfmt. Use when starting a new Angular project.'
disable-model-invocation: true
metadata:
  opencode/autoinvoke: 'false'
---

Scaffold a new Angular 22.3+ project with a production-ready baseline. Paths to `scripts/` and `templates/` are relative to this skill's directory.

## Stack

- **`@angular/cli`** ≥ 22.3, run pinned as `npx -y @angular/cli@^22.3` (no global `ng` needed), Node 26 LTS (`.nvmrc`, `engines.node`)
- **npm** (default) or **pnpm 12**, pinned in `packageManager`
- **TypeScript** strict mode: the CLI's `tsconfig.json` is kept, strict options it lacks are added
- **Vitest** through `@angular/build:unit-test` (`ng test`), set up by `ng new`, on by default
- **oxlint + oxfmt + Husky** via the `setup-oxc-husky` skill, on by default; ESLint lints the `.html` templates only (ADR 0006 of GravionLabs/skills)

## Steps

1. Ask: project name, selector prefix (default `app`), type **app** or **workspace**, package manager npm or pnpm, whether to skip Vitest or the lint setup
2. Run the scaffold script:

   ```powershell
   pwsh scripts/New-AngularProject.ps1 -ProjectName <Name> [-SelectorPrefix app] [-ProjectType app|workspace] [-PackageManager npm|pnpm] [-SkipVitest] [-SkipLint] [-OutputDirectory .]
   ```

   It runs `ng new --style css --ssr false --ai-config none` (no `CLAUDE.md`, no `.mcp.json`; `-SkipVitest` adds `--skip-tests`), merges missing strict options into `tsconfig.json`, pins Node and pnpm, then runs the code-quality setup.

3. Verify: `ng build`, `ng test` (or `npm test` when the script differs), `ng serve` (http://localhost:4200)
4. Next steps: `AGENTS.md` with the skill `agents-md`; the Angular MCP server, components and signal stores via `ng-implementation` (`references/mcp.md`, `references/component.md`, `references/signal-store.md`)

## Templates

| File                     | Purpose                                                                |
| ------------------------ | ---------------------------------------------------------------------- |
| `templates/package.json` | The pinned `engines.node` and pnpm version, merged into `package.json` |
| `templates/.nvmrc`       | Node.js version of the project                                         |

## Constraints

- Standalone components only; `standalone: true` is the default, never add NgModules
- Plain CSS for styles (SCSS only as a reasoned exception, see `ng-implementation`); SSR off unless explicitly requested
- Angular 22.3+ only

Report: summary, project path, verify commands.
