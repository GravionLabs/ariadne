import {
  ACTIVITY_VERBS,
  compensationOrder,
  Diagram,
  DiagramEdge,
  DiagramNode,
  eventLabel,
  TimelineEntry,
} from '@ariadne/core';
import { replaceLineBreaks, trimChar } from './text';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** `A`, `A or B`, `A, B or C`. */
const listOf = (names: string[]): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;

const unique = (names: (string | undefined)[]): string[] => [
  ...new Set(names.map((n) => n?.trim()).filter((n): n is string => !!n)),
];

/**
 * One sentence that says what the diagram is made of, for those who cannot see it:
 * `5 states and 7 transitions, from Initial to Completed or Cancelled.` The states are the initial
 * state, the final states and the states between them (a join and the Any node are not states).
 */
export function describeDiagram(diagram: Diagram): string {
  const states = diagram.nodes.filter(
    (n) => n.type === 'start' || n.type === 'end' || n.type === 'state',
  ).length;
  const starts = unique(diagram.nodes.filter((n) => n.type === 'start').map((n) => n.name));
  const ends = unique(diagram.nodes.filter((n) => n.type === 'end').map((n) => n.name));
  const size = `${plural(states, 'state', 'states')} and ${plural(diagram.edges.length, 'transition', 'transitions')}`;
  const route = [
    starts.length ? `from ${listOf(starts)}` : '',
    ends.length ? `to ${listOf(ends)}` : '',
  ].filter(Boolean);
  return route.length ? `${size}, ${route.join(' ')}.` : `${size}.`;
}

/** What a picture of the diagram is called: its name, or `Saga diagram`. */
export const diagramTitle = (diagram: Diagram): string => diagram.name?.trim() || 'Saga diagram';

/**
 * The text alternative of a picture of the diagram, beyond its title: the description when there is
 * one, then {@link describeDiagram}. One line of plain text.
 */
export function diagramAlternative(diagram: Diagram): string {
  const description = diagram.description && replaceLineBreaks(diagram.description.trim(), ' ');
  return [description, describeDiagram(diagram)].filter(Boolean).join(' ');
}

/**
 * The path of an instance in words, for those who cannot see the timeline: each step with the states
 * before and after it, then where the instance is. `1. OrderSubmitted: Initial → Reserving stock.
 * 2. StockReserved: Reserving stock → Charging payment. Now in Charging payment.`
 */
export function describeTimeline(entries: readonly TimelineEntry[]): string {
  const sentences: string[] = [];
  let before: string | undefined;
  let pending: TimelineEntry | undefined;
  for (const entry of entries) {
    if (entry.kind === 'state') {
      if (pending?.kind === 'step' && before !== undefined) {
        const what = [pending.event ?? 'a transition', pending.guard && `[${pending.guard}]`]
          .filter(Boolean)
          .join(' ');
        sentences.push(`${pending.number}. ${what}: ${before} → ${entry.name}.`);
      }
      before = entry.name;
      pending = undefined;
      if (entry.status === 'current') sentences.push(`Now in ${entry.name}.`);
      if (entry.status === 'finished') sentences.push(`Finished in ${entry.name}.`);
    } else if (entry.kind === 'step') {
      pending = entry;
    } else {
      sentences.push(entry.message.endsWith('.') ? entry.message : `${entry.message}.`);
    }
  }
  // "Now in" belongs at the end, after the steps.
  const now = sentences.findIndex((s) => s.startsWith('Now in ') || s.startsWith('Finished in '));
  if (now >= 0 && now < sentences.length - 1) {
    const [moved] = sentences.splice(now, 1);
    const problem = sentences.findIndex((s) => /^Step \d+:/.test(s) || s.startsWith('The diagram'));
    sentences.splice(problem >= 0 ? problem : sentences.length, 0, moved);
  }
  return sentences.join(' ') || 'No path.';
}

/**
 * Words the state diagram grammar treats as keywords; an id must not be one of them. PlantUML reads
 * a line that starts with `remove` or `restore` as a command and drops the transition it was.
 */
const RESERVED = new Set([
  'state',
  'end',
  'note',
  'class',
  'classdef',
  'direction',
  'style',
  'click',
  'as',
  'left',
  'right',
  'of',
  'title',
  'default',
  'hide',
  'scale',
  'accdescr',
  'acctitle',
  'remove',
  'restore',
]);

/**
 * State ids of a text diagram (Mermaid, PlantUML) cannot contain spaces or punctuation: the name
 * with every other character replaced by `_`, made unique. A state whose name differs from its id
 * is declared with the name and the id as its alias.
 */
export function stateIds(nodes: readonly DiagramNode[]): Map<string, string> {
  const used = new Set<string>();
  const ids = new Map<string, string>();
  for (const node of nodes) {
    let base = trimChar(node.name.replace(/[^\p{L}\p{N}_]+/gu, '_'), '_') || node.type;
    if (/^\d/.test(base) || RESERVED.has(base.toLowerCase())) base = `s_${base}`;
    let id = base;
    for (let i = 2; used.has(id.toLowerCase()); i++) id = `${base}_${i}`;
    used.add(id.toLowerCase());
    ids.set(node.id, id);
  }
  return ids;
}

/**
 * `Event / Send A, Publish B`: the event that triggers the transition, then what the saga does on
 * entering the target state. An event from outside the saga is marked `(from Shop API)`. Not
 * escaped: that is the matter of the format.
 */
export function transitionLabel(edge: DiagramEdge, target: DiagramNode): string {
  const event =
    edge.event && `${eventLabel(edge)}${edge.eventSource ? ` (from ${edge.eventSource})` : ''}`;
  const activities = (target.activities ?? [])
    .map((a) => `${ACTIVITY_VERBS[a.kind]} ${a.name}`)
    .join(', ');
  const body = [event, activities && (event ? `/ ${activities}` : activities)].filter(Boolean);
  const label = body.join(' ');
  return edge.kind === 'compensation' ? `compensate${label ? `: ${label}` : ''}` : label;
}

/**
 * What the note of a state says, one entry each: requests, routing slips, timers, the events a
 * join waits for (`joins`: `joinEventsOf` the diagram) and ignored events. Not escaped.
 */
export function stateNotes(node: DiagramNode, joins: ReadonlyMap<string, string[]>): string[] {
  return [
    ...(node.requests ?? []).map(
      (r) => `Requests ${r.name}${r.timeout ? ` (timeout ${r.timeout})` : ''}`,
    ),
    ...(node.routingSlips ?? []).map((s) => {
      const undo = compensationOrder(s).map((a) => a.name);
      return `Routing slip ${s.name}: ${s.activities.map((a) => a.name).join(' → ') || 'no activities'}${undo.length ? ` (undo: ${undo.join(', ')})` : ''}`;
    }),
    ...(node.timers ?? []).map(
      (t) =>
        `${t.action === 'schedule' ? 'Schedules' : 'Unschedules'} ${t.name}${t.delay ? ` in ${t.delay}` : ''}`,
    ),
    ...(node.type === 'join'
      ? [
          `${node.name} when ${(joins.get(node.id) ?? []).join(' + ') || 'its events'} have all arrived`,
        ]
      : []),
    ...(node.ignores?.length ? [`Ignores ${node.ignores.join(', ')}`] : []),
  ];
}
