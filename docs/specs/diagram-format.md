# Diagram file format (version 3)

Ariadne stores one diagram per YAML file, named `*.saga.yaml` (older `.yaml` / `.yml` files can still be opened). Files are meant to be committed to git.
The format is designed so that an unchanged diagram is written byte-for-byte identically. Layout is
computed by the editor, so files hold the graph only: no positions, and a diff only shows what
changed in the saga.

A diagram is a saga **state machine**, in the sense of MassTransit sagas:

- **Nodes** are states. Entering a state runs its **activities** (send commands, publish events),
  like `WhenEnter(State, binder => binder.Send(...).Publish(...))`. A final state can have them too: the
  messages the saga sends as it ends.
- **Edges** are transitions. While the saga is in the source state, the transition's event moves it on
  to the target state.

States do things; transitions only react to events. A state left by several transitions is a decision:
which way the saga goes depends on the event it receives.

## Example

```yaml
version: 3
name: Order Saga
description: Takes an order from the shop to delivery.
direction: top-bottom
nodes:
  - id: start-1
    type: start
    name: Initial
  - id: state-1
    type: state
    name: Charging payment
    description: Waits for the payment provider
    activities:
      - command: ChargePayment
    retry: 3 attempts, exponential backoff
    timeout: 30s
    compensation:
      name: RefundPayment
  - id: state-2
    type: state
    name: Shipping
    activities:
      - command: ShipOrder
      - event: OrderAccepted
  - id: end-1
    type: end
    name: Completed
  - id: end-2
    type: end
    name: Cancelled
edges:
  - id: edge-1
    source: start-1
    target: state-1
    kind: forward
    event: OrderSubmitted
    eventSource: Shop API
  - id: edge-2
    source: state-1
    target: state-2
    kind: forward
    event: PaymentCharged
  - id: edge-4
    source: state-2
    target: end-1
    kind: forward
    event: OrderShipped
  - id: edge-3
    source: state-1
    target: end-2
    kind: forward
    event: PaymentFailed
```

## Fields

| Field         | Type                                                         | Required | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------- | ------------------------------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `$schema`     | string                                                       | no       | The JSON Schema of the format (`saga.schema.json`), so editors can validate a JSON document. Accepted in YAML and JSON, ignored by the reader and not part of the model, so the writers never emit it (ADR 0028).                                                                                                                                                                                                                                      |
| `version`     | integer                                                      | yes      | `3` (files with `1` or `2` are still read, see below).                                                                                                                                                                                                                                                                                                                                                                                                 |
| `name`        | string                                                       | no       | Title of the saga, e.g. `Order Saga`. Surrounding whitespace is trimmed; empty means unset. Exports use it as the title and fall back to the file name.                                                                                                                                                                                                                                                                                                |
| `description` | string                                                       | no       | What the saga does; trimmed, empty means unset. Shown under the title in exports.                                                                                                                                                                                                                                                                                                                                                                      |
| `saga`        | mapping                                                      | no       | What generating or importing C# needs: `class` (the state machine), `namespace`, `instance` (the saga instance type), `stateProperty` (e.g. `CurrentState`), `contractsNamespace`, `source` (the C# file that implements the saga, relative to the diagram file, with `/`). All optional; empty values are dropped.                                                                                                                                    |
| `events`      | list                                                         | no       | What is known in code about an event, one entry per event: `name` (required, unique), `messageType` (when it is not called like the event) and `correlation` (`CorrelationId`, the default, or the `CorrelateById(…)` / `CorrelateBy(…)` call as written in code, e.g. `CorrelateById(context => context.Message.OrderId)`). A transition refers to its event by name; an event no entry describes is implicit (message type = name, `CorrelationId`). |
| `direction`   | `top-bottom` \| `bottom-top` \| `left-right` \| `right-left` | no       | Which way the flow runs from the initial state on. Defaults to `top-bottom`. An unknown value is drawn `top-bottom`, with a note (it is not an error).                                                                                                                                                                                                                                                                                                 |
| `spacing`     | `compact` \| `normal` \| `spacious`                          | no       | Room between states and between layers. Defaults to `normal`, which is not written. An unknown value is drawn `normal`, with a note.                                                                                                                                                                                                                                                                                                                   |
| `nodes`       | list                                                         | no       | Defaults to empty.                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `edges`       | list                                                         | no       | Defaults to empty. Every `source`/`target` must be a node id.                                                                                                                                                                                                                                                                                                                                                                                          |

