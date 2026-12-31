---
name: ariadne
description: Work with MassTransit saga diagrams (*.saga.yaml) using the ariadne CLI. Use when the user wants to document, draw, review or check a MassTransit saga state machine (a class derived from MassTransitStateMachine<T>), turn its C# into a diagram or a diagram into C#, check that a diagram and its code still agree, lint a *.saga.yaml file, or export a saga as Mermaid, SVG, PNG or a Markdown page.
license: MIT OR Apache-2.0
compatibility: Needs the ariadne command (Node 22 or later); the skill says how to install it.
---

# Ariadne: saga diagrams for MassTransit

Ariadne keeps a MassTransit saga state machine as a small YAML file (`*.saga.yaml`) next to the code: states,
transitions on events, and what each state does on entry. Diagrams are documentation; nothing is executed. The
`ariadne` command checks them, converts them to and from C#, compares them with the code, and draws them.

## Before you start

Check that the command is there:

```sh
ariadne --version
```

If it is not, install it from the newest release (Node 22 or later), after asking the user:

```sh
npm install -g https://github.com/GravionLabs/ariadne/releases/latest/download/ariadne-cli.tgz
```

In a clone of the Ariadne repository itself, use `node apps/cli/dist/ariadne.mjs` (build it with
`pnpm --filter @gravionlabs/ariadne build`).

Exit codes, for every command: `0` all good, `1` findings (errors, differences, no saga found), `2` wrong usage
or a file that cannot be read or written. Treat `1` as a result to report, not as a crash.

## The commands

| Task                               | Command                                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------------------------ |
| Check a diagram                    | `ariadne lint <file\|dir…> [--format text\|json\|github] [--max-warnings <n>]`             |
| C# → diagram                       | `ariadne import <file.cs\|dir…> [-o <dir>] [--format yaml\|json] [--merge]`                |
| Diagram → C#                       | `ariadne generate <file.saga.yaml> [-o <dir>] [--force]`                                   |
| Do code and diagram agree?         | `ariadne diff <file.saga.yaml> <file.cs\|dir…> [--class <name>] [--format text\|json\|md]` |
| What changed between two versions? | `ariadne diff <old> <new> [--format text\|json\|md]`                                       |
| What changed against a branch?     | `ariadne diff --base <git ref> <file.saga.yaml> [--format text\|json\|md]`                 |
| YAML ↔ JSON                        | `ariadne convert <file\|dir…> --to json\|yaml [-o <file\|dir>] [--force] [--merge]`        |
| Draw it                            | `ariadne export <file\|dir…> --format mermaid\|plantuml\|svg\|png\|md [-o <file\|dir>]`    |

Every command that reads a diagram accepts `*.saga.yaml` and `*.saga.json`, and `-` for the standard input.
`ariadne --help` shows the same, with details.

`lint`, `export` and `convert` also take directories, mixed with files if you like: every `*.saga.yaml`,
`*.saga.yml` and `*.saga.json` below one, without `bin/`, `obj/`, `node_modules/` and folders starting with a dot. A
file given twice is handled once; a directory without a diagram is one line on standard error and exit 1. To check a
whole repository, run `ariadne lint .`.

### lint

Reports modelling mistakes, one per line: `file:line:column: severity: message [element] (rule)`; `line` and
`column` (from 1) are where the state or transition is written, and a finding about the whole diagram starts with
`file:` alone. Severities are `error`
(the file cannot be used: fix it), `warning` (probably a mistake, e.g. `dead-end`: a state with no way to a final
state; `ambiguous-event`: one event leaves a state twice without a guard) and `info` (hints, e.g.
`naming-event`: events are past tense). Use `--format json` to read the findings in code: a list of
`{ file, invalid, findings: [{ severity, code, message, elementId, element, line, column }] }` (the last four
only for a finding about an element), where `invalid` is the parse
error of a file that is not a diagram at all. Exit 1 when there are errors, or more warnings than
`--max-warnings`. In a GitHub Actions workflow use `--format github`: each finding is a workflow command and shows
as an annotation on the file and line (run it from the repository root), e.g. as the step
`- run: ariadne lint --format github docs/`. Every rule, with its severity and how to fix it, is listed in the user guide:
<https://gravionlabs.github.io/ariadne/guide/reading#lint-rules>. After you write or change a diagram, lint it and
fix what it reports before you finish.

