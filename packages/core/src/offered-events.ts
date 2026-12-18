import { DEFAULT_CORRELATION, Diagram, eventKindOf } from './diagram';
import { optionsAt } from './walkthrough';

/** One transition an offered event can take: where it leads, and under which condition. */
export interface OfferedTransition {
  /** The transition's id. */
  transition: string;
  /** The id of the state it leads to. */
  target: string;
  /** The name of the state it leads to. */
  targetName: string;
  /** The condition (`If` / `IfElse`), when the event has several branches. */
  guard?: string;
}

/** An event an outside sender may send to a saga instance in a state, with what a host needs to publish it. */
export interface OfferedEvent {
  /** The event, as the transitions name it. */
  event: string;
  /** The message type: the event's `messageType`, else the event name. */
  messageType: string;
  /** `CorrelationId`, or the `CorrelateById(…)` expression. */
  correlation: string;
  /** The transitions the event can take, in transition order; several when it has guards. */
  transitions: OfferedTransition[];
}

/**
 * The events a saga instance in `stateId` can be sent from outside (ADR 0034): those of the
 * transitions the state offers (`optionsAt`, so `DuringAny` included) whose event comes from
 * outside (`eventKindOf` = `external`) and which the state does not ignore. Events the saga or
 * MassTransit raises itself (published events, timeouts, request replies and faults, routing slip
 * outcomes, the composite events of joins) are never offered. The initial state offers nothing: an
 * instance that exists has left it. One entry per event, in transition order.
 */
export function offeredEvents(diagram: Diagram, stateId: string): OfferedEvent[] {
  const node = diagram.nodes.find((n) => n.id === stateId);
  if (!node || node.type === 'start') return [];
  const kindOf = eventKindOf(diagram);
  const ignored = new Set(node.ignores ?? []);
  const names = new Map(diagram.nodes.map((n) => [n.id, n.name]));
  const offered = new Map<string, OfferedEvent>();
  for (const edge of optionsAt(diagram, stateId)) {
    const { event } = edge;
    if (!event || ignored.has(event) || kindOf(edge) !== 'external') continue;
    let entry = offered.get(event);
    if (!entry) {
      const info = diagram.events?.find((e) => e.name === event);
      entry = {
        event,
        messageType: info?.messageType ?? event,
        correlation: info?.correlation ?? DEFAULT_CORRELATION,
        transitions: [],
      };
      offered.set(event, entry);
    }
    entry.transitions.push({
      transition: edge.id,
      target: edge.target,
      targetName: names.get(edge.target) ?? edge.target,
      ...(edge.guard ? { guard: edge.guard } : {}),
    });
  }
  return [...offered.values()];
}
