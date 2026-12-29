import { readFileSync } from 'node:fs';
import { basename, dirname, normalize, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import {
  DiagramFormatError,
  Diagram,
  DiagramChange,
  DiagramComparison,
  Finding,
  Severity,
  SourceRange,
  compareDiagrams,
  comparisonText,
  oneLine,
  elementLocator,
  locateSourceError,
  mergeDiagram,
  ParsedDiagram,
  parseDiagram,
  parseDiagramWithNotes,
  serializeDiagram,
  validate,
} from '@ariadne/core';
import {
  CSharpParser,
  Difference,
  FolderEntry,
  ImportResult,
  SourceFile,
  diffDiagrams,
  findCSharpFiles,
  generateSaga,
  importSagas,
} from '@ariadne/masstransit';
import {
  diagramToMarkdown,
  diagramToMermaid,
  diagramToPlantUml,
  pngScale,
  renderDiagramSvg,
} from '@ariadne/export';

/** Everything the command line touches, so it can be run and tested without a process. */
export interface Io {
  readText(path: string): Promise<string>;
  writeFile(path: string, data: string | Uint8Array): Promise<void>;
  /** Everything on the standard input, for the file name `-`. */
  readStdin(): Promise<string>;
  /** Whether a file exists (convert and generate do not overwrite one without --force). */
  exists(path: string): Promise<boolean>;
  /** The entries of a folder; `undefined` when the path is not a folder (lint, export, convert, import and diff take both). */
  list(path: string): Promise<FolderEntry[] | undefined>;
  stdout(text: string): void;
  stderr(text: string): void;
  /**
   * Runs `git` with these arguments (only `diff --base` does). Resolves with the exit status,
   * also a non-zero one; rejects when git cannot be started, e.g. it is not on the path.
   */
  git(args: readonly string[]): Promise<{ status: number; stdout: string; stderr: string }>;
  /** The C# parser; loaded on demand, because only `import` and `diff` need it. */
  csharpParser(): Promise<CSharpParser>;
  /** The font files a PNG is drawn with (see {@link PNG_FONTS}), as paths. */
  pngFonts(): string[];
}

/**
 * What a PNG is drawn with: the font files the build copies next to the script. Not the system's
 * fonts: loading them takes a minute for a large saga on a machine with many, and the picture
 * would depend on the machine. The extension draws with the same font.
 */
export const PNG_FONTS = ['DejaVuSansCondensed.ttf', 'DejaVuSansCondensed-Bold.ttf'];
const PNG_FONT_FAMILY = 'DejaVu Sans Condensed';

// Read at run time, not bundled: a release stamps the version into the package.json after the build.
// From dist/ariadne.mjs and from src/cli.ts this is the manifest of the package.
export const VERSION: string = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

export const USAGE = `ariadne ${VERSION}: check, export and convert saga diagrams to and from C#

Usage:
  ariadne lint <file|dir…> [--format text|json|github] [--max-warnings <n>]
  ariadne export <file|dir…> --format mermaid|plantuml|svg|png|md [-o <file|dir>]
  ariadne generate <file> [-o <dir>] [--force]
  ariadne import <file.cs|dir…> [-o <dir>] [--format yaml|json] [--merge]
  ariadne diff <file> <file.cs|dir…> [--class <name>] [--format text|json|md]
  ariadne diff <old> <new> [--format text|json|md]
  ariadne diff --base <git ref> <file> [--format text|json|md]
  ariadne convert <file|dir…> --to json|yaml [-o <file|dir>] [--force] [--merge]

A <file> is a diagram as *.saga.yaml or *.saga.json; - reads it from the standard input.
lint, export and convert also take a directory: every *.saga.yaml, *.saga.yml and *.saga.json
below it (not in bin/, obj/, node_modules/ or a folder starting with a dot). A file given twice is
handled once. A directory without a diagram is reported in one line (exit 1).

Commands:
  lint      Report modelling mistakes. Exits with 1 when there are errors (or more warnings
            than --max-warnings), so it can fail a CI build. --format github writes a GitHub
            Actions workflow command per finding, so it shows as an annotation on its file and
            line; run it from the root of the repository.
  export    Write the diagram as Mermaid text, PlantUML text, SVG, PNG or a Markdown documentation page.
            Text formats go to the standard output unless -o is given; PNG needs -o.
            With a directory or several files, -o is required and names a directory: one file
            per diagram, named after the diagram file (order.saga.yaml becomes order.svg, md
            .md, mermaid .mmd, plantuml .puml), in the same subfolder as below the given directory. Two diagrams
            that would get the same file: the second is reported and not written (exit 1).
  generate  Write the MassTransit state machine, saga instance and message contracts as C# files
            into the directory given with -o (default: the current one). What could not be
            generated is reported on the standard error. When one of these files exists already,
            nothing is written: each existing file is named on the standard error (exit 1).
            --force overwrites them.
  import    Read MassTransit saga state machines from C# files and write each as a *.saga.yaml file
            (*.saga.json with --format json) into the directory given with -o (default: the
            current one). A directory is read with every *.cs below it (not bin/, obj/, *.g.cs,
            *.Designer.cs), so base classes and extension methods in other files are found. What could not be shown is reported on the standard error, with file and
            line. Exits with 1 if no saga is found. An existing diagram is replaced; --merge keeps
            what a person wrote in it, like convert --merge (below), and reports what was removed.
            An existing file that is not a diagram is then left alone (exit 1).
  diff      Compare a diagram with the C# that implements it: missing and extra states,
            transitions, sent and published messages. Exits with 1 when they differ, so it can
            fail a CI build. --class picks the state machine when the files have several. Takes
            C# files and directories like import. --format json writes the differences for tools,
            md a list for a pull request comment.
            With exactly two arguments of which the second is a *.yaml, *.yml or *.json file,
            compare two versions of a diagram instead: what was added, removed, renamed or
            changed, then what changed in direction, spacing, colors, descriptions, retry,
            timeout and other notes and settings. --format md writes a list for a pull request
            comment. Exits with 1 when they differ or one is not a diagram.
            With --base <git ref> and one diagram, the old version is read from git: the file at
            that branch, tag or commit is compared with the file in the working tree, in the same
            formats. A file that is not there at the ref is reported as a new diagram in one line
            (exit 1). Needs git and a repository; an unknown ref exits with 2.
  convert   Write each diagram in the other container, next to the file (order.saga.yaml becomes
            order.saga.json) or to -o: a file for one input, a directory for several or for a
            directory input (keeping its subfolders; -o is not searched); the standard input (-)
            goes to -o or the standard output. A diagram found in a directory that would be
            written onto itself is left alone. Two diagrams that would get the same file: the
            second is reported and not written (exit 1). The source is kept. A file that is not
            a diagram is reported and nothing is written for it (exit 1). An existing target is not
            overwritten without --force. --merge keeps what a person wrote in an existing target
            (descriptions, colors, eventSource, retry, timeout, compensation, direction, spacing)
            and takes the structure from the input; removed elements are reported.

Options:
  -h, --help      Show this text
  -v, --version   Show the version

Exit codes: 0 all good, 1 findings, 2 wrong usage or a file that cannot be read or written.
`;

/** Thrown for a mistake in how the command was used: shown with the usage, exit code 2. */
class UsageError extends Error {}

const SEVERITY_ORDER: readonly Severity[] = ['error', 'warning', 'info'];

/** Runs `ariadne` with `args` (without `node` and the script name); returns the exit code. */
export async function run(args: readonly string[], io: Io): Promise<number> {
  try {
    const [command, ...rest] = args;
    if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
      io.stdout(USAGE);
      return command === undefined ? 2 : 0;
    }
    if (command === '--version' || command === '-v') {
      io.stdout(`${VERSION}\n`);
      return 0;
    }
    if (command === 'lint') return await lint(rest, io);
    if (command === 'export') return await exportCommand(rest, io);
    if (command === 'generate') return await generateCommand(rest, io);
    if (command === 'import') return await importCommand(rest, io);
    if (command === 'diff') return await diffCommand(rest, io);
    if (command === 'convert') return await convertCommand(rest, io);
    throw new UsageError(`Unknown command “${command}”.`);
  } catch (e) {
    if (e instanceof UsageError) {
      io.stderr(`ariadne: ${e.message}\n\n${USAGE}`);
      return 2;
    }
    io.stderr(`ariadne: ${(e as Error).message}\n`);
    return 2;
  }
}

