# ADR 0025: Several open documents, one injector per document

- Status: accepted
- Date: 2026-11-30
- Issues: #433, #427, #428, #429, #430, #431, #432, #458
- Builds on: [ADR 0004](0004-ngrx-signal-store.md) (it already planned for several open diagrams)

## Context

The web app holds exactly one diagram. `DiagramStore` (diagram + undo history), `DiagramDocument` (file, saved
copy, dirty flag, error, notice), `DiagramExport` and `DraftStore` are `providedIn: 'root'`, so there is one of each
per page. Opening a second file replaces the first. Feature #427 lets the web app keep several files open as tabs,
each with its own diagram, undo history, dirty flag, draft and editor state. UML document kinds are meant to plug in
later through the same mechanism; for now every document is a saga.

The embedded build (VS Code webview, ADR 0016/0017) keeps exactly one document and shows no tab bar.

Today the editor also owns the file actions (New, Open, Save, Save as, Import), the global shortcuts and the
`beforeunload` handler. They act on "the" document, so they must move to a place that outlives a single editor.

## Options

### 1. A router outlet per tab

One route per document (`/doc/:id`), the router creates the editor. The stores would still be root singletons, so
the state would have to be swapped on navigation, and a route is a URL: documents are local files and have no
address worth sharing or reloading. The router would also destroy the editor on every switch. Rejected.

### 2. All editors mounted, inactive ones hidden

Each document gets its own editor component, hidden with CSS. Switching is instant and the editor state survives.
But every open diagram keeps its f-flow canvas, its nodes and its change detection alive; the cost grows with the
number of tabs, and hidden canvases measure as zero size, which breaks fit-to-screen. The stores would still need an
instance per document. Rejected.

### 3. Store state serialized into a registry

Keep the root stores and let a registry save and restore their state on a switch (a plain object per document).
The undo history lives inside the store feature (`withUndoRedo`), so it would have to be exported and re-imported
too, and every new store adds a pair of save/restore functions that can be forgotten. A switch becomes a
copy of the whole state, with the risk of a stale reference. Rejected.

### 4. One environment injector per document

A root `DocumentRegistry` creates an `EnvironmentInjector` for each document that provides that document's stores.
Each store is an ordinary instance with its own state and history; nothing is copied on a switch. Only the active
editor is mounted. This is the option ADR 0004 assumed (`withUndoRedo` keeps its history per store instance).

## Decision

Option 4.

1. **`DocumentRegistry` (root)** holds `{ documents, activeId }`, with `OpenDocument = { id, kind, injector }` and
   `kind: 'saga'` as the only kind for now. It offers `open`, `activate`, `close`, `active` and `anyDirty`. `open`
   creates the injector with `createEnvironmentInjector(providers, parent)`; `close` calls
   `EnvironmentInjector.destroy()`, which destroys the document's stores.
2. **Only the active editor is mounted**, through `ngComponentOutlet`. The outlet is given the document's injector
   (`ngComponentOutletInjector`, or `ngComponentOutletEnvironmentInjector` for an environment injector); the choice
   is the one under which `inject(DiagramStore)` inside `Editor` resolves to that document's instance, and a spec
   pins it.
