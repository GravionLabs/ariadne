---
name: ng-implementation
description: 'Angular 22.3+ implementation and review rules (standalone, signals, DI, forms). Use when writing or changing Angular code.'
license: MIT
---

Paths to `references/` are relative to this skill's directory.

## Before writing code

- Run `ng version` first; conventions differ between majors. If it fails, use `npx @angular/cli@latest`. Below 22.3: report it and propose the upgrade (`## Conventions`, Upgrades); do not upgrade in passing.
- Generate with `ng generate`, then `ng build` immediately and fix errors before continuing.
- Do not guess APIs: use the Angular CLI MCP server or angular.dev. If the MCP server is not configured → read `references/mcp.md`.
- If working with Signal Forms, Angular Aria, `linkedSignal`/`resource`, functional route guards, Vitest setup or the removed and deprecated APIs → read `references/version-notes.md`.

The official `angular-developer` skill (dependency `angular/skills`) covers the basics: standalone components, signals, OnPush, control flow, DI, forms. Only project conventions follow.

## Conventions

- Standalone components only, no NgModules; do not add `standalone: true` (it is the default)
- Forms: Signal Forms (`@angular/forms/signals`, `form()`) for new forms; Reactive Forms stay in existing code, no rewrite in passing
- No explicit `changeDetection` (OnPush is the default); `ChangeDetectionStrategy.Eager` only with the reason in a comment
- New singleton services with `@Service()`; existing `@Injectable({ providedIn: 'root' })` stay (`ng generate @angular/core:service` migrates on request)
- Host bindings and listeners in the `host` object, not `@HostBinding`/`@HostListener`; `[class]`/`[style]` bindings, not `ngClass`/`ngStyle`; no `CommonModule`
- `provideHttpClient()` without `withFetch()` (fetch is the default); `withXhr()` only for upload progress
- Subscriptions cleaned up via `DestroyRef` / `takeUntilDestroyed`
- Upgrades: one major at a time with `ng update @angular/core @angular/cli`; prerequisites TypeScript 6.0 (`>=6.0 <6.1`) and Node `^22.22.3 || ^24.15.0 || >=26`. On-demand generators `@angular/core:<name>`: `control-flow`, `inject`, `signal-input-migration`, `signal-queries-migration`, `output-migration`, `service`, `ngclass-to-class`, `ngstyle-to-style`, `cleanup-unused-imports`, `self-closing-tags-migration`
- Styles: plain CSS (`.css` files, `inlineStyleLanguage` and the schematic `style` are `css`; nesting is native, tokens are custom properties). SCSS is the exception: one file that needs a Sass feature CSS lacks (`meta.load-css`), with the reason in a comment at its top; never for nesting, variables or a mixin alone. Under a selector list write nested rules out (native nesting wraps the list in `:is()` and changes the specificity)
- Formatting and lint: oxfmt + oxlint with `@angular-eslint/eslint-plugin` as a JS plugin, ESLint only for `.html` templates (`setup-oxc-husky`, ADR 0006 of GravionLabs/skills); projects not yet migrated keep Prettier + angular-eslint; never Biome
- Templates: an inline `template:` of at most 3 lines is allowed, a longer template lives in a `.html` file (`templateUrl`) (ADR 0019 of GravionLabs/skills); the CSS rule stays

## File naming

The convention is the one `angular.json` declares in `schematics` (workspace root; `projects.<name>.schematics` overrides it), not the one the existing files happen to use. It decides what `ng generate` writes; each schematic counts on its own.

- No `type` (CLI default): no role suffix (`editor.ts`, class `Editor`; services and directives likewise)
- `"type"` of `@schematics/angular:component` (`"component"`), `:directive` (`"directive"`), `:service` (`"service"`): suffixes on purpose (`editor.component.ts`, class `EditorComponent`; with `"addTypeToClassName": false` the suffix is in the file name only, class `Editor`)
- `"typeSeparator": "."` of `@schematics/angular:guard`, `:interceptor`, `:module`, `:pipe`, `:resolver`: `auth.guard.ts`; without it `auth-guard.ts`
- Drift (suffixed files, no declared `type`): follow an ADR of the project that decides it; without one add no suffixed file, report the drift once and ask. No renames in passing.
- Without suffixes, a name that collides with another class of the project or shadows a DOM/JS global (`Document`, `History`, `Location`, `Storage`, …) is named by intent (`DocumentStore`, `NavHistory`)
- One Angular class per file (a directive does not live in a component file)
- A rename between the two conventions is its own refactor, never part of a feature change

