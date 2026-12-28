# Exports

The **Export** menu in the top bar:

| Entry                        | Result                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| SVG, PNG                     | The diagram as an image (PNG at 2×, smaller if that would be over 16 384 px). Saved through the file dialog. |
| Copy Mermaid                 | Mermaid state-diagram text on the clipboard.                                                                 |
| Mermaid, Mermaid in Markdown | `.mmd` text, or a fenced block in a `.md` file, for READMEs and wikis.                                       |
| Markdown page                | A page about the saga: states, transitions, messages (`.docs.md`).                                           |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/export-menu-dark.png">
  <img alt="The Export menu open: Image (SVG, PNG), Mermaid (copy, text, in Markdown) and Documentation (a Markdown page)" src="../images/guide/export-menu-light.png">
</picture>

![An exported SVG opened in a browser: the order saga with its states, transitions, events and activities](../images/guide/exported-svg.png)

![The Markdown page of the order saga as a document: its title and description, the diagram as Mermaid text, and a table of its states](../images/guide/exported-markdown.png)

In VS Code, **Ariadne: Export Diagram…** (a button in the diagram editor's title bar, or the Command Palette) saves the
SVG, PNG, Mermaid or Markdown page next to the diagram, or in the folder of `ariadne.export.folder`, and copies Mermaid or
Markdown to the clipboard. The Markdown preview draws a saga from a fenced block, or from a file:

````markdown
```saga
version: 3
nodes: []
```

![The order saga](order.saga.yaml)
````

From the command line, for CI and docs builds (install it from a release: `npm install -g
https://github.com/GravionLabs/ariadne/releases/latest/download/ariadne-cli.tgz`, Node 22 or later):

```sh
ariadne export order.saga.yaml --format svg -o order.svg     # mermaid | plantuml | svg | png | md
ariadne export docs/ --format svg -o site/sagas              # one picture per diagram below docs/
ariadne lint docs/ --max-warnings 0                          # exit code 1 on errors
ariadne convert docs/ --to json                              # every diagram below docs/
```

`lint`, `export` and `convert` take files and directories, also mixed: a directory stands for every `*.saga.yaml`,
`*.saga.yml` and `*.saga.json` below it, without `bin/`, `obj/`, `node_modules/` and folders starting with a dot. A
file given twice is handled once, and a directory without a diagram is reported in one line with exit code 1.

`export` of a directory or of several files needs `-o <outdir>` and writes one file per diagram, named after the
diagram file (`order.saga.yaml` → `order.svg`, `.png`, `.md`, `.mmd` or `.puml`), in the same subfolder as below the given
directory. `convert` writes next to each diagram, or into `-o <outdir>` with the same subfolders; `--force` and
`--merge` work as for files. When two diagrams would get the same file (`a.saga.yaml` and `a.saga.json`), the second
is reported and not written, and the exit code is 1.

A finding of `lint` about a state or a transition starts with its place in the file, `<file>:<line>:<column>:`, so
a terminal or a CI log can lead to it; one about the whole diagram starts with `<file>:`:

```text
docs/order.saga.yaml:12:11: error: “Orphan” cannot be reached from the initial state. [Orphan] (unreachable-state)
```

`--format json` gives the same place as `line` and `column`.

`--format github` prints each finding as a GitHub Actions workflow command (`::error`, `::warning` or, for a hint,
`::notice`), so it shows as an annotation on that line of the pull request. A summary line follows, and the exit codes
and `--max-warnings` are the same. Run it from the root of the repository, because GitHub finds the file by its path
from there. A workflow step:

```yaml
- name: Lint the saga diagrams
  run: |
    npm install -g https://github.com/GravionLabs/ariadne/releases/latest/download/ariadne-cli.tgz
    ariadne lint --format github docs/
```

`--format plantuml` writes a PlantUML state diagram (`.puml`) with the same content as the Mermaid text, for Confluence,
AsciiDoc and other documentation that is built with PlantUML; it is a format of the command line only. PlantUML has no
keyword for a diagram that runs upwards or to the left, so there each transition says its direction.

An image export shows the diagram as it is drawn; the title and description come from the saga's details.

## Text alternatives

A picture is no use to someone who cannot see it, so the exports say what is in it (WCAG 1.1.1):

- **SVG** has a `<title>` (the saga's name, or "Saga diagram") and a `<desc>` (the saga's description, then a
  sentence such as _5 states and 7 transitions, from Initial to Completed or Cancelled._), and is marked
  `role="img"`, so a screen reader reads them when the SVG is on a page.
- **Mermaid** text has `accTitle` and `accDescr` with the same words; GitHub draws them into the title and
  description of the diagram it renders. The **Markdown page** has them in its diagram, and its tables have header
  rows.
- The **Markdown preview in VS Code** gives the image the same words as its `alt` text.
- **PNG** has no text alternative of its own: a file of pixels cannot carry one. Where the picture goes into a
  document, give it an `alt` text there, or use the SVG or the Markdown page instead.