function options<T extends Record<string, { type: 'string' | 'boolean'; short?: string }>>(
  args: readonly string[],
  spec: T,
) {
  try {
    return parseArgs({ args: [...args], options: spec, allowPositionals: true });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
}

// ---- directories

/** A diagram a command works on. */
interface DiagramInput {
  file: string;
  /** For one found below a directory argument: its folder inside that directory (`''`: the top). */
  folder?: string;
}

/** The names a search of a directory takes. */
const SAGA_FILE = /\.saga\.(ya?ml|json)$/i;
/** Like the search for C# files: build output and tools, besides the folders starting with a dot. */
const SKIPPED_FOLDERS = new Set(['bin', 'obj', 'node_modules']);

/**
 * The diagrams the arguments name, each once: a file as it is, a directory as every diagram file
 * below it, in a stable order. `empty` are the directories without one; `skip` is a folder that is
 * not searched.
 */
async function diagramInputs(inputs: readonly string[], io: Io, skip?: string) {
  const files: DiagramInput[] = [];
  const empty: string[] = [];
  let directory = false;
  const seen = new Set<string>();
  const skipped = skip === undefined ? undefined : resolve(skip);
  const list = async (folder: string) => {
    try {
      return await io.list(folder);
    } catch (e) {
      throw new Error(`cannot read ${folder}: ${(e as Error).message}`);
    }
  };
  const add = (input: DiagramInput) => {
    const key = input.file === STDIN ? STDIN : resolve(input.file);
    if (!seen.has(key)) files.push(input);
    seen.add(key);
  };

  for (const input of new Set(inputs)) {
    const top = input === STDIN ? undefined : await list(input);
    if (top === undefined) {
      add({ file: input });
      continue;
    }
    directory = true;
    let found = 0;
    const queue = [top];
    while (queue.length > 0) {
      const entries = [...queue.shift()!].sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      );
      for (const entry of entries) {
        if (entry.directory) {
          if (
            !SKIPPED_FOLDERS.has(entry.name.toLowerCase()) &&
            !entry.name.startsWith('.') &&
            resolve(entry.path) !== skipped
          ) {
            queue.push((await list(entry.path)) ?? []);
          }
        } else if (SAGA_FILE.test(entry.name)) {
          found++;
          add({ file: entry.path, folder: relative(input, dirname(entry.path)) });
        }
      }
    }
    if (found === 0) empty.push(input);
  }
  return { files, directory, empty };
}

