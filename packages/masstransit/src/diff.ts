import { Activity, DEFAULT_CORRELATION, Diagram, SLIP_OUTCOMES, slipEvent } from '@ariadne/core';
import { identifier } from './generate';

/** What differs between a diagram and the code that is meant to implement it. */
export interface Difference {
  kind: 'state' | 'transition' | 'event' | 'activity' | 'ignore' | 'routingSlip';
  /** `missing`: in the diagram, not in the code. `extra`: in the code, not in the diagram. */
  change: 'missing' | 'extra' | 'changed';
  /** One sentence, e.g. `Transition ReservingStock → ChargingPayment on StockReserved is not in the code.` */
  message: string;
}

/** How a name or value from a diagram is written in a message. */
type Quote = (value: string) => string;

/** A part of a message; the values in it are written with `quote`. */
type Text = (quote: Quote) => string;

const plain: Quote = (value) => value;

/** What a diagram says, by comparable keys; names are the identifiers the code would use. */
interface Facts {
  states: Map<string, Text>;
  transitions: Map<string, Text>;
  events: Map<string, Text>;
  activities: Map<string, Text>;
  /** `State: routing slip Name` → who starts which slip, and its itinerary, e.g. `CreateTenant (compensates) → SendMail`. */
  slips: Map<string, { text: Text; itinerary: Text }>;
  ignores: Map<string, Text>;
}

const END = 'Final';
const START = 'Initial';
const ANY = 'Any';

const activityVerbs = (a: Activity): string => (a.kind === 'command' ? 'sends' : 'publishes');

/**
 * What each transition into a final state sends and publishes. The final states all have one name
 * and two diagrams may split them differently, so here the messages belong to the transition.
 */
function addFinalActivities(facts: Facts, diagram: Diagram, names: Map<string, string>): void {
  const nodes = new Map(diagram.nodes.map((n) => [n.id, n]));
  for (const e of diagram.edges) {
    const from = nodes.get(e.source);
    const to = nodes.get(e.target);
    if (!from || to?.type !== 'end') continue;
    // A transition that leaves a join is taken on the composite event, which has the join's name.
    const trigger = from.type === 'join' ? from.name : e.event;
    if (!trigger) continue;
    const source = names.get(from.id)!;
    const event = identifier(trigger, 'Event');
    for (const a of to.activities ?? []) {
      const message = identifier(a.name, 'Message');
      facts.activities.set(
        `${source} → ${END} on ${event}: ${activityVerbs(a)} ${message}`,
        (q) =>
          `Transition ${q(source)} → ${q(END)} on ${q(event)} ${activityVerbs(a)} ${q(message)}`,
      );
    }
  }
}

