import { CdkConnectedOverlay } from '@angular/cdk/overlay';
import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  TemplateRef,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  FCanvasChangeEvent,
  FCanvasComponent,
  FCreateConnectionEvent,
  FDeleteSelectedEvent,
  FFlowComponent,
  FFlowModule,
  FSelectionChangeEvent,
  FZoomDirective,
  provideFFlow,
  withA11y,
} from '@foblex/flow';
import { DocumentStart } from '../document-start';
import { GridPreference } from '../grid-preference';
import { EditorHost } from '../host/editor-host';
import { EmbeddedSync } from '../host/embedded-sync';
import { DiagramStore } from '../model/diagram-store';
import { DiagramDocument } from '../storage/diagram-document';
import { ToolbarSlot } from '../toolbar-slot';
import { ADD_POSITIONS, AddStepButton, NewStep } from './add-step-button';
import { DiagramClipboard } from './diagram-clipboard';
import { DiagramDetails } from './diagram-details';
import { DiagramLayout } from './diagram-layout';
import { DocumentView, Viewport } from './document-view';
import { EditorStore } from './editor-store';
import { PathPanel } from './path-panel';
import { LayoutMenu } from './layout-menu';
import { GridMenu } from './grid-menu';
import { PathTimeline } from './path-timeline';
import { PathStore } from './path-store';
import { WalkthroughPanel } from './walkthrough-panel';
import { WalkthroughStore } from './walkthrough-store';
import { ExportMenu } from './export-menu';
import { Icon } from './icon';
import { StatePrompt } from './state-prompt';
import { Inspector } from './inspector';
import { CatalogPanel } from './catalog-panel';
import { GenerateDialog } from './generate-dialog';
import { ShortcutsDialog } from './shortcuts-dialog';
import { ProblemsMenu } from './problems-menu';
import { SearchField } from './search-field';
import { SourcePanel } from './source-panel';
import { NodeCard } from './node-card';
import { APPEND_TYPES, DECISION, NODE_TYPES } from './node-types';
import { TransitionLabel } from './transition-label';
import {
  backEdgeIds,
  DiagramEdge,
  DiagramNode,
  edits,
  eventKindOf,
  eventLabel,
  Finding,
  hasOutput,
  inputId,
  joinEventsOf,
  labelId,
  suggestEvents,
  NewStateInit,
  nodeIdOfConnector,
  nodeSize,
  NodeType,
  outputId,
  Point,
  SLOT_SIZE,
} from '@ariadne/core';
import { attributeSelector } from './selector';
import { isTextEntry } from './text-entry';

const FIT_PADDING = { x: 80, y: 80 };

/** What floats over the canvas: the panel on the left, the inspector, the search and the minimap. */
const OBSCURING =
  'app-catalog-panel, app-walkthrough-panel, app-path-panel, app-inspector, app-search-field, f-minimap';