3. **What lives in the document injector** (provided by one function, `provideDocument()`, used by the registry
   and by the specs, in `apps/web/src/app/testing/document.ts`):
   - `DiagramStore`, `DiagramDocument`, `DiagramExport` (no longer `providedIn: 'root'`);
   - `DraftStore`, one per document (see 6);
   - the editor state: `EditorStore`, `PathStore`, `WalkthroughStore`, `DiagramLayout` and a new `DocumentView`
     store (`{ viewport, layoutKey, leftPanel }`). They were provided by `Editor` and died with it on a switch;
     selection, the open left panel, a running walkthrough or path, the unfolded descriptions and the zoom/pan now
     survive it. `DiagramLayout` moves because it holds state (`expanded`, the unfolded descriptions), and
     `leftPanel` because it must agree with the walkthrough or path that is running. `Editor` writes the viewport
     and the layout key into `DocumentView` when it is destroyed and applies them on the next mount (the viewport
     as the canvas's `position` and `scale`) instead of fitting; the canvas selection is set again from
     `EditorStore`. A fresh document (`viewport` is `null`), or a layout change, still fits
     (`EditorStore.fitPending`); a remount never requests a fit.

   What stays as it is: `SourceSync` (provided by the source panel, which is recreated; its text is derived from
   the store). The grid preference and the toolbar slot stay in the root; the editor re-registers its toolbar
   controls on every mount.

4. **What stays in the root injector:** `DocumentRegistry`, `FileStorage`, `EditorHost`, `Theme`, `AppErrors`,
   `DraftRecovery` (see 6). `withUndoRedo` reads `EditorHost` for its history limit; that resolves unchanged from a
   child environment injector.
5. **Root consumers reach the active document through `DocumentRegistry.active()`:** the shell (tab bar, file
   actions, `document.title`, `beforeunload`), `ErrorBanner` and `EmbeddedSync` read the stores with
   `active().injector.get(...)`. Nothing resolves a document store from the root injector; a spec asserts that
   `DiagramStore` and `DiagramDocument` injected at root throw.
6. **Drafts:** `DraftStore` is per document, writes `ariadne:draft:<id>` while the document is dirty and removes
   the key on save, close or settle. A root `DraftRecovery` scans `ariadne:draft:*` at start, lists them in the
   banner and, on Restore, opens a document with the draft's id so it keeps writing under the same key. The old
   key `ariadne:draft` is read once: its draft is moved to a key of a new id when found. The banner lists every draft
   with Restore and Discard each (and Restore all / Discard all); a record that cannot be parsed is reported through
   `AppErrors.report` and still offers Discard. Restoring a draft is `DocumentRegistry.open({ id, diagram, name })`.
   Ids are random (`doc-<uuid>`), so a new document never writes under the key of a draft that still waits.
7. **Shell:** the file actions (New, Open, Save, Save as, Import, the `?sample=` link), the global shortcuts and
   `beforeunload` (warns when `anyDirty()`) move from the editor to the shell. Editor-local keys (F2, `?`, N, F, E,
   C, Delete, Ctrl+Z/Y, arrows) stay in `Editor.onKeydown`. Closing a dirty document asks Save / Discard / Cancel.
   Opening a file that is already open activates its tab. The shell handler keeps `commitTyping` (ADR 0008): Ctrl+S
   and Ctrl+O first leave the focused field.
   The shell also owns the toolbar (`header.topbar`, above the tab bar, as in VS Code: global bar, tabs, editor):
   brand, the file actions and the theme (the tab bar alone shows the name and the unsaved marker). The editor keeps its own controls (Generate C#, Export, the
   panel toggles, the notices) and renders them into that toolbar through a root `ToolbarSlot`, which holds three
   `TemplateRef`s it registers on creation and clears on destruction; the templates keep the editor's injector. The
   embedded build has no toolbar.
8. **Tab shortcuts**, matched on `event.code` (so macOS Option+key, which produces a character, still works):
   `Alt+1..8` switch to tab n, `Alt+9` to the last tab, `Alt+PageUp` / `Alt+PageDown` previous / next, `Alt+W` close, `Alt+N` new.
   Browsers reserve `Ctrl+N`, `Ctrl+W`, `Ctrl+Shift+W`, `Ctrl+PageUp/PageDown` and `Ctrl+1..9`; a page cannot
   prevent them, so they are not used. None of the Alt keys fires inside a text field. `Ctrl+S`, `Ctrl+Shift+S` and
   `Ctrl+O` stay.
9. **Embedded build:** one document is created at start and there is no tab bar. `provideAppInitializer` runs
   before any document exists, so the registry creates its single document in the initializer and `EmbeddedSync`
   (root) is started afterwards, bound to `DocumentRegistry.active()`. The editor reads `opened` / `canGoToCode` from
   it. No draft is written.

## Consequences

- Each document has its own diagram, undo history, dirty flag, draft and editor state; a switch copies nothing.
- `DiagramStore` and `DiagramDocument` can no longer be injected at root. Every consumer outside the editor tree
  (`ErrorBanner`, `EmbeddedSync`, `DraftStore`, `DiagramExport`) moves, and the specs that inject them use
  `provideDocument()`.
- Only one canvas exists at a time, so the cost does not grow with the number of tabs; the price is that the editor
  is rebuilt on every switch, which `DocumentView` hides.
- A new document kind (UML) adds a `kind` and its own providers to the registry, not a second mechanism.
- Several documents in one browser tab are not shared with other browser tabs; drafts of documents open elsewhere
  are out of scope.
- The Alt shortcuts are a deliberate compromise with the browser's reserved keys and are listed in the shortcut
  help and `docs/guide/shortcuts.md`.
- The status moves to `accepted` when #428 (the registry) lands.
