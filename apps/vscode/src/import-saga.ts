import { serializeDiagram, type Diagram } from '@ariadne/core';
import {
  importSagas,
  type CSharpParser,
  type ImportWarning,
  type SourceFile,
  type SourceLocation,
} from '@ariadne/masstransit';
import { relativePosix } from './paths';

/** A diagram read from the code of a state machine, ready to be written. */
export interface ImportedDiagram {
  className: string;
  /** The class name, with its namespace when another saga of the file has the same class name. */
  name: string;
  /** `OrderStateMachine.saga.yaml`; `Shop.OrderStateMachine.saga.yaml` when the class name is not distinct. */
  fileName: string;
  /** The file's text; the diagram names its C# file in `saga.source`. */
  text: string;
  diagram: Diagram;
  /** The C# files the state machine is written in. */
  files: string[];
  locations: {
    states: Record<string, SourceLocation>;
    transitions: Record<string, SourceLocation>;
  };
}

export interface ImportOutcome {
  diagrams: ImportedDiagram[];
  warnings: ImportWarning[];
}

/**
 * The state machines in one C# file as diagrams. `diagramDir` is the folder they will be written to;
 * it decides how `saga.source` names the C# file. `project` are the other C# files of the project:
 * base classes, extension methods and other parts of a partial class are found in them. Only the
 * state machines written in `csharpPath` are returned, with the warnings that concern them.
 */
export function importFromCsharp(
  csharpPath: string,
  content: string,
  diagramDir: string,
  parser: CSharpParser,
  project: readonly SourceFile[] = [],
): ImportOutcome {
  const { sagas, warnings } = sagasIn(csharpPath, content, parser, project);
  const source = relativePosix(diagramDir, csharpPath);
  return {
    warnings,
    diagrams: sagas.map((saga) => {
      const diagram: Diagram = { ...saga.diagram, saga: { ...saga.diagram.saga, source } };
      return {
        className: saga.className,
        name: saga.name,
        fileName: `${saga.name}.saga.yaml`,
        text: serializeDiagram(diagram),
        diagram,
        files: saga.files,
        locations: saga.locations,
      };
    }),
  };
}

/**
 * The state machines written in csharpPath, read together with the project files, and the
 * warnings about the file or about one of these state machines.
 */
export function sagasIn(
  csharpPath: string,
  content: string,
  parser: CSharpParser,
  project: readonly SourceFile[] = [],
) {
  const others = project.filter((f) => f.path !== csharpPath);
  const result = importSagas([{ path: csharpPath, content }, ...others], parser);
  const sagas = result.sagas.filter((s) => s.files.includes(csharpPath));
  const prefixes = sagas.map((s) => `${s.className}: `);
  const warnings = result.warnings.filter(
    (w) => w.path === csharpPath || prefixes.some((p) => w.message.startsWith(p)),
  );
  return { sagas, warnings };
}

/** What to do with an imported diagram, given the file it would be written to. */
export type ImportDecision = 'create' | 'unchanged' | 'confirm';

export function decideImport(existing: string | undefined, imported: string): ImportDecision {
  if (existing === undefined) return 'create';
  return existing === imported ? 'unchanged' : 'confirm';
}
