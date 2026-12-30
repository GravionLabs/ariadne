import {
  Activity,
  Diagram,
  DiagramEdge,
  DiagramNode,
  EventInfo,
  SagaInfo,
  Timer,
  bytesOver,
  formatMegabytes,
  nextId,
  RoutingSlip,
} from '@ariadne/core';
import {
  Call,
  callLine,
  callOf,
  descendants,
  firstSyntaxError,
  identifierName,
  lambdaBody,
  lastName,
  line,
  typeArguments,
} from './ast';
import { CSharpParser, SyntaxNode } from './parser';

export interface SourceFile {
  path: string;
  content: string;
}

export interface ImportWarning {
  path: string;
  line: number;
  message: string;
}

export interface SourceLocation {
  path: string;
  line: number;
}

export interface ImportedSaga {
  /** The state machine class, e.g. `OrderStateMachine`. */
  className: string;
  /**
   * The class name, with its namespace when another saga of the same import has the same class
   * name (`Shop.Orders.OrderStateMachine`), and with the classes around it when the namespace does
   * not tell them apart (`Shop.Sagas.OrderStateMachine`): for one file name per saga of an import.
   */
  name: string;
  /** The files the class is written in (several for a partial class). */
  files: string[];
  diagram: Diagram;
  /** Where each state (by node id) and transition (by edge id) is in the code. */
  locations: {
    states: Record<string, SourceLocation>;
    transitions: Record<string, SourceLocation>;
  };
}

export interface ImportResult {
  sagas: ImportedSaga[];
  warnings: ImportWarning[];
}

/**
 * What the importer reads: a bigger file is skipped with a warning (generated code, a mistake); of a
 * folder, at most `maxFiles` C# files are read (see `findCSharpFiles`).
 */
export const IMPORT_LIMITS = { maxFileBytes: 2_000_000, maxFiles: 2_000 } as const;

const INITIAL = 'Initial';
const FINAL = 'Final';
/** How deep helper methods are followed: a method calling a method … six levels. */
const MAX_DEPTH = 6;

/** A class as written in one file (a partial class has several). */
interface ClassPart {
  path: string;
  node: SyntaxNode;
  namespace: string | undefined;
  /** The classes this one is nested in, the outermost first. */
  outers: readonly string[];
  /** The type parameters of those classes, which are open in this one too. */
  outerTypeParameters: readonly string[];
  /** The `using X = …;` aliases of the file. */
  aliases: ReadonlyMap<string, SyntaxNode>;
}

/** A class with all its parts. */
interface ClassInfo {
  name: string;
  namespace: string | undefined;
  outers: readonly string[];
  parts: ClassPart[];
  typeParameters: string[];
  modifiers: Set<string>;
}

/** How a class relates to `MassTransitStateMachine<T>`. */
type Lineage =
  | { kind: 'saga'; chain: ClassInfo[]; instanceType: string }
  | { kind: 'unknown'; base: SyntaxNode; part: ClassPart; chain: ClassInfo[] }
  | { kind: 'cycle'; chain: ClassInfo[] }
  | { kind: 'none' };

/**
 * An extension method of a static class: `static void M(this X x, …)`, or `void M(…)` in an
 * `extension(X x) { … }` block.
 */
interface Extension {
  node: SyntaxNode;
  part: ClassPart;
  /** The name the receiver has in the method: the `this` parameter, or the block's parameter. */
  receiver: string | undefined;
  /** The parameters after the receiver. */
  params: SyntaxNode[];
  /** Those without a default value. */
  required: number;
}

/**
 * Builds a diagram from every MassTransit saga state machine (`MassTransitStateMachine<T>`) in the
 * given files. Partial classes are merged; helper methods of the class are followed; what cannot
 * be shown comes back as a warning with its place, never as a failure.
 *
 * Only the syntax is read: nothing is resolved across files that are not given, so a state machine
 * derived from another base class is not found (that is said in a warning).
 */
export function importSagas(files: readonly SourceFile[], parser: CSharpParser): ImportResult {
  const warnings: ImportWarning[] = [];
  const classes = new Map<string, ClassPart[]>();
  // The file of each syntax tree: code of an extension method may come from another file.
  const paths = new Map<unknown, string>();
  for (const file of files) {
    const bytes = bytesOver(file.content, IMPORT_LIMITS.maxFileBytes);
    if (bytes !== undefined) {
      warnings.push({
        path: file.path,
        line: 1,
        message: `This file is ${formatMegabytes(bytes)}; Ariadne imports C# files up to ${formatMegabytes(IMPORT_LIMITS.maxFileBytes)}. It was skipped.`,
      });
      continue;
    }
    let root: SyntaxNode;
    try {
      root = parser.parse(file.content);
    } catch (e) {
      warnings.push({ path: file.path, line: 1, message: (e as Error).message });
      continue;
    }
    const broken = root.hasError ? firstSyntaxError(root) : null;
    if (broken) {
      warnings.push({
        path: file.path,
        line: line(broken),
        message: 'This is not valid C# here, so what follows may be missing from the diagram.',
      });
    }
    collectClasses(root.namedChildren, file.path, undefined, classes, new Map());
    paths.set(root.tree, file.path);
  }

  const infos = [...classes.values()].map(classInfo);
  const byName = new Map<string, ClassInfo[]>();
  for (const info of infos) byName.set(info.name, [...(byName.get(info.name) ?? []), info]);
  const extensions = extensionMethods(infos);

  const sagas: ImportedSaga[] = [];
  const outers = new Map<ImportedSaga, readonly string[]>();
  for (const info of infos) {
    const found = lineage(info, byName);
    if (found.kind === 'saga') {
      // An abstract base, or a generic class whose instance type is still open, is no saga of its own.
      const open = [...info.typeParameters, ...info.parts[0].outerTypeParameters];
      if (info.modifiers.has('abstract') || open.includes(found.instanceType)) {
        continue;
      }
      const levels = found.chain.map((c) => c.parts);
      const reader = new SagaReader(
        info.name,
        found.instanceType,
        levels,
        warnings,
        extensions,
        paths,
      );
      const saga = reader.read();
      outers.set(saga, info.outers);
      sagas.push(saga);
    } else if (found.kind === 'unknown') {
      warnForUnknownBase(info.name, found, warnings);
    } else if (found.kind === 'cycle') {
      const [part] = info.parts;
      warnings.push({
        path: part.path,
        line: line(part.node),
        message: `${info.name}: its base classes form a cycle (${[...found.chain.map((c) => c.name), found.chain[0].name].join(' → ')}); it is not read.`,
      });
    }
  }
  nameApart(sagas, outers);
  return { sagas, warnings };
}

/** Gives sagas with the same class name their namespace, and if need be their outer classes. */
function nameApart(
  sagas: readonly ImportedSaga[],
  outers: ReadonlyMap<ImportedSaga, readonly string[]>,
): void {
  const qualified = (saga: ImportedSaga, within: readonly string[] = []) =>
    [saga.diagram.saga?.namespace, ...within, saga.className].filter(Boolean).join('.');
  for (const saga of sagas) {
    const shared = sagas.filter((s) => s.className === saga.className);
    if (shared.length < 2) continue;
    const short = qualified(saga);
    const clash = shared.filter((s) => qualified(s) === short).length > 1;
    saga.name = clash ? qualified(saga, outers.get(saga)) : short;
  }
}

// ---- finding the classes

function collectClasses(
  children: readonly SyntaxNode[],
  path: string,
  namespace: string | undefined,
  into: Map<string, ClassPart[]>,
  aliases: Map<string, SyntaxNode>,
  outers: readonly string[] = [],
  outerTypeParameters: readonly string[] = [],
): void {
  for (const [index, child] of children.entries()) {
    if (child.type === 'class_declaration') {
      const name = nameOf(child.childForFieldName('name'));
      if (!name) continue;
      // The parts of a partial class are in one namespace and, when nested, in one outer class; the
      // same name elsewhere is another class.
      const key = `${namespace ?? ''}|${outers.join('.')}|${name}`;
      const part = { path, node: child, namespace, outers, outerTypeParameters, aliases };
      into.set(key, [...(into.get(key) ?? []), part]);
      collectClasses(
        child.childForFieldName('body')?.namedChildren ?? [],
        path,
        namespace,
        into,
        aliases,
        [...outers, name],
        [...outerTypeParameters, ...typeParametersOf(child)],
      );
    } else if (child.type === 'using_directive') {
      // `using SM = MassTransit.MassTransitStateMachine<OrderState>;`
      const [alias, type] = child.namedChildren;
      if (alias?.type === 'identifier' && type) aliases.set(identifierName(alias.text), type);
    } else if (child.type === 'namespace_declaration') {
      const ns = child.childForFieldName('name')?.text;
      const body = child.childForFieldName('body');
      collectClasses(body?.namedChildren ?? [], path, joinNamespace(namespace, ns), into, aliases);
    } else if (child.type === 'file_scoped_namespace_declaration') {
      // Everything after the declaration belongs to it: the grammar holds it as its children, or
      // (after a syntax error) leaves it next to it.
      const ns = child.childForFieldName('name')?.text;
      const members = [...child.namedChildren, ...children.slice(index + 1)];
      collectClasses(members, path, joinNamespace(namespace, ns), into, aliases);
      return;
    }
  }
}

