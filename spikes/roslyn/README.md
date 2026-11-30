# Spike #632: Roslyn as a helper of the import or as a saga linter

Prototypes only. This folder lives on the branch `spike/632-roslyn` and is **never merged**: the repository stays
TypeScript only (ADR 0006). The decision is in ADR 0032 on `release/next`.

| Folder                         | What                                                                                                                                                                                                               |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/Ariadne.Roslyn.Facts`     | Option a): opens a `.csproj` with `MSBuildWorkspace` and writes JSON facts: base chain and where each base is, calls into other code (resolved overload, origin), constant values, `TimeSpan` values, `var` types. |
| `src/Ariadne.Roslyn.Analyzers` | Option b): a Roslyn analyzer (netstandard2.0, no MassTransit reference) with the rules of #633 as ARS001–ARS005.                                                                                                   |
| `projects/Sample.csproj`       | Compiles one sample folder (`-p:SampleDir=…`) against MassTransit 8.5.12 with the analyzer.                                                                                                                        |
| `fixtures/external`            | A saga (`Claims`) whose base class, extension methods and constants are in another project (`Shared`), referenced as a project or as a DLL (`-p:SharedAsDll=true`).                                                |
| `run.ps1`                      | Runs importer + lint, analyzer and facts on every folder of `samples/sagas` and `samples/library` and on the fixture; writes `results/` and `results/summary.md`.                                                  |

Run: `pnpm --filter @ariadne/cli build`, then `pwsh spikes/roslyn/run.ps1` (needs the .NET 10 SDK).

## Findings

See `results/summary.md` for the table.

**On the samples (20 folders, 20 sagas) neither prototype finds anything the importer and `ariadne lint` miss.**

- Four of the eight `samples/sagas` folders are fragments without their message contracts and do not compile.
  `run.ps1` stubs the missing types (`results/stubs/`); 3–5 compile errors per folder remain (members of the
  stubbed messages). The importer reads them as they are. Roslyn needs a project that builds: with errors the
  prototype analyzer first reported three states as never entered in `order` and one in `helpers`, because
  `TransitionTo` after a call that does not bind does not bind either. It now falls back to the method name for
  calls that do not bind; an analyzer for real use has to do the same, since in an IDE the code is broken while
  it is typed.
- Facts: no base class or called method outside the folder, no overload the importer cannot tell apart, no
  duration it cannot read. What is left are constant values in guards (`MaxTries = 3`, `RoutingSlipEvents.Faulted
  = 2`) and `var builder: RoutingSlipBuilder`, which the importer already reads by name.
- Analyzer: no finding (after fixing one false positive of the prototype itself: symbols of a generic base class
  have to be compared by their original definition).

**On the fixture** (built to have what syntax cannot see):

| Gap                                                   | Importer (saga folder) | Importer (both folders) | Facts, Shared as project | Facts, Shared as DLL                          |
| ----------------------------------------------------- | ---------------------- | ----------------------- | ------------------------ | --------------------------------------------- |
| Base class in another project                         | no saga found, warning | read                    | chain + source location  | chain + member names, **not** its constructor |
| `Escalate(State)` vs `Escalate(string)` (same arity)  | —                      | warning, left out       | resolved                 | resolved (signature only, not the body)       |
| `Delay = Timeouts.Reminder` (a field in another file) | —                      | kept as code text       | `PT15M`                  | unknown (no initializer in metadata)          |

- Facts help only where the source is in the solution, which is where the importer can be given the folder too
  (#623). From a package, Roslyn sees names and signatures, not what a constructor or extension method does, so
  the diagram does not gain a transition.
- The analyzer, in the user's build, sees **every referenced project as metadata**, also a `ProjectReference`:
  a call into `Shared` is opaque, so a rule must stay silent (ARS002 does: a state passed to an opaque call is not
  reported). The facts tool sees across projects only because it loads the whole workspace.
- Of the five rules, importer + lint already say four on the same fixture: ARS001 is the importer warning of #620,
  ARS002 is `unreachable-state`, ARS004 is the importer warning "stays in or returns to the initial state" (checked on a saga of its own), ARS005 is the importer warning
  "leads nowhere". New is only ARS003 (an event without a handler).
- Cost: the facts tool needs the .NET SDK, a restored project and an MSBuild evaluation (≈1.5 s to open, ≈2.2 s per
  project, against 10 ms for the whole `samples/sagas` in the importer), and evaluating a project runs its MSBuild
  targets. The analyzer needs no MassTransit at run time (it matches by metadata name) and adds no service, but
  it is a second reading of the saga DSL in C# that has to follow the importer's rules, plus a NuGet release.
