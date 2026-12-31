# ariadne: the command line of Ariadne

Check, export and convert [MassTransit](https://masstransit.io) saga diagrams (`*.saga.yaml`) to and from C#,
locally and in CI. Documentation: <https://gravionlabs.github.io/ariadne/>.

`generate` targets MassTransit 8.x, and CI compiles the C# generated from the sample diagrams against the newest 8.x.
`import` reads the syntax of a state machine and is tested with sagas written for 8.x. MassTransit 9 is not checked
yet ([Feature #741](https://github.com/GravionLabs/ariadne/issues/741)), and neither are versions before 8.

## Install

Node 22 or later. The newest release:

```sh
npm install -g https://github.com/GravionLabs/ariadne/releases/latest/download/ariadne-cli.tgz
# or: pnpm add -g https://github.com/GravionLabs/ariadne/releases/latest/download/ariadne-cli.tgz
```

A given version: `…/releases/download/v<version>/ariadne-cli-<version>.tgz`.

The package is named `@gravionlabs/ariadne`; it was `@ariadne/cli` before. Both bring the command `ariadne`, so if you
have `@ariadne/cli` installed globally, remove it first: `npm uninstall -g @ariadne/cli` (or
`pnpm remove -g @ariadne/cli`).

## Use

```sh
ariadne lint docs/                                   # every diagram below docs/, exit 1 on errors
ariadne lint --format json --max-warnings 0 order.saga.yaml
ariadne lint --format github docs/                   # annotations in GitHub Actions
ariadne export order.saga.yaml --format svg -o order.svg   # mermaid | plantuml | svg | png | md
ariadne export docs/ --format svg -o site/sagas      # one picture per diagram
ariadne generate order.saga.yaml -o src/Orders       # diagram -> C#
ariadne import src/Orders -o docs                    # C# -> diagram (files or folders)
ariadne import src/Orders -o docs --merge            # again, keeping what a person wrote in the diagrams
ariadne diff docs/order.saga.yaml src/Orders          # diagram against C#, exit 1 when they differ
ariadne diff docs/order.saga.yaml src/Orders --format json  # the same for a script (or md)
ariadne diff old.saga.yaml new.saga.yaml --format md  # two versions of a diagram, exit 1 when they differ
ariadne diff --base origin/main docs/order.saga.yaml  # against the version in git
ariadne convert docs/order.saga.yaml --to json       # writes docs/order.saga.json, keeps the source
ariadne convert docs/ --to json                      # every diagram below docs/
curl https://host/sagas/order | ariadne convert - --to yaml -o docs/order.saga.yaml
ariadne convert order.saga.json --to yaml --merge    # keep descriptions, colors, eventSource, ... in order.saga.yaml
```

Every command that reads a diagram takes `*.saga.yaml` and `*.saga.json`, and `-` for the standard input.
`convert` never overwrites a target without `--force`; `--merge` writes over it and keeps what a person wrote
there (the rules are in `docs/specs/diagram-merge.md`), listing the elements that are gone on the standard
error.

`generate` writes nothing when one of its target files exists already: it names each of them on the standard error and
exits with 1. `--force` overwrites them, also what you have filled in.

`import` replaces an existing diagram. `import --merge` keeps what a person wrote in it, by the same rules as
`convert --merge`, lists the removed elements and leaves a file that is not a diagram alone (exit 1). It looks only at
the target in the chosen `--format`. `import --format json` writes `*.saga.json` instead of `*.saga.yaml`.

`import` and `diff` read a folder with every `*.cs` below it (not `bin/`, `obj/`, `*.g.cs`, `*.Designer.cs`), so base
classes and extension methods in other files are found.

`lint`, `export` and `convert` take directories too, also mixed with files: every `*.saga.yaml`, `*.saga.yml` and
`*.saga.json` below one, without `bin/`, `obj/`, `node_modules/` and folders starting with a dot. A file given twice
is handled once. A directory without a diagram is reported in one line, and the exit code is 1.

- `export` of a directory or of several files needs `-o <dir>` and writes one file per diagram, named after the
  diagram file (`order.saga.yaml` → `order.svg`, `.png`, `.md` or `.mmd`), in the same subfolder as below the given
  directory.
- `convert` writes each file next to its diagram, or into `-o <dir>` with the same subfolders (`-o` itself is not
  searched). A diagram found in a directory that is in the wanted container already is not written onto itself.
  `--force` and `--merge` work as for files.
- When two diagrams would get the same file (`a.saga.yaml` and `a.saga.json`), the second is reported and not
  written (exit 1).

`diff` has three forms. With exactly two arguments of which the second is a `*.yaml`, `*.yml` or `*.json` file, it
compares two versions of a diagram and lists what was added, removed, renamed or changed; otherwise the arguments
after the first are C# files or directories, and `--class` picks the state machine. With `--base <git ref>` and one
diagram, the version of the file at that branch, tag or commit is the old one and the file in the working tree the
new one; a file the ref does not have is reported as a new diagram in one line (exit 1). It needs `git`. All forms take
`--format text|json|md` (`text` is the default; `md` is a list for a pull request comment, with the names as code).
For a diagram and C#, `json` is `{ "differences": [{ "kind", "change", "message" }] }`, empty when they agree
(see [Comparing two versions](../../docs/guide/import-and-generate.md#comparing-two-versions-of-a-diagram)).

`lint` prints one finding per line. A finding about a state or a transition starts with the line and column
(both from 1) where the file writes its name or event (else its id); one about the whole diagram, or about a
file that is not a diagram, starts with the file alone:

```text
order.saga.yaml:12:11: error: “Orphan” cannot be reached from the initial state. [Orphan] (unreachable-state)
order.saga.yaml: error: The saga has no initial state. (no-initial-state)
```

With `--format json` such a finding has `line` and `column` next to `severity`, `code`, `message`, `elementId`
and `element`.

With `--format github` each finding is a GitHub Actions
[workflow command](https://docs.github.com/actions/reference/workflows-and-actions/workflow-commands), so a pull
request shows it as an annotation on the file and line. An error is `::error`, a warning `::warning`, a hint
`::notice`, with the code of the finding as its title; a file that is not a diagram is one `::error` without a title,
with its position when it is known. The summary line follows as plain text, and the exit codes and `--max-warnings`
work as with the other formats. GitHub finds the file by its path from the root of the repository, so run the command
there; the standard input has no file, so its findings carry none. As a step of a workflow:

```yaml
- name: Lint the saga diagrams
  run: |
    npm install -g https://github.com/GravionLabs/ariadne/releases/latest/download/ariadne-cli.tgz
    ariadne lint --format github docs/
```

```text
::error file=docs/order.saga.yaml,line=12,col=11,title=unreachable-state::“Orphan” cannot be reached from the initial state.
```

`ariadne --help` lists every option. Exit codes: 0 all good, 1 findings, 2 wrong usage or a file that cannot be
read or written.

Licence: MIT OR Apache-2.0. The PNG export uses the DejaVu fonts, which come with their own licence (`dist/DejaVu-LICENSE.txt`).