function reportEmpty(io: Io, directories: readonly string[]): void {
  for (const dir of directories) {
    io.stderr(`${dir}: no diagram (*.saga.yaml, *.saga.yml, *.saga.json) in this directory.\n`);
  }
}

/** The file for a diagram inside the output directory, in the subfolder it was found in. */
function targetIn(output: string, input: DiagramInput, extension: string): string {
  const folder = input.folder ? `${input.folder}/` : '';
  return `${output}/${folder}${baseName(input.file)}.${extension}`;
}

/** Whether an earlier diagram of this run was written to `target` (reported); else it is taken. */
function taken(io: Io, targets: Map<string, string>, target: string, file: string): boolean {
  const other = targets.get(resolve(target));
  if (other !== undefined) {
    io.stderr(`${file}: not written: ${target} is already the file for ${other}.\n`);
    return true;
  }
  targets.set(resolve(target), file);
  return false;
}

// ---- lint

interface LintReport {
  file: string;
  /** `line` and `column` (from 1) say where the element of a finding is written. */
  findings: (Finding & { element?: string; line?: number; column?: number })[];
  /** Set when the file could not be read as a diagram at all. */
  invalid?: string;
  /** Where in the text `invalid` points, when it can be told (YAML and JSON alike). */
  location?: SourceRange | null;
}

async function lint(args: readonly string[], io: Io): Promise<number> {
  const { values, positionals } = options(args, {
    format: { type: 'string' },
    'max-warnings': { type: 'string' },
  });
  if (positionals.length === 0) throw new UsageError('lint needs at least one file or directory.');
  const format = values.format ?? 'text';
  if (format !== 'text' && format !== 'json' && format !== 'github') {
    throw new UsageError(`Unknown lint format “${format}”: use text, json or github.`);
  }
  const maxWarnings =
    values['max-warnings'] === undefined ? Infinity : Number(values['max-warnings']);
  if (Number.isNaN(maxWarnings) || maxWarnings < 0) {
    throw new UsageError('--max-warnings needs a number, 0 or more.');
  }

  const { files, empty } = await diagramInputs(positionals, io);
  reportEmpty(io, empty);
  const reports: LintReport[] = [];
  for (const { file } of files) {
    const text = await read(io, file);
    let diagram: Diagram;
    try {
      diagram = parseDiagram(text);
    } catch (e) {
      if (!(e instanceof DiagramFormatError)) throw e;
      reports.push({
        file,
        findings: [],
        invalid: e.message,
        location: locateSourceError(text, e.message),
      });
      continue;
    }
    const names = new Map(
      [...diagram.nodes, ...diagram.edges].map((el) => [el.id, nameOf(diagram, el.id)]),
    );
    const locate = elementLocator(text);
    reports.push({
      file,
      findings: validate(diagram).map((f) => {
        if (!f.elementId) return f;
        const at = locate(f.elementId);
        return {
          ...f,
          element: names.get(f.elementId),
          ...(at ? { line: at.line, column: at.column } : {}),
        };
      }),
    });
  }

  const count = (s: Severity) =>
    reports.reduce((n, r) => n + r.findings.filter((f) => f.severity === s).length, 0);
  const errors = count('error') + reports.filter((r) => r.invalid).length;
  const warnings = count('warning');

  if (format === 'json') {
    io.stdout(
      `${JSON.stringify(
        reports.map((r) => ({
          file: r.file,
          invalid: r.invalid ?? null,
          ...(r.invalid ? { location: r.location ?? null } : {}),
          findings: r.findings,
        })),
        null,
        2,
      )}\n`,
    );
  } else if (reports.length > 0) {
    const print = format === 'github' ? formatGithub : formatText;
    io.stdout(print(reports, { errors, warnings, hints: count('info') }));
  }
  return errors > 0 || warnings > maxWarnings || empty.length > 0 ? 1 : 0;
}

