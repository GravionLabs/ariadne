# @gravionlabs/ariadne-viewer

A read-only viewer for [Ariadne](https://github.com/GravionLabs/ariadne) saga diagrams, to embed in admin tools
and documentation: the `<ariadne-saga>` custom element, with zoom and pan, a walkthrough, the message catalog,
problem markers and the path a saga instance took. Angular apps get a wrapper with signal inputs and outputs.
It draws what the editor, the exports and the VS Code preview draw, from the same sagas, held as `.saga.yaml` files or as JSON (a REST endpoint).

```html
<ariadne-saga src="/api/sagas/order.saga.yaml"></ariadne-saga>
```

## Install

The package is not on npm yet. Pack it from a clone of the repository, then add the file to your project:

```sh
pnpm install
pnpm --filter @gravionlabs/ariadne-viewer package   # writes packages/viewer/npm/*.tgz
# in your project:
pnpm add <clone>/packages/viewer/npm/gravionlabs-ariadne-viewer-0.0.0.tgz
```

The package has no dependencies: the saga reader and the renderer are bundled. For a page without a build step,
load one file, `dist/ariadne-viewer.js` of the package, served by your own server; it registers the element:

```html
<script type="module" src="/assets/ariadne-viewer.js"></script>
```

## The custom element

With a bundler, register the element once:

```ts
import { defineAriadneSaga } from '@gravionlabs/ariadne-viewer';

defineAriadneSaga(); // <ariadne-saga>; pass another tag name if you like
```

Importing the package does nothing on a server (no DOM needed), so it is safe in server-side rendering.

Give it a saga, as YAML or JSON (both name the same saga), in one of two ways, or as an object (`diagram`, below):

```html
<!-- Fetched by the element -->
<ariadne-saga src="/api/sagas/order.saga.yaml"></ariadne-saga>

<!-- Or the YAML text, if your app has it already (wins over src) -->
<ariadne-saga id="saga"></ariadne-saga>
<script>
  document.getElementById('saga').source = yamlText;
</script>
```

Give the element a height (`ariadne-saga { height: 480px }`); it fills it.

| Attribute / property | Meaning                                                                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `src`                | URL of a saga, fetched with `fetch`: a `.saga.yaml` or a JSON endpoint. JSON or YAML is decided by the content, not by the URL or the type.  |
| `source`             | The saga as YAML or JSON text. Wins over `src`.                                                                                              |
| `diagram` †          | The saga as a parsed object, e.g. `await response.json()`; validated like text. Wins over `source` and `src`. Reads back the shown diagram.  |
| `credentials`        | `fetch`'s credentials mode for `src`: `omit`, `same-origin` or `include` (cookies across origins).                                           |
| `headers` †          | Request headers of `src`, e.g. `{ Authorization: 'Bearer …' }`. Without an `Accept`, JSON is asked for first.                                |
| `fetcher` †          | A `fetch` of your own for `src` (gets the URL and the init), e.g. to refresh a token.                                                        |
| `direction`          | `top-bottom`, `bottom-top`, `left-right` or `right-left`, overriding the file's.                                                             |
| `theme`              | `light`, `dark` or `auto` (the default: follows `prefers-color-scheme`).                                                                     |
| `features`           | Opt-in extras, space separated: `walkthrough`, `messages`, `problems` (each adds a button and a read-only panel) and `events` (below).       |
| `emphasis` †         | `{ nodes: ['Reserving stock'], edges: ['edge-2'] }`: states (id or name) and transitions (id) to pick out from outside.                      |
| `selection` †        | `{ kind: 'node' \| 'edge', id }`: the picked state or transition. Setting it fires no `select`.                                              |
| `path` †             | The steps a saga instance took (below). Set it again as the instance moves on and the view follows.                                          |
| `show-untaken`       | With a `path`, keep what the instance did not take at full strength instead of fading it.                                                    |
| `path-view`          | With a `path`: `diagram` (the default) draws it on the diagram, `timeline` as the states and steps left to right under it, `both` does both. |
| `correlation-id`     | The instance's correlation id. The viewer only passes it on in `eventrequested`.                                                             |

† A property, not an attribute.

### A JSON endpoint

An admin frontend usually has a REST API behind authentication (the shape is in
[the format specification](../../docs/specs/diagram-format.md#rest-shape)):

```js
const saga = document.getElementById('saga');

// Let the element fetch it, with a token or with cookies
saga.headers = { Authorization: `Bearer ${token}` }; // or: saga.setAttribute('credentials', 'include')
saga.src = '/api/sagas/order';

// Or fetch it yourself and hand over the object
saga.diagram = await (await fetch('/api/sagas/order', { headers })).json();
```

A 401 or 403 (or any failed status) fires `error` with `kind: 'network'` and the `status`. An `error` of
`kind: 'invalid'` carries `line` and `column` when the input was text (JSON or YAML), not for `diagram`.

### Events

All of them bubble and cross the shadow boundary; the data is in `event.detail`.

| Event            | Detail                                                                                                                      |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `load`           | `{ diagram }`: the saga was read and drawn.                                                                                 |
| `error`          | `{ kind: 'network' \| 'invalid' \| 'version', message, version?, status?, line?, column? }`: nothing is shown.              |
| `select`         | `{ selection }`: the state or transition the user picked (with its `node` or `edge`), or `null` when cleared.               |
| `walkthrough`    | `{ steps, path }`: the transitions (ids) and states (ids) of the walkthrough, after each step.                              |
| `pathresolved`   | The resolved `path`: `{ transitions, problems, current, finished, stepNumbers, visits, nodes }`.                            |
| `eventrequested` | With `events`: `{ correlationId, state, event, messageType, correlation, transitions }`, the event the user picked to send. |

### Loading and errors

While a file loads the element says so. A failed request, a file that is not a saga (the reader's message is
shown), and a file in a newer format version than the viewer reads (the version is named; update the viewer) each
show their message in the element and fire `error`.

The viewer reads format **version 3 and older** files, like the editor: older ones are brought up to date as they
are read. Its documentation is [the file format](https://github.com/GravionLabs/ariadne/blob/main/docs/specs/diagram-format.md).

### The path of an instance

```js
saga.path = [
  { event: 'OrderSubmitted', at: '10:00' },
  { event: 'StockReserved', note: 'in stock' },
  { event: 'PaymentFailed', to: 'Reserving stock' }, // `to` tells transitions on one event apart
];
```

Each step is the event the saga received (or `{ state: 'Charging payment' }`), resolved against the diagram from
the initial state on, with the same rules as the walkthrough. The states visited and the transitions taken are
emphasised, the rest fades; transitions carry their step numbers (a loop taken twice reads `2, 4`), states how often
they were visited; the last state is marked as the current one, or as finished in a final state. `at` and `note`
show in a tooltip. A step that cannot be resolved (no transition reacts to that event) or that does not say which of
several transitions is meant is listed in the element and marked at the last good state; the path is not drawn past
it, and the viewer never guesses. `pathresolved` reports the same to your app.

With `path-view="timeline"` (or `both`) the viewer adds a **timeline** under the diagram: only what happened, in
order, left to right. The states are cards and each step's event (and guard, time and note) sits on the arrow between
them. A loop shows as often as it was taken ("2nd time"), the state the instance is in now is emphasised, and where the
path stopped is shown at the end. On a long path the timeline scrolls, keeping the current state in view; its text
alternative lists the steps. It is styled with `::part(timeline)`.

### Continuing an instance

With `features="events"` and a `path`, the viewer offers the events the instance's **current state** can receive
from outside, as buttons next to the path summary, each with where it leads (and the guard of each way). An operator
can use them to continue a stuck instance from your admin tool:

```js
saga.setAttribute('features', 'events');
saga.correlationId = instance.id; // only passed on
saga.path = instance.history;
saga.addEventListener('eventrequested', async ({ detail }) => {
  // { correlationId, state: { id, name }, event, messageType, correlation, transitions: [{ transition, target, targetName, guard? }] }
  const sent = await myApi.sendSagaEvent(detail); // your bus, your authorization, your audit
  if (sent) saga.path = await myApi.history(detail.correlationId);
  else saga.settle(); // rejected: offer the events again
});
```

**Ariadne sends nothing.** Picking an event only raises `eventrequested`; your app builds the payload, checks the
state again and publishes the message. Offered are only events from outside: never those the saga publishes itself,
scheduled timeouts, request replies, faults and timeouts, routing slip outcomes, the composite event of a join, or
events the state ignores. Nothing is offered without a path, after the instance finished, or when the path has
problems (the viewer then does not know where the instance is). What the host has to do is in
[the guide](../../docs/guide/viewer.md#continuing-an-instance).

**A requested event waits for your app.** After a click the button is pending (`aria-busy="true"`, `data-pending`,
`::part(button event pending)`), the other event buttons are disabled, and further clicks raise no second
`eventrequested`. It is released when you answer: a new `path` (or `src`, `source`, `diagram`, `correlation-id`)
offers the events again; after a rejection, without a new path, call `saga.settle()`. After 10 seconds
(`PENDING_TIMEOUT_MS`) it is released anyway.

The actions are a labelled group of buttons (`::part(events)`, each `::part(button event)`).

### Theming

The element reads CSS custom properties; set them on the element or on any ancestor. Without them it looks like the
editor, in the light or the dark theme.

```css
ariadne-saga {
  --ariadne-bg: #fffbeb;
  --ariadne-step: #b45309;
}
```

| Property                                                                                                                                                                 | Colours                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| `--ariadne-bg`                                                                                                                                                           | The canvas behind the diagram. |
| `--ariadne-surface`, `--ariadne-border`, `--ariadne-line`, `--ariadne-text`, `--ariadne-text-subtle`                                                                     | Cards, lines and text.         |
| `--ariadne-start`, `--ariadne-step`, `--ariadne-decision`, `--ariadne-any`, `--ariadne-join`, `--ariadne-end`                                                            | The kinds of state.            |
| `--ariadne-command`, `--ariadne-event`, `--ariadne-external`, `--ariadne-timeout`, `--ariadne-reply`, `--ariadne-fault`, `--ariadne-compensation`, `--ariadne-composite` | Messages and transitions.      |
| `--ariadne-palette-red` … `--ariadne-palette-pink`                                                                                                                       | The accent colours of a state. |
| `--ariadne-focus`, `--ariadne-emphasis`, `--ariadne-path`, `--ariadne-on-path`                                                                                           | Focus, emphasis and the path.  |

A dark theme set on the element wins over properties inherited from an ancestor; set the property on the element
itself (`ariadne-saga[theme='dark'] { ... }`) for that. The parts `frame`, `header`, `viewport`, `diagram`, `tabs`,
`panels`, `panel`, `toolbar`, `button`, `status`, `path-info`, `events`, `event` and `timeline` can be styled with `::part()`.

### Accessibility

The diagram has a label with the saga's name; states and transitions can be reached with Tab and are announced
(`State: Reserving stock`, `Transition on StockReserved from … to …`). Drag or the arrow keys pan, the wheel and
`+` / `-` zoom, `0` fits the diagram, Enter or Space picks the focused item. The extras are plain buttons and lists.

## Angular

```ts
// app.config.ts
import { provideHttpClient } from '@angular/common/http';
import { provideAriadneViewer } from '@gravionlabs/ariadne-viewer/angular';

export const appConfig: ApplicationConfig = {
  providers: [provideHttpClient(), provideAriadneViewer()],
};
```

```ts
import { AriadneSaga } from '@gravionlabs/ariadne-viewer/angular';

@Component({
  imports: [AriadneSaga],
  template: `
    <ariadne-saga
      url="/api/sagas/order.saga.yaml"
      [features]="['walkthrough', 'messages']"
      [path]="instance.history"
      (selected)="open($event.selection)"
    />
  `,
})
export class SagaPage {}
```

`provideAriadneViewer()` registers the element once. `url` is loaded with your app's `HttpClient`, so interceptors,
authentication and base URLs apply (it does not use `fetch`); `source` takes the YAML or JSON text, `diagram` a parsed object (it wins), `credentials` (`include` sets `withCredentials`) and `headers` go with the request; `fetcher` has no counterpart, use an interceptor. The component works with
zoneless change detection, renders nothing on the server, and fills in after hydration. Angular 21 and 22 are
supported (`@angular/core` and `@angular/common` are peer dependencies, as is `rxjs`). `settle()` of the component
(e.g. through `viewChild(AriadneSaga)`) calls the element's `settle()`.

| Input                                                                                                                                                               | Output               | Data                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------ |
| `url`, `source`, `diagram`, `credentials`, `headers`, `direction`, `theme`, `features`, `emphasis`, `selection`, `path`, `showUntaken`, `pathView`, `correlationId` | `loaded`             | `{ diagram }`                                                            |
|                                                                                                                                                                     | `failed`             | `{ kind, message, version?, status?, line?, column? }`                   |
|                                                                                                                                                                     | `selected`           | `{ selection }`                                                          |
|                                                                                                                                                                     | `walkthroughChanged` | `{ steps, path }`                                                        |
|                                                                                                                                                                     | `pathResolved`       | the resolved path                                                        |
|                                                                                                                                                                     | `eventRequested`     | `{ correlationId, state, event, messageType, correlation, transitions }` |

## Demos

In the repository:

- **Plain HTML:** `pnpm --filter @gravionlabs/ariadne-viewer build`, then serve `packages/viewer/dist` with any static server and
  open `/demo/` (the page fetches the sample saga, which `file://` does not allow).
- **Angular:** `pnpm --filter @ariadne/viewer-demo start` ([apps/viewer-demo](../../apps/viewer-demo)).

## License

MIT OR Apache-2.0, at your option ([LICENSE-MIT](../../LICENSE-MIT), [LICENSE-APACHE](../../LICENSE-APACHE)).