The four directions and `spacing` arrived in version 3 without a new version number (#113): every file that does
not use `bottom-top`, `right-left` or `spacing` reads the same as before, and an older Ariadne reports a file that
does as invalid.

### Node (state)

| Field          | Type                                                                                           | Required | Notes                                                                                                                                                                                                                                                                                                                                                         |
| -------------- | ---------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`           | string                                                                                         | yes      | Unique within the file, e.g. `state-3`.                                                                                                                                                                                                                                                                                                                       |
| `type`         | `start` \| `state` \| `end` \| `any` \| `join`                                                 | yes      | Initial state (no incoming transitions), state, final state (no outgoing), the one `any` node (transitions leaving it apply in every state; nothing enters it), or a `join` (waits until several events have all arrived).                                                                                                                                    |
| `name`         | string                                                                                         | yes      | Label shown on the canvas.                                                                                                                                                                                                                                                                                                                                    |
| `description`  | string                                                                                         | no       | Documentation only.                                                                                                                                                                                                                                                                                                                                           |
| `requests`     | list of requests                                                                               | no       | Requests the state makes on entry (`request: <Name>`, optional `timeout: 30s`). The answers are the events `<Name>.Completed`, `<Name>.Faulted` and `<Name>.TimeoutExpired`: transitions on them are drawn with a reply, fault or clock icon. `<Name>.Completed2` and `.Completed3` (further responses, read from C#) are replies too. Only on `state` nodes. |
| `routingSlips` | list of routing slips                                                                          | no       | Routing slips the state starts on entry (`routingSlip: <Name>`, `activities: [{ activity: <Name>, compensates: true }]`, in order). The outcomes are the events `<Name>.Completed` and `<Name>.Faulted`: transitions on them are drawn with a route or a compensation icon. Only on `state` nodes. See [ADR 0023](../adr/0023-routing-slips.md).              |
| `timers`       | list of timers                                                                                 | no       | Timeouts the state schedules (`schedule: <Name>`, optional `delay: 30s`) or cancels (`unschedule: <Name>`) on entry, in order. Only on `state` nodes. A transition whose `event` is the name of a scheduled timeout is the timeout path: drawn dotted amber with a clock.                                                                                     |
| `ignores`      | list of strings                                                                                | no       | Events the state receives and drops (`Ignore(E)`). Only on `state` nodes.                                                                                                                                                                                                                                                                                     |
| `activities`   | list of activities                                                                             | no       | What the saga does on entering this state, in order. Only on `state` and `end` nodes; on an `end` node they are the messages sent on the way into the final state.                                                                                                                                                                                            |
| `color`        | `red` \| `orange` \| `amber` \| `green` \| `teal` \| `blue` \| `purple` \| `pink` \| `#rrggbb` | no       | Accent color at the top of the card: a palette name or a custom hex value. Defaults to the color of the node's type.                                                                                                                                                                                                                                          |
| `retry`        | string                                                                                         | no       | Free text, e.g. `3 attempts`. Documentation only.                                                                                                                                                                                                                                                                                                             |
| `timeout`      | string                                                                                         | no       | Free text, e.g. `30s`. Documentation only.                                                                                                                                                                                                                                                                                                                    |
| `compensation` | `{ name: string, description?: string }`                                                       | no       | Undo action for the work done to reach this state.                                                                                                                                                                                                                                                                                                            |

### Edge (transition)

| Field         | Type                        | Required | Notes                                                                                                      |
| ------------- | --------------------------- | -------- | ---------------------------------------------------------------------------------------------------------- |
| `id`          | string                      | yes      | e.g. `edge-4`.                                                                                             |
| `source`      | string                      | yes      | Node id: the state the saga is in.                                                                         |
| `target`      | string                      | yes      | Node id: the state the transition enters.                                                                  |
| `kind`        | `forward` \| `compensation` | no       | Defaults to `forward`. Compensation transitions are not laid out.                                          |
| `event`       | string                      | no       | The event that triggers the transition, e.g. `PaymentCharged`.                                             |
| `eventSource` | string                      | no       | Where an external event comes from, e.g. `Shop API`.                                                       |
| `guard`       | string                      | no       | Condition for taking the transition, e.g. `amount > 100`. Needs an `event`. Free text, documentation only. |

A **join** waits for the events of all transitions that lead into it (each event once); there is nothing to
list on the node. Its `name` is the composite event raised when they have all arrived, and a transition leaving
the join on that event is the way on.

A transition may lead back to a state it came from, a loop (e.g. a retry). Loops need no marker in the file;
the editor leaves them out of the auto-layout and draws them like compensation transitions, with their label
on the line. A transition from a state to itself is a loop too. Several transitions may lead between the same two states
(e.g. one event with different guards); each gets its own label and line.

An event a transition reacts to is **internal** when some state of the same diagram publishes it
(an `event:` activity), and **external** otherwise. External events can arrive in any state, not only
the initial one. `eventSource` names the system they come from. Ariadne derives internal or external
from the diagram and does not store it.

A transition has no `activities` of its own: a file that gives one to an edge is rejected.

An **activity** is a mapping with exactly one key, the kind of message, following the
[MassTransit conventions](https://masstransit.massient.com/concepts/messages):

- `command: <Name>`: **send** an instruction to exactly one consumer. Named verb–noun in the
  imperative, e.g. `SubmitOrder`, `ChargePayment`.
- `event: <Name>`: **publish** a fact to any number of subscribers. Named noun–verb in the past tense,
  e.g. `OrderSubmitted`, `PaymentCharged`.

A **final state** takes the same entries ([ADR 0037](../adr/0037-messages-of-a-final-state.md)): the messages the saga
sends and publishes on every transition into it, before it ends. A saga that ends with different messages has one `end`
node for each list. `requests`, `routingSlips`, `timers` and `ignores` stay on `state` nodes only.

```yaml
- id: end-2
  type: end
  name: Cancelled
  activities:
    - command: ReleaseStock
    - event: OrderCancelled
```

`activities` on an `end` node came after version 3 was released, without a new version number: every older version 3
file reads as before, but an Ariadne from before this change refuses a file that uses the field
(`nodes[2].activities is only allowed on states, not on the final state`). Update Ariadne to open it.

## MassTransit mapping

How the constructs relate to a MassTransit `MassTransitStateMachine<T>`. The importer (#83) and the
generator (#93) follow this table.

| Diagram                                                            | MassTransit                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `activities` of a state                                            | `WhenEnter(State, b => b.Send(..).Publish(..))`                                                                                                                                                                                                                       |
| `activities` of a final state                                      | on every transition into it: `When(E).Publish(..).Finalize()`; read as one final state per list of messages                                                                                                                                                           |
| `join` named `X`, reached by transitions on `A` and `B`            | `CompositeEvent(() => X, x => x.Status, A, B)`; the transition leaving the join is `When(X)`                                                                                                                                                                          |
| `requests` `request: R`, `timeout: D`                              | `Request(() => R, x => x.RequestId, r => r.Timeout = D)`, then `.Request(R, ctx => new RMsg(..))` on entry                                                                                                                                                            |
| transition on `R.Completed` / `R.Faulted` / `R.TimeoutExpired`     | `When(R.Completed)` / `When(R.Faulted)` / `When(R.TimeoutExpired)`                                                                                                                                                                                                    |
| transition on `R.Completed2` / `R.Completed3`                      | read as `When(R.Completed2)` / `When(R.Completed3)`; not generated, with a warning                                                                                                                                                                                    |
| `timers` `schedule: T`, `delay: D`                                 | `Schedule(() => T, x => x.TimeoutTokenId, s => { s.Delay = D; s.Received = e => e.CorrelateById(...); })`, then `.Schedule(T, ctx => new TMsg(..))` on entry                                                                                                          |
| `timers` `unschedule: T`                                           | `.Unschedule(T)`                                                                                                                                                                                                                                                      |
| `routingSlips` `routingSlip: S` with activities `A`, `B`           | on entry: `var builder = new RoutingSlipBuilder(context.Saga.CorrelationId); builder.AddActivity("A", …); builder.AddActivity("B", …); builder.AddSubscription(…, RoutingSlipEvents.Completed \| RoutingSlipEvents.Faulted); await context.Execute(builder.Build());` |
| transition on `S.Completed` / `S.Faulted`                          | `When(RoutingSlipCompleted)` / `When(RoutingSlipFaulted)` in the state that starts `S`; `Event(() => RoutingSlipCompleted, x => x.CorrelateById(c => c.Message.TrackingNumber))`                                                                                      |
| transition on a scheduled timeout's name                           | `When(T.Received)`                                                                                                                                                                                                                                                    |
| `ignores` of a state                                               | `During(State, Ignore(E))`                                                                                                                                                                                                                                            |
| transitions leaving the `any` node                                 | `DuringAny(When(E).TransitionTo(S))`                                                                                                                                                                                                                                  |
| transition with `guard`                                            | `When(E, ctx => <guard>)`, or, read only, `When(E).If(ctx => <guard>, then => then.TransitionTo(A)).TransitionTo(B)` (an edge with the guard to A, and one with `!(<guard>)` to B)                                                                                    |
| two transitions on one event, the second the opposite of the first | `When(E).IfElse(ctx => <guard>, then => then.TransitionTo(A), otherwise => otherwise.TransitionTo(B))`                                                                                                                                                                |

## Version 1

Version 1 files are read without changes to their meaning:

- Node `position` and edge `sourcePort`/`targetPort` are accepted and ignored.
- Nodes of type `step` and `decision` become `state`.
- `direction` defaults to `top-bottom`.

Saving writes version 3.

## Version 2

Version 2 wrote activities on transitions. They are read and **moved onto the state each transition
leads into** (see [ADR 0005](../adr/0005-activities-on-states.md)):

- in edge order, appended after the state's own activities, without duplicates;
- a final state keeps the activities of the transitions into it, like any other state
  ([ADR 0037](../adr/0037-messages-of-a-final-state.md));
- a transition into the initial state cannot keep its activities, since the initial state has none: they are dropped;
- the app tells the user which states received activities and which were dropped, and treats the
  file as unsaved until it is saved as version 3.

Everything else is unchanged.

## Determinism

The writer (`packages/core/src/diagram-yaml.ts`) guarantees stable output:

- keys are always written in the order listed above (`version`, `name`, `description`, `saga`, `events`, `direction`, `spacing`, `nodes`, `edges`);
- nodes, edges and activities keep their order in the diagram (new elements are appended);
- optional fields that are not set (or empty) are omitted;
- lines are never wrapped.

The same holds for the JSON form, see [JSON](#json).

## JSON

A diagram can also be written as JSON ([ADR 0028](../adr/0028-json-second-representation.md)). JSON is for
**transport**, not for storage: a REST API serves sagas as JSON, the viewer draws them, and tools that speak JSON
exchange them. The files people keep in a repository stay `*.saga.yaml`. `*.saga.json` is the name of a JSON diagram that a tool
writes (`ariadne convert`, the web export) or that a person saves from a REST API.

The fields are the same as in YAML, with the same validation and the same `version: 3`. There is no JSON-only
field and no second version number. The only extra is the optional top-level `$schema` string, which names
[`saga.schema.json`](saga.schema.json) so that editors can validate and complete; the reader ignores it and the
writers never emit it.

The example from the top of the page as JSON (the full order saga is also at
[`docs/examples/order.saga.json`](../examples/order.saga.json), next to its YAML):

```json
{
  "version": 3,
  "name": "Order Saga",
  "description": "Takes an order from the shop to delivery.",
  "direction": "top-bottom",
  "nodes": [
    {
      "id": "start-1",
      "type": "start",
      "name": "Initial"
    },
    {
      "id": "state-1",
      "type": "state",
      "name": "Charging payment",
      "description": "Waits for the payment provider",
      "activities": [
        {
          "command": "ChargePayment"
        }
      ],
      "retry": "3 attempts, exponential backoff",
      "timeout": "30s",
      "compensation": {
        "name": "RefundPayment"
      }
    },
    {
      "id": "state-2",
      "type": "state",
      "name": "Shipping",
      "activities": [
        {
          "command": "ShipOrder"
        },
        {
          "event": "OrderAccepted"
        }
      ]
    },
    {
      "id": "end-1",
      "type": "end",
      "name": "Completed"
    },
    {
      "id": "end-2",
      "type": "end",
      "name": "Cancelled"
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "start-1",
      "target": "state-1",
      "kind": "forward",
      "event": "OrderSubmitted",
      "eventSource": "Shop API"
    },
    {
      "id": "edge-2",
      "source": "state-1",
      "target": "state-2",
      "kind": "forward",
      "event": "PaymentCharged"
    },
    {
      "id": "edge-4",
      "source": "state-2",
      "target": "end-1",
      "kind": "forward",
      "event": "OrderShipped"
    },
    {
      "id": "edge-3",
      "source": "state-1",
      "target": "end-2",
      "kind": "forward",
      "event": "PaymentFailed"
    }
  ]
}
```

**Deterministic output.** `serializeDiagramJson` (or `serializeDiagram(diagram, { format: 'json' })`) writes the
keys in the order of the YAML writer, omits unset and empty optional fields, indents with two spaces, puts one
property per line and ends with a single trailing newline. The same diagram gives the same bytes. JSON has no
comments, so comments of a YAML source are lost on the way through JSON.

**Reading.** `parseDiagram` reads YAML and JSON alike (JSON is a subset of YAML 1.2); `validateDiagram` takes an
already parsed object. The errors are the same.

**Limits.** All limits of [Limits](#limits) apply to JSON: the size of the file, the number of nodes and of
transitions, and the nesting. The alias limit is YAML only, since JSON has no aliases.

### REST shape

Producers (the viewer reads them, the .NET library writes them) follow ADR 0028:

- Media type `application/json`. The viewer sends `Accept: application/json`.
- `GET /sagas/{name}` returns **one saga**: a diagram document as above, with no envelope
  ([`saga.schema.json`](saga.schema.json)).
- `GET /sagas` returns **a list of sagas**: a JSON array of `{ "name", "title", "link" }`, all three strings and
  required. `name` is the identifier used in the URL, `title` the display text, `link` the URL of the saga resource
  (absolute, or relative to the list). The list carries no diagram content; a consumer follows `link`. The JSON
  Schema is [`saga-list.schema.json`](saga-list.schema.json).
- Errors use the HTTP status codes (404 for an unknown saga); no body is needed.

```json
[
  { "name": "order", "title": "Order Saga", "link": "/sagas/order" },
  { "name": "travel-booking", "title": "Travel booking", "link": "/sagas/travel-booking" }
]
```

## Limits

So that a huge or hostile file is refused with a message instead of freezing the editor, the VS Code
extension or the CLI, the reader accepts:

| What                                   | Limit                  | Message                                                                  |
| -------------------------------------- | ---------------------- | ------------------------------------------------------------------------ |
| Size of the file (UTF-8)               | 5 MB (5 000 000 bytes) | `The file is 7.2 MB; Ariadne reads diagrams up to 5 MB.`                 |
| Nodes                                  | 5 000                  | `The file has 5001 nodes; Ariadne reads diagrams with up to 5000.`       |
| Transitions                            | 20 000                 | `The file has 20001 edges; Ariadne reads diagrams with up to 20000.`     |
| Aliases (`*name`), YAML only           | fewer than 100         | `Not valid YAML: Excessive alias count indicates a resource exhaustion…` |
| Nesting (lists and mappings in a list) | what the parser holds  | `The file is nested too deeply to be read as a diagram.`                 |

The size is checked before the text is parsed. A pasted path (walkthrough) is limited to 10 000 steps
and 1 MB of text. The C# importer skips a file over 2 MB with a warning on that file and reads the
others. The limits are constants in code (`DIAGRAM_LIMITS` in `packages/core/src/diagram-yaml.ts`, `PATH_LIMITS` in
`packages/core/src/path.ts`, `IMPORT_LIMITS` in `packages/masstransit/src/import.ts`); they are far above real sagas (the largest sample has a
few dozen states).

## Errors

Invalid files are rejected as a whole, and the current diagram is left unchanged. The error message
names the offending path. For example:

- `nodes[2].type must be one of start, end, state`
- `nodes[1].activities[0] must be "command: <Name>" or "event: <Name>"`
- `nodes[0].activities is only allowed on states and final states, not on the initial state`
- `nodes[1].ignores is only allowed on states`
- `nodes[1].requests[0] must be "request: <Name>"`
- `nodes[1].timers[0] must be "schedule: <Name>" or "unschedule: <Name>"`
- `There can be only one node of type "any"`
- `saga.class must be a string`
- `events[1]: the event "OrderReceived" is described twice`
- `edges[0].activities is not allowed: activities belong to states (nodes[].activities)`
- `edges[0].target "state-9" is not a node`

## Editor support

[`saga.schema.json`](saga.schema.json) is a JSON Schema (draft-07) of the current format, for completion, hover text and validation while
editing the YAML by hand. The Ariadne extension for VS Code contributes it for `*.saga.yaml` (the
[Red Hat YAML extension](https://marketplace.visualstudio.com/items?itemName=redhat.vscode-yaml) uses it).
Any editor with a YAML language server can use it from a comment at the top of the file:

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/GravionLabs/ariadne/main/docs/specs/saga.schema.json
version: 3
```

The schema is stricter than the reader in one way: it flags keys the format does not have (a typo such as `evnt`), which
the reader ignores. It cannot check what needs the whole file: unique node ids, edges that point at existing nodes, at most
one `any` node, one entry per event. Ariadne reports those itself. A test keeps the schema in step with the reader.