function nameOf(diagram: Diagram, id: string): string {
  const node = diagram.nodes.find((n) => n.id === id);
  if (node) return node.name;
  const edge = diagram.edges.find((e) => e.id === id)!;
  const name = (nodeId: string) => diagram.nodes.find((n) => n.id === nodeId)?.name ?? nodeId;
  return `${name(edge.source)} → ${name(edge.target)}`;
}

interface LintTotal {
  errors: number;
  warnings: number;
  hints: number;
}

/** The findings of a report: errors first, then warnings, then hints. */
function bySeverity(report: LintReport) {
  return [...report.findings].sort(
    (a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity),
  );
}

function summary(reports: readonly LintReport[], total: LintTotal): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  return total.errors + total.warnings + total.hints === 0
    ? `No problems in ${plural(reports.length, 'file')}.`
    : `${plural(total.errors, 'error')}, ${plural(total.warnings, 'warning')}, ${plural(total.hints, 'hint')} in ${plural(reports.length, 'file')}.`;
}

function formatText(reports: readonly LintReport[], total: LintTotal): string {
  const lines: string[] = [];
  for (const report of reports) {
    if (report.invalid) {
      lines.push(`${report.file}: error: not a valid saga diagram: ${report.invalid}`);
      continue;
    }
    for (const f of bySeverity(report)) {
      const where = f.element ? ` [${f.element}]` : '';
      const file = f.line ? `${report.file}:${f.line}:${f.column}` : report.file;
      lines.push(`${file}: ${f.severity}: ${f.message}${where} (${f.code})`);
    }
  }
  lines.push(summary(reports, total));
  return `${lines.join('\n')}\n`;
}

/** The workflow command of GitHub Actions for each severity. */
const GITHUB_COMMANDS: Record<Severity, string> = {
  error: 'error',
  warning: 'warning',
  info: 'notice',
};