/** The name an identifier node stands for (without the `@` of a verbatim identifier). */
const nameOf = (node: SyntaxNode | null | undefined): string | undefined =>
  node ? identifierName(node.text) : undefined;

const joinNamespace = (outer: string | undefined, inner: string | undefined) =>
  [outer, inner].filter(Boolean).join('.') || undefined;

function baseTypes(part: ClassPart): SyntaxNode[] {
  const list = part.node.namedChildren.find((c) => c.type === 'base_list');
  return list ? list.namedChildren : [];
}

function typeParametersOf(node: SyntaxNode): string[] {
  const list = node.namedChildren.find((c) => c.type === 'type_parameter_list');
  return (list?.namedChildren ?? [])
    .filter((p) => p.type === 'type_parameter')
    .map((p) => nameOf(p.namedChildren.find((c) => c.type === 'identifier')) ?? p.text);
}

function classInfo(parts: ClassPart[]): ClassInfo {
  const node = parts[0].node;
  return {
    name: nameOf(node.childForFieldName('name'))!,
    namespace: parts[0].namespace,
    outers: parts[0].outers,
    parts,
    typeParameters: typeParametersOf(node),
    modifiers: new Set(
      parts
        .flatMap((p) => p.node.namedChildren.filter((c) => c.type === 'modifier'))
        .map((m) => m.text),
    ),
  };
}

/** `Shop.Sagas` for `global::Shop.Sagas.Base<T>`, as names; empty for an unqualified name. */
function qualifierOf(node: SyntaxNode): string[] {
  if (node.type !== 'qualified_name') return [];
  let text = node.text.replace(/\s|global::/g, '');
  for (let before = ''; before !== text;) {
    before = text;
    text = text.replace(/<[^<>]*>/g, '');
  }
  return text.split('.').slice(0, -1).map(identifierName);
}

/** Whether `inner` is written in `namespace` inside the classes `outers`, or some of them. */
const enclosedBy = (
  inner: { namespace: string | undefined; outers: readonly string[] },
  { namespace, outers }: { namespace: string | undefined; outers: readonly string[] },
) => namespace === inner.namespace && outers.every((o, i) => inner.outers[i] === o);

/**
 * The class `name` with `arity` type parameters, as `from` can mean it. A nested class is meant only
 * by its qualified name or from inside its outer class. When there are several, the one in the
 * nearest outer class or namespace.
 */
function findClass(
  name: string,
  arity: number,
  qualifier: readonly string[],
  from: ClassInfo,
  byName: ReadonlyMap<string, ClassInfo[]>,
): ClassInfo | undefined {
  const all = (byName.get(name) ?? []).filter(
    // A nested class cannot derive from itself: such a base is one that was not given.
    (c) => c.typeParameters.length === arity && !(c === from && from.outers.length),
  );
  const named = qualifier.length
    ? all.filter((c) => {
        const container = [...(c.namespace?.split('.') ?? []), ...c.outers];
        return `.${container.join('.')}`.endsWith(`.${qualifier.join('.')}`);
      })
    : all.filter((c) => !c.outers.length || enclosedBy(from, c));
  const candidates = named.length ? named : all.filter((c) => !c.outers.length);
  if (candidates.length <= 1) return candidates[0];
  const nearest = candidates
    .filter((c) => c.outers.length && enclosedBy(from, c))
    .sort((a, b) => b.outers.length - a.outers.length)[0];
  if (nearest) return nearest;
  for (
    let ns = from.namespace;
    ;
    ns = ns.includes('.') ? ns.slice(0, ns.lastIndexOf('.')) : undefined
  ) {
    const here = candidates.find((c) => !c.outers.length && c.namespace === ns);
    if (here) return here;
    if (ns === undefined) return candidates[0];
  }
}

/**
 * How a class reaches `MassTransitStateMachine<T>`: through its bases in the given files (generic,
 * qualified, or behind a `using` alias), the instance type following the type parameters.
 */
function lineage(start: ClassInfo, byName: ReadonlyMap<string, ClassInfo[]>): Lineage {
  const chain = [start];
  let bindings = new Map<string, string>();
  for (let current = start; ;) {
    let next: { info: ClassInfo; args: string[] } | undefined;
    let unknown: { base: SyntaxNode; part: ClassPart } | undefined;
    search: for (const part of current.parts) {
      for (const written of baseTypes(part)) {
        const alias =
          written.type === 'identifier' ? part.aliases.get(nameOf(written)!) : undefined;
        const base = alias ?? written;
        const generic = base.type === 'qualified_name' ? (base.namedChildren.at(-1) ?? null) : base;
        const name = lastName(generic);
        const args = typeArguments(generic).map((a) => bindings.get(a) ?? a);
        if (name === 'MassTransitStateMachine' && generic?.type === 'generic_name') {
          return { kind: 'saga', chain: chain.reverse(), instanceType: args[0] ?? '' };
        }
        const info = name
          ? findClass(name, args.length, qualifierOf(base), current, byName)
          : undefined;
        if (info) {
          next = { info, args };
          break search;
        }
        if (!unknown && (written.type === 'generic_name' || written.type === 'identifier')) {
          unknown = { base: written, part };
        }
      }
    }
    if (!next) return unknown ? { kind: 'unknown', ...unknown, chain } : { kind: 'none' };
    if (chain.includes(next.info)) return { kind: 'cycle', chain };
    chain.push(next.info);
    const args = next.args;
    bindings = new Map(next.info.typeParameters.map((p, i) => [p, args[i] ?? p]));
    current = next.info;
  }
}

/**
 * The extension methods (`static M(this X x, …)`, or a method of an `extension(X x)` block, in a
 * static class) of the given files, by name.
 */
function extensionMethods(infos: readonly ClassInfo[]): Map<string, Extension[]> {
  const found = new Map<string, Extension[]>();
  const add = (
    node: SyntaxNode,
    part: ClassPart,
    receiver: SyntaxNode | null | undefined,
    params: SyntaxNode[],
  ) => {
    const name = nameOf(node.childForFieldName('name'));
    if (!name) return;
    const extension: Extension = {
      node,
      part,
      receiver: nameOf(receiver),
      params,
      required: params.filter((p) => !p.children.some((c) => c.type === '=')).length,
    };
    found.set(name, [...(found.get(name) ?? []), extension]);
  };
  for (const info of infos) {
    if (!info.modifiers.has('static')) continue;
    for (const part of info.parts) {
      for (const member of part.node.childForFieldName('body')?.namedChildren ?? []) {
        if (member.type === 'method_declaration') {
          const [self, ...rest] = parametersOf(member);
          if (self?.namedChildren.some((c) => c.type === 'modifier' && c.text === 'this')) {
            add(member, part, self.childForFieldName('name'), rest);
          }
        } else if (member.type === 'extension_declaration') {
          // A block without a name for its receiver, `extension(X)`, has static members only.
          const receiver = member.namedChildren
            .find((c) => c.type === 'receiver_parameter')
            ?.childForFieldName('name');
          if (!receiver) continue;
          const body = member.namedChildren.find((c) => c.type === 'extension_body');
          for (const method of body?.namedChildren ?? []) {
            // A static member is called on the type, not on a value of it.
            if (method.type !== 'method_declaration') continue;
            if (method.namedChildren.some((c) => c.type === 'modifier' && c.text === 'static')) {
              continue;
            }
            add(method, part, receiver, parametersOf(method));
          }
        }
      }
    }
  }
  return found;
}

/**
 * Of extension methods that all fit: those of static classes nested closest around the saga, else
 * those of top-level classes, else all.
 */
function nearestExtensions(fitting: Extension[], saga: ClassPart): Extension[] {
  const around = fitting.filter((e) => e.part.outers.length && enclosedBy(saga, e.part));
  if (around.length) {
    const depth = Math.max(...around.map((e) => e.part.outers.length));
    return around.filter((e) => e.part.outers.length === depth);
  }
  const topLevel = fitting.filter((e) => !e.part.outers.length);
  return topLevel.length ? topLevel : fitting;
}

const parametersOf = (method: SyntaxNode): SyntaxNode[] =>
  (method.childForFieldName('parameters')?.namedChildren ?? []).filter(
    (p) => p.type === 'parameter',
  );

/** The nodes of a class without its nested classes, which are looked at on their own. */
function* ownDescendants(node: SyntaxNode): Generator<SyntaxNode> {
  for (const child of node.namedChildren) {
    if (child.type === 'class_declaration') continue;
    yield child;
    yield* ownDescendants(child);
  }
}

/** A class with a constructor full of `Initially`/`During` that derives from an unknown base. */
function warnForUnknownBase(
  name: string,
  { base, part, chain }: { base: SyntaxNode; part: ClassPart; chain: readonly ClassInfo[] },
  warnings: ImportWarning[],
) {
  const usesDsl = chain
    .flatMap((c) => c.parts)
    .some((p) =>
      [...ownDescendants(p.node)].some((n) => {
        const call = callOf(n);
        return (
          (!call?.receiver || call.receiver.type === 'this') &&
          ['Initially', 'During', 'DuringAny'].includes(call?.name ?? '')
        );
      }),
    );
  if (usesDsl) {
    warnings.push({
      path: part.path,
      line: line(part.node),
      message: `${name} derives from ${base.text}, which is not a MassTransitStateMachine in the given files. If it is one through another base class, add the file with that class.`,
    });
  }
}