@Component({
  imports: [
    NgTemplateOutlet,
    AddStepButton,
    CdkConnectedOverlay,
    CatalogPanel,
    PathPanel,
    PathTimeline,
    LayoutMenu,
    GridMenu,
    WalkthroughPanel,
    DiagramDetails,
    ExportMenu,
    FFlowModule,
    Icon,
    Inspector,
    GenerateDialog,
    ShortcutsDialog,
    NodeCard,
    ProblemsMenu,
    SearchField,
    SourcePanel,
    StatePrompt,
    TransitionLabel,
  ],
  providers: [
    // FF1011 (a node rendered away from its fNodePosition) is switched off: nodes are only ever
    // placed through fNodePosition, and the check misfires while the canvas pans or zooms (a 150 ms
    // CSS transition on the canvas, so every node reads as displaced by the length of the move).
    provideFFlow({ diagnostics: { maxNodePositionDrift: 0 } }, withA11y()),
  ],
  host: {
    '(window:keydown)': 'onKeydown($event)',
  },
  selector: 'app-editor',
  styleUrl: './editor.scss',
  templateUrl: './editor.html',
})
export class Editor {
  protected readonly store = inject(DiagramStore);
  protected readonly file = inject(DiagramDocument);
  protected readonly ui = inject(EditorStore);
  protected readonly walk = inject(WalkthroughStore);
  protected readonly path = inject(PathStore);
  private readonly view = inject(DocumentView);
  private readonly clipboard = inject(DiagramClipboard);
  /** Walking through the saga or looking at a path: the diagram is read-only. */
  protected readonly walking = computed(() => this.walk.active() || this.path.active());
  protected readonly shortcutsDialog = viewChild.required(ShortcutsDialog);
  private readonly generateDialog = viewChild.required(GenerateDialog);
  protected readonly layout = inject(DiagramLayout);
  /** Inside a host (VS Code): it owns files, saving and undo; those controls are not shown. */
  protected readonly embedded = inject(EditorHost).embedded;
  protected readonly sync = inject(EmbeddedSync);
  protected readonly appendTypes = APPEND_TYPES;
  protected readonly slotSize = SLOT_SIZE;
  protected readonly inputId = inputId;
  protected readonly outputId = outputId;
  protected readonly slotInputId = (slotId: string) => `${slotId}:in`;

  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly flow = viewChild(FFlowComponent);
  private readonly canvas = viewChild(FCanvasComponent);
  private readonly zoom = viewChild(FZoomDirective);
  protected readonly grid = inject(GridPreference);
  private readonly canvasScale = signal(1);
  protected readonly gridVisible = computed(() => this.grid.visibleAt(this.canvasScale()));
  /** The layout options seen by the last relayout; a change means the whole graph moved. */
  private lastLayoutKey: string | null = this.view.layoutKey();
  /** Where the canvas was left, applied when it is created; 
ull for a first show (fit). */
  protected readonly restored = this.view.viewport();
  private lastViewport: Viewport | null = this.restored;

  /**
   * Everything that re-arranges the whole diagram, as one comparable value. Editing nodes or
   * edges is deliberately not part of it, so adding a state never moves the user's viewport.
   * New layout options (spacing, ranker) belong here.
   */
  private readonly layoutKey = computed(() => `${this.store.direction()} ${this.store.spacing()}`);

  /** The source panel (the diagram as YAML) next to the canvas; open state and width are remembered. */
  protected readonly sourceOpen = signal(remembered('source-open') === '1');
  protected readonly sourceWidth = signal(
    clamp(Number(remembered('source-width')) || SOURCE_DEFAULT_WIDTH, SOURCE_MIN_WIDTH, 4000),
  );
  private readonly body = viewChild<ElementRef<HTMLElement>>('body');
  private readonly toolbarStart = viewChild<TemplateRef<unknown>>('toolbarStart');
  private readonly toolbarPills = viewChild<TemplateRef<unknown>>('pills');
  private readonly toolbarTools = viewChild<TemplateRef<unknown>>('toolbarTools');
  private readonly toolbarSlot = inject(ToolbarSlot);

  /** Events the saga publishes itself; every other event comes from outside. */
  /** The events each join waits for (those of its incoming transitions). */
  protected readonly joins = computed(() => joinEventsOf(this.store.diagram()));

  /** Transitions that close a loop: not laid out, their label rides on the line. */
  /**
   * View mode: the "+" buttons and the dotted lines to them are hidden, to read or to take a
   * screenshot. Everything else still edits (inspector, keyboard, dragging a connection). For this
   * session only: the editor always opens in edit mode (#388).
   */
  protected readonly insertHidden = signal(false);

  protected toggleInsertHidden(): void {
    this.insertHidden.update((hidden) => !hidden);
  }

  /** Whether the "+" buttons are shown: not while walking (read-only), nor in view mode. */
  protected readonly insertShown = computed(() => !this.walking() && !this.insertHidden());

  /** The "+" slots. */
  protected readonly slots = computed(() => (this.insertShown() ? this.layout.slots() : []));

  protected readonly loops = computed(() => backEdgeIds(this.store.diagram()));

  /** What kind of event each transition reacts to (from the saga, outside it, a timeout). */
  protected readonly kindOf = computed(() => eventKindOf(this.store.diagram()));

  /** Spoken names of the states (`Decision: Check stock`) and transitions, for screen readers. */
  protected nodeLabel(node: DiagramNode): string {
    const info = this.layout.decisions().has(node.id) ? DECISION : NODE_TYPES[node.type];
    return `${info.label}: ${node.name}`;
  }

  protected edgeLabel(edge: DiagramEdge): string {
    const nodes = this.nodesById();
    const name = (id: string) => nodes.get(id)?.name ?? id;
    const kind = edge.kind === 'compensation' ? 'Compensation' : 'Transition';
    return `${kind} from ${name(edge.source)} to ${name(edge.target)}${edge.event ? ` on ${eventLabel(edge)}` : ''}`;
  }

