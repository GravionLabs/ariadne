import {
  Activity,
  DEFAULT_CORRELATION,
  Diagram,
  DiagramEdge,
  DiagramNode,
  eventLabel,
  Request,
  RoutingSlip,
  SagaInfo,
  Timer,
} from './diagram';

/** How a value of a diagram is written inside a sentence, e.g. as a Markdown code span. */
export type Quote = (value: string) => string;

export type ComparedElement =
  | 'state'
  | 'transition'
  | 'event'
  | 'activity'
  | 'request'
  | 'timer'
  | 'routingSlip'
  | 'ignore'
  | 'diagram';

/** One thing that differs between two versions of a diagram. */
export interface DiagramChange {
  element: ComparedElement;
  change: 'added' | 'removed' | 'renamed' | 'changed';
  /** The element by its name; a transition as `Source → Target on Event [guard]`. */
  name: string;
  /** The state that an activity, request, timer, routing slip or ignored event belongs to. */
  state?: string;
  /** What of the element changed, e.g. `target` or `color`. */
  field?: string;
  /** The old and the new value of a changed or renamed element; absent where there is none. */
  from?: string;
  to?: string;
  /** The change as one sentence; `quote` wraps every value taken from a diagram. */
  describe: (quote?: Quote) => string;
}

export interface DiagramComparison {
  /** What the saga does: states, transitions, events and what the states do on entry. */
  structure: DiagramChange[];
  /** Direction, spacing, colors, descriptions, retry, timeout and other notes and settings. */
  other: DiagramChange[];
}

type Phrase = (quote: Quote) => string;

/** A sentence with values: every interpolated string is quoted, a nested phrase is not. */
function phrase(strings: TemplateStringsArray, ...values: (string | Phrase)[]): Phrase {
  return (quote) =>
    strings.reduce((out, text, i) => {
      const value = values[i];
      if (value === undefined) return out + text;
      return out + text + (typeof value === 'function' ? value(quote) : quote(value));
    }, '');
}

/** Words of this module inside a sentence: not a value of a diagram, so not quoted. */
const plain =
  (text: string): Phrase =>
  () =>
    text;

function change(data: Omit<DiagramChange, 'describe'>, sentence: Phrase): DiagramChange {
  return { ...data, describe: (quote = (v) => v) => sentence(quote) };
}

const optional = (value: string | undefined): Phrase =>
  value === undefined ? plain('none') : phrase`${value}`;

/** A field of an element that differs; nothing when it does not. */
function fieldChange(
  data: Pick<DiagramChange, 'element' | 'name' | 'state'> & { field: string },
  subject: Phrase,
  from: string | undefined,
  to: string | undefined,
): DiagramChange[] {
  if (from === to) return [];
  const sentence = phrase`${subject}: ${plain(data.field)} changed from ${optional(from)} to ${optional(to)}`;
  return [change({ ...data, change: 'changed', from, to }, sentence)];
}

/**
 * Pairs the entries of two lists that have the same key, each entry once and in order; what has no
 * partner is only on one side.
 */
function pair<T>(before: readonly T[], after: readonly T[], key: (item: T) => string) {
  const free = new Map<string, T[]>();
  for (const item of after) free.set(key(item), [...(free.get(key(item)) ?? []), item]);
  const pairs: [T, T][] = [];
  const removed: T[] = [];
  for (const item of before) {
    const found = free.get(key(item))?.shift();
    if (found === undefined) removed.push(item);
    else pairs.push([item, found]);
  }
  const paired = new Set(pairs.map(([, b]) => b));
  return { pairs, removed, added: after.filter((item) => !paired.has(item)) };
}

/** The labels of the paired entries in the order of one side. */
const orderOf = <T>(list: readonly T[], paired: Set<T>, label: (item: T) => string): string =>
  list
    .filter((item) => paired.has(item))
    .map(label)
    .join(', ');

interface ListSpec<T> {
  element: 'activity' | 'request' | 'timer' | 'routingSlip';
  /** For the sentence about the order, e.g. `activities`. */
  plural: string;
  key: (item: T) => string;
  label: (item: T) => string;
  added: (state: string, item: T) => Phrase;
  removed: (state: string, item: T) => Phrase;
  /** What differs between two entries with the same key. */
  fields?: (state: string, before: T, after: T) => Partial<DiagramComparison>;
}

