# Angular 22.3 version notes

<!-- Derived from Google's Angular skill. Copyright 2026 Google LLC, MIT License. -->

Notes for Angular 22.3: what is stable, what changed shape, what was removed and which APIs are still developer preview or experimental (use those only when requested). For anything else, use the Angular MCP server or angular.dev. A project below Angular 22.3: report it and propose `ng update`; there are no version-specific fallback rules.

## File naming

- The CLI option is `--file-name-style-guide 2016|2025`, default `2025`: `ng generate` writes `editor.ts` with class `Editor`; guards, interceptors, modules, pipes and resolvers get `-` as separator (`auth-guard.ts`)
- Existing files keep their names; the rule is "File naming" in `SKILL.md`

## Signals and resources

- `computed`: strictly derived, read-only
- `linkedSignal`: derived default, but the user can `.set()` it; resets when the source changes. Keep a still-valid selection on source change: `linkedSignal({ source, computation: (next, previous) => ... })`. A custom `set` is possible since 22.1
- Never use `effect` to copy one state into another — use `computed` or `linkedSignal`
- `resource({ params: () => ({...}), loader: async ({ params, abortSignal }) => ... })` is stable — the option is `params`, not `request`; always pass `abortSignal` to `fetch`
- Signals: `value()`, `hasValue()`, `isLoading()`, `error()`, `status()` (`idle|loading|resolved|error|reloading|local`); `.reload()` re-runs; `value.set()` makes status `local`
- `httpResource` is stable; with `HttpClient` (and interceptors) prefer it
- `rxResource` and other stream resources resolve synchronously when the source emits synchronously

## Signal Forms (`@angular/forms/signals`)

- Stable and the default for new forms; Reactive Forms stay in existing code
- Never import `FormControl`/`FormGroup`/`FormBuilder` alongside it; there is no builder. `[formField]` is the directive
- Initial values must not be `null`/`undefined` (`''`, `0`)
- A field is a function: call it for state — `form.field().valid()`, `form().invalid()`. Exception: `form.items.length` (no parentheses)
- Rule callbacks take a context: `({ value }) => ...`, `({ state }) => state.touched()`; `applyWhen(path, condition, schemaFn)` needs 3 args; `applyEach(path, (item) => ...)` takes one
- No `[value]`, `min`, `max`, `readonly` attributes with `[formField]` — use `min()`, `max()`, `readonly()` rules
- `min()`/`max()` take numbers only; string values are rejected since 22.0
- `disabled`, `hidden`, `readonly`: passing a function directly is deprecated — use `{ when: ... }`
- `submit(form, action | options)`: `action` returns a Promise (async); the options may carry `onInvalid`
- `validateAsync` takes `params`, `factory`, a required `onError` and an optional `debounce`; `params` is `({ value }) => value()`
- `FieldState.getError()` reads one error; `reloadValidation` re-runs async validation; the `debounce()` rule delays validation
- Checkboxes bind to `boolean` only; there is no `FormState` — use `FieldState`
- Nested `@for`: no `$parent.$index`, use `let outerIndex = $index`

## Dependency injection

- `@Service()` declares a service (`@publicApi 22.0`)
- `injectAsync` injects lazily loaded dependencies (`@publicApi 22.0`)

## HTTP

- `FetchBackend` is the default backend; `withFetch()` is deprecated; use `withXhr()` when you need upload progress
- `reportProgress` is replaced by `reportUploadProgress` and `reportDownloadProgress`
- JSONP is deprecated (22.1)

## Router

- `paramsInheritanceStrategy` defaults to `'always'`
- `CanMatchFn` receives a required `currentSnapshot`
- `provideRoutes()` is removed; use `provideRouter`
- Functional guards: `CanActivateFn`, `CanActivateChildFn`, `CanDeactivateFn`, `CanMatchFn`; use `inject()` inside
- Return `boolean`, `UrlTree` or `RedirectCommand` (or Observable/Promise of those); `canMatch: false` lets the router try other routes
- Client guards are not security — verify on the server

## Templates and compiler

- `data-` attributes no longer bind inputs
- Two components matching one element is the error NG8023
- `?.` in templates yields `undefined` (not `null`)
- `strictTemplates` is `true` by default

## Angular Aria (`@angular/aria`)

- Install first: `npm install @angular/aria`
- Headless: you supply HTML and CSS; style via `[aria-expanded]`, `[aria-selected]`, `[aria-disabled]`, `[aria-current="page"]`
- Entry points: `@angular/aria/accordion|combobox|grid|listbox|menu|tabs|toolbar|tree`
- Combobox is stable; its `values` input was renamed to `value`
- Use the `ng*` directives instead of native `<select>` for these patterns
- Lazy-render heavy panels with `ngAccordionContent` / `ngTabContent` inside `ng-template`

## Removed APIs

- `provideRoutes()` (router)
- Passing a function directly to the Signal Forms `disabled`, `hidden` and `readonly` rules is deprecated, not removed: migrate to `{ when: ... }`
- `withFetch()` and JSONP are deprecated: plan the migration

## Preview and experimental APIs

Only on request; the API may change.

- Developer preview: `@boundary` blocks, router resources via `withRouterResources`, `withErrorBoundaries`
- Experimental: `debounced()`, WebMCP

## Testing

Test rules: see `ng-test`.