  protected readonly edgesById = computed(() => new Map(this.store.edges().map((e) => [e.id, e])));
  private readonly nodesById = computed(() => new Map(this.store.nodes().map((n) => [n.id, n])));

  // The template hands these to inputs of the canvas and the cards. A value made in the template
  // (`nodeSize(...)`, `[]`, `{ x: 0, y: 0 }`, `[...route]`) is a new object on every change
  // detection, so every card and connection was told "changed" for any change, a selection
  // included: 1.5 s for 300 states. They are made once per change of what they depend on.
  protected readonly nodeSizes = computed(() => {
    const expanded = this.layout.expanded();
    return new Map(this.store.nodes().map((n) => [n.id, nodeSize(n, expanded.has(n.id))]));
  });
  protected readonly waypoints = computed(
    () => new Map([...this.layout.routes()].map(([id, route]) => [id, [...route]])),
  );
  protected readonly noEvents: string[] = [];
  protected readonly origin: Point = { x: 0, y: 0 };

  constructor() {
    // Earlier versions kept view mode across sessions; the editor now always opens in edit mode.
    forget('hide-insert');
    inject(DestroyRef).onDestroy(() => this.rememberView());
    // Runs after every relayout: fit or select once the new geometry is on the canvas.
    effect((onCleanup) => {
      this.layout.positions();
      // Any layout option change (also via undo/redo) refits; plain edits do not.
      const key = this.layoutKey();
      if (this.lastLayoutKey !== null && key !== this.lastLayoutKey) this.ui.requestFit();
      this.lastLayoutKey = key;
      // Pending work is read untracked: only a relayout, not requesting it, may run this effect.
      if (!untracked(() => this.ui.fitPending() || this.ui.pendingSelect())) return;
      const timer = setTimeout(() => {
        const { fit, select } = this.ui.takePending();
        if (fit) this.fitToScreen();
        if (select) {
          this.flow()?.select(select.nodeIds, select.edgeIds, false);
          // Keep the node being worked on (the first of a paste) in view as the graph grows.
          if (!fit) this.canvas()?.centerGroupOrNode(select.nodeIds[0], !prefersReducedMotion());
        }
      });
      onCleanup(() => clearTimeout(timer));
    });

    // Walking: emphasise where the saga is and the transition it just took, and keep it in view.
    effect((onCleanup) => {
      const node = this.walk.current();
      if (!node) return;
      const last = this.walk.lastStep();
      untracked(() => this.ui.setHighlight([node.id], last ? [last] : []));
      const timer = setTimeout(() =>
        this.canvas()?.centerGroupOrNode(node.id, !prefersReducedMotion()),
      );
      onCleanup(() => clearTimeout(timer));
    });
    // Looking at a path: emphasise the states visited and the transitions taken, and bring the
    // state the instance is in into view.
    effect((onCleanup) => {
      if (!this.path.active()) return;
      const result = this.path.result();
      const onDiagram = this.path.onDiagram();
      untracked(() =>
        result && onDiagram
          ? this.ui.setHighlight(this.path.nodeIds(), this.path.edgeIds())
          : this.ui.clearHighlight(),
      );
      const current = result?.current;
      if (!current) return;
      const timer = setTimeout(() =>
        this.canvas()?.centerGroupOrNode(current, !prefersReducedMotion()),
      );
      onCleanup(() => clearTimeout(timer));
    });
    // The host showed a document: start with the whole diagram in view.
    effect(() => {
      if (this.sync.opened() > 0) untracked(() => this.afterReplace());
    });
    // The shell asked for the example path of a sample (`?sample=order&path=example`).
    const startPath = inject(DocumentStart).takePath();
    if (startPath) {
      this.togglePath();
      this.path.setView('both');
      this.path.setText(startPath);
    }
    // The text was edited while walking and the path no longer holds: the walk is over.
    // Walking through or viewing a path makes the diagram read-only: an open field is dropped.
    // The editor's own controls go into the shell's toolbar (a host has none).
    effect((onCleanup) => {
      const start = this.toolbarStart();
      const pills = this.toolbarPills();
      const tools = this.toolbarTools();
      if (this.embedded || !start || !pills || !tools) return;
      this.toolbarSlot.set(this, { start, pills, tools });
      onCleanup(() => this.toolbarSlot.clear(this));
    });
    effect(() => {
      if (this.walking()) untracked(() => this.ui.stopEditing());
    });
    effect(() => {
      if (!this.walk.valid()) untracked(() => this.closeLeftPanel());
    });
  }