## Libraries

- `ng generate library <name> --prefix=<prefix>` inside the workspace
- `public-api.ts` is the single export surface; no deep imports
- `@angular/build:library` (generator default, no `ng-package.json`): the `exports` of the library `package.json` point to `src/public-api.ts`; the deprecated `@angular/build:ng-packagr`: `lib.entryFile` of `ng-package.json` does
- Verify with `ng build <lib>` before the task is complete

## Format

- Extensions: prettier `.ts .tsx .js .mjs .cjs .json .html .scss .css`; eslint only `.ts .tsx .js .mjs .cjs`
- Format: `npx --no-install prettier --write {files}` then `npx --no-install eslint --fix {files}`
- Check (read-only): `npx --no-install prettier --check {files}` and `npx --no-install eslint {files}`
- Biome project (`biome.json[c]`): `npx biome check --write --no-errors-on-unmatched {files}` / check `npx biome check --no-errors-on-unmatched {files}`
- oxc project (`.oxfmtrc.json[c]` / `.oxlintrc.json`): `npx --no-install oxfmt --no-error-on-unmatched-pattern {files}`, `npx --no-install oxlint --fix --no-error-on-unmatched-pattern {files}`, then `npx --no-install eslint --fix {files}` on `.html` only / check `npx --no-install oxfmt --check --no-error-on-unmatched-pattern {files}`, `npx --no-install oxlint --no-error-on-unmatched-pattern {files}` and `npx --no-install eslint {files}`; oxfmt also formats `.md .yml .yaml`
- Run after green tests, before the commit: `pwsh <implementation dir>/scripts/Format-Changed.ps1 -Language ng` (`-Check` for the check commands; not-configured, override: references/format.md of `implementation`); `<implementation dir>` is the folder of the shared skill `implementation`, not of this skill: `../implementation` from this skill's folder, `../../shared/implementation` in a checkout of the skills repository

## Tests

Load `ng-test` for TestBed setup, signal testing, mocking and async patterns.

## Gate

Run `pnpm check:changed` once when the work is done (the gate of this stack; `implementation` runs it through `Invoke-Gate.ps1`): `../../shared/implementation/references/gate.md`.

## Review rules

- 🔴 Lint run (`Format-Changed.ps1 -Lint -Language ng` of the shared skill `implementation`, see `## Format`; oxlint + ESLint on `.html`, or ESLint) exits non-zero: error-level findings; 🟡 warning-level findings
- 🟡 `ChangeDetectionStrategy.Eager` or `Default` without a reason; signals for state, `computed()` for derived values
- `effect()` only for side effects, never for state updates (use `computed` or `linkedSignal`)
- `@if` / `@for` (with `track`) / `@switch`; `input()` / `output()`
- `inject()`; no constructor injection in new code
- 🟡 `withFetch()`, `@HostBinding`/`@HostListener`, `ngClass`/`ngStyle`, `CommonModule`
- 🟡 A removed API (`ComponentFactoryResolver`, `createNgModuleRef`, `provideRoutes`)
- 🟡 A new form built with Reactive Forms instead of Signal Forms
- Subscriptions cleaned up via `DestroyRef` / `takeUntilDestroyed`
- No complex template expressions; ARIA labels and `alt` text on interactive elements and images
- Library code exported only through `public-api.ts`
- 🟡 A new file or class named differently from what `angular.json` or the ADR of a drift case declares (File naming), or a class name that shadows a DOM/JS global
- New or changed behavior has tests per `ng-test`
- If the project depends on `@gravionlabs/helix-ui` → read `references/helix.md` before writing or reviewing templates and component CSS (Helix primitives, no raw controls)

## Scaffolding

- New standalone component → read `references/component.md`
- New NgRx Signal Store for feature state → read `references/signal-store.md`
- Enforce style tokens (no raw colors or font sizes) with Stylelint → read `references/style-lint.md`

## Related Skills

- `ng-ag-grid` — AG Grid Enterprise integration
- `ng-create-project` — new application or workspace