/** The escaping of the message of a workflow command. */
function escapeData(text: string): string {
  return text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

/** The escaping of a property value of a workflow command. */
function escapeProperty(text: string): string {
  return escapeData(text).replaceAll(':', '%3A').replaceAll(',', '%2C');
}

/**
 * One workflow command. The standard input has no file to annotate, so it gets neither a file nor
 * a position. The path is written as GitHub knows it: relative, without `./`, with `/`.
 */
function workflowCommand(
  command: string,
  file: string,
  at: { line?: number; column?: number } | null | undefined,
  title: string | undefined,
  message: string,
): string {
  const properties: [string, string | number | undefined][] = [];
  if (file !== STDIN) {
    properties.push(['file', normalize(file).split(sep).join('/')]);
    properties.push(['line', at?.line], ['col', at?.column]);
  }
  properties.push(['title', title]);
  const written = properties
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${escapeProperty(String(value))}`)
    .join(',');
  return `::${command}${written ? ` ${written}` : ''}::${escapeData(message)}`;
}

function formatGithub(reports: readonly LintReport[], total: LintTotal): string {
  const lines: string[] = [];
  for (const report of reports) {
    if (report.invalid) {
      const message = `not a valid saga diagram: ${report.invalid}`;
      lines.push(workflowCommand('error', report.file, report.location, undefined, message));
      continue;
    }
    for (const f of bySeverity(report)) {
      const command = GITHUB_COMMANDS[f.severity];
      lines.push(workflowCommand(command, report.file, f, f.code, f.message));
    }
  }
  lines.push(summary(reports, total));
  return `${lines.join('\n')}\n`;
}

// ---- export

const FORMATS = ['mermaid', 'plantuml', 'svg', 'png', 'md'] as const;
type ExportFormat = (typeof FORMATS)[number];
const EXPORT_EXTENSIONS: Record<ExportFormat, string> = {
  mermaid: 'mmd',
  plantuml: 'puml',
  svg: 'svg',
  png: 'png',
  md: 'md',
};

async function exportCommand(args: readonly string[], io: Io): Promise<number> {
  const { values, positionals } = options(args, {
    format: { type: 'string', short: 'f' },
    output: { type: 'string', short: 'o' },
  });
  if (positionals.length === 0)
    throw new UsageError('export needs at least one file or directory.');
  const format = values.format as ExportFormat | undefined;
  if (!format || !FORMATS.includes(format)) {
    throw new UsageError(`export needs --format ${FORMATS.join('|')}.`);
  }
  const { files, directory, empty } = await diagramInputs(positionals, io);
  const many = directory || files.length > 1;
  if (many && !values.output) {
    throw new UsageError('export of a directory or of several files needs -o <dir>.');
  }
  if (format === 'png' && !values.output) {
    throw new UsageError('A PNG goes to a file: add -o <file.png>.');
  }
  reportEmpty(io, empty);
  const outdir = values.output?.replace(/(?<=.)[\\/]+$/, '');

  let failed = empty.length > 0;
  const targets = new Map<string, string>();
  for (const input of files) {
    const diagram = await loadDiagram(io, input.file);
    if (!diagram) {
      failed = true;
      continue;
    }
    const target = many ? targetIn(outdir!, input, EXPORT_EXTENSIONS[format]) : values.output;
    if (target !== undefined && taken(io, targets, target, input.file)) {
      failed = true;
      continue;
    }
    const output = await render(diagram, format, input.file, io);
    if (target === undefined) {
      io.stdout(typeof output === 'string' ? ensureNewline(output) : '');
    } else {
      await write(io, target, output);
      if (many) io.stdout(`${target}\n`);
    }
  }
  return failed ? 1 : 0;
}

async function render(
  diagram: Diagram,
  format: ExportFormat,
  file: string,
  io: Io,
): Promise<string | Uint8Array> {
  switch (format) {
    case 'mermaid':
      return diagramToMermaid(diagram);
    case 'plantuml':
      return diagramToPlantUml(diagram);
    case 'md':
      return diagramToMarkdown(diagram, { title: diagram.name ?? baseName(file) });
    case 'svg':
      return renderDiagramSvg(diagram).svg;
    case 'png':
      return await toPng(renderDiagramSvg(diagram), io.pngFonts());
  }
}

/** The image at 2×, like the PNG export in the editor, and smaller when 2× would be too large. */
export async function toPng(
  image: { svg: string; width: number; height: number },
  fontFiles: string[],
): Promise<Uint8Array> {
  const { Resvg } = await import('@resvg/resvg-js');
  return new Resvg(image.svg, {
    fitTo: { mode: 'zoom', value: pngScale(image) },
    background: '#ffffff',
    font: {
      fontFiles,
      loadSystemFonts: false,
      defaultFontFamily: PNG_FONT_FAMILY,
      sansSerifFamily: PNG_FONT_FAMILY,
    },
  })
    .render()
    .asPng();
}

// ---- generate

async function generateCommand(args: readonly string[], io: Io): Promise<number> {
  const { values, positionals } = options(args, {
    output: { type: 'string', short: 'o' },
    force: { type: 'boolean' },
  });
  if (positionals.length !== 1) throw new UsageError('generate needs exactly one file.');
  const [file] = positionals;
  const diagram = await loadDiagram(io, file);
  if (!diagram) return 1;
  const dir = (values.output ?? '.').replace(/[\\/]+$/, '');
  const { files, warnings } = generateSaga(diagram);
  const targets = files.map((f) => ({ path: `${dir}/${f.path}`, content: f.content }));
  if (!values.force) {
    // The files belong together, so all targets are looked at before the first one is written.
    const existing: string[] = [];
    for (const { path } of targets) if (await io.exists(path)) existing.push(path);
    for (const path of existing) {
      io.stderr(`${path}: already exists; nothing written (use --force to overwrite).\n`);
    }
    if (existing.length > 0) return 1;
  }
  for (const { path, content } of targets) {
    await write(io, path, content);
    io.stdout(`${path}\n`);
  }
  for (const w of warnings) io.stderr(`${file}: warning: ${w}\n`);
  return 0;
}

// ---- import and diff

/** Reads the C# files (and the C# files under the folders) and finds the sagas in them; warnings go to the standard error. */
async function readSagas(inputs: readonly string[], io: Io): Promise<ImportResult> {
  const files: string[] = [];
  for (const input of inputs) {
    const entries = await io.list(input);
    if (entries === undefined) {
      files.push(input);
      continue;
    }
    const found = await findCSharpFiles(
      input.replace(/(?<=.)[\\/]+$/, ''),
      async (folder) => (await io.list(folder)) ?? [],
    );
    for (const w of found.warnings) io.stderr(`${w.path}: warning: ${w.message}\n`);
    files.push(...found.paths);
  }
  const sources: SourceFile[] = [];
  for (const path of new Set(files)) sources.push({ path, content: await read(io, path) });
  const result = importSagas(sources, await io.csharpParser());
  for (const w of result.warnings) io.stderr(`${w.path}:${w.line}: warning: ${w.message}\n`);
  return result;
}

async function importCommand(args: readonly string[], io: Io): Promise<number> {
  const { values, positionals } = options(args, {
    output: { type: 'string', short: 'o' },
    format: { type: 'string' },
    merge: { type: 'boolean' },
  });
  if (positionals.length === 0) {
    throw new UsageError('import needs at least one C# file or directory.');
  }
  const format = values.format ?? 'yaml';
  if (format !== 'yaml' && format !== 'json') {
    throw new UsageError(`Unknown import format “${format}”: use yaml or json.`);
  }
  const { sagas } = await readSagas(positionals, io);
  if (sagas.length === 0) {
    io.stderr('No MassTransit saga state machine found in the files.\n');
    return 1;
  }
  const dir = (values.output ?? '.').replace(/[\\/]+$/, '');
  let failed = false;
  for (const saga of sagas) {
    const path = `${dir}/${saga.name}.saga.${format}`;
    let text = serializeDiagram(saga.diagram, { format });
    if (values.merge && (await io.exists(path))) {
      const merged = await mergeInto(io, path, saga.diagram, format);
      if (!merged) {
        failed = true;
        continue;
      }
      text = merged.text;
      for (const r of merged.removed) io.stderr(`${path}: ${r}\n`);
    }
    await write(io, path, text);
    io.stdout(`${path}\n`);
  }
  return failed ? 1 : 0;
}

const DIFF_FORMATS = ['text', 'json', 'md'] as const;
type DiffFormat = (typeof DIFF_FORMATS)[number];

/**
 * `diff` has three forms: two diagrams, a diagram and its version in git (`--base`), or a diagram
 * and the C# that implements it.
 */
async function diffCommand(args: readonly string[], io: Io): Promise<number> {
  const { values, positionals } = options(args, {
    base: { type: 'string' },
    class: { type: 'string' },
    format: { type: 'string' },
  });
  const [file, ...code] = positionals;
  const format = (values.format ?? 'text') as DiffFormat;
  if (values.base !== undefined) {
    if (!values.base) throw new UsageError('--base needs a git ref.');
    if (!file || code.length > 0 || /\.cs$/i.test(file)) {
      throw new UsageError('diff --base takes one diagram: no second diagram and no C# files.');
    }
    if (file === STDIN) throw new UsageError('diff --base needs a file, not the standard input.');
    if (values.class !== undefined) {
      throw new UsageError('--class is for a diagram and C#, not for --base.');
    }
    checkDiffFormat(format);
    return await compareWithBase(values.base, file, format, io);
  }
  if (!file || code.length === 0) {
    throw new UsageError('diff needs a diagram and a second diagram, or C# files or directories.');
  }
  // A directory called like a diagram is still a directory of C#.
  if (code.length === 1 && DIAGRAM_EXTENSION.test(code[0]) && !(await io.list(code[0]))) {
    if (values.class !== undefined) {
      throw new UsageError('--class is for a diagram and C#, not for two diagrams.');
    }
    checkDiffFormat(format);
    return await compareCommand(file, code[0], format, io);
  }
  checkDiffFormat(format);
  const diagram = await loadDiagram(io, file);
  if (!diagram) return 1;
  const { sagas } = await readSagas(code, io);
  const wanted = values.class ?? diagram.saga?.className;
  const found = wanted
    ? sagas.find((s) => s.className === wanted)
    : sagas.length === 1
      ? sagas[0]
      : undefined;
  if (!found) {
    const have = sagas.map((s) => s.className).join(', ') || 'none';
    io.stderr(
      wanted
        ? `No state machine ${wanted} in the C# files (found: ${have}).\n`
        : `Which state machine? The C# files have: ${have}. Pass --class <name>.\n`,
    );
    return sagas.length === 0 || wanted ? 1 : 2;
  }
  const quote = format === 'md' ? codeSpan : undefined;
  const differences = diffDiagrams(diagram, found.diagram, quote);
  io.stdout(formatDrift(differences, file, found.className, format));
  return differences.length === 0 ? 0 : 1;
}