  /** The canvas is gone with the editor: what it showed is kept for the next one. */
  private rememberView(): void {
    const transform = this.canvas()?.transform;
    const viewport = transform
      ? {
          scale: transform.scale,
          position: {
            x: transform.position.x + transform.scaledPosition.x,
            y: transform.position.y + transform.scaledPosition.y,
          },
        }
      : this.lastViewport;
    this.view.remember(viewport, this.lastLayoutKey);
  }

  protected onCanvasChange(event: FCanvasChangeEvent): void {
    this.canvasScale.set(event.scale);
    this.lastViewport = { scale: event.scale, position: { ...event.position } };
  }

  protected onFirstRender(): void {
    if (!this.restored) {
      this.fitToScreen(false);
      return;
    }
    // A remount: the viewport comes back as it was, the canvas selection is not part of it.
    const nodes = new Set(this.store.nodes().map((n) => n.id));
    const edges = new Set(this.store.edges().map((e) => e.id));
    const { nodeIds, edgeIds } = this.ui.selection();
    const selected = [nodeIds.filter((id) => nodes.has(id)), edgeIds.filter((id) => edges.has(id))];
    if (selected[0].length + selected[1].length > 0)
      this.flow()?.select(selected[0], selected[1], false);
  }

  /** "+" after a state: the picked state follows it. */
  protected append(sourceId: string, { type, init }: NewStep): void {
    if (this.walking()) return;
    const id = this.store.appendNode(sourceId, type, init);
    if (id) this.ui.selectNode(id);
  }

  /** "+" on a transition: the picked state goes between its two ends. */
  protected insert(edgeId: string, { type, init }: NewStep): void {
    if (this.walking()) return;
    const id = this.store.insertOnEdge(edgeId, type, init);
    if (id) this.ui.selectNode(id);
  }

  /** The add popover opened from the keyboard: after which state, and next to which card. */
  protected readonly keyboardAdd = signal<{ sourceId: string; origin: HTMLElement } | null>(null);
  protected readonly addType = signal<NodeType>('state');
  protected readonly addPositions = ADD_POSITIONS;
  protected readonly addSuggestions = computed(() =>
    suggestEvents(this.store.diagram(), { from: this.keyboardAdd()?.sourceId }),
  );

  protected closeKeyboardAdd(): void {
    if (!this.keyboardAdd()) return;
    this.keyboardAdd.set(null);
    this.focusDiagram();
  }

  /** Enter in the popover: the state goes in as it would from its "+"; Escape adds the defaults. */
  protected commitKeyboardAdd(sourceId: string, init?: NewStateInit): void {
    this.closeKeyboardAdd();
    this.append(sourceId, { type: this.addType(), init });
  }

  /**
   * Plain keys on the selection, for the keyboard user who would otherwise tab to a "+":
   * `N` adds a state after the selected state, `F` a final state, `E` edits the selected
   * transition's event. `C` (f-flow's) connects to an existing state. They do nothing in a field,
   * while walking through, with a modifier held, or from the panels and the toolbar.
   */
  private onShortcut(event: KeyboardEvent): boolean {
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return false;
    // Autofill and some input methods send a keydown without a key.
    const key = event.key?.toLowerCase();
    if (key !== 'n' && key !== 'f' && key !== 'e') return false;
    if (isTextEntry(event.target) || this.walking() || this.keyboardAdd()) return false;
    const target = event.target;
    const flow = this.flow()?.hostElement as HTMLElement | undefined;
    const inDiagram =
      !(target instanceof Node) || target === document.body || (!!flow && flow.contains(target));
    if (!inDiagram || !flow) return false;
    // The "+" and expand buttons keep their own keys; a transition's label card is the selection.
    if (target instanceof Element && target.closest('button:not(.card), a, summary')) return false;
    if (key === 'e') {
      const edge = this.ui.selectedEdge();
      if (!edge) return false;
      this.startEditing('edge', edge.id);
      return true;
    }
    const node = this.ui.selectedNode();
    if (!node || !hasOutput(node.type)) return false;
    const card = flow.querySelector<HTMLElement>(attributeSelector('data-f-node-id', node.id));
    if (!card) return false;
    this.addType.set(key === 'f' ? 'end' : 'state');
    this.keyboardAdd.set({ sourceId: node.id, origin: card });
    return true;
  }