// ---- reading one saga

/** What a chain does on the way into the state it leads to. */
interface Effects {
  activities: Activity[];
  /** The requests made on entering the target, by name. */
  requests: string[];
  /** The timeouts scheduled or cancelled on entering the target, in order. */
  timers: Pick<Timer, 'action' | 'name'>[];
  /** The routing slips started on entering the target (ADR 0023). */
  slips: RoutingSlip[];
}

const noEffects = (): Effects => ({ activities: [], requests: [], timers: [], slips: [] });

/** The effects as a warning names them. */
const effectNames = ({ activities, requests, timers, slips }: Effects): string[] => [
  ...activities.map((a) => a.name),
  ...requests,
  ...timers.map((t) => `${t.action} ${t.name}`),
  ...slips.map((s) => `routing slip ${s.name}`),
];

/** What a final state cannot show, as a warning names it: it only sends and publishes messages. */
const notInFinal = (effects: Effects): string[] => effectNames({ ...effects, activities: [] });

/** One way out of an `If`/`IfElse`: its condition, where it leads, what it does. */
interface Branch extends Effects {
  guard?: string;
  target: string | undefined;
  /** How many messages of the chain come before those of the branch; all of them when not set. */
  after?: number;
}

interface Chain {
  /** The calls of `When(E).A().B()`, outermost last. */
  calls: Call[];
}

interface Transition extends Effects {
  source: string;
  target: string | undefined;
  event: string;
  guard?: string;
  at: SourceLocation;
}

/** The message types Courier answers a routing slip's subscriber with, by outcome. */
const SLIP_OUTCOME_TYPES: Readonly<Record<string, 'Completed' | 'Faulted'>> = {
  RoutingSlipCompleted: 'Completed',
  RoutingSlipFaulted: 'Faulted',
};

/**
 * The text of a TODO comment ("TODO guard: X" or "TODO timeout: X" in a block comment) right after `node`. Ariadne writes the text of a
 * guard or a timeout there, so that a round trip keeps what the diagram said.
 */
