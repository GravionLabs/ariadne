# Import and generate C#

Ariadne converts in both directions and can check that the two still agree. Everything runs in your browser (or on
your machine, for the command line): source code is never sent anywhere.

## MassTransit versions

- **Generate:** the code targets MassTransit 8.x. CI generates C# from the sample diagrams and compiles it against the
  newest 8.x.
- **Import:** the importer reads the syntax of a state machine; it does not load MassTransit or compile your code. It
  is tested with sagas written for 8.x.
- **Other versions:** MassTransit 9 is not checked yet, neither the generated code nor the import; that is part of
  [Feature #741](https://github.com/GravionLabs/ariadne/issues/741). Versions before 8 are not checked either.

## Import from C#

**Import C#…** takes one or more `.cs` files, finds the classes derived from `MassTransitStateMachine<T>` and shows
what it found. Pick a saga and choose **Open as new diagram**.

What is read: `Initially`, `During`, `DuringAny`, `WhenEnter` and `Finally`; `When(Event)` with an optional filter (shown as a
guard); `If` and `IfElse` (a transition for each branch, each with its guard; a `TransitionTo` after an `If` is the
one way out, since the saga passes through the branch's state; what a branch sends, publishes, requests, schedules,
unschedules or starts as a routing slip is shown on the state the branch leads into, and what a branch without a
transition of its own does before such a `TransitionTo` is shown as always, with a warning); `TransitionTo`, `Finalize` and
`Ignore`; `Send` and `Publish` (shown as activities of the target state; see below for the final state); `Request` with its answers
`Name.Completed`, `.Faulted` and `.TimeoutExpired`, and `Name.Completed2` and `.Completed3` of a request with
several response types; `Schedule` and `Unschedule` with `Name.Received` or `Name.AnyReceived`;
`CompositeEvent` (a join); a routing slip built with `RoutingSlipBuilder` in `Then`/`ThenAsync`, with Courier's
`RoutingSlipCompleted` and `RoutingSlipFaulted` shown as `Name.Completed` and `Name.Faulted` of the slip the state
started (the name is a `// Routing slip: Name` comment, else the builder's variable; an activity compensates when its
line ends in `// compensates`); helper methods of the same class or a base class, also ones the constructor calls as a statement, and extension
methods (static methods with a `this` parameter, or methods of a C# 14 `extension(Type receiver) { … }` block), six
levels deep; calls written as `this.During(…)`; state machines
derived through a base class of their own (`class S : Audited<S>`, with `Audited<T> : MassTransitStateMachine<T>`),
whose base is read first; state machines, base classes and extension methods
in classes nested in other classes, at any depth (a nested base class is found from inside its outer class or by its
qualified name, and an extension method next to the saga goes before one elsewhere; state machines in records or structs
are not read); partial classes spread over several files (classes with the same name in different namespaces or outer
classes are separate sagas, written to `Namespace.Class.saga.yaml`, or `Namespace.Outer.Class.saga.yaml` when the
namespace does not tell them apart);
`Event(() => E, x => x.CorrelateById(...))`.

**Messages on the way into the final state** (`When(OrderShipped).Publish(…).Finalize()`) are shown on the final state.
Transitions that send and publish the same messages in the same order share one final state; every other list of
messages, and no message at all, gets a final state of its own. All of them are named `Final`. What
`WhenEnter(Final, …)` and `Finally(…)` send and publish belongs to every transition into the final state, after the
messages of the transition itself, in the order of the source. So a final state never
shows a message that one of the transitions into it does not send. Reading a saga again with `--merge` keeps the event
sources of these transitions, also in a diagram of an older Ariadne, which drew one final state for all of them; a color
set on that one is lost and reported.

What is not drawn is listed as a **warning with file and line**:

- code that runs in `Then(...)`, `Catch` and the like, except a routing slip;
- `SubState`: the sub-state is drawn as an ordinary state, without its parent;
- the int form of `InstanceState` (`InstanceState(x => x.CurrentState, Submitted, Processing)`): the state property is
  read, but the mapping of the states to numbers and its order are not kept (generated C# stores the state as a
  `string`);
- `OnMissingInstance` and `InsertOnInitial` in the configuration of an `Event(...)`;
- any other call of the constructor that is not read, such as one of your own that is not a method of the class (calls
  that change nothing in the diagram, such as `SetCompletedWhenFinalized`, stay silent);
- `Fault`, `OnUnhandledEvent`, `Switch`, and `WhenLeave`, `WhenEnterAny`, `WhenLeaveAny`, `BeforeEnter` and `AfterLeave`;
- `TransitionTo` and `Finalize` in `WhenEnter`: a transition without an event is not drawn, so `ariadne lint` may then
  report the target as unreachable;
- a request, a timeout or a routing slip on the way into the final state (also in `WhenEnter(Final, …)` and
  `Finally`), because a final state only sends and publishes messages;
- the messages of `WhenEnter(Final, …)` and `Finally`, when no drawn transition leads into the final state;
- when the handlers of one `CompositeEvent` in several states send different messages before `Finalize()`: the messages
  of all but the first;
- transitions into one state that do different things, because the diagram shows what happens on the state;
- a statement of the constructor that is not a call (a loop, an `if`, a local function), a transition out of the
  final state, the filter of `Ignore(E, filter)` and a state used in `During` but not declared in the given files;
- a member of a `CompositeEvent` that moves the saga on instead of staying in its state;
- a base class that is not in the given files, or base classes that form a cycle;
- a helper or extension method more than six levels deep, and an extension method call that fits several overloads
  with the same number of arguments.

A warning inside a base class or an extension method points at that file. Base classes and extension methods are
only found in the files you give, so pick all the files of the project (the command line and VS Code read whole
folders).

The diagram is a view of the structure, not of every line of code.

The result opens as a new, unsaved diagram. Import never changes your code.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/import-dialog-dark.png">
  <img alt="The import dialog after picking a C# file: it found one saga, OrderStateMachine, with 3 states and 6 transitions" src="../images/guide/import-dialog-light.png">
</picture>

## Generate C#

**Generate C#…** writes a MassTransit state machine, a saga instance and the message contracts. The dialog shows
each file; **Copy file** copies one, **Save all…** writes them into a folder you choose (or one zip, in browsers
without a folder picker).

The generated code is a starting point:

- search for `TODO`: the properties of the messages, and every guard, are left for you;
- what a diagram cannot say, such as a transition without an event, is not generated and is listed in the dialog;
- C# has no marker for a compensation: a compensation transition is written as an ordinary one, the undo action
  of a state is not generated, and the dialog says so. Importing the code gives ordinary transitions back;
- a routing slip is built and executed when its state is entered, with the saga's `CorrelationId` as tracking
  number, one `AddActivity` per activity (the `queue:<name>_execute` addresses are guesses to check) and a
  `// compensates` comment where it applies; a state that waits for the outcomes of two slips is not generated;
- the further responses of a request, `Name.Completed2` and `Name.Completed3`, are not written back: their
  transitions and ignored events are left out, and the dialog says so;
- a timeout is written as `Name.Received`, also one read from `Name.AnyReceived`;
- the messages of a final state are written as `Send` and `Publish` directly before `Finalize()`, on every
  transition into it; those of a final state no generated transition leads into are not generated, and the dialog
  says so;
- names are turned into C# identifiers (`Charging payment` → `ChargingPayment`), and a clash gets a number.

Save generated files where you want them; Ariadne does not overwrite a project unless you tell it to
(`generate --force` on the command line).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/generate-dialog-dark.png">
  <img alt="The generate dialog: tabs for the three files, the C# of the state machine, and the buttons Close, Copy file and Save all" src="../images/guide/generate-dialog-light.png">
</picture>

## In VS Code

The [extension](vscode.md) does the same next to the code:

- **Import:** a CodeLens above a `MassTransitStateMachine<T>` class says **Import as saga diagram** (also
  **Ariadne: Import Saga from C#…**). It writes `<Class>.saga.yaml`, records the C# file in the diagram's
  `saga.source`, and opens it. If the diagram already exists and differs, you see a diff first. The other C# files of
  the project (the folder of the nearest `.csproj`, else the workspace folder) are read too, so base classes and
  extension methods are found; the drift check and **Go to code** do the same.
- **Generate:** **Ariadne: Generate C#** (a button in the diagram editor's title bar) lists the files; pick the ones
  to write and compare changed ones first. The folder and namespace come from the diagram's saga details or the
  `ariadne.generate.*` settings.
- **Drift:** when a diagram names its C# file, saving either one compares them. Differences show in the Problems panel
  on both files, with the quick fixes **Update diagram from code** and **Open diff**. `ariadne.drift.enabled` turns it off.
- **Go to code:** in the inspector, the button on a state or transition opens the C# at that place. The CodeLens above
  a class that has a diagram reads **Open saga diagram**.

## Command line

```sh
ariadne generate order.saga.yaml -o src/Orders       # diagram -> C#
ariadne import src/Orders -o docs                    # C# -> diagram
ariadne import src/Orders -o docs --merge            # again, keeping what a person wrote
ariadne diff docs/order.saga.yaml src/Orders          # exit code 1 when they differ
```

`generate` writes nothing when one of its target files exists already, for example a state machine in which you have
filled in a `TODO`: it names each existing file on the standard error and exits with 1. `--force` overwrites them.

`import` without `--merge` replaces an existing diagram, with everything a person added to it. `import --merge` writes
a missing file as usual and merges into an existing one by the [merge rules](../specs/diagram-merge.md): the structure
comes from the code; the diagram's name and description, direction, spacing, per state description, color, retry,
timeout and compensation, and per transition `eventSource` and `kind` stay as they are in the file. Removed states and
transitions are listed on the standard error. The `saga` block comes from the code, so a `saga.source` that the VS Code
extension has set is lost, and so are YAML comments. An existing file that is not a diagram is left alone and named on
the standard error; the other sagas are still written, and the exit code is 1. Only the file in the chosen `--format`
is looked at: an `Order.saga.yaml` is not merged into an `Order.saga.json`.

Both take files and folders. A folder is read with every `*.cs` below it, except `bin/`, `obj/`, `node_modules/`,
folders starting with a dot, `*.g.cs` and `*.Designer.cs`, so base classes and extension methods in other files are
found. After 2,000 files it stops with a warning.

`diff` lists the states, transitions, sent and published messages, ignored events, and the message type and
correlation of events that exist only on one side. Names are compared as C# identifiers; guards, layout, colours and
descriptions are not compared. Messages of a final state are compared per transition into it, not per state, so one
final state and several with the same messages are equal. Because guards are not compared, messages swapped between
two guarded branches are not noticed. Put `ariadne diff` in your CI to notice when the diagram and the code drift apart.

`--format` is `text` (the default), `json` or `md`:

```sh
ariadne diff docs/order.saga.yaml src/Orders --format json   # for a script
ariadne diff docs/order.saga.yaml src/Orders --format md     # a list for a pull request comment
```

`json` is one document, `{ "differences": [ … ] }`; each difference has a `kind` (`state`, `transition`, `event`,
`activity`, `ignore` or `routingSlip`), a `change` (`missing` in the code, `extra` in the code, or `changed`) and a
`message`. The list is empty when the two agree. `md` writes the names from the files as code. The warnings of the
import go to the standard error, so the standard output stays valid JSON. When no diagram or state machine can be
compared, the reason goes to the standard error and nothing to the standard output.

## Comparing two versions of a diagram

```sh
ariadne diff old.saga.yaml new.saga.yaml                # what changed in the saga
ariadne diff old.saga.yaml new.saga.yaml --format md    # a list for a pull request comment
```

With exactly two arguments, the second is read as a diagram when it is a file ending in `.saga.yaml`, `.saga.yml`,
`.saga.json`, `.yaml`, `.yml` or `.json`; in every other case the arguments after the first are C# files or
directories. Both containers and older format versions are read.

`diff` lists the added, removed and changed states, transitions, events, activities, requests, timers, routing slips
and ignored events by their names:

- States are matched by their id, so a state renamed in the editor is reported as renamed. A diagram that `import`
  wrote takes its ids from the state names: between two imports, a rename shows as a removed and an added state.
- Transitions are matched by source state, event and guard; one that now leads elsewhere is reported with both targets.
  A changed guard is a removed and an added transition.

Changes of direction, spacing, colour, description, retry and timeout (also event sources, the diagram's name and its
saga details) follow under **Other changes**. `--format` is `text` (the default), `json` or `md`. The exit code is 0
when the two diagrams do not differ, 1 when they do or a file is not a valid diagram, and 2 for wrong usage or a file
that cannot be read. `--class` is only for the C# form.

To compare with the version on another branch, or at a tag or a commit, name it with `--base`:

```sh
ariadne diff --base origin/main docs/order.saga.yaml --format md
```

The file at that ref is the old version, the file in the working tree (also with changes that are not committed) the
new one. Output, formats and exit codes are those of the form with two files; where that form names the old file, this
one writes `origin/main:docs/order.saga.yaml`. A file that does not exist at the ref, also one that was renamed since,
is reported as a new diagram in one line, with the exit code 1; `json` is then
`{ "newDiagram": true, "message": "…", "structure": [], "other": [] }`. Outside a git repository, with an unknown ref
or without `git` on the path, the command prints one line and exits with 2. The ref has to be in the clone: in CI,
fetch it first (with `actions/checkout`, `fetch-depth: 0`). `--base` takes one diagram, not a second one or C# files.

## Why it round-trips

Generating C# from a diagram and importing it again gives the same diagram (the tests check this for every sample).
A guard is the exception: it is free text in the diagram and a `TODO` condition in the code.
