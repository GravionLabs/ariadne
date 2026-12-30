# ADR 0007: Importing C# saga state machines with tree-sitter, in TypeScript

- Status: accepted
- Date: 2026-10-03
- Issues: #78, #83, #84, #85, #86; revised in #626 (#618, #623, #624, #625)
- Builds on: [ADR 0005](0005-activities-on-states.md), [ADR 0006](0006-typescript-monorepo.md)
- Amended by: [ADR 0037](0037-messages-of-a-final-state.md) (activities on the way into the final state are drawn on it)
- See also: [ADR 0031](0031-dotnet-library.md) (a .NET library that reads built state machines; deferred in favour of
  extending this importer, #614)

## Context

Teams already have MassTransit saga state machines (`MassTransitStateMachine<T>`). Ariadne should build
a diagram from them, so the sagas can be documented and diagram and code can be compared. The earlier
plan was a .NET backend with Roslyn. Since the repository is TypeScript only (ADR 0006), the import has
to run in TypeScript too: in the browser (the source code must not leave the machine), in the CLI and CI,
and in the VS Code extension.

## Options

|                     | tree-sitter-c-sharp (WASM), chosen   | Roslyn (.NET)         | MassTransit `GetGraph()`        |
| ------------------- | ------------------------------------ | --------------------- | ------------------------------- |
| Runs in             | browser, Node, VS Code               | a .NET backend or CLI | .NET, loads the user's assembly |
| Runs user code      | no                                   | no                    | **yes**                         |
| Understands         | syntax, and what the given files say | full semantics        | states, events, transitions     |
| Backend for the web | **none**                             | yes                   | yes                             |

## Decision

1. **Parse with `web-tree-sitter` and the grammar `tree-sitter-c-sharp`** (both npm packages; the
   grammar ships `tree-sitter-c_sharp.wasm`). The importer is `@ariadne/masstransit`:
   `importSagas(files, parser)` returns the sagas found (a diagram each, plus where every state and
   transition is in the code) and the warnings (path, line, message). It never throws for a construct it
   does not understand.
2. **What is read, syntactically**
   - Classes derived from `MassTransitStateMachine<T>` (also qualified), directly or through **base classes**
     in the given files (#624): generic bases (`Audited<TState> : MassTransitStateMachine<TState>`), qualified
     and aliased ones (`using Base = …;`), with the type parameters put in. The base is read first, a method of
     the derived class overrides one of the same name, constructors run base first. Abstract classes and
     classes whose instance type is still open are not sagas of their own.
   - **Namespaces** (#618): partial classes are merged across the given files, in any order, within one
     namespace; the same class name in another namespace is another class and another saga, written to
     `Namespace.Class.saga.yaml`. A base class is looked up in the class's own namespace first.
   - **Nested classes** (#762) are read at any depth, as state machines, base classes and extension method classes.
     The same name in another outer class is another class (`Namespace.Outer.Class.saga.yaml` when the namespace
     does not tell them apart). A nested base class is meant only from inside its outer class or by its qualified
     name, so that a nested class never stands in for an external base of the same name elsewhere. Extension
     methods that fit equally: those around the saga, then those of top-level classes.
   - `State` and `Event<T>` properties and fields; `InstanceState(x => x.Prop)`; the correlation written
     in `Event(() => E, x => x.CorrelateById(…) / CorrelateBy(…))`, kept as that call's text.
   - In the constructor: `Initially`, `During(s1, s2, …)`, `DuringAny`, `WhenEnter(S, b => …)`, also
     written as `this.During(…)`. `When(E)` (and `When(E, filter)`, the filter becomes the **guard**)
     followed by `TransitionTo(S)` or `Finalize()`; a handler without either is a transition to itself.
     `Ignore(E)` becomes an ignored event of the state.
   - `If`/`IfElse`: a transition per branch, each with its guard. `Request` with its answers
     `Name.Completed`, `.Faulted` and `.TimeoutExpired` (and `.Completed2`/`.Completed3` of a request with
     several response types, #763); `Schedule`/`Unschedule` with `Name.Received` or `Name.AnyReceived`
     (timers); `CompositeEvent` (a join, #141); a routing slip built with `RoutingSlipBuilder` in
     `Then`/`ThenAsync` and Courier's `RoutingSlipCompleted`/`RoutingSlipFaulted` (ADR 0023).
   - `Send`/`SendAsync` become `command:` and `Publish`/`PublishAsync` `event:` activities of the state the
     transition leads into (or of the `WhenEnter` state), named by the message created: `new T(…)`,
     `Init<T>(…)` or `Publish<T>(…)`. Different activities on transitions into one state are all kept,
     without repeats, with a warning (the diagram simplifies the code, ADR 0005).
   - **Helper methods** of the class and its bases are followed, also ones the constructor calls as a
     statement: a helper that returns a handler, one that wraps one (`Notify(When(E))`) and one given a
     state or event as a parameter; default parameter values are used. **Extension methods** (#625), static
     methods of static classes whose first parameter has `this`, and the methods of their C# 14
     `extension(Type receiver) { … }` blocks (#748), are followed the same way, the receiver standing for
     that parameter; overloads are told apart by the number of arguments. **Six levels deep**
     at most; a deeper call is a warning.
3. **What becomes a warning, with its file and line**: code that runs in `Then`, `Catch` and the like (said
   once per saga), except a routing slip; `Fault`, `OnUnhandledEvent`, `Switch`, `WhenLeave`, `WhenEnterAny`,
   `WhenLeaveAny`, `BeforeEnter`, `AfterLeave`, `Finally`; activities on the way into the final state
   (nothing happens in a final state); different activities on transitions into one state; a constructor
   statement that is not a call; a transition out of the final state; the filter of `Ignore(E, filter)`; a
   state used but not declared; a member of a `CompositeEvent` that moves the saga on; a message type that
   could not be read; a helper more than six levels deep; an extension method call that fits several
   methods; a base class that is not in the given files, or bases that form a cycle. A warning inside a
   base class or an extension method points at that file. Nothing is left out without a warning (#615).
4. **Folders** (#623). Base classes and extension methods are usually in other files, so the importer is
   given a project, not a file: `ariadne import` and `ariadne diff` take folders (also mixed with files) and
   read every `*.cs` below them, without `bin/`, `obj/`, dot folders, `node_modules/`, `*.g.cs` and
   `*.Designer.cs`. The VS Code import and drift check read the folder of the nearest `.csproj` (else the
   workspace folder) with the open file, and show only the sagas written in that file. The walk
   (`findCSharpFiles`) is shared; it stops at 2,000 files with a warning, and the size limit per file
   (2 MB, `IMPORT_LIMITS`) stays.
5. **Ids are stable**: `start-1`, `state-<kebab-name>`, `end-1`, `any-1` and `edge-1…` in source order,
   so importing again diffs cleanly. State names are the property names, as written in the code
   (`ReservingStock`); a state machine's name is its class name without `StateMachine`.
6. **Shipping the grammar.** The WebAssembly is loaded only when a C# file is about to be read:
   - the grammar is 5.4 MB (329 kB gzipped) and the tree-sitter runtime 210 kB (83 kB gzipped);
   - `createCSharpParser({ grammar, runtime })` takes a URL, a path or bytes for each; the web app serves
     both as assets and loads them on first use, Node (`@ariadne/masstransit/node`, used by tests, the CLI
     and the extension) reads them from the installed packages;
   - the grammar package's native build is switched off (`allowBuilds`), only its `.wasm` is used.

## Measured

On the sample sagas of `samples/sagas/` (order, branching, `WhenEnter`, a partial class in two files with
helper methods, a generic base class in another file, extension methods with overloads), in Node
(re-measured for #626):

- the output of every sample is a valid `*.saga.yaml` that the editor opens, with no error finding; the
  expected files sit next to the samples and are golden tests;
- start-up (runtime + grammar) 37 ms; a 65-line saga is read in 3 ms; the whole `samples/sagas/` folder
  (11 files, 480 lines, 8 sagas) in 10 ms; generated sagas of 50, 150 and 300 states (`pnpm perf`) in 14,
  32 and 64 ms;
- in the web app, in Chrome (dev server), the first import loads runtime and grammar from the app's own
  `wasm/` folder and reads a small saga in 83 ms; loading is the same as in Node, only the files come over
  HTTP. The grammar (5.4 MB, 329 kB gzipped) and the runtime are separate files, fetched on the first
  import only; the initial bundle grows by about 20 kB.

## Consequences

- No backend, and no source code leaves the machine. The earlier idea of a self-hosted import service
  (#104) is gone.
- Only syntax is read. Base classes and extension methods are found only in the files given; anything in
  other assemblies, or that needs types to resolve (overloads with the same number of arguments), is a
  warning. The importer says what it left out instead of guessing.
- `correlation` in the diagram holds the `CorrelateById(…)` / `CorrelateBy(…)` call as written, so the
  generator (#94) can write it back; `CorrelationId` means the default.
- Events no state publishes come out as outside events without a source: where an event comes from is
  not in the code.
- A reader of the built machine in .NET (ADR 0031) was deferred (#610): it reads MassTransit's internals and knows
  less than the source (no guard text, no correlation, no routing slip itinerary). What the importer misses is
  closed by extending it (#614), not by a second reader.