  /** Suggestions for the event being typed on the canvas. */
  protected readonly eventSuggestions = computed(() => {
    const editing = this.ui.editing();
    const edge = editing?.kind === 'edge' ? this.edgesById().get(editing.id) : undefined;
    return suggestEvents(this.store.diagram(), { from: edge?.source, edge: edge?.id });
  });

  protected isEditing(kind: 'node' | 'edge', id: string): boolean {
    const editing = this.ui.editing();
    return editing?.kind === kind && editing.id === id;
  }

  /**
   * Double-click or `F2`: a state's name, or a transition's event, becomes a text field. Not while
   * walking through or viewing a path (the diagram is read-only then).
   */
  protected startEditing(kind: 'node' | 'edge', id: string): void {
    if (this.walking()) return;
    const laidOut = this.layout.labels().some((l) => l.edgeId === id);
    if (kind === 'edge' && !this.edgesById().get(id)?.event && !(laidOut && this.insertShown())) {
      // No card or chip to edit in: the Event field of the inspector takes over.
      this.focusInspectorEvent();
      return;
    }
    this.ui.startEditing(kind, id);
  }

  /** Enter or blur in the field: an empty state name puts the old one back, as in the inspector. */
  protected commitName(id: string, name: string): void {
    if (this.walking()) return;
    const trimmed = name.trim();
    const node = this.store.nodes().find((n) => n.id === id);
    if (node && trimmed && trimmed !== node.name) this.store.updateNode(id, { name: trimmed });
  }

  /** A transition that would duplicate another one keeps its old event. */
  protected commitEvent(edgeId: string, event: string): void {
    if (this.walking()) return;
    this.store.setEdgeEvent(edgeId, event);
  }

  protected endEditing(kind: 'node' | 'edge', id: string): void {
    if (!this.isEditing(kind, id)) return;
    this.ui.stopEditing();
    // The field is gone: the keyboard stays in the diagram (f-flow keeps the focus on its own host).
    this.focusDiagram();
  }

  /** Gives the focus back to the diagram, e.g. after a field or the add popover went away. */
  private focusDiagram(): void {
    afterNextRender(
      () => {
        // Not when the user has already moved on to another field (a blur committed the edit).
        const active = document.activeElement;
        if (active && active !== document.body) return;
        (this.flow()?.hostElement as HTMLElement | undefined)?.focus();
      },
      { injector: this.injector },
    );
  }

  private focusInspectorEvent(): void {
    afterNextRender(
      () =>
        this.host.nativeElement
          .querySelector<HTMLInputElement>('app-inspector input[list="event-suggestions"]')
          ?.focus(),
      { injector: this.injector },
    );
  }

  protected addStart(): void {
    if (this.walking()) return;
    this.ui.selectNode(this.store.addNode('start'));
  }

  /** The "any" node, whose transitions apply in every state. There is only one. */
  protected addAny(): void {
    if (this.walking()) return;
    this.ui.selectNode(this.store.addNode('any'));
  }

  /** Shows the C# for the diagram: generated here, in the browser, and not written anywhere yet. */
  protected async generateCsharp(): Promise<void> {
    try {
      const { generateSaga } = await import('@ariadne/masstransit/generate');
      const folder = this.file.name().replace(/\.(saga\.)?ya?ml$/i, '') || 'saga';
      this.generateDialog().open(generateSaga(this.store.diagram()), folder);
    } catch (e) {
      this.file.setError(`C# could not be generated: ${(e as Error).message}`);
    }
  }

  private afterReplace(): void {
    if (this.walking()) this.closeLeftPanel();
    this.clearSelection();
    this.ui.requestFit();
  }

  protected onSelection(event: FSelectionChangeEvent): void {
    this.ui.setSelection(event.nodeIds, event.connectionIds);
    // After the next render: the inspector that a selection opens is not on the page yet.
    const id = this.revealTarget(event);
    if (id) afterNextRender(() => this.revealIfObscured(id), { injector: this.injector });
  }

