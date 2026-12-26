# 0010 — Mermaid export as `stateDiagram-v2`

## Status

Accepted

## Context

Sagas are state machines, so Mermaid's `stateDiagram-v2` maps almost one to one to the model, and
GitHub renders it in READMEs and wikis.

## Decision

`diagramToMermaid()` (`packages/export/src/mermaid.ts`) writes:

- `direction TB` / `LR` from the diagram.
- The initial state as `[*] --> First`.
- **Final states as named states followed by `--> [*]`.** An alias pointing to `[*]` would render as
  the bare end marker and lose the name.
- **Decisions as plain states** with several transitions. `<<choice>>` renders as an unlabelled
  diamond, which hides the name and the activities.
- Ids: the name with every character other than letters, digits and `_` replaced by `_`, unique
  case-insensitively and never a Mermaid keyword. Names that differ from their id are declared
  `state "Name" as id`.
- Transition labels `Event / Send A, Publish B`: the activities are those of the target state, as
  they run on entering it. Events from outside are marked `(from Shop API)`.
- Compensation transitions are labelled `compensate: …`; states that have a compensation are in the
  `compensation` class (amber, as in the editor).
- `"`, `;` and `:` in names, labels and notes become `#quot;`, `#59;` and `#58;`: a note ends at a colon,
  and the whole diagram is then not drawn (#759).

The top bar has one **Export** menu (SVG, PNG, Copy Mermaid, Mermaid, Mermaid in Markdown) instead of a button per format. Mermaid is copied to the clipboard or saved as `.mmd` or `.md` (a fenced block), through
`FileStorage.exportFile()`.

## Consequences

- Mermaid has no styling for individual transitions, so the compensation marker is the label text.
- Output is checked in a snapshot test, and every sample's export is parsed with Mermaid's own parser
  (`packages/export/src/mermaid-parse.spec.ts`).