function checkDiffFormat(format: DiffFormat): void {
  if (!DIFF_FORMATS.includes(format)) {
    throw new UsageError(`Unknown diff format “${format}”: use ${DIFF_FORMATS.join(', ')}.`);
  }
}

/** The differences between a diagram and its C#; for `md` their messages already quote the names. */
function formatDrift(
  differences: readonly Difference[],
  file: string,
  className: string,
  format: DiffFormat,
): string {
  if (format === 'json') return `${JSON.stringify({ differences }, null, 2)}\n`;
  if (differences.length === 0) {
    return format === 'md'
      ? `No differences between ${codeSpan(file)} and ${codeSpan(className)}.\n`
      : `${file} and ${className} agree.\n`;
  }
  if (format === 'md') return differences.map((d) => `- ${d.message}\n`).join('');
  const lines = differences.map((d) => `${file}: ${d.message}\n`).join('');
  return `${lines}${differences.length} ${differences.length === 1 ? 'difference' : 'differences'}.\n`;
}

// ---- diff of two diagrams

async function compareCommand(
  oldFile: string,
  newFile: string,
  format: DiffFormat,
  io: Io,
): Promise<number> {
  const before = await loadDiagram(io, oldFile);
  const after = await loadDiagram(io, newFile);
  if (!before || !after) return 1;
  return printComparison(before, after, oldFile, newFile, format, io);
}