  /** The node to keep in view for a selection of exactly one state or one transition. */
  private revealTarget(event: FSelectionChangeEvent): string | null {
    if (event.nodeIds.length === 1 && event.connectionIds.length === 0) return event.nodeIds[0];
    const edgeId = event.nodeIds.length === 0 ? event.connectionIds[0] : undefined;
    const edge = event.connectionIds.length === 1 && edgeId ? this.edgesById().get(edgeId) : null;
    if (!edge) return null;
    // A laid-out transition has a label node to look at; otherwise its source state.
    return this.layout.labels().some((l) => l.edgeId === edge.id) ? labelId(edge.id) : edge.source;
  }

  /**
   * The keyboard moves the selection with the focus (f-flow selects what it focuses), and the
   * canvas does not follow: a state could be behind the inspector, the panel on the left or the
   * minimap, or outside the canvas. Then it is centred (WCAG 2.2, 2.4.11 focus not obscured, and
   * the keyboard's way to pan, 2.5.7).
   */
  private revealIfObscured(id: string): void {
    const flow = this.flow()?.hostElement as HTMLElement | undefined;
    const card = flow?.querySelector<HTMLElement>(attributeSelector('data-f-node-id', id));
    if (!flow || !card) return;
    const rect = card.getBoundingClientRect();
    // Not laid out (nothing to judge by).
    if (rect.width === 0 && rect.height === 0) return;
    const view = flow.getBoundingClientRect();
    const inside =
      rect.left >= view.left &&
      rect.right <= view.right &&
      rect.top >= view.top &&
      rect.bottom <= view.bottom;
    const covered = [...this.host.nativeElement.querySelectorAll<HTMLElement>(OBSCURING)]
      .map((e) => e.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .some(
        (r) =>
          rect.left < r.right && rect.right > r.left && rect.top < r.bottom && rect.bottom > r.top,
      );
    if (!inside || covered) this.canvas()?.centerGroupOrNode(id, !prefersReducedMotion());
  }

  /** The search over the diagram; its text and position are gone when it closes. */
  protected readonly searchOpen = signal(false);
  private readonly searchField = viewChild(SearchField);

  /** Opens the search, or puts the keyboard back into the open one. */
  protected openSearch(): void {
    if (this.sync.invalid()) return;
    this.searchOpen.set(true);
    this.searchField()?.focus();
  }

  protected closeSearch(): void {
    this.searchOpen.set(false);
    this.focusDiagram();
  }

  /**
   * `Ctrl+F` (`Cmd+F`) opens the search instead of the browser's, which neither selects nor reveals
   * a state. In a text field (the Source panel has its own search) and in a dialog it does not.
   */
  private onFind(event: KeyboardEvent): boolean {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false;
    if (event.key?.toLowerCase() !== 'f' || event.defaultPrevented) return false;
    if (isTextEntry(event.target) || document.querySelector('dialog[open]')) return false;
    this.openSearch();
    return true;
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (this.onFind(event)) {
      event.preventDefault();
      return;
    }
    if (event.key === 'F2') {
      this.onRename(event);
      return;
    }
    // `?` shows the shortcuts, from the diagram and the toolbar, not while typing in a field.
    if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (isTextEntry(event.target)) return;
      this.shortcutsDialog().open();
      event.preventDefault();
      return;
    }
    if (this.onShortcut(event) || this.onClipboard(event)) {
      event.preventDefault();
      return;
    }
    // The host handles undo itself, on the document.
    if (this.embedded || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key?.toLowerCase();
    // Typing in a text field has its own undo history, and Ctrl+Z there must not undo the diagram.
    if (isTextEntry(event.target) || this.walking()) return;
    if (key === 'z' && !event.shiftKey) this.store.undo();
    else if ((key === 'z' && event.shiftKey) || key === 'y') this.store.redo();
    else return;
    event.preventDefault();
  }

  /**
   * `Ctrl+C`, `Ctrl+V` and `Ctrl+D` (`Cmd`) on the states. Returns whether the key was taken: in
   * a text field, in a dialog, with text selected on the page or with nothing to do, the browser
   * keeps it.
   */
  private onClipboard(event: KeyboardEvent): boolean {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false;
    const key = event.key?.toLowerCase();
    if (key !== 'c' && key !== 'v' && key !== 'd') return false;
    if (event.defaultPrevented || isTextEntry(event.target) || this.keyboardAdd()) return false;
    if (document.querySelector('dialog[open]') || this.sync.invalid()) return false;
    const selected = () => edits.copyElements(this.store.diagram(), this.ui.selection().nodeIds);
    if (key === 'c') {
      // Copying only reads, so it works while walking through too.
      const fragment = window.getSelection()?.toString() ? null : selected();
      if (!fragment) return false;
      this.clipboard.content = fragment;
      this.sync.copied(fragment);
      return true;
    }
    if (this.walking()) return false;
    const fragment = key === 'v' ? this.clipboard.content : selected();
    if (!fragment) return false;
    // A held key would add a copy with every repeat; the bookmark dialog stays away all the same.
    if (!event.repeat) this.paste(fragment);
    return true;
  }

  /** Adds copied states and selects what was added. */
  private paste(fragment: edits.Fragment): void {
    const pasted = this.store.paste(fragment);
    if (!pasted) return;
    this.flow()?.clearSelection();
    this.ui.selectElements(pasted.nodeIds, pasted.edgeIds);
  }

  /** `F2` on the selected state or transition: edit its name or event in place. */
  private onRename(event: KeyboardEvent): void {
    if (isTextEntry(event.target) || this.walking() || event.ctrlKey || event.metaKey) return;
    const node = this.ui.selectedNode();
    const edge = this.ui.selectedEdge();
    if (node) this.startEditing('node', node.id);
    else if (edge) this.startEditing('edge', edge.id);
    else return;
    event.preventDefault();
  }

  /**
   * A connection was dragged out of a state: onto another state it adds a transition between the
   * two, onto empty canvas it adds a state after the source.
   */
  protected onCreateConnection(event: FCreateConnectionEvent): void {
    if (this.walking()) return;
    const source = nodeIdOfConnector(event.sourceId);
    if (event.targetId) {
      this.store.connect(source, nodeIdOfConnector(event.targetId));
      return;
    }
    this.append(source, { type: 'state' });
  }

  protected deleteSelection(): void {
    if (this.walking()) return;
    this.store.remove(this.ui.selection());
    this.clearSelection();
  }

  /** The panel on the left of the canvas: the message catalog, the walkthrough or a path. */
  protected readonly leftPanel = this.view.leftPanel;

  /** The panels that open on the left; in a host they are buttons of the toolbox. */
  protected readonly panels = [
    {
      id: 'walkthrough',
      label: 'Walkthrough',
      icon: 'play',
      title: 'Walkthrough: step through the saga event by event',
      toggle: () => this.toggleWalkthrough(),
    },
    {
      id: 'path',
      label: 'Path',
      icon: 'path',
      title: 'Path: show the path a saga instance took',
      toggle: () => this.togglePath(),
    },
    {
      id: 'messages',
      label: 'Messages',
      icon: 'event',
      title: 'Messages: the commands and events of the saga and where they are used',
      toggle: () => this.toggleMessages(),
    },
  ] as const;

  protected toggleMessages(): void {
    const opening = this.leftPanel() !== 'messages';
    this.closeLeftPanel();
    if (opening) this.view.setLeftPanel('messages');
  }

  protected toggleWalkthrough(): void {
    const opening = this.leftPanel() !== 'walkthrough';
    this.closeLeftPanel();
    if (!opening) return;
    this.walk.start();
    this.view.setLeftPanel('walkthrough');
  }

  protected togglePath(): void {
    const opening = this.leftPanel() !== 'path';
    this.closeLeftPanel();
    if (!opening) return;
    this.path.start();
    this.view.setLeftPanel('path');
  }

  /** Closes whichever panel is open; leaving a walkthrough or a path ends it and lets the diagram go. */
  protected closeLeftPanel(): void {
    if (this.walk.active() || this.path.active()) {
      this.walk.stop();
      this.path.stop();
      this.ui.clearHighlight();
    }
    this.view.setLeftPanel(null);
  }

  protected toggleSource(): void {
    this.sourceOpen.update((open) => !open);
    remember('source-open', this.sourceOpen() ? '1' : '0');
  }

  protected closeSource(): void {
    this.sourceOpen.set(false);
    remember('source-open', '0');
  }

  /** Dragging the divider between canvas and source panel. */
  protected startResize(event: PointerEvent): void {
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent) => this.resizeSource(e.clientX);
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
      remember('source-width', String(this.sourceWidth()));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
    event.preventDefault();
  }

