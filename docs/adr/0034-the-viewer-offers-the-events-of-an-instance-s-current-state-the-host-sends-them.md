# ADR 0034: The viewer offers the events of an instance's current state; the host sends them

- Status: Proposed
- Date: 2026-12-16
- Issues: #680, #679, #703
- Amends: [ADR 0001](0001-flow-editor-foundations.md) (point 2, "Documentation only"), [ADR 0017](0017-saga-viewer.md) ("Ariadne documents sagas only: it does not run or monitor them")
- Builds on: [ADR 0017](0017-saga-viewer.md), [ADR 0012](0012-validation-catalog-walkthrough.md)

## Context

Teams embed `<ariadne-saga>` in their admin tools. The host loads a saga instance by its correlation id, knows its
current state and has the event history, from which the viewer draws the path the instance took (`resolvePath`,
the path view of ADR 0017). When an instance is stuck, an operator wants to continue it from there: send it the
event it waits for.

ADR 0001 says a diagram is "never executed, validated against a running system", and ADR 0017 that Ariadne "does
not run or monitor" sagas. Sending a message to a production saga is the opposite of that. But the diagram already
knows what the operator needs to pick the right event: the transitions out of the current state (`optionsAt`), where
each event comes from (`eventKindOf`), its message type and its correlation (`events`). The host has everything
else: the message contracts, the bus, the credentials, the users and their rights.

Many events of a saga are not meant to be sent by hand. A timeout is tied to the token of its schedule, a request's
reply and fault come from the service that answers, a routing slip's outcome from MassTransit, a join's composite
event from MassTransit when all its events arrived, and an event a state publishes from the saga itself. Sending one
of them by hand fakes something that did not happen.

## Decision

1. **The viewer offers, the host sends.** With an opt-in feature, `<ariadne-saga>` shows the events the instance
   can receive in its current state, as actions at that state. Choosing one raises the DOM event `eventrequested`
   (`bubbles`, `composed`; the output `eventRequested` in the Angular wrapper). Ariadne sends nothing.
2. **Only external events are offered.** An event is offered when a transition out of the current state (or of an
   `any` node, as `optionsAt` applies them) reacts to it and `eventKindOf` classifies it `external`. Never offered:
   `internal` (published by a state of the saga), `timeout` (scheduled timeouts and request timeouts), `reply` and
   `fault` (the answers to a request), `slipCompleted` and `slipFaulted` (routing slip outcomes), `composite` (a
   join's event), events the state ignores (`ignores`) and transitions without an event. An end state, the initial
   state and an unknown state offer nothing.
3. **The rule lives in `@ariadne/core`** as a pure function of the diagram and a state, next to `optionsAt`. It
   returns one entry per event, in transition order: the event, its message type and correlation (from `events`,
   falling back to the event name and `CorrelationId`), and its transitions (target, guard). Several guarded
   transitions on one event are one entry with several transitions, because the guard is decided in code, not by
   the operator.
4. **`eventrequested` carries what the diagram knows** and nothing it does not: the correlation id the host gave
   the viewer (passed through, never read or checked), the current state, the event, the message type, the
   correlation and the transitions. No payload, no fields, no full type name or URN, no address.
5. **The host does the rest**: builds the payload (the diagram has no fields), puts the correlation id into the
   property the correlation names (e.g. `OrderId` for `CorrelateById(context => context.Message.OrderId)`), resolves
   the message type, checks the current state again (it may have moved on since the path was drawn), and sends with
   its own bus, authorization and audit.
6. **The boundary.** Ariadne keeps no bus, no credentials and no network connection of its own for this. Only the
   viewer offers events: the editor, the CLI, the server (ADR 0014) and the desktop app do not, because none of them
   is a host with a bus.
7. **A requested event waits for the host** (#703). A click marks the button pending (`aria-busy="true"`,
   `data-pending`, `part="button event pending"`) and disables the other event buttons of the state; while one is
   pending, clicks raise no `eventrequested`, so one button raises one per pending cycle. The wait ends when the host
   answers: a new `path` (or `src`, `source`, `diagram`, `correlation-id`) re-renders the offer, and after a rejection
   the host calls the element's `settle()` (the Angular wrapper forwards it). After `PENDING_TIMEOUT_MS` (10 s) it
   ends anyway, so a host that never answers blocks the buttons for that long at most.

ADR 0001, point 2 reads, with this ADR: a diagram describes a saga and is never executed by Ariadne; an embedding
host may use it to offer the events a running instance can receive, and sends them itself. The sentence of ADR 0017
reads: Ariadne does not run, monitor or send to sagas; the host may, with what the viewer offers.

## Consequences

- The viewer can be the operator's tool for stuck instances without Ariadne becoming a runtime component. The
  security of sending stays where it already is, in the host.
- The classification of events (`eventKindOf`) becomes part of a safety rule: a wrong `external` puts a fake event
  within an operator's reach. Its tests cover every kind, and a diagram whose events are not described well enough
  (an internal event without the publishing activity) offers too much. The guide says so.
- The offer is only as right as the diagram. Drift between diagram and code (`ariadne diff`) now has an operational
  cost; the guide points the host to check the state before sending, and MassTransit faults an event the state does
  not handle anyway.
- The element gets one attribute (the correlation id), one feature token, one event and one method (`settle()`); the
  size budget of ADR 0018 applies.
- A host that relied on several `eventrequested` from one button gets one until it answers (point 7).
- When this ADR is accepted, the Status lines of ADR 0001 and ADR 0017 get "Amended in part by ADR 0034".

## Alternatives

- **Ariadne sends the message**, through its server or the desktop app, to RabbitMQ, Azure Service Bus or the
  host's API. Ariadne would need bus clients, credentials, authentication, authorization and an audit log: the
  backend ADR 0014 avoids. It would also tie Ariadne to MassTransit's transport and version (MassTransit 9 is
  commercial, see ADR 0031).
- **Offer every event of the current state**, marking the internal ones. Simpler, but puts timeouts, replies and
  routing slip outcomes one click away, and sending them by hand fakes what a service or MassTransit did not do. An
  operator who really needs that can send it from the host's own tools.
- **No feature**: the host derives the events itself. Every host would rebuild `optionsAt` and `eventKindOf`, and
  get the classification wrong in its own way.
- **Payload forms in the viewer**, from a schema the host supplies. Possible later, but it makes the viewer an
  editing tool for messages and its bundle larger; the host already has the contracts and its own forms.
