# VS Code webview protocol (version 1)

The Ariadne extension (`apps/vscode`) shows a `*.saga.yaml` in the Angular editor, inside a VS Code
webview. The two sides talk with `postMessage`. The types and the readers that check incoming
messages are in `@ariadne/editor-protocol`; both sides use that package, so there is one definition.

## Rules

- Every message is a plain object `{ v: 1, type: '…', … }`. `v` is the protocol version.
- A receiver ignores what it does not understand: a missing or different `v`, an unknown `type`, a
  field of the wrong type. Nothing in the protocol throws.
- The document is always the whole text. The editor never sends a patch.
- **The text is the source of truth.** The document is a normal VS Code `TextDocument`; the editor
  shows what the host sends and offers changes back. The editor writes with `serializeDiagram()`, so
  the same diagram always gives the same text and a diff only shows real changes.

## Host → editor

| `type`            | Fields                      | When                                                                              |
| ----------------- | --------------------------- | --------------------------------------------------------------------------------- |
| `init`            | `text`, `theme`, `settings` | The answer to `ready`. The editor shows `text` and resets its state.              |
| `documentChanged` | `text`                      | The text changed outside the editor: a text editor, `git checkout`, undo, revert. |
| `theme`           | `kind`                      | The VS Code colour theme changed.                                                 |
| `clipboard`       | `content`                   | States were copied in another editor, or before this one was ready.               |

`theme` and `kind` are `light`, `dark`, `high-contrast` or `high-contrast-light` (VS Code's theme
kinds). `settings` holds the `ariadne.editor.*` settings the editor needs: `autoLayout` (boolean).

There is no message for exports: SVG, PNG, Mermaid and Markdown are rendered by the extension itself
from the document text (`@ariadne/export`, PNG with a WebAssembly rasteriser), so they work without
the editor being open.

## Editor → host

| `type`       | Fields                                             | When                                                                                                               |
| ------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `ready`      |                                                    | The editor is loaded and waits for `init`. Sent once, at start.                                                    |
| `edit`       | `text`                                             | The user changed the diagram. `text` is the whole new document. The host applies it.                               |
| `error`      | `message`                                          | Something the user should know, e.g. the document cannot be read.                                                  |
| `showAsText` |                                                    | "Open as text" in the error state: the host opens the file in the text editor.                                     |
| `goToCode`   | `target` (`{ kind: 'state' \| 'transition', id }`) | "Go to code" in the inspector: the host opens the C# the diagram names (`saga.source`) at the state or transition. |
| `copy`       | `content`                                          | `Ctrl+C` on states: the host keeps the copy and sends it to the other editors.                                     |

## Sequence

```
editor ── ready ─────────────▶ host
editor ◀──────────── init ──── host        (text, theme, settings)
editor ── edit {text} ───────▶ host        (the user drags, renames, …)
                                host applies a WorkspaceEdit; the document is dirty
editor ◀── documentChanged ─── host        (only when the text differs from what the editor sent)
```

The host answers an `edit` it applied itself with no `documentChanged`; the editor ignores a
`documentChanged` whose text equals the last text it sent.

## Copy and paste

`content` is a string: a diagram file as JSON (ADR 0028) with the copied states and the transitions
between them. A receiver ignores a message whose `content` is not such a file of the current format
version with at least one state. The extension keeps the last copy of any editor in memory, never in
a file, a setting or the system clipboard, so it is gone when the window closes. It sends it on as it
is to the other open editors, and to a new one right after `init`. A `clipboard` message changes no
document: the editor changes its diagram only when the user pastes.

```
editor A ── copy {content} ──────▶ host
editor B ◀── clipboard {content} ── host        (every other editor)
editor C ── ready ───────────────▶ host
editor C ◀── init, clipboard ────── host
```

## Theme

`init` carries the theme kind and `theme` follows every change of the colour theme, live. The editor
picks its light, dark or high-contrast token set from it (`Theme.setHost`; there is no light
high-contrast set, so `high-contrast-light` uses light). On top, the page is marked `data-host="vscode"`
and `src/styles.scss` takes the canvas background (`--vscode-editor-background`), the text colour
(`--vscode-foreground`), the font (`--vscode-font-family`) and the focus ring (`--vscode-focusBorder`)
from the workbench; the node and status colours stay Ariadne's.

## The embedded build

`pnpm --filter @ariadne/web build:embedded` builds the editor for the webview into
`apps/web/dist/embedded`; the extension copies it to `dist/webview`.

- **Relative URLs**: `<base href="./">`, no hashes in file names. The host replaces the base with the
  webview URI of the folder (`webview.asWebviewUri`), so the `.wasm` files, which the app reads
  relative to the base, load from the same place.
- **No inline scripts**: critical CSS is not inlined. The host adds a nonce to every `<script>` and
  `ngCspNonce` to `<app-root>`, so Angular's own style elements carry it too. The policy is
  `default-src 'none'`; scripts by nonce and `'wasm-unsafe-eval'`; styles from the extension and
  inline (f-flow sets styles at run time); images, fonts and `fetch` only from the extension.
- **No service worker** (the app has none).
- **Embedded mode** (`EditorHost.embedded`): no file actions, export menu, tab bar, theme toggle
  or undo/redo buttons; the editor's own undo history is off and Ctrl+Z, Ctrl+S, Ctrl+O are left to
  VS Code, which undoes and saves the document.
