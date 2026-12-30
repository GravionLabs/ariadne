# ADR 0037: A final state can send and publish messages

- Status: Proposed
- Date: 2026-12-30
- Issues: #781, #841
- Amends: [ADR 0005](0005-activities-on-states.md) (decision 2: the final state has no activities; decision 4: activities into a final state are dropped; decision 5: a final state is always a pill), [ADR 0007](0007-csharp-import.md) (activities on the way into the final state are not drawn)
- Builds on: [ADR 0005](0005-activities-on-states.md) (activities belong to states), [ADR 0013](0013-csharp-generation.md)

## Context

MassTransit lets a saga send or publish on its way into a final state. A saga such as

```csharp
When(PaymentFailed).Send(new ReleaseStock(..)).Finalize();
```

ends the saga and still sends `ReleaseStock`. ADR 0005 made the final state a state without activities, and dropped
activities that a version 2 file put on a transition into it. The importer then reported the case as a warning, and
the diagram lost a message the code sends.

Before this ADR the final state has no activities, so a message sent on the way into it has no node to belong to. The
generator must write the messages where the code runs them.

## Decision

1. **An `end` node may have `activities`**: messages sent (`command:`) or published (`event:`) when the saga reaches
   it. This amends ADR 0005, decision 2. `requests`, `routingSlips`, `timers` and `ignores` stay on `state` nodes only.
2. **Format version 3 stays.** Existing version 3 files read as before. A file that uses `activities` on an `end` node
   is refused by an older Ariadne, the same way as for the growth of #113.
3. **Version 1 and 2 files move the messages.** Activities of a version 1 or 2 transition into a final state move onto
   that final state, as for any other state, in edge order and de-duplicated. They are no longer dropped. This amends
   ADR 0005, decision 4, and the sentence of ADR 0007 on activities into the final state. The notice lists what moved,
   and the file is unsaved until it is saved as version 3, as for any other move.
4. **Drawing.** A final state with messages is drawn as a card that keeps the double ring (UML's final state). A final
   state without messages stays a compact pill. This amends ADR 0005, decision 5 for the final state with messages. The
   initial state stays a pill.
5. **Generation.** The generator writes the messages of a final state on every transition into it, before
   `Finalize()`:

   ```csharp
   When(PaymentFailed)
       .Send(new ReleaseStock(..))
       .Finalize();
   ```

   It does not write them as `WhenEnter(Final, …)`: that runs on every way into the final state, so it cannot tell
   apart final nodes whose message lists differ, while messages on the transition before `Finalize()` can.

6. **Import.** The importer draws one final node per distinct ordered list of messages. All of them are named `Final`.
   The node without messages has the id `end-1`; a node with messages has `end-<first message in kebab case>`. Messages
   are never merged, so generating the code again gives the same behavior. Every transition into a final state is placed
   on the final node that has its list. `WhenEnter(Final, …)` and `Finally(…)` are read too: what they send and publish
   is added to every transition into the final state, after its own messages, so the nodes are grouped by the full list.
   This amends ADR 0007, which warned about `Finally`.
7. **Internal or external** is unchanged: an event that a final state publishes counts as internal, the same rule as for
   every state (ADR 0005, decision 3).

## Consequences

- The diagram shows every message the saga sends on its way out, and the generator and importer agree on where they are.
- A diagram can have several final nodes. Each one is named `Final` and differs in its messages; the id tells them apart.
  This is more nodes than the author may expect, and the list of messages on each node is the way to read them.
- Files written by this Ariadne with final-state messages cannot be opened by an older Ariadne, which refuses them rather
  than hiding the messages.
- Version 1 and 2 files that had messages on transitions into a final state now show them. The diagram is closer to the
  code than before, and the notice says what moved.

## Alternatives

- **Activities on transitions.** Keeps the final state without activities, but puts the messages back on transitions,
  which ADR 0005 moved onto states to keep transitions small. Rejected: it reverses ADR 0005, decision 1.
- **One final node with the merged messages and a warning.** Keeps one `end` node, but merges the messages of different
  transitions into one list, so a diagram would show a message that one path does not send. It also makes generating the
  code again change the behavior. Rejected: the merge would be a silent change, and the warning would stay in the
  output.
