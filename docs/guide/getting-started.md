# Getting started

## Open the editor

- **In your browser, nothing to install:** the [demo](https://gravionlabs.github.io/ariadne/app/). Your diagrams stay in
  the browser; **Save** writes a file on your computer.
- **Hosted by your team:** open the address they gave you. See [self-hosting](../self-hosting.md) to run it
  yourself with one `docker run`.
- **From the repository:** `pnpm install`, then `pnpm start`, and open <http://localhost:4200>.

## Look at a sample

Choose **Samples…** and, under "Start with a tour", the _Order saga_ (under "Real-world sagas" there are bigger ones: [the sample library](../../samples/library/README.md)). It opens as a copy that is not saved
anywhere yet, under the name of the sample's file (`order.saga.yaml`): **Save** keeps it on your computer under that name. Click a state or a transition: the inspector on the right shows what it is. **Walkthrough** steps
through the saga event by event, **Messages** lists its commands and events and where they are used, and **Path**
draws the path a saga instance took: paste the events it received (a JSON or YAML list, e.g. `- OrderReceived`) and the
diagram shows the states visited, the transitions taken with their step numbers, and where the instance stands. A
**timeline** under the canvas lists the same path left to right: only the states it went through and the event of each
step, a loop as often as it was taken, the state it is in now emphasised. Click a state or a step to find it on the
diagram. The panel chooses between **On the diagram**, **Timeline** and **Both**. To see it at once, open the
[order sample with an example path](https://gravionlabs.github.io/ariadne/app/?sample=order&path=example) in the demo.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/samples-dialog-dark.png">
  <img alt="The Samples dialog: the samples to open, in two groups, a short tour and real-world sagas, each with a title and a sentence on what it shows" src="../images/guide/samples-dialog-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/order-inspector-dark.png">
  <img alt="The order sample open in the editor. The state “Charging payment” is selected and its details are in the inspector on the right: its name and description, the command it sends, and its timeout" src="../images/guide/order-inspector-light.png">
</picture>

![The walkthrough of the order sample: three steps, each choosing an event that happens next, with the saga moving from state to state](../images/guide/walkthrough.gif)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/path-panel-dark.png">
  <img alt="The Path panel with the events a saga instance received pasted in. The diagram shows the states it visited, the transitions it took with their step numbers, the panel says it finished in Completed after 5 steps, and the timeline under the canvas lists the same states and events left to right" src="../images/guide/path-panel-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/path-timeline-dark.png">
  <img alt="The timeline of a path: Initial, then OrderReceived to Reserving stock, StockReserved to Charging payment, PaymentFailed with the note “card declined” back to Charging payment for the 2nd and 3rd time, and PaymentCharged to Shipping, where the instance is now" src="../images/guide/path-timeline-light.png">
</picture>

## Draw your own

1. **New**, give the saga a name.
2. Click the **+** under the initial state and pick a state. Click **+** again to continue the path.
3. To add a state _into_ an existing path, click the **+** on a transition.
4. Drag from a state's connector onto another state to add a transition (for a loop, a retry or a branch back).
5. Select a transition and give it an **event**, e.g. `PaymentCharged`. Select a state and add **activities**: the
   commands it sends and the events it publishes when the saga enters it.

Nothing is positioned by hand; the layout follows the structure. The **layout** button in the toolbox (its arrow shows
the direction) chooses which way the flow runs (top to bottom, bottom to top, left to right or right to left) and how
much room it gets (compact, normal or spacious). Both are saved with the diagram and undone like any edit.

The **grid** button next to the zoom buttons in the toolbox shows or hides the dots in the background and sets how far
apart they are (dense, normal or wide). It is a view setting of yours, not part of the diagram: it applies to every
open diagram, is remembered in the browser, and leaves exported images alone. When you zoom out so far that the dots
would be closer than 8 pixels, they disappear.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/grid-menu-dark.png">
  <img alt="The grid menu open above the toolbox: a Show grid entry with a check mark, and the grid sizes Dense, Normal (checked) and Wide" src="../images/guide/grid-menu-light.png">
</picture>

![Drawing a saga from scratch: a new saga is named, a state is added with the plus button and named, a second state follows, and the transition between them gets its event](../images/guide/draw-a-saga.gif)

## Save

**Save** (`Ctrl+S`) writes a `*.saga.yaml` file. In Chrome and Edge it overwrites the file you opened; in other
browsers it downloads a copy. The file is plain YAML, made for code review: keys are always in the same order, so
a change shows up as a small diff. Put it in your repository next to the saga's code.

If the browser crashes or the tab is closed before you save, the editor keeps the unsaved changes of every open
document in the browser (a second after your last edit) and offers them back the next time you open it: the
banner lists each draft, **Restore** opens it as an unsaved diagram in a tab of its own, **Discard** throws it
away (with several drafts, **Restore all** and **Discard all** do it for all of them). A draft is removed as soon
as you save, discard or close its document. It is not used in VS Code, which keeps unsaved documents itself.

The **Source** button shows the YAML next to the diagram. You can edit either side; a mistake in the text is shown
with its line and column and the diagram keeps its last valid state.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/source-error-dark.png">
  <img alt="The Source panel beside the diagram. A mistake in the YAML, a node type that is not one (starting), is underlined where it is, and the panel under the text names it while the diagram keeps its last valid state" src="../images/guide/source-error-light.png">
</picture>

## The tab bar

Under the toolbar, a tab above the editor shows the open file, with a dot while it has unsaved changes. Close it with its
close button, a middle click or `Delete` (`←`/`→`, `Home` and `End` move between tabs); an unsaved file
asks first: **Save**, **Discard** or **Cancel**. Closing the last tab leaves an empty untitled file.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/guide/tab-bar-dark.png">
  <img alt="The toolbar with the file actions and, under it, the tab bar with two open files: an empty untitled.saga.yaml with its close button, and the active order.saga.yaml with a dot for unsaved changes" src="../images/guide/tab-bar-light.png">
</picture>

The file actions sit in the toolbar, above the tab bar: **New**, **Samples…**, **Open…**, **Import C#…**,
**Save** and **Save as…**. New, Samples, Open and Import C# each open their file in a tab of its own, so
the file you were working on stays open. Opening a file that is already open shows its tab instead of
opening it twice. **Save** and **Save as…** (`Ctrl+S`, `Ctrl+Shift+S`) write the file of the tab that is
shown. Closing the browser tab or window while any file has unsaved changes asks for confirmation first.

## Next

[Modelling sagas](modelling.md)
