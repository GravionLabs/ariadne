# Ariadne in VS Code

The VS Code extension opens `*.saga.yaml` files as diagrams, next to the C# that implements them. The file stays a
normal text document, so save, undo, git and "Open with Text Editor" work as always. The extension also imports
and generates C#, shows where a diagram and its code have drifted apart, exports, and draws sagas in the Markdown
preview. Every command and setting is listed in [the extension's README](../../apps/vscode/README.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/vscode-editor-and-code-dark.png">
  <img alt="VS Code with an order saga open as a diagram on the left and the C# that implements it on the right; above the state machine class a CodeLens reads Open saga diagram" src="../images/guide/vscode-editor-and-code-light.png">
</picture>

## Install

1. Install [Ariadne from the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=gravionlabs.ariadne-vscode), either
   - in VS Code: search for **Ariadne** in the Extensions view, or
   - in a terminal: `code --install-extension gravionlabs.ariadne-vscode`.
2. Open a folder with a `*.saga.yaml` file, or run **Ariadne: New Saga Diagram** from the Command Palette.

Without the Marketplace, download `ariadne-vscode-<version>.vsix` from the
[latest release](https://github.com/GravionLabs/ariadne/releases/latest) and run
`code --install-extension ariadne-vscode-<version>.vsix`, or choose **Install from VSIX…** in the "…" menu of the
Extensions view. A file is not updated by itself: install the newer one over the old one.

To remove it, uninstall "Ariadne" in the Extensions view. For YAML completion and validation while you edit the text, also install the
[Red Hat YAML extension](https://marketplace.visualstudio.com/items?itemName=redhat.vscode-yaml); Ariadne
contributes the schema for it.

## Work next to the code

When a diagram names its C# file (`saga.source`), saving either one compares them. A difference is a warning in
the **Problems** panel on both files, and a quick fix on the C# or the diagram updates the diagram from the code
or opens a diff. A diagram that cannot be read is listed there too, on its line.

Import, this comparison and **Go to code** read the C# file together with the other C# files of its project: the folder
of the nearest `.csproj` (else the workspace folder), without `bin/`, `obj/` and generated files. That is how a state
machine behind a base class or with extension methods in another file is read.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/vscode-problems-dark.png">
  <img alt="The Problems panel of VS Code listing an error in a diagram that cannot be read, and a warning on both the C# and the diagram that a transition from Shipping to the final state is in the code but not in the diagram" src="../images/guide/vscode-problems-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/vscode-drift-quick-fix-dark.png">
  <img alt="The Quick Fix menu on the state machine class in the C# file, offering Update diagram from code and Open diff" src="../images/guide/vscode-drift-quick-fix-light.png">
</picture>

**Ariadne: Show Changes Since Last Commit** (Command Palette, or the title bar of the diagram editor) says what
changed in the open diagram compared with its version in `HEAD`, saved or not. It opens a read-only document with
the structural changes and the other changes, in the words of [`ariadne diff`](../../apps/cli/README.md). There is a message instead
for a diagram that is new, is in no git repository or has no changes; a change of formatting or comments only is none.
The old version is read through the Git extension of VS Code, so it needs git to be
installed, that extension to be on (`git.enabled`) and a trusted workspace.

**Ariadne: Export Diagram…** asks for the format, then saves the file next to the diagram or copies the text.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/vscode-export-quick-pick-dark.png">
  <img alt="The diagram editor with the list of exports of Ariadne: Export Diagram open at the top: SVG image, PNG image, Markdown page and Mermaid diagram to save, and Mermaid diagram and Markdown page to copy" src="../images/guide/vscode-export-quick-pick-light.png">
</picture>

The Markdown preview draws a saga from a fenced block, or from a file, as an image of the diagram.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/vscode-markdown-preview-dark.png">
  <img alt="A Markdown file beside its preview: the fenced saga block in the text, and the order saga drawn as a diagram in the preview" src="../images/guide/vscode-markdown-preview-light.png">
</picture>

## Next

- Import a state machine: a CodeLens above the class says **Import as saga diagram** ([import and generate](import-and-generate.md)).
- Model a saga: [modelling](modelling.md).
- Export: [exports](exports.md); in VS Code use **Ariadne: Export Diagram…**.
