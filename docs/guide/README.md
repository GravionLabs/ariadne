# Ariadne user guide

Ariadne draws MassTransit saga state machines, keeps them in git as small YAML files, and converts between the
diagram and C#. It documents a saga; it never runs one.

## What Ariadne can do

| You want to …                                                      | Use                                                                                                    |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Draw a saga: states, events, activities, requests, timeouts, joins | the [editor](getting-started.md), [modelling](modelling.md)                                            |
| Step through it event by event, "what happens if …?"               | [**Walkthrough**](reading.md#walkthrough-step-through-the-saga)                                        |
| See what one running or failed instance really did                 | [**Path**](reading.md#path-what-a-saga-instance-really-did), on the diagram or a timeline              |
| List the commands and events and who sends or reacts to them       | [**Messages**](reading.md#messages-the-commands-and-events-of-the-saga)                                |
| Find modelling mistakes, also in CI                                | [**Problems**](reading.md#problems-is-the-diagram-sound) and `ariadne lint`                            |
| Turn existing C# into a diagram, or a diagram into C#              | [Import and generate](import-and-generate.md), `ariadne import` / `generate`                           |
| Know when diagram and code drift apart                             | `ariadne diff`, drift in [VS Code](vscode.md)                                                          |
| See what changed in a saga between two versions                    | [`ariadne diff old new` or `--base <ref>`](import-and-generate.md#comparing-two-versions-of-a-diagram) |
| Put a saga into docs, a wiki or a pull request                     | [Exports](exports.md): SVG, PNG, Mermaid, Markdown                                                     |
| Work next to the code                                              | [VS Code extension](vscode.md)                                                                         |
| Show a saga, or an instance's path, in your own app                | [The viewer](viewer.md), [sagas from a REST API](sagas-from-rest-api.md)                               |
| Continue a stuck instance from your admin tool (your app sends)    | [The viewer: continuing an instance](viewer.md#continuing-an-instance)                                 |
| Let a coding agent draw and check sagas                            | [Coding agents](agents.md)                                                                             |

## The guide

1. [Getting started](getting-started.md): open the editor, load a sample, save a file.
2. [Modelling sagas](modelling.md): states, transitions, events, activities, external events, compensation.
3. [Read a saga](reading.md): step through it (walkthrough), draw what an instance really did (path), its messages
   and its problems.
4. [Import and generate C#](import-and-generate.md): from code to a diagram, from a diagram to code, and checking
   that they still agree.
5. [Exports](exports.md): images, Mermaid and a Markdown page.
6. [Keyboard shortcuts](shortcuts.md).
7. [Ariadne in VS Code](vscode.md): install the extension from a release and work next to the code.
8. [Show a saga in your own app](viewer.md): the `<ariadne-saga>` viewer for web and Angular apps.
9. [Sagas from a REST API](sagas-from-rest-api.md): draw the sagas a backend returns as JSON, and keep a response as YAML.
10. [Accessibility](accessibility.md): what is checked, what is not, and what is known not to work.
11. [Coding agents](agents.md): let an AI coding agent check, draw and convert sagas with a skill.

Operators: [self-hosting](../self-hosting.md). The file format: [diagram-format.md](../specs/diagram-format.md).

## Samples

**The tour:** three small sagas, one for each thing Ariadne draws.

| Sample                                                 | Shows                                                            | C#                                                    |
| ------------------------------------------------------ | ---------------------------------------------------------------- | ----------------------------------------------------- |
| [Order saga](../examples/order.saga.yaml)              | Stock and payment, a retried payment with a timeout              | [generated](../../samples/generated/order)            |
| [Booking saga](../../samples/sagas/booking)            | Branches on events from outside; the diagram is read from the C# | [BookingStateMachine.cs](../../samples/sagas/booking) |
| [Travel booking](../examples/travel-booking.saga.yaml) | Requests, a join, timeouts, compensation                         | [generated](../../samples/generated/travel-booking)   |

**The library:** real-world sagas, each with hand-written MassTransit C#, the diagram Ariadne reads from it, the C# it
generates back, and a documentation page. Read the story of each in its README.

| Sample                                                                     | Shows                                                                                                           | C#                                                                                                                           |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [Order fulfilment](../../samples/library/order-fulfilment/README.md)       | Stock, payment and shipping; stock given back when payment is declined; a late delivery; cancelling at any time | [hand-written](../../samples/library/order-fulfilment) · [generated](../../samples/library/order-fulfilment/generated)       |
| [Payment with retries](../../samples/library/payment-retries/README.md)    | A fraud check and manual review, retries after a wait up to three tries (guards), refunds, provider timeouts    | [hand-written](../../samples/library/payment-retries) · [generated](../../samples/library/payment-retries/generated)         |
| [Customer onboarding](../../samples/library/customer-onboarding/README.md) | A reminder after a day and giving up after a week, an outside identity check, abandoned and declined sign-ups   | [hand-written](../../samples/library/customer-onboarding) · [generated](../../samples/library/customer-onboarding/generated) |
| [Trip booking](../../samples/library/trip-booking/README.md)               | Flight, hotel and car one after the other; the bookings already made are cancelled in reverse order             | [hand-written](../../samples/library/trip-booking) · [generated](../../samples/library/trip-booking/generated)               |
| [Loan application](../../samples/library/loan-application/README.md)       | Three checks with a time limit each, a decision with three ways on, a manual review, an offer that lapses       | [hand-written](../../samples/library/loan-application) · [generated](../../samples/library/loan-application/generated)       |
| [Tenant provisioning](../../samples/library/tenant-provisioning/README.md) | Two routing slips: setting up a tenant, undone step by step on a fault, and taking it down                      | [hand-written](../../samples/library/tenant-provisioning) · [generated](../../samples/library/tenant-provisioning/generated) |

In the app: **Samples…** → "Start with a tour" or "Real-world sagas". To add one, see the
[sample library](../../samples/library/README.md).
