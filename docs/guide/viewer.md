# Show a saga in your own app

The editor is for drawing. To **show** a saga in an admin tool or in documentation, embed it with the viewer,
`@gravionlabs/ariadne-viewer`: a read-only `<ariadne-saga>` element that loads a saga from your API or repository, as a `.saga.yaml` file or as JSON
(both containers hold the same saga; the content decides, not the file name).

```html
<ariadne-saga src="/api/sagas/order.saga.yaml" features="walkthrough messages"></ariadne-saga>
```

It zooms and pans, can step through the saga (**Walkthrough**), list its commands and events (**Messages**), mark
problems (**Problems**), and draw **the path a saga instance took** from the history your app already has:

```js
saga.path = [{ event: 'OrderSubmitted' }, { event: 'StockReserved' }];
saga.pathView = 'both'; // also as a timeline, left to right, under the diagram
```

Your app hears about what the user picks and about the path (`select`, `walkthrough`, `pathresolved`), and can pick
out states from outside, for example the one a running instance is in. It can also offer the events the instance can
receive now, for an operator to continue it ([below](#continuing-an-instance)); your app sends them, the viewer never does. Angular apps use `AriadneSaga`, which
loads the file with their own `HttpClient`.

A frontend that draws what its backends return finds the JSON endpoint, authentication and the `diagram` input in
[Sagas from a REST API](sagas-from-rest-api.md).

Everything is in the package's [README](../../packages/viewer/README.md): install, the element and the Angular
wrapper, theming with CSS custom properties, events and outputs.

## Continuing an instance

An admin tool that shows an instance's path can also let an operator **continue** it, for example a saga that waits
for an event that got lost. With `features="events"` the viewer offers the events the current state can receive as
buttons next to the path, each with where it leads. Picking one raises `eventrequested` (in Angular:
`(eventRequested)`):

```html
<ariadne-saga src="/api/sagas/order" features="events" correlation-id="7f3c…"></ariadne-saga>
```

```js
saga.path = instance.history;
saga.addEventListener('eventrequested', ({ detail }) => confirmAndSend(detail));
// detail: { correlationId, state: { id, name }, event, messageType, correlation, transitions }
```

**Ariadne never sends anything** ([ADR 0034](../adr/0034-the-viewer-offers-the-events-of-an-instance-s-current-state-the-host-sends-them.md)).
Your app does, and it has to:

1. **Build the payload.** The diagram knows the message type, not its fields; ask the operator for them or fill
   them from the instance.
2. **Set the correlation.** `correlation` is `CorrelationId` or the expression of `CorrelateById(…)`, e.g.
   `x => x.OrderId` for `CorrelateById(context => context.Message.OrderId)`: put the instance's id into that
   property (`OrderId`), not into `CorrelationId`. `correlationId` is the value you set on the element.
3. **Resolve the full message type.** `messageType` is the short name (`SubmitOrder`); the namespace is in the saga's
   `contractsNamespace` (`saga.diagram.saga?.contractsNamespace`) or in your contracts.
4. **Check the state again.** The instance may have moved on since the path was loaded: read its current state and
   compare it with `detail.state` before you send.
5. **Publish with your own authorization and audit**: who may continue which saga, and a record of who did.
6. **Answer the viewer.** The clicked button waits for you (it is pending, the other event buttons are disabled,
   and further clicks raise nothing). Set the new `path` after you sent; when you reject the request (the state
   moved on, the operator cancelled), call `saga.settle()` (in Angular: `settle()` of the `AriadneSaga` component)
   to offer the events again. Without an answer the buttons are released after 10 seconds.

Which events are offered: only those that come **from outside** in the current state, including those of
**DuringAny**. Never offered are events the saga publishes itself (it would be sending them to itself), scheduled
timeouts and request replies, faults and timeouts (MassTransit raises them), routing slip outcomes, the composite
event of a join, and events the state ignores (`Ignore(E)`). Nothing is offered without a path, after the instance
finished, or when the path has problems, because the viewer then does not know where the instance is.

## Try it

- A plain HTML page: run `pnpm --filter @gravionlabs/ariadne-viewer build`, serve `packages/viewer/dist` with any static server and
  open `/demo/`.
- An Angular app: `pnpm --filter @ariadne/viewer-demo start` ([apps/viewer-demo](../../apps/viewer-demo)).
- In the editor, **Path** shows the same view (on the diagram, as a timeline, or both) for a path you paste (a JSON or YAML list of the events), to try it or to
  attach a trace to a review.

The viewer reads files in format version 3 and older, like the editor, and shows an error naming a newer version.