/** Compares one of the ordered lists a state has, e.g. its activities. */
function compareList<T>(
  out: DiagramComparison,
  spec: ListSpec<T>,
  state: string,
  before: readonly T[] = [],
  after: readonly T[] = [],
): void {
  const { element } = spec;
  const { pairs, removed, added } = pair(before, after, spec.key);
  for (const item of removed) {
    const data = { element, change: 'removed' as const, name: spec.label(item), state };
    out.structure.push(change(data, spec.removed(state, item)));
  }
  for (const item of added) {
    const data = { element, change: 'added' as const, name: spec.label(item), state };
    out.structure.push(change(data, spec.added(state, item)));
  }
  for (const [a, b] of pairs) {
    const fields = spec.fields?.(state, a, b);
    out.structure.push(...(fields?.structure ?? []));
    out.other.push(...(fields?.other ?? []));
  }
  const from = orderOf(before, new Set(pairs.map(([a]) => a)), spec.label);
  const to = orderOf(after, new Set(pairs.map(([, b]) => b)), spec.label);
  if (from !== to) {
    out.structure.push(
      change(
        { element, change: 'changed', name: state, state, field: 'order', from, to },
        phrase`State ${state}: order of the ${plain(spec.plural)} changed from ${from} to ${to}`,
      ),
    );
  }
}

const activityVerb = (a: Activity): string => (a.kind === 'command' ? 'send' : 'publish');
const activityVerbs = (a: Activity): string => (a.kind === 'command' ? 'sends' : 'publishes');

const ACTIVITIES: ListSpec<Activity> = {
  element: 'activity',
  plural: 'activities',
  key: (a) => JSON.stringify([a.kind, a.name]),
  label: (a) => `${activityVerb(a)} ${a.name}`,
  added: (state, a) => phrase`State ${state} now ${plain(activityVerbs(a))} ${a.name}`,
  removed: (state, a) => phrase`State ${state} no longer ${plain(activityVerbs(a))} ${a.name}`,
};

const REQUESTS: ListSpec<Request> = {
  element: 'request',
  plural: 'requests',
  key: (r) => r.name,
  label: (r) => r.name,
  added: (state, r) => phrase`State ${state} now makes request ${r.name}`,
  removed: (state, r) => phrase`State ${state} no longer makes request ${r.name}`,
  fields: (state, a, b) => ({
    other: fieldChange(
      { element: 'request', name: b.name, state, field: 'timeout' },
      phrase`Request ${b.name} of state ${state}`,
      a.timeout,
      b.timeout,
    ),
  }),
};

const TIMERS: ListSpec<Timer> = {
  element: 'timer',
  plural: 'timers',
  key: (t) => JSON.stringify([t.action, t.name]),
  label: (t) => `${t.action} ${t.name}`,
  added: (state, t) => phrase`State ${state} now ${plain(`${t.action}s`)} timer ${t.name}`,
  removed: (state, t) => phrase`State ${state} no longer ${plain(`${t.action}s`)} timer ${t.name}`,
  fields: (state, a, b) => ({
    structure: fieldChange(
      { element: 'timer', name: b.name, state, field: 'delay' },
      phrase`Timer ${b.name} of state ${state}`,
      a.delay,
      b.delay,
    ),
  }),
};

const itinerary = (slip: RoutingSlip): string =>
  slip.activities.map((a) => a.name + (a.compensates ? ' (compensates)' : '')).join(' → ');

const SLIPS: ListSpec<RoutingSlip> = {
  element: 'routingSlip',
  plural: 'routing slips',
  key: (s) => s.name,
  label: (s) => s.name,
  added: (state, s) => phrase`State ${state} now starts routing slip ${s.name}`,
  removed: (state, s) => phrase`State ${state} no longer starts routing slip ${s.name}`,
  fields: (state, a, b) => ({
    structure: fieldChange(
      { element: 'routingSlip', name: b.name, state, field: 'itinerary' },
      phrase`Routing slip ${b.name} of state ${state}`,
      itinerary(a) || undefined,
      itinerary(b) || undefined,
    ),
  }),
};

/** Ignored events are a set: their order says nothing. */
function compareIgnores(
  out: DiagramComparison,
  state: string,
  before: readonly string[] = [],
  after: readonly string[] = [],
): void {
  const { removed, added } = pair([...new Set(before)], [...new Set(after)], (e) => e);
  for (const name of removed) {
    out.structure.push(
      change(
        { element: 'ignore', change: 'removed', name, state },
        phrase`State ${state} no longer ignores ${name}`,
      ),
    );
  }
  for (const name of added) {
    out.structure.push(
      change(
        { element: 'ignore', change: 'added', name, state },
        phrase`State ${state} now ignores ${name}`,
      ),
    );
  }
}

