# Read a saga: walkthrough, path, messages and problems

A diagram is more than a picture. Four panels help you read it, review it and compare it with what really happened.
They open from the toolbox on the left of the canvas, one at a time, and none of them changes the file.

| Panel           | Answers                                                      | Where                                   |
| --------------- | ------------------------------------------------------------ | --------------------------------------- |
| **Walkthrough** | "What happens if …?": step through the saga event by event   | editor, VS Code, viewer                 |
| **Path**        | "What did this instance do?": draw the path it really took   | editor, VS Code, viewer (`saga.path`)   |
| **Messages**    | "Which commands and events are there, and who uses them?"    | editor, VS Code, viewer                 |
| **Problems**    | "Is the diagram sound?": modelling mistakes and naming hints | editor, VS Code, viewer, `ariadne lint` |

To try all four at once, open the
[order sample with an example path](https://gravionlabs.github.io/ariadne/app/?sample=order&path=example) in the demo.

## Walkthrough: step through the saga

**Walkthrough** starts in the initial state and asks _what happens next_: one button per event the current state
reacts to, with the state it leads to. Pick one and the saga moves on; the diagram follows along. The panel shows

- the state the saga is in, and what entering it does (the commands it sends, the events it publishes, requests,
  routing slips and scheduled timeouts);
- the events that can happen next, including those of the **Any** node, which apply in every state;
- the path taken so far. **Copy path** puts it on the clipboard as text, for a review comment or a ticket.

![The walkthrough of the order sample: three steps, each choosing an event that happens next, with the saga moving from state to state](../images/guide/walkthrough.gif)

The walkthrough is **read-only**: while it runs, nothing on the canvas can be edited. Close the panel to edit again.
It is a reading aid, not a simulation: it offers every transition of an event and does not evaluate guards.

## Path: what a saga instance really did

**Path** draws the path one saga instance took, from the history your system already has (a log, an audit table, an
event store). Paste the events it received as a JSON or YAML list:

```yaml
- OrderReceived
- StockReserved
- event: PaymentFailed
  at: 2026-12-01T10:15:00Z
  note: card declined
- PaymentFailed
- PaymentCharged
```

Each item is an event name or a step with `event`, `state`, `to` (which transition, when several react to the same
event), `at` and `note`. The diagram then shows

- the states visited and the transitions taken, with their **step numbers** (a loop taken twice gets two);
- where the instance is **now**, or that it finished in a final state;
- the first step that does not fit the diagram, and why: no such transition in that state, several that match, or an
  event after the saga had already finished. Ariadne never guesses.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/path-panel-dark.png">
  <img alt="The Path panel with the events a saga instance received pasted in. The diagram shows the states it visited, the transitions it took with their step numbers, the panel says it finished in Completed after 5 steps, and the timeline under the canvas lists the same states and events left to right" src="../images/guide/path-panel-light.png">
</picture>

The panel chooses between **On the diagram**, **Timeline** and **Both**. The **timeline** under the canvas lists the
path left to right: only the states it went through and the event of each step, a loop as often as it was taken, the
state it is in now emphasised. Click a state or a step to find it on the diagram.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/path-timeline-dark.png">
  <img alt="The timeline of a path: Initial, then OrderReceived to Reserving stock, StockReserved to Charging payment, PaymentFailed with the note “card declined” back to Charging payment for the 2nd and 3rd time, and PaymentCharged to Shipping, where the instance is now" src="../images/guide/path-timeline-light.png">
</picture>

Use it to understand a stuck or failed instance in support, or to attach a real trace to a review. In your own admin
tool, the viewer draws the same view from `saga.path`: see [Show a saga in your own app](viewer.md) and
[the path of a running instance](sagas-from-rest-api.md#the-path-of-a-running-instance).

## Messages: the commands and events of the saga

**Messages** lists every command and event of the diagram: where it comes from (sent or published by a state of
this saga, or from another service), which states send or publish it and which transitions react to it. Pick an
entry and those states and transitions stand out while everything else fades. Renaming a message there renames it
everywhere in the diagram, as one undo step.

## Problems: is the diagram sound?

The **Problems** button counts what is wrong and lists it; pick a finding to jump to the state or transition. The
canvas marks the same places: a dot on a state, a colour on a transition.

- **Errors:** no or several initial states, a state that cannot be reached, a transition back into the initial state.
- **Warnings:** a state with no way to a final state, the same event twice out of one state without guards that tell
  them apart, a transition without an event.
- **Hints:** an outside event without a source, and naming: commands in the imperative (`ChargePayment`), events
  in the past tense (`OrderAccepted`).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/problems-menu-dark.png">
  <img alt="The Problems menu open over the order sample: one hint, that an event name is not in the past tense, with a button to jump to it" src="../images/guide/problems-menu-light.png">
</picture>

The same rules run in VS Code (the Problems panel) and on the command line, so a pipeline can fail on them:

```sh
ariadne lint --max-warnings 0 docs/**/*.saga.yaml
```

Nothing of this is saved in the file: the walkthrough, the path, the catalog and the findings are views of the
diagram.