### import

Reads `MassTransitStateMachine<T>` classes from C# files and folders (a folder is read with every `*.cs` below it,
without `bin/`, `obj/` and generated files; pass the project folder, so partial classes, base classes and extension
methods are found) and writes one `<ClassName>.saga.yaml` per saga. **An existing diagram is replaced**: when one is
there already, pass `--merge`. It keeps what a person wrote (the fields `convert --merge` keeps, see below; a
`saga.source` set by the VS Code extension is lost), lists removed elements on standard error (tell the user) and
leaves a file that is not a diagram alone (exit 1). What the diagram cannot show is printed on
standard error with file and line, for example code in `.Then(...)`, `WhenLeave`, `Switch`, or a request, timeout or
routing slip on the way into the final state. Those are not errors: tell the user what was left out. Messages sent or
published before `.Finalize()` are read: each different list of messages gives a final state (`end`) of its own, all
named `Final`. Exit 1 if no saga was found.

### generate

Writes the state machine, the saga instance and the message contracts as C#. The code targets MassTransit 8.x (CI
compiles the C# generated from the sample diagrams against the newest 8.x), and `import` is tested with sagas written
for 8.x; it reads the syntax of a state machine. MassTransit 9 is not checked yet
([Feature #741](https://github.com/GravionLabs/ariadne/issues/741)), and neither are versions before 8: tell a user
on one of them. The code compiles,
but it is a starting point: message properties and guards are `TODO`s, and what the diagram cannot say (a
transition without an event, a compensation's undo action) is reported on standard error. When one of the target
files exists, nothing is written (each is named on standard error, exit 1). Never overwrite the user's existing saga
code with generated files: do not pass `--force` unless the user asks for it; generate into a new folder and compare.

### convert

Writes a diagram in the other container: `order.saga.yaml` becomes `order.saga.json` next to it (or to `-o`: a
file for one input, a directory for several), and the source stays. A file that is not a diagram is reported and
nothing is written for it (exit 1); an existing target is not overwritten without `--force`. `-` reads the
standard input and writes to `-o` or the standard output, so `curl …/sagas/order | ariadne convert - --to yaml
-o docs/order.saga.yaml` works. For a directory, `-o` names a directory and the subfolders are kept (`-o` itself
is not searched); only a diagram that would be written onto itself is left alone: with `-o` it is written there too,
and `--to yaml` writes `*.saga.yaml` next to a `*.saga.yml` (the next run then reports it as existing). Two diagrams
that would get the same file are reported and the second is not written (exit 1). `--merge` writes over an existing target but keeps what a person wrote there
(descriptions, colors, `eventSource`, `retry`, `timeout`, `compensation`, `direction`, `spacing`): the structure
comes from the input, and elements that are gone are listed on standard error; tell the user about them.

### diff

Compares a diagram with the C# that implements it and lists missing and extra states, transitions, sent and
published messages, one per line, then the number of differences. Exit 1 when they differ. Use `--class` when
the files contain several state machines. It takes files and folders like `import`. It is a good CI step to keep a committed diagram honest.
`--format json` prints `{ "differences": [{ "kind", "change", "message" }] }` (empty when they agree; `change` is
`missing` from the code, `extra` in it, or `changed`), `--format md` a list for a pull request comment, `text` is
the default. The import warnings go to standard error.

```sh
ariadne diff order.saga.yaml src/Orders --format json
```

With two diagrams it compares two versions instead (the second argument is a `*.yaml`, `*.yml` or `*.json`
file): added, removed, renamed and changed states, transitions, events, activities, requests, timers, routing
slips and ignores, then direction, spacing, color, description, retry, timeout and other notes and settings.
Exit 1 when they differ or one is not a diagram. `--format md` is a list for a pull request comment, `json` is
for tools, `text` is the default.

```sh
ariadne diff old.saga.yaml new.saga.yaml --format md
```

With `--base <git ref>` and one diagram, the old version is read from git and compared with the file in the working
tree; output, formats and exit codes are those of two versions. A file the ref does not have is reported as a new
diagram in one line (exit 1; `json` is `{ "newDiagram": true, "message", "structure": [], "other": [] }`). Outside a
repository, with an unknown ref or without `git` it prints one line and exits with 2.

```sh
ariadne diff --base origin/main docs/order.saga.yaml --format md
```

### export

`mermaid`, `plantuml`, `svg` and `md` (a documentation page with the diagram, the states and the messages) of one file go to
standard output unless `-o` is given; `png` needs `-o`.
With a directory or several files, `-o <dir>` is required: one file per diagram, named after the diagram file
(`order.saga.yaml` → `order.svg`, `.png`, `.md`, `.mmd`, `.puml`), in the same subfolder as below the given directory. Two
diagrams that would get the same file are reported and the second is not written (exit 1). To **look at a diagram yourself** (if you can read images),
export a PNG and open it:

```sh
ariadne export order.saga.yaml --format png -o /tmp/order.png
```

## Writing a diagram by hand

Follow the format exactly; the full reference is
<https://gravionlabs.github.io/ariadne/specs/diagram-format>, and the JSON Schema is
<https://raw.githubusercontent.com/GravionLabs/ariadne/main/docs/specs/saga.schema.json>.

```yaml
version: 3
name: Order saga
direction: top-bottom
nodes:
  - id: start-1
    type: start
    name: Initial
  - id: state-1
    type: state
    name: Charging payment
    activities:
      - command: ChargePayment
  - id: state-2
    type: state
    name: Shipping
    activities:
      - event: OrderAccepted
  - id: end-1
    type: end
    name: Completed
edges:
  - id: edge-1
    source: start-1
    target: state-1
    event: OrderSubmitted
    eventSource: Shop API
  - id: edge-2
    source: state-1
    target: state-2
    event: PaymentCharged
  - id: edge-3
    source: state-2
    target: end-1
    event: OrderShipped
```

The rules that matter most:

- Node `type` is `start`, `state`, `end`, `any` (transitions leaving it apply in every state) or `join` (waits
  until the events of all transitions into it have arrived; its `name` is the composite event).
- **Activities belong to states**, never to transitions: entering a state runs them (`WhenEnter`). Each is
  `command: Name` (send, imperative: `ChargePayment`) or `event: Name` (publish, past tense: `PaymentCharged`).
  A final state (`end`) can have `activities` too: the messages sent on the way out (`.Publish(…).Finalize()`).
  The initial state, `any` and `join` have none.
- A transition has `source`, `target`, and normally an `event`; `guard` (free text) tells apart several
  transitions on one event; `eventSource` names where an external event comes from.
- Requests: `requests: [{ request: ValidateAddress, timeout: 30s }]` on a state; its answers are the events
  `ValidateAddress.Completed`, `.Faulted` and `.TimeoutExpired`. Timeouts:
  `timers: [{ schedule: PaymentTimeout, delay: 5m }]` on a state, and a transition on the event `PaymentTimeout`.
- Ids are unique; every `source`/`target` is a node id. There are no positions: the layout is computed.

## Typical jobs

- **Document an existing saga:** `ariadne import --merge` its C# files into the docs folder, `ariadne lint` the result,
  report the import warnings, and `ariadne export --format md` (or `svg`) for a page. Commit the `*.saga.yaml`.
- **Design a saga from a description:** write the YAML, lint until it is clean (no errors, warnings explained),
  look at the PNG, then `ariadne generate` into a new folder if the user wants code.
- **Check that code and diagram agree:** `ariadne diff`; to keep it that way, add a CI step that runs
  `ariadne lint` and `ariadne diff` and fails on exit code 1.
- **Let the user edit visually:** the editor runs in the browser at <https://gravionlabs.github.io/ariadne/app/>
  (files stay on their machine) and in VS Code (the Ariadne extension).