/** A state by its id on each side; absent where that diagram does not have it. */
function compareState(out: DiagramComparison, before?: DiagramNode, after?: DiagramNode): void {
  const name = (after ?? before)!.name;
  if (!before || !after) {
    const what = before ? 'removed' : 'added';
    out.structure.push(
      change({ element: 'state', change: what, name }, phrase`State ${name} ${plain(what)}`),
    );
  } else {
    if (before.name !== after.name) {
      out.structure.push(
        change(
          { element: 'state', change: 'renamed', name, from: before.name, to: after.name },
          phrase`State ${before.name} renamed to ${after.name}`,
        ),
      );
    }
    const field = (key: string, from: string | undefined, to: string | undefined) =>
      fieldChange({ element: 'state', name, field: key }, phrase`State ${name}`, from, to);
    out.structure.push(
      ...field('type', before.type, after.type),
      ...field('compensation', before.compensation?.name, after.compensation?.name),
    );
    out.other.push(
      ...field('color', before.color, after.color),
      ...field('description', before.description, after.description),
      ...field('retry', before.retry, after.retry),
      ...field('timeout', before.timeout, after.timeout),
      ...field(
        'compensation description',
        before.compensation?.description,
        after.compensation?.description,
      ),
    );
  }

  compareList(out, ACTIVITIES, name, before?.activities, after?.activities);
  compareList(out, REQUESTS, name, before?.requests, after?.requests);
  compareList(out, TIMERS, name, before?.timers, after?.timers);
  compareList(out, SLIPS, name, before?.routingSlips, after?.routingSlips);
  compareIgnores(out, name, before?.ignores, after?.ignores);
}

/** A transition with the names of its two states, as sentences and as plain text. */
function describeTransition(edge: DiagramEdge, names: Map<string, string>) {
  const source = names.get(edge.source) ?? edge.source;
  const target = names.get(edge.target) ?? edge.target;
  const on: Phrase = (quote) =>
    (edge.event ? ` on ${quote(edge.event)}` : '') + (edge.guard ? ` [${quote(edge.guard)}]` : '');
  const label = eventLabel(edge);
  return {
    target,
    name: `${source} → ${target}${label ? ` on ${label}` : ''}`,
    whole: phrase`Transition ${source} → ${target}${on}`,
    outgoing: phrase`Transition from ${source}${on}`,
  };
}

/** Transitions are matched by source state, event and guard. */
function compareTransitions(out: DiagramComparison, before: Diagram, after: Diagram): void {
  const names = (d: Diagram) => new Map(d.nodes.map((n) => [n.id, n.name]));
  const oldNames = names(before);
  const newNames = names(after);
  const key = (e: DiagramEdge): string =>
    JSON.stringify([e.source, e.event ?? null, e.guard ?? null]);
  // Several transitions can share a key: identical ones belong together first, then those that
  // lead to the same state.
  const same = pair(before.edges, after.edges, (e) =>
    JSON.stringify([key(e), e.target, e.kind, e.eventSource ?? null]),
  );
  const sameTarget = pair(same.removed, same.added, (e) => JSON.stringify([key(e), e.target]));
  const moved = pair(sameTarget.removed, sameTarget.added, key);

  for (const edge of moved.removed) {
    const t = describeTransition(edge, oldNames);
    out.structure.push(
      change(
        { element: 'transition', change: 'removed', name: t.name },
        phrase`${t.whole} removed`,
      ),
    );
  }
  for (const edge of moved.added) {
    const t = describeTransition(edge, newNames);
    out.structure.push(
      change({ element: 'transition', change: 'added', name: t.name }, phrase`${t.whole} added`),
    );
  }
  for (const [a, b] of [...sameTarget.pairs, ...moved.pairs]) {
    const old = describeTransition(a, oldNames);
    const t = describeTransition(b, newNames);
    const data = { element: 'transition' as const, name: t.name };
    if (a.target !== b.target) {
      // Compared by id: two states can have the same name, then the sentence tells them apart.
      const targets =
        old.target === t.target
          ? phrase`from ${old.target} (${a.target}) to ${t.target} (${b.target})`
          : phrase`from ${old.target} to ${t.target}`;
      out.structure.push(
        change(
          { ...data, change: 'changed', field: 'target', from: old.target, to: t.target },
          phrase`${t.outgoing}: target changed ${targets}`,
        ),
      );
    }
    out.structure.push(...fieldChange({ ...data, field: 'kind' }, t.whole, a.kind, b.kind));
    out.other.push(
      ...fieldChange({ ...data, field: 'event source' }, t.whole, a.eventSource, b.eventSource),
    );
  }
}

