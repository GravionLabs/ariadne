---
name: ariadne
description: Work with MassTransit saga diagrams (*.saga.yaml) using the ariadne CLI. Use to document, draw, lint or export a saga state machine, turn its C# into a diagram or back, or check that both agree.
license: MIT OR Apache-2.0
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

| Task                                                           | Command            |
| -------------------------------------------------------------- | ------------------ |
| Check a diagram                                                | `ariadne lint`     |
| C# → diagram                                                   | `ariadne import`   |
| Diagram → C#                                                   | `ariadne generate` |
| Compare a diagram with its code, an older version or a git ref | `ariadne diff`     |
| YAML ↔ JSON                                                    | `ariadne convert`  |
| Draw it                                                        | `ariadne export`   |

`ariadne --help` shows the arguments, options and formats of each: read it before you call one.

### lint

One finding per line: `file:line:column: severity: message [element] (rule)`. Every rule, with its severity and how
to fix it, is listed in the user guide: <https://gravionlabs.github.io/ariadne/guide/reading#lint-rules>. After you
write or change a diagram, lint it and fix what it reports before you finish.

### import

**An existing diagram is replaced**: when one is there already, pass `--merge`. It keeps what a person wrote (a
`saga.source` set by the VS Code extension is lost) and lists removed elements on standard error: tell the user.
What the diagram cannot show is printed on standard error with file and line, for example code in `.Then(...)`.
Those are not errors: tell the user what was left out. Each different list of messages sent or published before
`.Finalize()` gives a final state (`end`) of its own, all named `Final`.

### generate

Writes the state machine, the saga instance and the message contracts as C#. The code targets MassTransit 8.x: tell
a user on another version. The code compiles,
but it is a starting point: message properties and guards are `TODO`s, and what the diagram cannot say (a
transition without an event, a compensation's undo action) is reported on standard error. When one of the target
files exists, nothing is written (each is named on standard error, exit 1). Never overwrite the user's existing saga
code with generated files: do not pass `--force` unless the user asks for it; generate into a new folder and compare.

### convert

With `--merge`, elements that are gone from an existing target are listed on standard error: tell the user about
them.

### diff

A diagram against the C# that implements it, a good CI step to keep a committed diagram honest:

```sh
ariadne diff order.saga.yaml src/Orders --format json
```

Two versions of a diagram:

```sh
ariadne diff old.saga.yaml new.saga.yaml --format md
```

A diagram against its version at a git ref:

```sh
ariadne diff --base origin/main docs/order.saga.yaml --format md
```

### export

To **look at a diagram yourself** (if you can read images), export a PNG and open it:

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