function factsOf(diagram: Diagram): Facts {
  const names = new Map(
    diagram.nodes.map((n) => [
      n.id,
      n.type === 'start'
        ? START
        : n.type === 'end'
          ? END
          : n.type === 'any'
            ? ANY
            : identifier(n.name, 'State'),
    ]),
  );
  const facts: Facts = {
    states: new Map(
      diagram.nodes
        .filter((n) => n.type === 'state')
        .map((n) => names.get(n.id)!)
        .map((name) => [name, (q: Quote) => `State ${q(name)}`]),
    ),
    transitions: new Map(),
    events: new Map(),
    activities: new Map(),
    slips: new Map(),
    ignores: new Map(),
  };
  const info = new Map((diagram.events ?? []).map((e) => [e.name, e]));
  const usedEvents = new Set<string>();

  for (const e of diagram.edges) {
    // Transitions without an event, and those around a join, are not in generated code.
    if (!e.event) continue;
    const source = names.get(e.source);
    const target = names.get(e.target);
    if (
      !source ||
      !target ||
      diagram.nodes.some((n) => n.type === 'join' && (n.id === e.source || n.id === e.target))
    )
      continue;
    const event = identifier(e.event, 'Event');
    usedEvents.add(event);
    const key = `${source} → ${target} on ${event}`;
    facts.transitions.set(key, (q) => `Transition ${q(source)} → ${q(target)} on ${q(event)}`);
  }
  for (const n of diagram.nodes) {
    const state = names.get(n.id)!;
    // Those of a final state are compared per transition into it, by `addFinalActivities`.
    for (const a of n.type === 'end' ? [] : (n.activities ?? [])) {
      const message = identifier(a.name, 'Message');
      const key = `${state}: ${a.kind === 'command' ? 'send' : 'publish'} ${message}`;
      facts.activities.set(key, (q) => `State ${q(state)} ${activityVerbs(a)} ${q(message)}`);
    }
    for (const slip of n.routingSlips ?? []) {
      const name = identifier(slip.name, 'RoutingSlip');
      facts.slips.set(`${state}: routing slip ${name}`, {
        text: (q) => `State ${q(state)} starts routing slip ${q(name)}`,
        itinerary: (q) =>
          slip.activities
            .map((a) => q(identifier(a.name, 'Activity')) + (a.compensates ? ' (compensates)' : ''))
            .join(' → '),
      });
    }
    for (const ignored of n.ignores ?? []) {
      const event = identifier(ignored, 'Event');
      usedEvents.add(event);
      facts.ignores.set(`${state}: ${event}`, (q) => `State ${q(state)} ignores ${q(event)}`);
    }
  }
  addFinalActivities(facts, diagram, names);
  // The outcomes of a routing slip are Courier's messages, correlated by the tracking number.
  const outcomes = new Set(
    diagram.nodes.flatMap((n) =>
      (n.routingSlips ?? []).flatMap((s) =>
        SLIP_OUTCOMES.map((o) => identifier(slipEvent(s.name, o), 'Event')),
      ),
    ),
  );
  for (const name of usedEvents) {
    if (outcomes.has(name)) continue;
    const original = [...info.keys()].find((k) => identifier(k, 'Event') === name);
    const meta = original ? info.get(original) : undefined;
    const type = identifier(meta?.messageType ?? name, 'Message');
    const correlation = (meta?.correlation ?? DEFAULT_CORRELATION).replace(/\s+/g, ' ').trim();
    facts.events.set(name, (q) => `${q(type)}, correlated by ${q(correlation)}`);
  }
  return facts;
}

/**
 * Compares a diagram with the diagram read from its code (`importSagas`): states, transitions
 * (source, target and event), what states send and publish (for a final state: what each transition
 * into it sends and publishes), the routing slips they start and their
 * itineraries, ignored events, and the message type and
 * correlation of each event. Names are compared as the identifiers generated code would have, so
 * `Charging payment` and `ChargingPayment` are the same state. Guards are free text and are not
 * compared; layout, colors, descriptions and notes never reach the code and are left out.
 * `quote` writes the names and values from the diagrams in the messages (e.g. as Markdown code).
 */
export function diffDiagrams(diagram: Diagram, code: Diagram, quote: Quote = plain): Difference[] {
  const expected = factsOf(diagram);
  const actual = factsOf(code);
  const out: Difference[] = [];

  const compareKeys = (
    kind: Difference['kind'],
    a: Map<string, Text>,
    b: Map<string, Text>,
  ): void => {
    for (const [key, text] of a) {
      if (!b.has(key))
        out.push({
          kind,
          change: 'missing',
          message: `${text(quote)} is in the diagram, not in the code.`,
        });
    }
    for (const [key, text] of b) {
      if (!a.has(key))
        out.push({
          kind,
          change: 'extra',
          message: `${text(quote)} is in the code, not in the diagram.`,
        });
    }
  };

  compareKeys('state', expected.states, actual.states);
  compareKeys('transition', expected.transitions, actual.transitions);
  compareKeys('activity', expected.activities, actual.activities);
  compareKeys('ignore', expected.ignores, actual.ignores);
  const slipTexts = (slips: Facts['slips']): Map<string, Text> =>
    new Map([...slips].map(([key, slip]) => [key, slip.text]));
  compareKeys('routingSlip', slipTexts(expected.slips), slipTexts(actual.slips));
  for (const [key, { text, itinerary }] of expected.slips) {
    const found = actual.slips.get(key)?.itinerary;
    if (found !== undefined && found(plain) !== itinerary(plain)) {
      out.push({
        kind: 'routingSlip',
        change: 'changed',
        message: `${text(quote)}: ${itinerary(quote) || 'no activity'} in the diagram, ${found(quote) || 'no activity'} in the code.`,
      });
    }
  }
  for (const [name, text] of expected.events) {
    const found = actual.events.get(name);
    if (found !== undefined && found(plain) !== text(plain)) {
      out.push({
        kind: 'event',
        change: 'changed',
        message: `Event ${quote(name)} is ${text(quote)} in the diagram, ${found(quote)} in the code.`,
      });
    }
  }
  return out;
}