/** The events a diagram knows, with what they are in code (the defaults filled in). */
function eventsOf(diagram: Diagram): Map<string, { messageType: string; correlation: string }> {
  const info = new Map((diagram.events ?? []).map((e) => [e.name, e]));
  const names = [
    ...diagram.edges.flatMap((e) => (e.event ? [e.event] : [])),
    ...diagram.nodes.flatMap((n) => n.ignores ?? []),
    ...info.keys(),
  ];
  return new Map(
    names.map((name) => [
      name,
      {
        messageType: info.get(name)?.messageType ?? name,
        correlation: info.get(name)?.correlation ?? DEFAULT_CORRELATION,
      },
    ]),
  );
}

function compareEvents(out: DiagramComparison, before: Diagram, after: Diagram): void {
  const old = eventsOf(before);
  const fresh = eventsOf(after);
  for (const name of old.keys()) {
    if (fresh.has(name)) continue;
    out.structure.push(
      change({ element: 'event', change: 'removed', name }, phrase`Event ${name} removed`),
    );
  }
  for (const [name, event] of fresh) {
    const was = old.get(name);
    if (!was) {
      out.structure.push(
        change({ element: 'event', change: 'added', name }, phrase`Event ${name} added`),
      );
      continue;
    }
    const field = (key: string, from: string, to: string) =>
      fieldChange({ element: 'event', name, field: key }, phrase`Event ${name}`, from, to);
    out.structure.push(
      ...field('message type', was.messageType, event.messageType),
      ...field('correlation', was.correlation, event.correlation),
    );
  }
}

const SAGA_FIELDS: Record<keyof SagaInfo, string> = {
  className: 'class',
  namespace: 'namespace',
  instanceType: 'instance type',
  stateProperty: 'state property',
  contractsNamespace: 'contracts namespace',
  source: 'source file',
};

function compareSettings(out: DiagramComparison, before: Diagram, after: Diagram): void {
  const name = after.name ?? before.name ?? '';
  const field = (key: string, from: string | undefined, to: string | undefined) =>
    fieldChange({ element: 'diagram', name, field: key }, plain('Diagram'), from, to);
  out.other.push(
    ...field('name', before.name, after.name),
    ...field('description', before.description, after.description),
    ...field('direction', before.direction, after.direction),
    ...field('spacing', before.spacing ?? 'normal', after.spacing ?? 'normal'),
    ...(Object.keys(SAGA_FIELDS) as (keyof SagaInfo)[]).flatMap((key) =>
      field(SAGA_FIELDS[key], before.saga?.[key], after.saga?.[key]),
    ),
  );
}

/**
 * Compares two versions of a diagram by structure. States are matched by their id, transitions by
 * source state, event and guard; every element is named by its name. The ids of transitions and
 * the order of states and transitions in the file are not compared. Both lists are empty when the
 * two diagrams say the same.
 */
export function compareDiagrams(before: Diagram, after: Diagram): DiagramComparison {
  const out: DiagramComparison = { structure: [], other: [] };
  const byId = (d: Diagram) => new Map(d.nodes.map((n) => [n.id, n]));
  const old = byId(before);
  const fresh = byId(after);
  for (const id of new Set([...old.keys(), ...fresh.keys()])) {
    compareState(out, old.get(id), fresh.get(id));
  }
  compareTransitions(out, before, after);
  compareEvents(out, before, after);
  compareSettings(out, before, after);
  return out;
}

/** A value as part of a line: line breaks written as `\\n`. */
export const oneLine: Quote = (value) => value.replace(/\r\n|\r|\n/g, '\\n');

/**
 * The differences as the plain text of `ariadne diff`: the two groups that are not empty and their
 * count. Empty for a comparison without differences; the caller says that in its own words.
 */
export function comparisonText({ structure, other }: DiagramComparison): string {
  const count = structure.length + other.length;
  if (count === 0) return '';
  const group = (heading: string, changes: DiagramChange[]): string[] =>
    changes.length === 0
      ? []
      : [[`${heading}:`, ...changes.map((c) => `  ${c.describe(oneLine)}`)].join('\n')];
  const groups = [...group('Structural changes', structure), ...group('Other changes', other)];
  return `${groups.join('\n\n')}\n${count} ${count === 1 ? 'difference' : 'differences'}.\n`;
}