function printComparison(
  before: Diagram,
  after: Diagram,
  oldFile: string,
  newFile: string,
  format: DiffFormat,
  io: Io,
): number {
  const comparison = compareDiagrams(before, after);
  io.stdout(formatComparison(comparison, oldFile, newFile, format));
  return comparison.structure.length + comparison.other.length === 0 ? 0 : 1;
}

// ---- diff of a diagram and its version in git

/** Like {@link compareCommand}, with the file as it is at `base` as the old one. */
async function compareWithBase(
  base: string,
  file: string,
  format: DiffFormat,
  io: Io,
): Promise<number> {
  // First, so that a mistyped path is an error and not a new diagram.
  const text = await read(io, file);
  const oldText = await readAtRef(io, base, file);
  const oldName = `${base}:${file}`;
  if (oldText === undefined) {
    if (!parseOrReport(io, file, text)) return 1;
    io.stdout(formatNewDiagram(base, file, format));
    return 1;
  }
  const before = parseOrReport(io, oldName, oldText);
  const after = parseOrReport(io, file, text);
  if (!before || !after) return 1;
  return printComparison(before.diagram, after.diagram, oldName, file, format, io);
}

/** The content of `file` in the commit `ref` names; `undefined` when the commit has no such file. */
async function readAtRef(io: Io, ref: string, file: string): Promise<string | undefined> {
  // In the folder of the file: it says which repository, and `./name` is relative to it.
  const git = async (...args: string[]) => {
    try {
      return await io.git(['-C', dirname(file), ...args]);
    } catch (e) {
      throw new Error(`cannot run git: ${firstLine((e as Error).message)}`);
    }
  };
  const failed = (stderr: string) =>
    new Error(`cannot read ${file} at ${ref}: ${firstLine(stderr) || 'git failed'}`);

  const commit = await git(
    'rev-parse',
    '--verify',
    '--quiet',
    '--end-of-options',
    `${ref}^{commit}`,
  );
  // With --quiet, 1 is “no such commit”; anything else says why on the standard error.
  if (commit.status === 1) throw new Error(`unknown git ref “${oneLine(ref)}”.`);
  if (commit.status !== 0) throw failed(commit.stderr);

  const entry = await git('ls-tree', commit.stdout.trim(), '--', `./${basename(file)}`);
  if (entry.status !== 0) throw failed(entry.stderr);
  // `<mode> <type> <object>\t<path>`, or nothing.
  const object = entry.stdout.split(/\s+/)[2];
  if (!object) return undefined;

  const blob = await git('cat-file', 'blob', object);
  if (blob.status !== 0) throw failed(blob.stderr);
  return blob.stdout;
}

const firstLine = (text: string): string =>
  text
    .trim()
    .split(/\r?\n/)[0]
    .replace(/^(fatal|error): /, '');

/** The one line for a diagram the ref does not have; `json` keeps the lists of a comparison. */
function formatNewDiagram(ref: string, file: string, format: DiffFormat): string {
  const quote = format === 'md' ? codeSpan : oneLine;
  const message = `${quote(file)} is a new diagram: it does not exist at ${quote(ref)}.`;
  return format === 'json'
    ? `${JSON.stringify({ newDiagram: true, message, structure: [], other: [] })}\n`
    : `${message}\n`;
}