  /** The divider also works from the keyboard: arrows move it, Home/End jump. */
  protected resizeKey(event: KeyboardEvent): void {
    const step = event.shiftKey ? 80 : 24;
    const max = this.maxSourceWidth();
    const width = this.sourceWidth();
    const next =
      event.key === 'ArrowLeft'
        ? width + step
        : event.key === 'ArrowRight'
          ? width - step
          : event.key === 'Home'
            ? max
            : event.key === 'End'
              ? SOURCE_MIN_WIDTH
              : null;
    if (next === null) return;
    this.sourceWidth.set(clamp(next, SOURCE_MIN_WIDTH, max));
    remember('source-width', String(this.sourceWidth()));
    event.preventDefault();
  }

  private resizeSource(clientX: number): void {
    const body = this.body()?.nativeElement.getBoundingClientRect();
    if (!body) return;
    this.sourceWidth.set(clamp(body.right - clientX, SOURCE_MIN_WIDTH, this.maxSourceWidth()));
  }

  /** The canvas keeps at least a third of the space. */
  protected maxSourceWidth(): number {
    const total = this.body()?.nativeElement.getBoundingClientRect().width || window.innerWidth;
    return Math.max(SOURCE_MIN_WIDTH, Math.floor((total * 2) / 3));
  }