function todoNote(node: SyntaxNode, kind: string): string | undefined {
  const comments: string[] = [];
  for (let n: SyntaxNode | null = node; n && !comments.length; n = n.parent) {
    for (let next = n.nextSibling; next?.type === 'comment'; next = next.nextSibling) {
      comments.push(next.text);
    }
    if (n.type === 'argument_list') break;
  }
  const found = comments.join(' ').match(new RegExp(`^/\\*\\s*TODO ${kind}:\\s*(.*?)\\s*\\*/$`));
  return found ? found[1].replace(/\* \//g, '*/') : undefined;
}

/** The text of a guard: the body of its lambda; a generated `true` gives the guard it stands for. */
function guardText(lambda: SyntaxNode): string {
  const body = lambdaBody(lambda) ?? lambda;
  const text = body.text.replace(/\s+/g, ' ');
  return (text === 'true' ? todoNote(body, 'guard') : undefined) ?? text;
}

/** The events of a request: its outcomes, and the further responses of one with several. */
const REQUEST_EVENTS: readonly string[] = [
  'Completed',
  'Completed2',
  'Completed3',
  'Faulted',
  'TimeoutExpired',
];

/**
 * The event a `When(…)` waits for: `Ask.Completed` (or `.Completed2`) keeps the request it belongs
 * to, and the timeout `Reminder.Received` (or `.AnyReceived`) is the event `Reminder`.
 */
function eventName(node: SyntaxNode | null): string | null {
  const name = lastName(node);
  if (node?.type === 'member_access_expression' && name) {
    const owner = lastName(node.childForFieldName('expression'));
    if (owner && REQUEST_EVENTS.includes(name)) return `${owner}.${name}`;
    if (owner && (name === 'Received' || name === 'AnyReceived')) return owner;
  }
  return name;
}

const DURATION_UNITS: Record<string, string> = {
  Milliseconds: 'ms',
  Seconds: 's',
  Minutes: 'm',
  Hours: 'h',
  Days: 'd',
};

/** `TimeSpan.FromSeconds(30)` as `30s`; a TODO note (`kind`) or else the code as it is written. */
function durationText(node: SyntaxNode, kind = 'timeout'): string {
  const note = todoNote(node, kind);
  if (note) return note;
  const text = node.text.replace(/\s+/g, ' ');
  const found = text.match(/^TimeSpan\.From(\w+)\(\s*(\d+(?:\.\d+)?)\s*\)$/);
  const unit = found ? DURATION_UNITS[found[1]] : undefined;
  if (found && unit) return `${found[2]}${unit}`;
  return text;
}

/** Prefix of the key of a join among the states: no state can be called that. */
const JOIN = 'join:';

const UNSUPPORTED = new Set(['IfAsync', 'IfElseAsync', 'Switch']);

/**
 * The calls of a constructor that the importer passes over without a warning, because they change
 * nothing in the diagram. Every other call it does not read is warned about.
 */
const SILENT_CALLS: ReadonlySet<string> = new Set([
  // Harmless: removes a finalized instance from the repository; the final state is drawn anyway.
  'SetCompletedWhenFinalized',
  // Harmless: says when an instance counts as completed, which concerns the repository only.
  'SetCompleted',
  // Harmless: `State(() => X)` declares a state that is already read from its property or field.
  'State',
  // Harmless: names the state machine for logs and diagnostics; the diagram uses the class name.
  'Name',
]);

/** What a parameter of an inlined method stands for: an argument, read where it was written. */
interface Bound {
  node: SyntaxNode;
  scope: Scope;
}
type Scope = ReadonlyMap<string, Bound>;
const NO_SCOPE: Scope = new Map();

class SagaReader {
  private readonly states = new Map<string, SourceLocation>();
  private readonly events = new Map<string, { messageType: string; correlation?: string }>();
  private readonly methods = new Map<string, { node: SyntaxNode; part: ClassPart }>();
  private readonly transitions: Transition[] = [];
  private readonly enterActivities = new Map<string, Activity[]>();
  private readonly enterRequests = new Map<string, string[]>();
  private readonly enterTimers = new Map<string, Pick<Timer, 'action' | 'name'>[]>();
  private readonly enterSlips = new Map<string, RoutingSlip[]>();
  /** What `WhenEnter(Final, …)` and `Finally(…)` send and publish, and where the first of them is. */
  private readonly finalActivities: Activity[] = [];
  private finalAt: SourceLocation | undefined;
  private readonly requests = new Map<string, { timeout?: string }>();
  private readonly schedules = new Map<string, { delay?: string }>();
  /** `CompositeEvent(() => X, …, A, B)`: X, the events it waits for, and where it is declared. */
  private readonly composites = new Map<string, { events: string[]; at: SourceLocation }>();
  private readonly ignores = new Map<string, string[]>();
  private readonly said = new Set<string>();
  /** Calls not followed into a method, which a warning has already explained. */
  private readonly explained = new Set<string>();
  /** States named in `During(…)` that are not declared in the given files, and where. */
  private readonly used = new Map<string, SourceLocation>();
  private stateProperty: string | undefined;
  private usesAny = false;

  constructor(
    private readonly className: string,
    private readonly instanceType: string,
    /** The parts of each class in the chain, the base first: the saga class is the last. */
    private readonly levels: readonly (readonly ClassPart[])[],
    private readonly warnings: ImportWarning[],
    private readonly extensions: ReadonlyMap<string, Extension[]>,
    private readonly paths: ReadonlyMap<unknown, string>,
  ) {}

  private get parts(): readonly ClassPart[] {
    return this.levels.at(-1)!;
  }

  read(): ImportedSaga {
    const constructors: { part: ClassPart; node: SyntaxNode }[] = [];
    for (const parts of this.levels) {
      // A method of a derived class hides the one of its base with the same name.
      const seen = new Set<string>();
      for (const part of parts) {
        const body = part.node.childForFieldName('body');
        for (const member of body?.namedChildren ?? []) {
          if (member.type === 'property_declaration' || member.type === 'field_declaration') {
            this.readMember(member, part);
          } else if (member.type === 'method_declaration') {
            const name = nameOf(member.childForFieldName('name'));
            if (name && !seen.has(name)) {
              seen.add(name);
              this.methods.set(name, { node: member, part });
            }
          } else if (member.type === 'constructor_declaration') {
            constructors.push({ part, node: member });
          }
        }
      }
    }
    for (const { part, node } of constructors) {
      this.readStatements(node.childForFieldName('body')?.namedChildren ?? [], part, 0);
    }
    return this.build();
  }

  // ---- declarations

  private readMember(member: SyntaxNode, part: ClassPart): void {
    const type = member.childForFieldName('type');
    const names: string[] = [];
    if (member.type === 'property_declaration') {
      const name = nameOf(member.childForFieldName('name'));
      if (name) names.push(name);
    } else {
      const declaration = member.namedChildren.find((c) => c.type === 'variable_declaration');
      for (const d of declaration?.namedChildren.filter((c) => c.type === 'variable_declarator') ??
        []) {
        const name = nameOf(d.namedChildren.find((c) => c.type === 'identifier'));
        if (name) names.push(name);
      }
    }
    const typeNode =
      type ??
      member.namedChildren
        .find((c) => c.type === 'variable_declaration')
        ?.childForFieldName('type') ??
      null;
    const typeName = lastName(typeNode);
    for (const name of names) {
      if (typeName === 'State') this.states.set(name, { path: part.path, line: line(member) });
      else if (typeName === 'Event') {
        this.events.set(name, { messageType: typeArguments(typeNode)[0] ?? name });
      }
    }
  }

  // ---- the constructor

  /**
   * The statements of the constructor, or of a helper method it calls (`ConfigureStates();`),
   * which are read in its place. `this.During(…)` is `During(…)`.
   */
  private readStatements(statements: readonly SyntaxNode[], part: ClassPart, depth: number): void {
    for (const statement of statements) {
      if (statement.type === 'comment' || statement.type === 'empty_statement') continue;
      const expression =
        statement.type === 'expression_statement' ? (statement.namedChildren[0] ?? null) : null;
      if (!expression && statement.type !== 'invocation_expression') {
        this.warn(
          { path: part.path, line: line(statement) },
          `This ${statementKind(statement)} is not read: what it declares is missing from the diagram.`,
        );
        continue;
      }
      const call = callOf(expression ?? statement);
      if (!call || (call.receiver && call.receiver.type !== 'this')) continue;
      this.readStatement(call, part, depth);
    }
  }

  private readStatement(call: Call, part: ClassPart, depth: number): void {
    const at = { path: part.path, line: callLine(call) };
    switch (call.name) {
      case 'InstanceState':
        this.readInstanceState(call, at);
        break;
      case 'Event':
        this.readEvent(call, part.path);
        break;
      case 'Initially':
        this.readBlock([INITIAL], call.args, at);
        break;
      case 'During':
        this.readDuring(call, at);
        break;
      case 'DuringAny':
        this.usesAny = true;
        this.readBlock(['*'], call.args, at);
        break;
      case 'WhenEnter':
        this.readWhenEnter(call, at);
        break;
      case 'Request':
        this.readRequest(call, at);
        break;
      case 'Schedule':
        this.readSchedule(call, at);
        break;
      case 'SubState':
        this.readSubState(call, at);
        break;
      case 'CompositeEvent':
        this.readComposite(call, at);
        break;
      case 'Finally':
        this.readFinally(call, at);
        break;
      case 'WhenLeave':
      case 'WhenEnterAny':
      case 'WhenLeaveAny':
      case 'BeforeEnter':
      case 'AfterLeave':
      case 'Fault':
      case 'OnUnhandledEvent':
        this.warn(at, `${call.name}(…) is not shown in the diagram yet.`);
        break;
      default: {
        const method = this.methods.get(call.name);
        if (!method) {
          if (!SILENT_CALLS.has(call.name)) this.warn(at, `${call.name}(…) is not read.`);
          break;
        }
        if (depth >= MAX_DEPTH) {
          this.warn(
            at,
            `${call.name}(…) is more than ${MAX_DEPTH} helper methods deep: it is not read.`,
          );
          break;
        }
        const arrow = method.node.namedChildren.find((c) => c.type === 'arrow_expression_clause');
        const body = arrow
          ? arrow.namedChildren
          : method.node.childForFieldName('body')?.namedChildren;
        this.readStatements(body ?? [], method.part, depth + 1);
      }
    }
  }

  /** `InstanceState(x => x.CurrentState)`; the int form lists the states behind the property. */
  private readInstanceState(call: Call, at: SourceLocation): void {
    const [lambda, ...states] = call.args;
    const body = lambda ? lambdaBody(lambda) : null;
    if (body?.type === 'member_access_expression') this.stateProperty = lastName(body) ?? undefined;
    if (states.length > 0) {
      const listed = states.map((s) => lastName(s) ?? short(s.text)).join(', ');
      this.warn(
        at,
        `InstanceState(…): the int mapping of the states and their order (${listed}) are not kept.`,
      );
    }
  }

  /** `SubState(() => Paused, Processing)`: the diagram draws `Paused` as a state of its own. */
  private readSubState(call: Call, at: SourceLocation): void {
    const lambda = call.args[0];
    const name = lambda ? lastName(lambdaBody(lambda)) : null;
    // The parent is the last argument, also of `SubState(() => X, x => x.Property, Parent)`.
    const parent = call.args.length > 1 ? lastName(call.args.at(-1)!) : null;
    this.warn(
      at,
      name && parent
        ? `SubState(${name}, ${parent}): ${name} is drawn as an ordinary state, not as a sub-state of ${parent}.`
        : 'SubState(…) is not shown in the diagram yet.',
    );
  }

  /** `Request(() => Ask, x => x.RequestId, r => r.Timeout = …)`: a request and how long it waits. */
  private readRequest(call: Call, at: SourceLocation): void {
    const lambda = call.args[0];
    const name = lambda ? lastName(lambdaBody(lambda)) : null;
    if (!name) {
      this.warn(at, 'Request(…) names no request that could be read.');
      return;
    }
    let timeout: string | undefined;
    for (const arg of call.args.slice(1)) {
      for (const node of [arg, ...descendants(arg)]) {
        const right =
          node.type === 'assignment_expression' ? node.childForFieldName('right') : null;
        if (right && lastName(node.childForFieldName('left')) === 'Timeout') {
          timeout = durationText(right);
        }
      }
    }
    this.requests.set(name, timeout ? { timeout } : {});
  }

  /** `CompositeEvent(() => Ready, x => x.Status, A, B)`: the join `Ready` and the events it waits for. */
  private readComposite(call: Call, at: SourceLocation): void {
    const lambda = call.args[0];
    const name = lambda ? lastName(lambdaBody(lambda)) : null;
    if (!name) {
      this.warn(at, 'CompositeEvent(…) names no event that could be read.');
      return;
    }
    const events: string[] = [];
    for (const arg of call.args.slice(2)) {
      if (arg.type === 'member_access_expression' && /^CompositeEventOptions\b/.test(arg.text)) {
        this.warn(at, `${arg.text} is not shown in the diagram.`);
        continue;
      }
      const event = eventName(arg);
      if (event) events.push(event);
    }
    if (events.length < 2) {
      this.warn(
        at,
        `CompositeEvent(${name}, …) waits for fewer than two events that could be read.`,
      );
    }
    this.composites.set(name, { events, at });
  }

  /** `Schedule(() => Reminder, x => x.TokenId, s => s.Delay = …)`: a timeout and when it fires. */
  private readSchedule(call: Call, at: SourceLocation): void {
    const lambda = call.args[0];
    const name = lambda ? lastName(lambdaBody(lambda)) : null;
    if (!name) {
      this.warn(at, 'Schedule(…) names no timeout that could be read.');
      return;
    }
    let delay: string | undefined;
    for (const arg of call.args.slice(1)) {
      for (const node of [arg, ...descendants(arg)]) {
        const right =
          node.type === 'assignment_expression' ? node.childForFieldName('right') : null;
        if (right && lastName(node.childForFieldName('left')) === 'Delay') {
          delay = durationText(right, 'delay');
        }
      }
    }
    this.schedules.set(name, delay ? { delay } : {});
  }

  /** `Schedule(Reminder, …)` or `Unschedule(Reminder)` in a chain, as a timer of the state. */
  private timerIn(call: Call, place: SourceLocation): Pick<Timer, 'action' | 'name'> | undefined {
    const name = lastName(call.args[0] ?? null);
    if (!name) {
      this.warn(place, `${call.name}(…) names no timeout that could be read.`);
      return undefined;
    }
    return { action: call.name === 'Schedule' ? 'schedule' : 'unschedule', name };
  }

  /** `Request(Ask, context => new Ask(…))` in a chain: the request, by name. */
  private requestIn(call: Call, place: SourceLocation): string | undefined {
    const name = lastName(call.args[0] ?? null);
    if (!name) this.warn(place, 'Request(…) names no request that could be read.');
    return name ?? undefined;
  }

  /** What an event is configured with that the diagram cannot say. */
  private warnEventSettings(call: Call, path: string): void {
    for (const arg of call.args.slice(1)) {
      for (const node of [arg, ...descendants(arg)]) {
        const inner = callOf(node);
        if (inner?.name === 'OnMissingInstance') {
          this.warn(
            { path, line: callLine(inner) },
            'OnMissingInstance(…) is not shown in the diagram.',
          );
        } else if (
          node.type === 'assignment_expression' &&
          lastName(node.childForFieldName('left')) === 'InsertOnInitial'
        ) {
          this.warn({ path, line: line(node) }, 'InsertOnInitial is not shown in the diagram.');
        }
      }
    }
  }

  /** `Event(() => X, x => x.CorrelateById(…))`: what correlates the event. */
  private readEvent(call: Call, path: string): void {
    this.warnEventSettings(call, path);
    const lambda = call.args[0];
    const name = lambda ? lastName(lambdaBody(lambda)) : null;
    if (!name) return;
    const known = this.events.get(name) ?? { messageType: call.typeArgs[0] ?? name };
    const configure = call.args[1];
    if (configure) {
      for (const node of [configure, ...descendants(configure)]) {
        const inner = callOf(node);
        if (inner && ['CorrelateById', 'CorrelateBy'].includes(inner.name)) {
          known.correlation =
            `${inner.name}${node.childForFieldName('arguments')?.text ?? '()'}`.replace(
              /\s+/g,
              ' ',
            );
          break;
        }
      }
    }
    this.events.set(name, known);
  }

  /** `During(A, B, When(E)…)`: the names before the first handler are states, declared or not. */
  private readDuring(call: Call, at: SourceLocation): void {
    const sources: string[] = [];
    let rest = call.args;
    while (rest.length > 0 && ['identifier', 'member_access_expression'].includes(rest[0].type)) {
      const name = lastName(rest[0]);
      if (!name) break;
      sources.push(name);
      if (![INITIAL, FINAL].includes(name) && !this.states.has(name) && !this.used.has(name)) {
        this.used.set(name, at);
      }
      rest = rest.slice(1);
    }
    if (sources.length === 0) {
      this.warn(at, 'During(…) without a state that could be read.');
      return;
    }
    this.readBlock(sources, rest, at);
  }

  private readBlock(sources: string[], handlers: SyntaxNode[], at: SourceLocation): void {
    for (const handler of handlers) {
      const chain = this.flatten(handler, 0);
      if (!chain || chain.calls.length === 0) {
        this.warn(
          { path: at.path, line: line(handler) },
          `Could not read this handler: ${short(handler.text)}`,
        );
        continue;
      }
      const first = chain.calls[0];
      if (first.name === 'Ignore') {
        const event = eventName(first.args[0] ?? null);
        if (event && first.args.length > 1) {
          this.warn(
            this.place(first, at.path),
            `Ignore(${event}, …) ignores ${event} only when its filter holds; the diagram shows it as always ignored.`,
          );
        }
        for (const source of sources) {
          if (event && source !== '*' && source !== INITIAL) {
            this.ignores.set(source, [...(this.ignores.get(source) ?? []), event]);
          } else {
            this.warn(
              this.place(first, at.path),
              `Ignore(${event ?? '…'}) is not drawn for this state.`,
            );
          }
        }
        continue;
      }
      if (first.name !== 'When') {
        this.warn(this.place(first, at.path), `${first.name}(…) is not shown in the diagram yet.`);
        continue;
      }
      this.readWhen(sources, chain, at);
    }
  }

  /** One `When(E)…` chain: a transition from each source. */
  private readWhen(sources: string[], chain: Chain, at: SourceLocation): void {
    const [when, ...calls] = chain.calls;
    const event = eventName(when.args[0] ?? null);
    if (!event) {
      this.warn(this.place(when, at.path), 'This When(…) names no event that could be read.');
      return;
    }
    let guard: string | undefined;
    const filter = when.args[1];
    if (filter) {
      guard = guardText(filter);
    }
    let target: string | undefined;
    const effects = noEffects();
    const branches: Branch[] = [];
    // The branches of `If` calls no transition has followed yet, and where their effects go.
    let pending: {
      branch: Branch;
      place: SourceLocation;
      index: Record<keyof Effects, number>;
    }[] = [];
    // `If(c, b => b.TransitionTo(A)).TransitionTo(B)`: MassTransit runs the activities in order, so
    // the saga ends in B either way (passing through A when c holds).
    const passOver = (to: string | undefined) => {
      for (const { branch, place, index } of pending.reverse()) {
        const position = branches.indexOf(branch);
        branches.splice(position, 1);
        for (const later of branches.slice(position)) {
          later.after = (later.after ?? 0) + branch.activities.length;
        }
        effects.activities.splice(index.activities, 0, ...branch.activities);
        effects.requests.splice(index.requests, 0, ...branch.requests);
        effects.timers.splice(index.timers, 0, ...branch.timers);
        effects.slips.splice(index.slips, 0, ...branch.slips);
        if (branch.target) {
          this.warn(
            place,
            `When ${branch.guard} holds, the saga passes through ${branch.target} on its way to ${to ?? 'the next state'}: drawn as one transition.`,
          );
        }
        const things = effectNames(branch);
        if (things.length) {
          this.warn(
            place,
            `${things.join(', ')} only when ${branch.guard} holds: shown as always.`,
          );
        }
      }
      pending = [];
    };
    for (const call of calls) {
      const place = this.place(call, at.path);
      if (this.readEffect(call, place, effects)) continue;
      if (call.name === 'If' || call.name === 'IfElse') {
        const read = this.readIf(call, place).map((branch): Branch => ({
          ...branch,
          after: effects.activities.length,
        }));
        branches.push(...read);
        if (call.name === 'If') {
          const index = {
            activities: effects.activities.length,
            requests: effects.requests.length,
            timers: effects.timers.length,
            slips: effects.slips.length,
          };
          pending.push(...read.map((branch) => ({ branch, place, index })));
        }
      } else if (call.name === 'TransitionTo') {
        target = lastName(call.args[0] ?? null) ?? undefined;
        if (!target) this.warn(place, 'TransitionTo(…) names no state that could be read.');
        passOver(target);
      } else if (call.name === 'Finalize') {
        target = FINAL;
        passOver(target);
      } else if (UNSUPPORTED.has(call.name)) {
        this.warn(place, `${call.name}(…) is not shown in the diagram yet.`);
      } else {
        this.runsCode(call, place);
      }
    }
    // `If(c, then…)` and `IfElse(c, then…, else…)`: a transition per branch, each with its guard.
    // What follows an `If` (`.TransitionTo(B)`) is the way out when no condition holds.
    const ways: Branch[] = [...branches];
    if (branches.length > 0) {
      const guard = branches.length === 1 ? `!(${branches[0].guard})` : 'otherwise';
      if (target) ways.push({ guard, target, ...noEffects() });
    } else {
      ways.push({ guard, target, ...noEffects() });
    }
    for (const way of ways) {
      // A final state keeps the order in which its messages are sent, also of those the chain sends
      // after the `If`; an ordinary state lists what the chain does before what the branch does.
      const before = way.target === FINAL ? way.after : undefined;
      const activities = [...effects.activities];
      activities.splice(before ?? activities.length, 0, ...way.activities);
      for (const source of sources) {
        this.transitions.push({
          source,
          target: way.target,
          event,
          ...(way.guard ? { guard: way.guard } : {}),
          activities,
          requests: [...effects.requests, ...way.requests],
          timers: [...effects.timers, ...way.timers],
          slips: [...effects.slips, ...way.slips],
          at: this.place(when, at.path),
        });
      }
    }
  }

  /**
   * A call of a chain that does something on the way into a state (in a branch of an `If` too):
   * adds it to `into`. False for any other call.
   */
  private readEffect(call: Call, place: SourceLocation, into: Effects): boolean {
    const slip = this.slipIn(call);
    if (slip) {
      into.slips.push(slip);
    } else if (['Send', 'SendAsync', 'Publish', 'PublishAsync'].includes(call.name)) {
      const activity = this.activityOf(call, place);
      if (activity) into.activities.push(activity);
    } else if (call.name === 'Request') {
      const request = this.requestIn(call, place);
      if (request) into.requests.push(request);
    } else if (call.name === 'Schedule' || call.name === 'Unschedule') {
      const timer = this.timerIn(call, place);
      if (timer) into.timers.push(timer);
    } else {
      return false;
    }
    return true;
  }

  /** `If(c, then => …)` / `IfElse(c, then => …, otherwise => …)`: one branch per lambda. */
  private readIf(call: Call, place: SourceLocation): Branch[] {
    const isElse = call.name === 'IfElse';
    const condition = call.args[0];
    const lambdas = call.args.slice(1, isElse ? 3 : 2);
    if (!condition || lambdas.length < (isElse ? 2 : 1)) {
      this.warn(place, `${call.name}(…) could not be read.`);
      return [];
    }
    const text = guardText(condition);
    const branches = lambdas.map((lambda, index): Branch => {
      const branch: Branch = {
        guard: index === 0 ? text : `!(${text})`,
        target: undefined,
        ...noEffects(),
      };
      const inner = this.flatten(
        lambda.type === 'lambda_expression' ? lambdaBody(lambda) : null,
        0,
      );
      for (const step of inner?.calls ?? []) {
        const at = this.place(step, place.path);
        if (this.readEffect(step, at, branch)) continue;
        if (step.name === 'TransitionTo') {
          branch.target = lastName(step.args[0] ?? null) ?? undefined;
          if (!branch.target) this.warn(at, 'TransitionTo(…) names no state that could be read.');
        } else if (step.name === 'Finalize') {
          branch.target = FINAL;
        } else if (UNSUPPORTED.has(step.name) || step.name === 'If' || step.name === 'IfElse') {
          this.warn(at, `${step.name}(…) is not shown in the diagram yet.`);
        } else {
          this.runsCode(step, at);
        }
      }
      return branch;
    });
    return branches;
  }

  private readWhenEnter(call: Call, at: SourceLocation): void {
    const state = lastName(call.args[0] ?? null);
    const lambda = call.args[1];
    const body = lambda?.type === 'lambda_expression' ? lambdaBody(lambda) : null;
    if (!state || !body) {
      this.warn(at, 'WhenEnter(…) could not be read.');
      return;
    }
    if (state === INITIAL) {
      this.warn(at, `WhenEnter(${state}, …): nothing is shown in the initial state.`);
      return;
    }
    if (state === FINAL) {
      this.readFinal(call, body, at);
      return;
    }
    const chain = this.flatten(body, 0);
    for (const inner of chain?.calls ?? []) {
      const place = this.place(inner, at.path);
      const slip = this.slipIn(inner);
      if (slip) {
        this.enterSlips.set(state, [...(this.enterSlips.get(state) ?? []), slip]);
      } else if (['Send', 'SendAsync', 'Publish', 'PublishAsync'].includes(inner.name)) {
        const activity = this.activityOf(inner, place);
        if (activity) {
          this.enterActivities.set(state, [...(this.enterActivities.get(state) ?? []), activity]);
        }
      } else if (inner.name === 'Schedule' || inner.name === 'Unschedule') {
        const timer = this.timerIn(inner, place);
        if (timer) this.enterTimers.set(state, [...(this.enterTimers.get(state) ?? []), timer]);
      } else if (inner.name === 'Request') {
        const request = this.requestIn(inner, place);
        if (request)
          this.enterRequests.set(state, [...(this.enterRequests.get(state) ?? []), request]);
      } else if (inner.name === 'TransitionTo' || inner.name === 'Finalize') {
        this.warnMovesOn(state, inner, place);
      } else {
        this.runsCode(inner, place);
      }
    }
  }

  /** A transition needs an event, so one made on entering a state is only reported, at each place. */
  private warnMovesOn(state: string, call: Call, place: SourceLocation): void {
    const target = call.name === 'Finalize' ? FINAL : lastName(call.args[0] ?? null);
    this.warn(
      place,
      target
        ? `${state} moves on to ${target} when it is entered (WhenEnter); a transition without an event is not drawn.`
        : 'TransitionTo(…) names no state that could be read.',
    );
  }

  /** `Finally(x => …)` is `WhenEnter(Final, x => …)`. */
  private readFinally(call: Call, at: SourceLocation): void {
    const lambda = call.args[0];
    const body = lambda?.type === 'lambda_expression' ? lambdaBody(lambda) : null;
    if (body) this.readFinal(call, body, at);
    else this.warn(at, 'Finally(…) could not be read.');
  }

  /**
   * What runs on entering the final state: its messages are kept in the order of the source, for
   * every transition into it; a final state shows nothing else.
   */
  private readFinal(call: Call, body: SyntaxNode, at: SourceLocation): void {
    const chain = this.flatten(body, 0);
    if (!chain) this.warn(at, `${call.name}(…) could not be read.`);
    for (const inner of chain?.calls ?? []) {
      const place = this.place(inner, at.path);
      const effects = noEffects();
      if (this.readEffect(inner, place, effects)) {
        if (effects.activities.length) this.finalAt ??= at;
        this.finalActivities.push(...effects.activities);
        this.warnNotInFinal(place, notInFinal(effects));
      } else if (inner.name === 'TransitionTo' || inner.name === 'Finalize') {
        this.warnMovesOn(FINAL, inner, place);
      } else {
        this.runsCode(inner, place);
      }
    }
  }

  /**
   * A routing slip built and executed in `Then(…)` / `ThenAsync(…)` (ADR 0023):
   * `new RoutingSlipBuilder(…)` and its `AddActivity("Name", …)` calls, in order. The name is a
   * `// Routing slip: Name` comment (Ariadne writes one), else the builder's variable, else
   * `RoutingSlip`; an activity compensates when its line ends in a `// compensates` comment, since
   * the itinerary itself does not say (it is a property of the activity's type in Courier).
   */
  private slipIn(call: Call): RoutingSlip | null {
    if (call.name !== 'Then' && call.name !== 'ThenAsync') return null;
    const lambda = call.args.find((a) => a.type === 'lambda_expression');
    if (!lambda) return null;
    const nodes = [lambda, ...descendants(lambda)];
    const creation = nodes.find(
      (n) =>
        n.type === 'object_creation_expression' &&
        lastName(n.childForFieldName('type')) === 'RoutingSlipBuilder',
    );
    if (!creation) return null;
    const comments = nodes.filter((n) => n.type === 'comment');
    let name = comments
      .map((c) => /routing slip:\s*([A-Za-z_]\w*)/i.exec(c.text)?.[1])
      .find((n): n is string => !!n);
    if (!name) {
      let declarator: SyntaxNode | null = creation.parent;
      for (let up = 0; declarator && declarator.type !== 'variable_declarator' && up < 3; up++) {
        declarator = declarator.parent;
      }
      const variable =
        declarator?.type === 'variable_declarator'
          ? (declarator.childForFieldName('name') ?? declarator.namedChildren[0])?.text
          : undefined;
      if (variable && !/^(builder|slip|routingSlip|b)$/i.test(variable)) {
        name = variable[0].toUpperCase() + variable.slice(1);
      }
    }
    const activities = nodes
      .map((n) => callOf(n))
      .filter((c): c is Call => c?.name === 'AddActivity')
      .map((c) => {
        const first = c.args[0];
        const named =
          first?.type === 'string_literal'
            ? first.text.replace(/^@?"|"$/g, '')
            : first && callOf(first)?.name === 'nameof'
              ? lastName(callOf(first)!.args[0] ?? null)
              : first
                ? (lastName(first) ?? first.text)
                : null;
        const end = c.node.endPosition.row;
        const compensates = comments.some(
          (k) => k.startPosition.row === end && /\bcompensates\b/i.test(k.text),
        );
        return { name: named || 'Activity', ...(compensates ? { compensates: true } : {}) };
      });
    return { name: name ?? 'RoutingSlip', activities };
  }

  // ---- chains, helper methods and extension methods

  /**
   * `When(E).Then(…).TransitionTo(S)` as a list of calls. A call to a method of the class, or to an
   * extension method of the given files, is replaced by that method's body, its parameters
   * standing for the arguments passed in (the `this` parameter for the receiver).
   */
  private flatten(node: SyntaxNode | null, depth: number, scope: Scope = NO_SCOPE): Chain | null {
    if (!node || depth > MAX_DEPTH) return null;
    if (node.type === 'parenthesized_expression') {
      return this.flatten(node.namedChildren[0] ?? null, depth, scope);
    }
    const bound = node.type === 'identifier' ? scope.get(identifierName(node.text)) : undefined;
    if (bound) return this.flatten(bound.node, depth, bound.scope);
    const written = callOf(node);
    if (!written) return null;
    const call = {
      ...written,
      receiver: written.receiver?.type === 'this' ? null : written.receiver,
      args: written.args.map((a) => this.resolve(a, scope)),
    };
    if (call.receiver) {
      const extension = this.extensionFor(call);
      if (extension && !this.tooDeep(call, depth)) {
        const self = { node: call.receiver, scope };
        const receiver = new Map(extension.receiver ? [[extension.receiver, self]] : []);
        return this.inline(
          extension.node,
          extension.params,
          this.bind(call, scope),
          depth,
          receiver,
        );
      }
      const before = this.flatten(call.receiver, depth, scope);
      return { calls: [...(before?.calls ?? []), call] };
    }
    const method = this.methods.get(call.name);
    if (method && !['When', 'Ignore'].includes(call.name) && !this.tooDeep(call, depth)) {
      return this.inline(method.node, parametersOf(method.node), this.bind(call, scope), depth);
    }
    return { calls: [call] };
  }

  /** Whether following `call` into its method goes past the depth limit (that is said once). */
  private tooDeep(call: Call, depth: number): boolean {
    if (depth < MAX_DEPTH) return false;
    this.explained.add(this.key(call));
    this.warnOnce(
      this.place(call),
      `${call.name}(…) is more than ${MAX_DEPTH} helper methods deep: it is not read.`,
    );
    return true;
  }

  /** What an argument stands for: a parameter of a method being inlined is the argument passed. */
  private resolve(node: SyntaxNode, scope: Scope): SyntaxNode {
    const bound = node.type === 'identifier' ? scope.get(identifierName(node.text)) : undefined;
    return bound ? this.resolve(bound.node, bound.scope) : node;
  }

  private bind(call: Call, scope: Scope): Bound[] {
    return callOf(call.node)!.args.map((node) => ({ node, scope }));
  }

  /** The one extension method `call` can be; several that fit are said once in a warning. */
  private extensionFor(call: Call): Extension | undefined {
    const fitting = nearestExtensions(
      (this.extensions.get(call.name) ?? []).filter(
        (e) => call.args.length >= e.required && call.args.length <= e.params.length,
      ),
      this.parts[0],
    );
    if (fitting.length > 1) {
      this.explained.add(this.key(call));
      this.warnOnce(
        this.place(call),
        `${call.name}(…) could be any of ${fitting.length} extension methods with ${call.args.length} arguments; it is left out of the diagram.`,
      );
    }
    return fitting.length === 1 ? fitting[0] : undefined;
  }

  private inline(
    method: SyntaxNode,
    params: readonly SyntaxNode[],
    args: readonly Bound[],
    depth: number,
    receiver: Scope = NO_SCOPE,
  ): Chain | null {
    const arrow = method.namedChildren.find((c) => c.type === 'arrow_expression_clause');
    const block = method.childForFieldName('body');
    const returned =
      arrow?.namedChildren[0] ??
      block?.namedChildren.find((c) => c.type === 'return_statement')?.namedChildren[0] ??
      null;
    if (!returned) return null;
    const scope = new Map<string, Bound>(receiver);
    for (const [index, param] of params.entries()) {
      const name = nameOf(param.childForFieldName('name'));
      const fallback = param.namedChildren.at(-1);
      const value =
        args[index] ??
        (param.children.some((c) => c.type === '=') && fallback
          ? { node: fallback, scope: NO_SCOPE }
          : undefined);
      if (name && value) scope.set(name, value);
    }
    return this.flatten(returned, depth + 1, scope);
  }

  /** Where a call is written: code inlined from an extension method may be in another file. */
  private place(call: Call, path = this.parts[0].path): SourceLocation {
    return { path: this.paths.get(call.node.tree) ?? path, line: callLine(call) };
  }

  private key(call: Call): string {
    return `${this.paths.get(call.node.tree)}:${call.node.startIndex}`;
  }

  /** A call that is not drawn: "runs code", unless a warning already says why it was not followed. */
  private runsCode(call: Call, place: SourceLocation): void {
    if (this.explained.has(this.key(call))) return;
    this.warnOnce(place, `${call.name}(…) runs code; it is left out of the diagram.`);
  }

  // ---- activities

  private activityOf(call: Call, at: SourceLocation): Activity | null {
    const kind = call.name.startsWith('Send') ? 'command' : 'event';
    const type = call.typeArgs[0] ?? messageTypeIn(call.args);
    if (!type) {
      this.warn(at, `The message type of ${call.name}(…) could not be read.`);
      return null;
    }
    return { kind, name: type };
  }

  // ---- the diagram

  private build(): ImportedSaga {
    const locations: ImportedSaga['locations'] = { states: {}, transitions: {} };
    const nodes: DiagramNode[] = [{ id: 'start-1', type: 'start', name: INITIAL }];
    const ids = new Map<string, string>([[INITIAL, 'start-1']]);

    // MassTransit sends the messages of the final state on entering it, after those of the transition.
    const flow = this.resolveJoins().map((t) =>
      t.target === FINAL ? { ...t, activities: [...t.activities, ...this.finalActivities] } : t,
    );
    const stateNames = [...this.states.keys()];
    // States used but not declared in the given files (e.g. inherited) still get a node.
    for (const t of flow) {
      for (const name of [t.source, t.target]) {
        if (
          name &&
          !['*', INITIAL, FINAL].includes(name) &&
          !name.startsWith(JOIN) &&
          !this.states.has(name)
        ) {
          this.states.set(name, t.at);
          stateNames.push(name);
          this.warn(t.at, `The state ${name} is not declared in the given files.`);
        }
      }
    }
    // A state named in During(…) that has no transition (only Ignore, or nothing read).
    for (const [name, at] of this.used) {
      if (this.states.has(name)) continue;
      this.states.set(name, at);
      stateNames.push(name);
      this.warn(at, `The state ${name} is not declared in the given files.`);
    }
    for (const name of stateNames) {
      const id = uniqueId(`state-${slug(name)}`, nodes);
      ids.set(name, id);
      const node: DiagramNode = { id, type: 'state', name };
      nodes.push(node);
      locations.states[id] = this.states.get(name)!;
    }
    const finals = finalNodes(flow, nodes);
    nodes.push(...new Set(finals.values()));
    if (this.finalAt && !finals.size) {
      this.warn(
        this.finalAt,
        `The messages of the final state (${this.finalActivities.map((a) => a.name).join(', ')}) are not shown: no drawn transition leads into the final state.`,
      );
    }
    if (this.usesAny) {
      nodes.push({ id: 'any-1', type: 'any', name: 'Any state' });
      ids.set('*', 'any-1');
    }
    for (const name of this.joinsIn(flow)) {
      const id = uniqueId(`join-${slug(name)}`, nodes);
      nodes.push({ id, type: 'join', name });
      ids.set(`${JOIN}${name}`, id);
    }

    // The routing slips each state starts (ADR 0023): on the transitions into it, and in WhenEnter.
    const slipsOf = new Map<string, RoutingSlip[]>();
    const addSlips = (state: string, slips: readonly RoutingSlip[]) => {
      const known = slipsOf.get(state) ?? [];
      for (const slip of slips) if (!known.some((k) => k.name === slip.name)) known.push(slip);
      if (known.length) slipsOf.set(state, known);
    };
    for (const [state, slips] of this.enterSlips) addSlips(state, slips);
    for (const t of flow) {
      const into = t.target === undefined ? t.source : t.target;
      if (t.slips.length && ![INITIAL, FINAL, '*'].includes(into) && !into.startsWith(JOIN)) {
        addSlips(into, t.slips);
      }
    }
    // `When(RoutingSlipCompleted)` in a state is the outcome of the slip that state starts.
    const renamed = new Set<string>();
    const eventOf = (t: Transition): string => {
      const type = this.events.get(t.event)?.messageType ?? t.event;
      const outcome = SLIP_OUTCOME_TYPES[type];
      if (!outcome) return t.event;
      const slips = slipsOf.get(t.source) ?? [];
      if (slips.length !== 1) {
        this.warn(
          t.at,
          `${t.event} is the outcome of a routing slip, but ${t.source} starts ${slips.length ? 'several' : 'none'}: shown as it is.`,
        );
        return t.event;
      }
      renamed.add(t.event);
      return `${slips[0].name}.${outcome}`;
    };

    // Activities belong to the state a transition leads into; WhenEnter ones to their state.
    const entering = new Map<string, Activity[][]>();
    const slipping = new Map<string, string[][]>();
    const requesting = new Map<string, string[][]>();
    const timing = new Map<string, string[][]>();
    const edges: DiagramEdge[] = [];
    for (const t of flow) {
      if (t.source === FINAL && t.target !== undefined) {
        this.warn(
          t.at,
          `When(${t.event}) leaves the final state, which a diagram cannot show: not drawn.`,
        );
        continue;
      }
      const source = ids.get(t.source)!;
      const target = t.target === undefined ? t.source : t.target;
      if (t.source === '*' && t.target === undefined) {
        this.warn(t.at, `DuringAny(When(${t.event})…) leads nowhere: not drawn.`);
        continue;
      }
      if (target === INITIAL || (t.target === undefined && t.source === INITIAL)) {
        this.warn(t.at, `When(${t.event}) stays in or returns to the initial state: not drawn.`);
        continue;
      }
      if (t.target === undefined && t.source === FINAL) continue;
      const targetId = finals.get(t)?.id ?? ids.get(target)!;
      const id = `edge-${edges.length + 1}`;
      edges.push({
        id,
        source,
        target: targetId,
        kind: 'forward',
        event: eventOf(t),
        ...(t.guard ? { guard: t.guard } : {}),
      });
      locations.transitions[id] = t.at;
      const things = effectNames(t);
      if (target.startsWith(JOIN)) {
        if (things.length) {
          this.warn(
            t.at,
            `${things.join(', ')} on ${t.event}, which counts towards the join ${target.slice(JOIN.length)}, cannot be shown.`,
          );
        }
      } else if (target === FINAL) {
        this.warnNotInFinal(t.at, notInFinal(t));
      } else {
        entering.set(target, [...(entering.get(target) ?? []), t.activities]);
        requesting.set(target, [...(requesting.get(target) ?? []), t.requests]);
        slipping.set(target, [...(slipping.get(target) ?? []), t.slips.map((s) => s.name)]);
        timing.set(target, [
          ...(timing.get(target) ?? []),
          t.timers.map((x) => `${x.action}:${x.name}`),
        ]);
        if (t.target === undefined && things.length) {
          this.warn(
            t.at,
            `${t.event} keeps the saga in ${t.source}; ${things.join(', ')} is shown on entering it.`,
          );
        }
      }
    }

    for (const node of nodes) {
      if (node.type !== 'state') continue;
      const name = node.name;
      const fromEnter = this.enterActivities.get(name) ?? [];
      const lists = entering.get(name) ?? [];
      const merged = dedupe([...fromEnter, ...lists.flat()]);
      if (merged.length) node.activities = merged;
      const asked = requesting.get(name) ?? [];
      const requests = dedupe([...(this.enterRequests.get(name) ?? []), ...asked.flat()]);
      if (requests.length) {
        node.requests = requests.map((request) => ({
          name: request,
          ...(this.requests.get(request)?.timeout
            ? { timeout: this.requests.get(request)!.timeout }
            : {}),
        }));
      }
      const slips = slipsOf.get(name);
      if (slips?.length) node.routingSlips = slips;
      const slipped = slipping.get(name) ?? [];
      const timed = timing.get(name) ?? [];
      const timers = dedupe([
        ...(this.enterTimers.get(name) ?? []).map((x) => `${x.action}:${x.name}`),
        ...timed.flat(),
      ]);
      if (timers.length) {
        node.timers = timers.map((key): Timer => {
          const [action, timer] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
          const delay = action === 'schedule' ? this.schedules.get(timer)?.delay : undefined;
          return { action: action as Timer['action'], name: timer, ...(delay ? { delay } : {}) };
        });
      }
      const distinct = new Set(
        lists.map(
          (l, i) =>
            l.map((a) => `${a.kind}:${a.name}`).join(',') +
            `|${(asked[i] ?? []).join(',')}|${(timed[i] ?? []).join(',')}|${(slipped[i] ?? []).join(',')}`,
        ),
      );
      if (distinct.size > 1) {
        this.warn(
          this.states.get(name)!,
          `Transitions into ${name} do different things; the diagram shows them all on the state.`,
        );
      }
      const ignored = dedupe(this.ignores.get(name)?.map((e) => e) ?? []);
      if (ignored.length) node.ignores = ignored;
    }

    const saga: SagaInfo = {
      className: this.className,
      ...(this.parts[0].namespace ? { namespace: this.parts[0].namespace } : {}),
      instanceType: this.instanceType,
      ...(this.stateProperty ? { stateProperty: this.stateProperty } : {}),
    };
    const events: EventInfo[] = [];
    for (const [name, info] of this.events) {
      // A slip's outcome is named after the slip in the diagram; its correlation is Courier's.
      if (renamed.has(name)) continue;
      const entry: EventInfo = {
        name,
        ...(info.messageType !== name ? { messageType: info.messageType } : {}),
        ...(info.correlation ? { correlation: info.correlation } : {}),
      };
      if (entry.messageType || entry.correlation) events.push(entry);
    }

    const diagram: Diagram = {
      name: humanize(this.className),
      saga,
      ...(events.length ? { events } : {}),
      direction: 'top-bottom',
      nodes,
      edges,
    };
    const files = [...new Set(this.parts.map((p) => p.path))];
    return { className: this.className, name: this.className, files, diagram, locations };
  }

  // ---- joins

  /**
   * The transitions as the diagram draws them. A handler of an event a `CompositeEvent` waits for
   * that stays in its state counts towards the join: it becomes a transition into the join. The
   * handler of the composite event itself leaves the join (once, however many states have it: of
   * handlers that send different messages on the way into the final state, the first is drawn).
   */
  private resolveJoins(): Transition[] {
    const flow: Transition[] = [];
    const left = new Map<string, Transition[]>();
    const said = new Set<string>();
    for (const t of this.transitions) {
      const composite = this.composites.get(t.event);
      if (composite) {
        const key = `${t.event}|${t.target}|${t.guard ?? ''}`;
        const handlers = left.get(key);
        if (handlers) {
          handlers.push(t);
          continue;
        }
        left.set(key, [t]);
        if (t.target === undefined) {
          this.warn(t.at, `${t.event} is a join and leads nowhere: not drawn.`);
          continue;
        }
        flow.push({ ...t, source: `${JOIN}${t.event}` });
        continue;
      }
      const joins = [...this.composites].filter(([, c]) => c.events.includes(t.event));
      if (joins.length === 0) {
        flow.push(t);
      } else if (t.target === undefined && t.source !== '*') {
        for (const [name] of joins) flow.push({ ...t, target: `${JOIN}${name}` });
      } else {
        flow.push(t);
        for (const [name] of joins) {
          const message = `${t.event} counts towards the join ${name} but moves the saga on: drawn as an ordinary transition, not into the join.`;
          const key = `${t.at.path}:${t.at.line}:${message}`;
          if (said.has(key)) continue;
          said.add(key);
          this.warn(t.at, message);
        }
      }
    }
    for (const [first, ...others] of left.values()) {
      if (first.target === FINAL) this.warnLeftOut(first, others);
    }
    return flow;
  }

  /**
   * What the handlers of a composite event do on the way into the final state and `first`, the one
   * that is drawn, does not.
   */
  private warnLeftOut(first: Transition, others: readonly Transition[]): void {
    const different = others.filter((t) => messagesKey(t) !== messagesKey(first));
    if (different.length) {
      const names = dedupe(
        different.flatMap((t) => without(t.activities, first.activities)).map((a) => a.name),
      );
      this.warn(
        different[0].at,
        `The handlers of ${first.event} send different messages on the way into the final state: those of the first are drawn${names.length ? `, ${names.join(', ')} left out` : ''}.`,
      );
    }
    const known = notInFinal(first);
    for (const t of others) {
      const things = notInFinal(t).filter((thing) => !known.includes(thing));
      this.warnNotInFinal(t.at, things);
      known.push(...things);
    }
  }

  private warnNotInFinal(at: SourceLocation, things: readonly string[]): void {
    if (!things.length) return;
    this.warn(
      at,
      `${things.join(', ')} on the way into the final state cannot be shown: a final state only sends and publishes messages.`,
    );
  }

  /** The joins that have a transition into or out of them, in the order of the declarations. */
  private joinsIn(flow: readonly Transition[]): string[] {
    const used = new Set(
      flow.flatMap((t) => [t.source, t.target ?? '']).filter((n) => n.startsWith(JOIN)),
    );
    const joins: string[] = [];
    for (const [name, composite] of this.composites) {
      if (used.has(`${JOIN}${name}`)) joins.push(name);
      else this.warn(composite.at, `The join ${name} is not used by any transition: not drawn.`);
    }
    return joins;
  }

  // ---- warnings

  private warn(at: SourceLocation, message: string): void {
    this.warnings.push({ path: at.path, line: at.line, message: `${this.className}: ${message}` });
  }

  /** Said once per kind of call, at its first place: `Then` is everywhere in a saga. */
  private warnOnce(at: SourceLocation, message: string): void {
    if (this.said.has(message)) return;
    this.said.add(message);
    this.warn(at, message);
  }
}

// ---- small helpers

/** The message created in the arguments of a Send/Publish: `new T(…)`, `Init<T>(…)`. */
function messageTypeIn(args: readonly SyntaxNode[]): string | undefined {
  for (const arg of args) {
    for (const node of [arg, ...descendants(arg)]) {
      if (
        node.type === 'object_creation_expression' ||
        node.type === 'implicit_object_creation_expression'
      ) {
        const type = lastName(node.childForFieldName('type'));
        if (type && type !== 'Uri') return type;
      }
      const call = callOf(node);
      if (call?.name === 'Init' && call.typeArgs[0]) return call.typeArgs[0];
    }
  }
  return undefined;
}

const short = (text: string) =>
  (text.length > 60 ? `${text.slice(0, 57)}…` : text).replace(/\s+/g, ' ');

/** `loop` for a `foreach_statement`, `local function` for a `local_function_statement`. */
function statementKind(statement: SyntaxNode): string {
  if (/^(for|foreach|while|do)_statement$/.test(statement.type)) return 'loop';
  if (statement.type === 'local_function_statement') return 'local function';
  if (statement.type === 'local_declaration_statement') return 'local variable';
  return statement.type.replace(/_/g, ' ');
}

const slug = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();

function uniqueId(base: string, nodes: readonly { id: string }[]): string {
  if (!nodes.some((n) => n.id === base)) return base;
  return nextId(base, nodes);
}

/** `OrderStateMachine` → `Order`, `TicketStateMachine` → `Ticket`; other names stay. */
function humanize(className: string): string {
  const base = className.replace(/(State)?Machine$/, '').replace(/Saga$/, '') || className;
  return base.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}

const activityKey = (a: Activity): string => `${a.kind}:${a.name}`;

/** Equal for transitions that send and publish the same messages in the same order. */
const messagesKey = (t: Transition): string => JSON.stringify(t.activities.map(activityKey));

/** `items` without those of `gone`, each taken away as often as it is there. */
function without(items: readonly Activity[], gone: readonly Activity[]): Activity[] {
  const rest = gone.map(activityKey);
  return items.filter((item) => {
    const index = rest.indexOf(activityKey(item));
    if (index >= 0) rest.splice(index, 1);
    return index < 0;
  });
}

/**
 * The final node of each drawn transition into the final state (ADR 0037): one per list of
 * messages, in the order of the first transition into it. `others` are the nodes whose ids are taken.
 */
function finalNodes(
  flow: readonly Transition[],
  others: readonly DiagramNode[],
): Map<Transition, DiagramNode> {
  const silent: DiagramNode = { id: 'end-1', type: 'end', name: FINAL };
  const byMessages = new Map<string, DiagramNode>();
  const finals = new Map<Transition, DiagramNode>();
  for (const t of flow) {
    // A transition out of the final state is not drawn, wherever it leads.
    if (t.target !== FINAL || t.source === FINAL) continue;
    const key = messagesKey(t);
    let node = byMessages.get(key);
    if (!node) {
      const [first] = t.activities;
      node = first
        ? {
            // `end-1` stays free for the node without messages, which may come later.
            id: uniqueId(`end-${slug(first.name)}`, [...others, silent, ...byMessages.values()]),
            type: 'end',
            name: FINAL,
            activities: t.activities.map((a) => ({ ...a })),
          }
        : silent;
      byMessages.set(key, node);
    }
    finals.set(t, node);
  }
  return finals;
}

function dedupe<T extends Activity | string>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = typeof item === 'string' ? item : activityKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