/** A Markdown code span, so that nothing in a value is formatting or mentions somebody. */
function codeSpan(value: string): string {
  const text = oneLine(value);
  const runs = text.match(/`+/g) ?? [];
  const fence = '`'.repeat(Math.max(0, ...runs.map((r) => r.length)) + 1);
  const pad = text === '' || text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

function formatComparison(
  comparison: DiagramComparison,
  oldFile: string,
  newFile: string,
  format: DiffFormat,
): string {
  if (format === 'json') {
    const plain = ({ describe, ...change }: DiagramChange) => ({
      ...change,
      message: describe(),
    });
    return `${JSON.stringify(
      { structure: comparison.structure.map(plain), other: comparison.other.map(plain) },
      null,
      2,
    )}\n`;
  }
  const count = comparison.structure.length + comparison.other.length;
  if (count === 0) {
    return format === 'md'
      ? `No differences between ${codeSpan(oldFile)} and ${codeSpan(newFile)}.\n`
      : `${oldFile} and ${newFile} agree.\n`;
  }
  if (format === 'text') return comparisonText(comparison);
  const lines: string[] = [];
  for (const [heading, changes] of [
    ['Structural changes', comparison.structure],
    ['Other changes', comparison.other],
  ] as const) {
    if (changes.length === 0) continue;
    if (lines.length > 0) lines.push('');
    lines.push(`### ${heading}\n`);
    for (const change of changes) {
      lines.push(`- ${change.describe(codeSpan)}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

// ---- convert

type Container = 'yaml' | 'json';

/** `dir/order.saga.yaml` → `dir/order.saga.json`; any other name gets `.saga.<container>`. */
function siblingPath(file: string, to: Container): string {
  return `${file.replace(CONTAINER_EXTENSION, '')}.saga.${to}`;
}

async function convertCommand(args: readonly string[], io: Io): Promise<number> {
  const { values, positionals } = options(args, {
    to: { type: 'string' },
    output: { type: 'string', short: 'o' },
    force: { type: 'boolean' },
    merge: { type: 'boolean' },
  });
  if (positionals.length === 0)
    throw new UsageError('convert needs at least one file or directory.');
  const to = values.to;
  if (to !== 'yaml' && to !== 'json') throw new UsageError('convert needs --to json|yaml.');
  if (positionals.filter((f) => f === STDIN).length > 1) {
    throw new UsageError('The standard input (-) can be read once.');
  }
  const output = values.output?.replace(/(?<=.)[\\/]+$/, '');
  const { files, directory, empty } = await diagramInputs(positionals, io, output);
  const many = directory || files.length > 1;
  reportEmpty(io, empty);

  let failed = empty.length > 0;
  const targets = new Map<string, string>();
  for (const input of files) {
    const { file } = input;
    const diagram = await loadDiagram(io, file);
    if (!diagram) {
      failed = true;
      continue;
    }
    let target: string | undefined;
    if (file === STDIN) target = output;
    else if (output === undefined) target = siblingPath(file, to);
    else if (many) target = targetIn(output, input, `saga.${to}`);
    else target = output;

    if (target !== undefined) {
      // A directory also holds the diagrams that are in the wanted container already.
      if (input.folder !== undefined && resolve(target) === resolve(file)) continue;
      if (taken(io, targets, target, file)) {
        failed = true;
        continue;
      }
    }

    let text = serializeDiagram(diagram, { format: to });
    if (target === undefined) {
      io.stdout(text);
      continue;
    }
    if (await io.exists(target)) {
      if (values.merge) {
        const merged = await mergeInto(io, target, diagram, to);
        if (!merged) {
          failed = true;
          continue;
        }
        text = merged.text;
        for (const r of merged.removed) io.stderr(`${target}: ${r}\n`);
      } else if (!values.force) {
        io.stderr(
          `${target}: already exists; nothing written (use --force to overwrite, --merge to keep what is written there).\n`,
        );
        failed = true;
        continue;
      }
    }
    await write(io, target, text);
    io.stdout(`${target}\n`);
  }
  return failed ? 1 : 0;
}

/** The input merged into the diagram already at `target`; `null` (reported) when that is not one. */
async function mergeInto(
  io: Io,
  target: string,
  incoming: Diagram,
  to: Container,
): Promise<{ text: string; removed: string[] } | null> {
  const existing = await loadParsed(io, target);
  if (!existing) return null;
  const { diagram, removed } = mergeDiagram(existing.diagram, incoming, {
    existingDirectionSet: existing.directionSet,
  });
  return {
    text: serializeDiagram(diagram, { format: to }),
    removed: removed.map((r) => r.message),
  };
}

const ensureNewline = (text: string): string => (text.endsWith('\n') ? text : `${text}\n`);

/** The file name that stands for the standard input. */
const STDIN = '-';
/** The ending of a diagram file, either container: `.saga.yaml`, `.saga.json`, `.yml`, … */
const CONTAINER_EXTENSION = /\.(saga\.)?(ya?ml|json)$/i;
/** What makes the second argument of `diff` a diagram rather than C#. */
const DIAGRAM_EXTENSION = /\.(ya?ml|json)$/i;

/** `dir/order.saga.yaml` → `order`. */
function baseName(file: string): string {
  if (file === STDIN) return 'Saga';
  const name = file.split(/[\\/]/).pop() ?? file;
  return name.replace(CONTAINER_EXTENSION, '') || 'Saga';
}

/** Reads and parses a diagram (either container); reports why not and returns `undefined`. */
async function loadDiagram(io: Io, file: string): Promise<Diagram | undefined> {
  return (await loadParsed(io, file))?.diagram;
}

async function loadParsed(io: Io, file: string): Promise<ParsedDiagram | undefined> {
  return parseOrReport(io, file, await read(io, file));
}

function parseOrReport(io: Io, file: string, text: string): ParsedDiagram | undefined {
  try {
    return parseDiagramWithNotes(text);
  } catch (e) {
    if (e instanceof DiagramFormatError) {
      io.stderr(`${file === STDIN ? '<stdin>' : file}: not a valid saga diagram: ${e.message}\n`);
      return undefined;
    }
    throw e;
  }
}

async function read(io: Io, file: string): Promise<string> {
  try {
    if (file === STDIN) return await io.readStdin();
    return await io.readText(file);
  } catch (e) {
    throw new Error(`cannot read ${file}: ${(e as Error).message}`);
  }
}

async function write(io: Io, file: string, data: string | Uint8Array): Promise<void> {
  try {
    await io.writeFile(file, data);
  } catch (e) {
    throw new Error(`cannot write ${file}: ${(e as Error).message}`);
  }
}