  protected clearSelection(): void {
    this.ui.clearSelection();
    this.flow()?.clearSelection();
  }

  protected zoomIn(): void {
    this.zoom()?.zoomIn();
  }

  protected zoomOut(): void {
    this.zoom()?.zoomOut();
  }

  protected fitToScreen(animated = true): void {
    // Never zoom in past 100%: a fresh diagram (one start node) would fill the screen.
    this.canvas()?.fitToScreen(FIT_PADDING, animated && !prefersReducedMotion(), true, 1);
  }

  protected resetZoom(): void {
    this.canvas()?.resetScaleAndCenter();
  }

  /** A problem was picked: select the node or transition it is about and bring it into view. */
  protected focusFinding(finding: Finding): void {
    if (finding.elementId) this.focusElement(finding.elementId);
  }

  /** Selects a state or a transition (by id) and brings it into view: a problem, a step of a path. */
  protected focusElement(id: string): void {
    const edge = this.edgesById().get(id);
    if (edge) {
      this.selectEdge(id);
      // A laid-out transition has a label node to centre on; otherwise its source state.
      const laidOut = this.layout.labels().some((l) => l.edgeId === id);
      this.canvas()?.centerGroupOrNode(
        laidOut ? labelId(id) : edge.source,
        !prefersReducedMotion(),
      );
      return;
    }
    this.ui.setSelection([id], []);
    this.flow()?.select([id], [], false);
    this.canvas()?.centerGroupOrNode(id, !prefersReducedMotion());
  }

  /** A transition label was clicked: select its transition, as clicking the line would. */
  protected selectEdge(id: string): void {
    this.ui.selectEdge(id);
    this.flow()?.select([], [id], false);
  }

  /** The inspector's "Add transition": a new state follows the selected one. */
  protected appendToSelected(step: NewStep): void {
    const node = this.ui.selectedNode();
    if (node) this.append(node.id, step);
  }

  protected onDelete(event: FDeleteSelectedEvent): void {
    if (this.walking()) return;
    this.store.remove({ nodeIds: event.nodeIds, edgeIds: event.connectionIds });
    this.clearSelection();
  }
}

const SOURCE_MIN_WIDTH = 280;
const SOURCE_DEFAULT_WIDTH = 440;

/** `prefers-reduced-motion`: the canvas jumps instead of gliding. */
const prefersReducedMotion = (): boolean =>
  globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

/** Per-user conveniences in `localStorage`; the app works without it (private windows, blocked). */
function remembered(key: string): string | null {
  try {
    return localStorage.getItem(`ariadne.${key}`);
  } catch {
    return null;
  }
}

function forget(key: string): void {
  try {
    localStorage.removeItem(`ariadne.${key}`);
  } catch {
    // Nothing kept: fine.
  }
}

function remember(key: string, value: string): void {
  try {
    localStorage.setItem(`ariadne.${key}`, value);
  } catch {
    // Not remembered: fine.
  }
}
