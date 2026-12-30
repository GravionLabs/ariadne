import { provideDocument } from '../testing/document';
import {
  ApplicationRef,
  DebugElement,
  EnvironmentInjector,
  createComponent,
  createEnvironmentInjector,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  FCanvasComponent,
  FCreateConnectionEvent,
  FDraggableDirective,
  F_FLOW_CONFIG,
  FSelectionChangeEvent,
} from '@foblex/flow';
import { documentProviders } from '../document-providers';
import { DocumentStart } from '../document-start';
import { GridPreference } from '../grid-preference';
import { DiagramStore } from '../model/diagram-store';
import { findSample } from '../samples';
import { DiagramDocument } from '../storage/diagram-document';
import { FileStorage, TextFile } from '../storage/file-storage';
import type { Mock } from 'vitest';
import { CODE_EDITOR_FACTORY, CodeEditor, CodeEditorOptions } from './code-editor';
import { Toolbar } from '../toolbar';
import { Editor } from './editor';
import { SIDES } from './node-card';
import { EFConnectableSide } from '@foblex/flow';
import { DocumentView } from './document-view';
import { EditorStore } from './editor-store';
import { WalkthroughStore } from './walkthrough-store';
import { readCopy } from '@ariadne/editor-protocol';
import { EditorHost } from '../host/editor-host';
import './native-dialog.testing';
import { labelId, parseDiagram, serializeDiagram } from '@ariadne/core';
import { axeFindings } from '../testing/axe';
import orderYaml from '../../../../../docs/examples/order.saga.yaml';

// jsdom has no ResizeObserver; f-flow uses it to track node sizes.
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};

/** A stand-in for the CodeMirror editor, so specs don't load it. */
interface FakeEditor extends CodeEditor {
  text: string;
  options: CodeEditorOptions;
  setText: Mock<(text: string) => void>;
  showError: Mock<CodeEditor['showError']>;
  reveal: Mock<CodeEditor['reveal']>;
  destroy: Mock<() => void>;
}

describe('Editor', () => {
  beforeEach(() => localStorage.clear());

  async function setup(options: { embedded?: boolean; startPath?: string } = {}) {
    const editors: FakeEditor[] = [];
    const editorFactory = vi.fn(async (_parent: HTMLElement, options: CodeEditorOptions) => {
      const editor: FakeEditor = {
        text: options.text,
        options,
        setText: vi.fn((text: string) => {
          editor.text = text;
        }),
        focus: vi.fn(),
        showError: vi.fn(),
        reveal: vi.fn(),
        destroy: vi.fn(),
      };
      editors.push(editor);
      return editor;
    });
    const storage = {
      open: vi.fn(async () => null),
      save: vi.fn(async () => null),
      saveAs: vi.fn(async () => null),
      openFiles: vi.fn(async (): Promise<TextFile[] | null> => null),
      saveFiles: vi.fn(async () => true),
    };
    const post = vi.fn();
    await TestBed.configureTestingModule({
      imports: [Editor],
      providers: [
        ...provideDocument(),
        { provide: FileStorage, useValue: storage },
        { provide: CODE_EDITOR_FACTORY, useValue: editorFactory },
        ...(options.embedded
          ? [
              {
                provide: EditorHost,
                useValue: { embedded: true, post, listen: () => () => {} },
              },
            ]
          : []),
      ],
    }).compileComponents();
    if (options.startPath) TestBed.inject(DocumentStart).showPath(options.startPath);
    // The toolbar belongs to the shell; it sits in front of the editor, as on the page. (A new
    // component removes the root elements of the earlier ones, so it is created first.)
    const toolbar = TestBed.createComponent(Toolbar);
    const fixture = TestBed.createComponent(Editor);
    const el = fixture.nativeElement as HTMLElement;
    el.prepend(toolbar.nativeElement);
    const store = TestBed.inject(DiagramStore);
    /** Lets the async layout finish and renders the result. */
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        await fixture.whenStable();
        fixture.detectChanges();
        toolbar.detectChanges();
      }
    };
    await settle();
    const draggable = () =>
      fixture.debugElement
        .query(By.directive(FDraggableDirective))
        .injector.get(FDraggableDirective);
    /** Opens an add button's popover and switches it to `type`. */
    const open = async (button: HTMLButtonElement, type = 'state') => {
      button.click();
      await settle();
      if (type !== 'state') {
        document
          .querySelector<HTMLInputElement>(
            `.cdk-overlay-container app-state-prompt [data-type="${type}"] input`,
          )!
          .click();
        await settle();
      }
    };
    /** Adds a state with an add button: opens its popover, switches the type, Enter with empty fields. */
    const pick = async (button: HTMLButtonElement, type: string) => {
      await open(button, type);
      document
        .querySelector<HTMLFormElement>('.cdk-overlay-container app-state-prompt form')!
        .requestSubmit();
      await settle();
    };
    const promptForm = () =>
      document.querySelector<HTMLFormElement>('.cdk-overlay-container app-state-prompt form');
    /** Types into the prompt for a new state and presses Enter. */
    const submitPrompt = async (event: string, name: string) => {
      const form = promptForm()!;
      form.querySelector<HTMLInputElement>('[name=event]')!.value = event;
      form.querySelector<HTMLInputElement>('[name=name]')!.value = name;
      form.requestSubmit();
      await settle();
    };
    const select = async (nodeIds: string[], edgeIds: string[] = []) => {
      draggable().fSelectionChange.emit(new FSelectionChangeEvent(nodeIds, [], edgeIds));
      await settle();
    };
    /** Sets an inspector field and commits it like a blur would. */
    const fill = async (selector: string, value: string) => {
      const field = el.querySelector<HTMLInputElement>(`app-inspector ${selector}`)!;
      field.value = value;
      field.dispatchEvent(new Event('change'));
      await settle();
    };
    /** Opens a collapsed section of the inspector, e.g. "Timers". */
    const expand = async (section: string) => {
      const toggle = el.querySelector<HTMLButtonElement>(
        `app-inspector [aria-label="${section}"] .group-toggle`,
      )!;
      if (toggle.getAttribute('aria-expanded') === 'false') toggle.click();
      await settle();
    };
    /** Reveals a hidden section of the state inspector from "Add behavior…" (e.g. "Request"). */
    const behave = async (label: string) => {
      const menu = el.querySelector<HTMLButtonElement>('app-inspector .behaviors > button')!;
      if (menu.getAttribute('aria-expanded') !== 'true') menu.click();
      await settle();
      [...el.querySelectorAll<HTMLButtonElement>('app-inspector .behavior-list button')]
        .find((b) => b.textContent?.trim() === label)!
        .click();
      await settle();
    };
    return {
      fixture,
      el,
      store,
      behave,
      storage,
      post,
      editors,
      settle,
      draggable,
      pick,
      open,
      promptForm,
      submitPrompt,
      select,
      fill,
      expand,
    };
  }

  const slotButton = (el: HTMLElement) =>
    el.querySelector<HTMLButtonElement>('.slot [aria-label="Add the next state"]')!;
  const inspectorButton = (el: HTMLElement, text: string) =>
    [...el.querySelectorAll<HTMLButtonElement>('app-inspector button')].find((b) =>
      b.textContent?.includes(text),
    )!;
  /** The "Send command" / "Publish event" buttons below the activity list (not the row toggles). */
  const addActivityButton = (el: HTMLElement, text: string) =>
    [...el.querySelectorAll<HTMLButtonElement>('app-inspector .add-row button')].find((b) =>
      b.textContent?.includes(text),
    );

  it('starts with the initial state and a "+" slot after it', async () => {
    const { el } = await setup();
    expect([...el.querySelectorAll('app-node-card')].map((n) => n.textContent?.trim())).toEqual([
      'Initial',
    ]);
    expect(el.querySelectorAll('.slot')).toHaveLength(1);
    expect(slotButton(el)).toBeTruthy();
  });

  it('appends the picked state after the slot owner and opens it in the inspector', async () => {
    const { el, store, pick } = await setup();
    await pick(slotButton(el), 'state');
    expect(store.nodes().map((n) => n.id)).toEqual(['start-1', 'state-1']);
    expect(store.edges()).toEqual([
      { id: 'edge-1', source: 'start-1', target: 'state-1', kind: 'forward' },
    ]);
    expect(el.querySelector('app-inspector')?.getAttribute('aria-label')).toBe('State settings');
  });

  it('inserts a state into a transition with its "+"', async () => {
    const { el, store, settle, pick } = await setup();
    store.appendNode('start-1', 'end');
    await settle();
    expect(el.querySelector('.slot')).toBeNull();
    const inserts = el.querySelectorAll<HTMLButtonElement>('[aria-label="Insert a state here"]');
    expect(inserts).toHaveLength(1);
    await pick(inserts[0], 'state');
    expect(store.edges().map((e) => [e.source, e.target])).toEqual([
      ['start-1', 'state-1'],
      ['state-1', 'end-1'],
    ]);
  });

  it('draws a state with several transitions as a decision', async () => {
    const { el, store, settle } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'end');
    await settle();
    const card = () => el.querySelector('app-node-card:nth-of-type(2)');
    expect(el.querySelector('app-node-card[data-type="decision"]')).toBeNull();
    store.appendNode('state-1', 'end');
    await settle();
    expect(el.querySelector('app-node-card[data-type="decision"]')?.textContent).toContain(
      'Decision',
    );
    expect(card()).toBeTruthy();
  });

  it('edits a state in the inspector and adds transitions from it', async () => {
    const { el, store, select, fill, settle, behave, submitPrompt } = await setup();
    store.appendNode('start-1', 'state');
    await select(['state-1']);

    await fill('input[type=text]', 'Charging payment');
    await fill('input[type=text]', '   '); // an empty name reverts
    await behave('Recovery');
    await fill('input[placeholder="e.g. RefundPayment"]', 'RefundPayment');
    expect(store.nodes()[1]).toEqual({
      id: 'state-1',
      type: 'state',
      name: 'Charging payment',
      compensation: { name: 'RefundPayment' },
    });
    expect(el.querySelector('app-inspector input[type=text]')).toHaveProperty(
      'value',
      'Charging payment',
    );

    inspectorButton(el, 'To a final state').click();
    await settle();
    await submitPrompt('', '');
    expect(store.edges().at(-1)).toMatchObject({ source: 'state-1', target: 'end-1' });
  });

  it('asks for the event and the name when a state is added with "+"', async () => {
    const { el, store, settle, open, promptForm, submitPrompt } = await setup();
    store.appendNode('start-1', 'state');
    await settle();

    await open(slotButton(el));
    expect(document.activeElement).toBe(promptForm()!.querySelector('[name=event]'));
    await submitPrompt('PaymentCharged', 'Charged');

    expect(store.nodes().at(-1)).toMatchObject({ type: 'state', name: 'Charged' });
    expect(store.edges().at(-1)).toMatchObject({ source: 'state-1', event: 'PaymentCharged' });
    // One undo step for the state, its name and the event.
    store.undo();
    expect(store.nodes()).toHaveLength(2);
    expect(store.edges()).toHaveLength(1);
  });

  it('opens the prompt for a state directly and switches to a join or a final state in it', async () => {
    const { el, store, settle, open, promptForm, submitPrompt } = await setup();
    store.appendNode('start-1', 'state');
    await settle();

    await open(slotButton(el));
    // No picker: the prompt is for a state, with a switch for the other types.
    expect(document.querySelector('.cdk-overlay-container [role=menu]')).toBeNull();
    const types = [...promptForm()!.querySelectorAll<HTMLElement>('.type')].map(
      (t) => t.dataset['type'],
    );
    expect(types).toEqual(['state', 'join', 'end']);
    expect(promptForm()!.querySelector<HTMLInputElement>('[data-type=state] input')!.checked).toBe(
      true,
    );

    promptForm()!.querySelector<HTMLInputElement>('[data-type=end] input')!.click();
    await settle();
    await submitPrompt('Done', '');
    expect(store.nodes().at(-1)).toMatchObject({ type: 'end' });
    expect(store.edges().at(-1)).toMatchObject({ event: 'Done' });
  });

  it('adds the default state when the prompt is left with Escape', async () => {
    const { el, store, settle, open, promptForm } = await setup();
    store.appendNode('start-1', 'state');
    await settle();

    await open(slotButton(el));
    promptForm()!
      .querySelector('[name=event]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();

    expect(store.nodes()).toHaveLength(3);
    expect(store.nodes().at(-1)!.name).toBe('State');
    expect(store.edges().at(-1)!.event).toBeUndefined();
    expect(promptForm()).toBeNull();
  });

  it('puts the asked-for event on the transition out of a state inserted into a transition', async () => {
    const { el, store, settle, open, submitPrompt } = await setup();
    store.appendNode('start-1', 'state');
    store.updateEdge('edge-1', { event: 'Go' });
    await settle();

    const insert = el.querySelector<HTMLButtonElement>('[aria-label="Insert a state here"]')!;
    await open(insert);
    await submitPrompt('Done', 'Middle');

    expect(store.edges().find((e) => e.id === 'edge-1')!.event).toBe('Go');
    expect(store.edges().at(-1)).toMatchObject({ event: 'Done' });
    expect(store.nodes().at(-1)!.name).toBe('Middle');
  });

  it('edits a transition: event, source and kind, but no activities', async () => {
    const { el, store, select, fill, settle } = await setup();
    store.appendNode('start-1', 'state');
    await select([], ['edge-1']);
    expect(el.querySelector('app-inspector')?.textContent).toContain('Initial → State');

    await fill('input[placeholder="e.g. PaymentCharged"]', 'OrderSubmitted');
    expect(store.edges()[0].event).toBe('OrderSubmitted');
    const label = el.querySelector('app-transition-label')!;
    expect([...label.querySelectorAll('.row')].map((r) => r.textContent?.trim())).toEqual([
      'OrderSubmitted',
    ]);
    // Sending and publishing happen in states, not on transitions.
    expect(el.querySelector('app-inspector [aria-label="Activities"]')).toBeNull();
    expect(addActivityButton(el, 'Send command')).toBeUndefined();
    await settle();
  });

  it('edits the activities of a state: send, publish, naming hints, chips on the card', async () => {
    const { el, store, select, settle } = await setup();
    store.appendNode('start-1', 'state');
    await select(['state-1']);

    /** Sets the name of the n-th activity row in the inspector and commits it. */
    const rename = async (index: number, value: string) => {
      const field = el.querySelectorAll<HTMLInputElement>('app-inspector .message input')[index];
      field.value = value;
      field.dispatchEvent(new Event('change'));
      await settle();
    };

    addActivityButton(el, 'Send command')!.click();
    await settle();
    await rename(0, 'ReserveStock');
    expect(store.nodes()[1].activities).toEqual([{ kind: 'command', name: 'ReserveStock' }]);
    expect(el.querySelector('app-inspector .hint')).toBeNull();

    addActivityButton(el, 'Publish event')!.click();
    await settle();
    await rename(1, 'OrderAccepted');
    expect(store.nodes()[1].activities).toEqual([
      { kind: 'command', name: 'ReserveStock' },
      { kind: 'event', name: 'OrderAccepted' },
    ]);

    // Switching the first one to "Publish event" flags the imperative name.
    el.querySelector<HTMLButtonElement>(
      'app-inspector .message .segmented [aria-checked="false"]',
    )!.click();
    await settle();
    expect(store.nodes()[1].activities?.[0]).toEqual({ kind: 'event', name: 'ReserveStock' });
    expect(el.querySelector('app-inspector .hint')?.textContent).toMatch(/past tense/);

    const card = [...el.querySelectorAll('app-node-card')].find((c) =>
      c.textContent?.includes('State'),
    )!;
    expect([...card.querySelectorAll('.chip')].map((c) => c.textContent?.trim())).toEqual([
      'Publish ReserveStock',
      'Publish OrderAccepted',
    ]);

    // An empty name removes the activity.
    await rename(0, '  ');
    expect(store.nodes()[1].activities).toEqual([{ kind: 'event', name: 'OrderAccepted' }]);
  });

  it('edits the messages of a final state: pill to card and back, each step undone', async () => {
    const { el, store, select, fill, settle } = await setup();
    store.appendNode('start-1', 'end');
    await select(['end-1']);
    const messages = () => store.nodes().find((n) => n.id === 'end-1')!.activities;
    const isPill = () =>
      el.querySelector('app-node-card[data-type="end"]')!.classList.contains('compact');
    const undo = async () => {
      store.undo();
      await settle();
    };
    expect(isPill()).toBe(true);

    addActivityButton(el, 'Publish event')!.click();
    await settle();
    expect(messages()).toMatchObject([{ kind: 'event' }]);
    expect(isPill()).toBe(false);

    await fill('.message input', 'ReleaseStock');
    expect(messages()).toEqual([{ kind: 'event', name: 'ReleaseStock' }]);

    el.querySelector<HTMLButtonElement>(
      'app-inspector .message .segmented [aria-checked="false"]',
    )!.click();
    await settle();
    expect(messages()).toEqual([{ kind: 'command', name: 'ReleaseStock' }]);

    el.querySelector<HTMLButtonElement>(
      'app-inspector [aria-label="Remove ReleaseStock"]',
    )!.click();
    await settle();
    expect(messages()).toBeUndefined();
    expect(isPill()).toBe(true);

    await undo();
    expect(messages()).toEqual([{ kind: 'command', name: 'ReleaseStock' }]);
    expect(isPill()).toBe(false);
    await undo();
    expect(messages()).toEqual([{ kind: 'event', name: 'ReleaseStock' }]);
    await undo();
    expect(messages()).toMatchObject([{ kind: 'event' }]);
    expect(messages()![0].name).not.toBe('ReleaseStock');
    await undo();
    expect(messages()).toBeUndefined();
    expect(isPill()).toBe(true);
  });

  it('offers activities on states and final states, not on the initial, Any or join node', async () => {
    const { el, store, select } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'end');
    store.appendNode('state-1', 'join');
    store.addNode('any');
    const section = () => el.querySelector('app-inspector [aria-label="Activities"]');
    await select(['start-1']);
    expect(section()).toBeNull();
    await select(['any-1']);
    expect(section()).toBeNull();
    await select(['join-1']);
    expect(section()).toBeNull();
    await select(['end-1']);
    expect(section()).not.toBeNull();
    await select(['state-1']);
    expect(section()).not.toBeNull();
  });

  it('describes states only: the initial and final pills have no description field', async () => {
    const { el, store, select } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'end');
    const description = () => el.querySelector('app-inspector textarea');
    await select(['start-1']);
    expect(description()).toBeNull();
    await select(['end-1']);
    expect(description()).toBeNull();
    await select(['state-1']);
    expect(description()).not.toBeNull();
  });

  it('keeps the final state a pill, marked as final', async () => {
    const { el, store, settle } = await setup();
    store.appendNode('start-1', 'end');
    await settle();
    const final = el.querySelector('app-node-card[data-type="end"]')!;
    expect(final.classList).toContain('compact');
    expect(final.querySelector('.chip')).toBeNull();
    expect(final.textContent).toContain('Final');
  });

  it('draws a final state with messages as a card that keeps its mark', async () => {
    const { el, store, settle } = await setup();
    store.appendNode('start-1', 'end');
    store.updateNode('end-1', {
      activities: [
        { kind: 'command', name: 'ReleaseStock' },
        { kind: 'event', name: 'OrderCompleted' },
      ],
    });
    await settle();
    const final = el.querySelector('app-node-card[data-type="end"]')!;
    expect(final.classList).not.toContain('compact');
    expect(final.querySelector('.type')?.textContent).toBe('Final');
    expect([...final.querySelectorAll('.chip')].map((c) => c.textContent?.trim())).toEqual([
      'Send ReleaseStock',
      'Publish OrderCompleted',
    ]);
    expect(final.querySelector('.toggle')).toBeNull();
  });

  it('lets a transition on an event have a guard, shown after the event', async () => {
    const { el, store, select, fill } = await setup();
    store.appendNode('start-1', 'state');
    await select([], ['edge-1']);
    // No event, no guard.
    expect(el.querySelector('app-inspector input[placeholder="e.g. amount > 100"]')).toBeNull();

    await fill('input[placeholder="e.g. PaymentCharged"]', 'OrderSubmitted');
    await fill('input[placeholder="e.g. amount > 100"]', 'amount > 100');
    expect(store.edges()[0].guard).toBe('amount > 100');
    expect(el.querySelector('app-transition-label .event .text')?.textContent?.trim()).toBe(
      'OrderSubmitted [amount > 100]',
    );

    await fill('input[placeholder="e.g. amount > 100"]', '');
    expect(store.edges()[0].guard).toBeUndefined();
  });

  it('lists ignored events of a state as struck-through chips and edits them in the inspector', async () => {
    const { el, store, select, settle, behave } = await setup();
    store.appendNode('start-1', 'state');
    await select(['state-1']);
    const ignoreInputs = () => el.querySelectorAll<HTMLInputElement>('app-inspector .ignore input');
    await behave('Ignored event');
    expect(store.nodes()[1].ignores).toEqual(['SomethingHappened']);

    const field = ignoreInputs()[0];
    field.value = 'OrderCancelled';
    field.dispatchEvent(new Event('change'));
    await settle();
    expect(store.nodes()[1].ignores).toEqual(['OrderCancelled']);
    expect(el.querySelector('app-node-card .chip-ignore')?.textContent?.trim()).toBe(
      'OrderCancelled',
    );

    // An empty name removes it again.
    field.value = '';
    field.dispatchEvent(new Event('change'));
    await settle();
    expect(store.nodes()[1].ignores).toBeUndefined();
    expect(el.querySelector('.chip-ignore')).toBeNull();
  });

  it('schedules a timeout on a state; the event of that name is a timeout transition', async () => {
    const { el, store, select, settle, fill, behave } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'end');
    await select(['state-1']);
    await behave('Timer');
    expect(store.nodes()[1].timers).toEqual([
      { action: 'schedule', name: 'SomethingTimedOut', delay: '30s' },
    ]);
    expect(el.querySelector('app-node-card .chip-timeout')?.textContent).toContain(
      'Schedule SomethingTimedOut in 30s',
    );

    const name = el.querySelector<HTMLInputElement>('app-inspector .timer .name')!;
    name.value = 'PaymentTimeout';
    name.dispatchEvent(new Event('change'));
    const delay = el.querySelector<HTMLInputElement>('app-inspector .timer .delay')!;
    delay.value = '';
    delay.dispatchEvent(new Event('change'));
    await settle();
    expect(store.nodes()[1].timers).toEqual([{ action: 'schedule', name: 'PaymentTimeout' }]);

    // The transition on that event is a timeout.
    await select([], ['edge-2']);
    await fill('input[placeholder="e.g. PaymentCharged"]', 'PaymentTimeout');
    expect(el.querySelector('app-inspector .origin.timeout')?.textContent).toContain('State');
    const label = el.querySelectorAll('app-transition-label')[1];
    expect(label.querySelector('.event')?.classList).toContain('timeout');

    // An empty name removes the timer again.
    await select(['state-1']);
    const again = el.querySelector<HTMLInputElement>('app-inspector .timer .name')!;
    again.value = '';
    again.dispatchEvent(new Event('change'));
    await settle();
    expect(store.nodes()[1].timers).toBeUndefined();
  });

  it('adds the transitions for the outcomes of a request, a routing slip and a timeout, as one undo step each', async () => {
    const { el, store, select, settle } = await setup();
    store.appendNode('start-1', 'state');
    store.updateNode('state-1', {
      requests: [{ name: 'CheckStock' }],
      routingSlips: [{ name: 'Ship', activities: [{ name: 'Pack' }] }],
      timers: [{ action: 'schedule', name: 'StockTimeout' }],
    });
    await select(['state-1']);
    const button = (name: string) =>
      el.querySelector<HTMLButtonElement>(
        `app-inspector button[aria-label="Add transitions for the outcomes of ${name}"]`,
      );
    const leaving = () =>
      store
        .edges()
        .filter((e) => e.source === 'state-1')
        .map((e) => e.event);
    expect(leaving()).toEqual([]);

    button('CheckStock')!.click();
    await settle();
    expect(leaving()).toEqual([
      'CheckStock.Completed',
      'CheckStock.Faulted',
      'CheckStock.TimeoutExpired',
    ]);
    // Done: not offered again for that request.
    expect(button('CheckStock')).toBeNull();
    store.undo();
    expect(leaving()).toEqual([]);
    store.redo();
    await settle();

    button('Ship')!.click();
    await settle();
    button('StockTimeout')!.click();
    await settle();
    expect(leaving().slice(3)).toEqual(['Ship.Completed', 'Ship.Faulted', 'StockTimeout']);
    expect(el.querySelector('app-inspector .outcomes')).toBeNull();
  });

  it('makes a request on a state; its three answers are recognised as transitions', async () => {
    const { el, store, select, settle, fill, behave } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'end');
    await select(['state-1']);
    await behave('Request');
    expect(store.nodes()[1].requests).toEqual([{ name: 'DoSomething', timeout: '30s' }]);

    const name = el.querySelector<HTMLInputElement>('app-inspector .request .name')!;
    name.value = 'CheckStock';
    name.dispatchEvent(new Event('change'));
    const timeout = el.querySelector<HTMLInputElement>('app-inspector .request .timeout')!;
    timeout.value = '';
    timeout.dispatchEvent(new Event('change'));
    await settle();
    expect(store.nodes()[1].requests).toEqual([{ name: 'CheckStock' }]);
    expect(el.querySelector('app-node-card .chip-request')?.textContent).toContain(
      'Request CheckStock',
    );

    // The event field offers the three answers.
    await select([], ['edge-2']);
    const options = [...el.querySelectorAll<HTMLOptionElement>('#event-suggestions option')];
    expect(options.map((o) => o.value)).toEqual([
      'CheckStock.Completed',
      'CheckStock.Faulted',
      'CheckStock.TimeoutExpired',
    ]);
    await fill('input[placeholder="e.g. PaymentCharged"]', 'CheckStock.Faulted');
    const label = el.querySelectorAll('app-transition-label')[1];
    expect(label.querySelector('.event')?.classList).toContain('fault');
    expect(el.querySelector('app-inspector .origin')?.textContent).toContain('State');
  });

  it("suggests the source state's own events first, then the events of the diagram, without taken ones", async () => {
    const { el, store, select } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'state');
    store.appendNode('state-1', 'end');
    store.updateNode('state-1', {
      requests: [{ name: 'CheckStock' }],
      activities: [{ kind: 'event', name: 'StockChecked' }],
    });
    store.updateEdge('edge-2', { event: 'CheckStock.Completed' });
    store.updateEdge('edge-1', { event: 'OrderPlaced' });
    await select([], ['edge-3']);
    const options = () =>
      [...el.querySelectorAll<HTMLOptionElement>('#event-suggestions option')].map((o) => o.value);

    // CheckStock.Completed is taken by the other transition leaving state-1.
    expect(options().slice(0, 2)).toEqual(['CheckStock.Faulted', 'CheckStock.TimeoutExpired']);
    expect(options()).not.toContain('CheckStock.Completed');
    // Published by the saga, or used by a transition elsewhere: also offered, once.
    expect(options()).toEqual(expect.arrayContaining(['StockChecked', 'OrderPlaced']));
    expect(new Set(options()).size).toBe(options().length);
  });

  it('starts a routing slip on a state: its itinerary, compensation order and outcomes (#399)', async () => {
    const { el, store, select, settle, fill, behave } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'end');
    await select(['state-1']);
    await behave('Routing slip');
    expect(store.nodes()[1].routingSlips).toEqual([
      { name: 'DoTheWork', activities: [{ name: 'FirstActivity', compensates: true }] },
    ]);
    const change = async (input: HTMLInputElement, value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('change'));
      await settle();
    };
    await change(el.querySelector<HTMLInputElement>('app-inspector .slip-name')!, 'Fulfil');
    await change(el.querySelector<HTMLInputElement>('app-inspector .activity-name')!, 'Reserve');
    inspectorButton(el, 'Add an activity').click();
    await settle();
    await change(
      el.querySelectorAll<HTMLInputElement>('app-inspector .activity-name')[1],
      'Notify',
    );
    // Notify does not compensate; then it moves first.
    el.querySelectorAll<HTMLInputElement>('app-inspector .compensates input')[1].click();
    await settle();
    el.querySelector<HTMLButtonElement>(
      'app-inspector [aria-label="Move Notify earlier"]',
    )!.click();
    await settle();
    expect(store.nodes()[1].routingSlips).toEqual([
      { name: 'Fulfil', activities: [{ name: 'Notify' }, { name: 'Reserve', compensates: true }] },
    ]);
    expect(el.querySelector('app-inspector .undo-order')?.textContent).toContain('Reserve.');
    expect(el.querySelector('app-node-card .chip-slip')?.textContent).toContain(
      'Routing slip Fulfil · 2 steps',
    );
    expect(await axeFindings(el)).toEqual([]);

    // The event field offers the two outcomes, and a transition on one shows where it comes from.
    await select([], ['edge-2']);
    const options = [...el.querySelectorAll<HTMLOptionElement>('#event-suggestions option')];
    expect(options.map((o) => o.value)).toEqual(['Fulfil.Completed', 'Fulfil.Faulted']);
    await fill('input[placeholder="e.g. PaymentCharged"]', 'Fulfil.Faulted');
    const label = el.querySelectorAll('app-transition-label')[1];
    expect(label.querySelector('.event')?.classList).toContain('slipFaulted');
    expect(el.querySelector('app-inspector .origin')?.textContent).toContain(
      'Outcome of the routing slip started when entering State',
    );

    // Removing the last activity leaves an empty slip (the checks say so); an empty name removes it.
    await select(['state-1']);
    await change(el.querySelector<HTMLInputElement>('app-inspector .slip-name')!, '');
    expect(store.nodes()[1].routingSlips).toBeUndefined();
    store.undo();
    expect(store.nodes()[1].routingSlips?.[0].name).toBe('Fulfil');
  });

  it('adds a join from the "+"; it waits for the events of its incoming transitions', async () => {
    const { el, store, select, settle, fill, pick } = await setup();
    store.appendNode('start-1', 'state');
    await settle();
    await pick(slotButton(el), 'join');
    expect(store.nodes().map((n) => n.type)).toEqual(['start', 'state', 'join']);
    expect(el.querySelector('app-node-card[data-type="join"] .bar')).toBeTruthy();
    expect(el.querySelector('app-inspector')?.getAttribute('aria-label')).toBe('Join settings');
    const waits = () => el.querySelector('app-node-card[data-type="join"] .combines')?.textContent;

    // Nothing to choose: the events are those of the transitions leading in.
    expect(el.querySelector('app-inspector .combine')).toBeNull();
    expect(el.querySelector('app-inspector [aria-label="Waits for"]')?.textContent).toContain(
      'Nothing yet',
    );
    expect(waits()).toContain('no events yet');

    await select([], ['edge-2']);
    await fill('input[placeholder="e.g. PaymentCharged"]', 'PaymentCharged');
    expect(waits()).toContain('PaymentCharged');
    await select(['join-1']);
    expect(
      [...el.querySelectorAll('app-inspector .events li')].map((li) => li.textContent?.trim()),
    ).toEqual(['PaymentCharged']);

    // A second transition into the join adds its event; the same event is counted once.
    store.appendNode('start-1', 'state');
    store.connect('state-2', 'join-1');
    store.updateEdge('edge-4', { event: 'StockReserved' });
    await settle();
    expect(waits()).toContain('PaymentCharged + StockReserved');

    // A transition leaving the join on its name is the composite event.
    store.appendNode('join-1', 'end');
    await settle();
    await select([], ['edge-5']);
    await fill('input[placeholder="e.g. PaymentCharged"]', 'Join');
    const label = el.querySelectorAll('app-transition-label')[4];
    expect(label.querySelector('.event')?.classList).toContain('composite');
    expect(el.querySelector('app-inspector .origin.join')?.textContent).toContain(
      'PaymentCharged and StockReserved',
    );
  });

  it('shows the optional sections only when they have entries; the rest are in "Add behavior…"', async () => {
    const { el, store, select, settle, behave } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'state');
    store.updateNode('state-1', { timers: [{ action: 'schedule', name: 'T' }] });
    await select(['state-1']);
    const section = (name: string) =>
      el.querySelector<HTMLElement>(`app-inspector [aria-label="${name}"]`);
    const toggle = (name: string) =>
      section(name)!.querySelector<HTMLButtonElement>('.group-toggle')!;
    const expanded = (name: string) => toggle(name).getAttribute('aria-expanded');
    const menu = () => el.querySelector<HTMLButtonElement>('app-inspector .behaviors > button')!;
    const listed = () =>
      [...el.querySelectorAll('app-inspector .behavior-list button')].map((b) =>
        b.textContent?.trim(),
      );

    // Details, Activities and Transitions are always there; Timers has an entry (and so is open).
    expect(['Details', 'Activities', 'Transitions'].map((n) => !!section(n))).toEqual([
      true,
      true,
      true,
    ]);
    expect(expanded('Activities')).toBe('true');
    expect(expanded('Transitions')).toBe('true');
    expect(expanded('Timers')).toBe('true');
    expect(toggle('Timers').querySelector('.count')?.textContent?.trim()).toBe('1');
    // The others are hidden and offered by the menu.
    for (const hidden of ['Requests', 'Routing slips', 'Ignored events', 'Recovery'])
      expect(section(hidden)).toBeNull();
    expect(menu().getAttribute('aria-expanded')).toBe('false');
    menu().click();
    await settle();
    expect(menu().getAttribute('aria-expanded')).toBe('true');
    expect(listed()).toEqual(['Request', 'Routing slip', 'Ignored event', 'Recovery']);

    // Picking one shows its section, with a new entry focused, and takes it off the menu.
    await behave('Request');
    expect(section('Requests')).toBeTruthy();
    expect(document.activeElement).toBe(el.querySelector('app-inspector .request .name'));
    expect(listed()).toEqual([]); // the menu closed
    menu().click();
    await settle();
    expect(listed()).toEqual(['Routing slip', 'Ignored event', 'Recovery']);

    // Removing the last entry takes the section away again, back into the menu.
    el.querySelector<HTMLButtonElement>('app-inspector .request .icon-button')!.click();
    await settle();
    expect(section('Requests')).toBeNull();
    expect(listed()).toEqual(['Request', 'Routing slip', 'Ignored event', 'Recovery']);

    // By hand: close Timers, then another state brings the defaults back.
    toggle('Timers').click();
    await settle();
    expect(expanded('Timers')).toBe('false');
    expect(inspectorButton(el, 'Schedule a timeout')).toBeUndefined();
    await select(['state-2']);
    expect(section('Timers')).toBeNull();
    await select(['state-1']);
    expect(expanded('Timers')).toBe('true');
  });

  it('offers "Add behavior…" only for what a kind of state supports, and not when all is shown', async () => {
    const { el, store, select, settle, behave } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'end');
    store.appendNode('state-1', 'join');
    const menu = () => el.querySelector('app-inspector .behaviors');
    await select(['start-1']);
    expect(menu()).toBeNull();
    await select(['end-1']);
    expect(menu()).toBeNull();
    await select(['join-1']);
    expect(menu()).toBeNull();

    await select(['state-1']);
    for (const label of ['Request', 'Routing slip', 'Timer', 'Ignored event', 'Recovery'])
      await behave(label);
    await settle();
    expect(menu()).toBeNull();
  });

  it('lets a transition point at another state; an earlier one makes a loop with its label on the line', async () => {
    const { el, store, select, settle } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'state');
    store.appendNode('state-2', 'end');
    store.updateEdge('edge-3', { event: 'Done' });
    await select([], ['edge-2']);

    const target = () =>
      el.querySelector<HTMLSelectElement>('app-inspector select[aria-label="Target state"]')!;
    // Everything that can be entered (also the source itself, for a loop), not the initial state.
    expect([...target().options].map((o) => o.value)).toEqual(['state-1', 'state-2', 'end-1']);
    expect(target().value).toBe('state-2');
    expect(el.querySelectorAll('app-transition-label')).toHaveLength(3);

    // state-2 → state-1 goes back to an earlier state: a loop.
    await select([], ['edge-3']);
    target().value = 'state-1';
    target().dispatchEvent(new Event('change'));
    await settle();
    expect(store.edges().find((e) => e.id === 'edge-3')).toMatchObject({
      source: 'state-2',
      target: 'state-1',
    });
    // The loop's label rides on its line instead of being laid out as a node.
    expect(el.querySelectorAll('.transition app-transition-label')).toHaveLength(2);
    expect(el.querySelectorAll('f-connection app-transition-label')).toHaveLength(1);

    store.undo();
    await settle();
    expect(store.edges().find((e) => e.id === 'edge-3')?.target).toBe('end-1');
  });

  it('groups name, description and colour in Details, and compensation, retry and timeout in Recovery', async () => {
    const { el, store, select, settle, behave } = await setup();
    store.appendNode('start-1', 'state');
    await select(['state-1']);
    const section = (label: string) => el.querySelector(`app-inspector [aria-label="${label}"]`)!;
    const expanded = (label: string) =>
      section(label).querySelector('.group-toggle')!.getAttribute('aria-expanded');

    // Details starts open; Recovery is empty, so closed, with nothing in it.
    expect(expanded('Details')).toBe('true');
    expect(section('Details').querySelector('input[type=text]')).toBeTruthy();
    expect(section('Details').querySelector('textarea')).toBeTruthy();
    expect(section('Details').querySelector('.swatches')).toBeTruthy();
    expect(el.querySelector('app-inspector [aria-label="Recovery"]')).toBeNull();

    await behave('Recovery');
    expect(document.activeElement).toBe(section('Recovery').querySelector('input'));
    const inputs = [...section('Recovery').querySelectorAll<HTMLInputElement>('input')];
    expect(inputs.map((i) => i.placeholder)).toEqual(['e.g. RefundPayment', '3 attempts', '30s']);

    // Filled in, it starts open and counts what is set.
    store.updateNode('state-1', { retry: '3 attempts', timeout: '30s' });
    await select(['state-1']);
    await select([]);
    await select(['state-1']);
    expect(expanded('Recovery')).toBe('true');
    expect(section('Recovery').querySelector('.count')?.textContent?.trim()).toBe('2');

    // Details can be folded away, and the initial state has no Recovery.
    section('Details').querySelector<HTMLButtonElement>('.group-toggle')!.click();
    await settle();
    expect(section('Details').querySelector('input')).toBeNull();
    await select(['start-1']);
    expect(el.querySelector('app-inspector [aria-label="Recovery"]')).toBeNull();
    expect(expanded('Details')).toBe('true');
  });

  it("lists a state's transitions with a To select, and connects to an existing state (a loop)", async () => {
    const { el, store, select, settle } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'state');
    store.appendNode('state-2', 'end');
    store.updateEdge('edge-2', { event: 'Go' });
    await select(['state-2']);
    const rows = () => [...el.querySelectorAll<HTMLElement>('app-inspector .transition-row')];
    const toggleCount = () =>
      el.querySelector('app-inspector [aria-label="Transitions"] .count')?.textContent?.trim();

    // state-2 leaves through edge-3 (no event yet) only.
    expect(rows().map((r) => r.querySelector('input')!.value)).toEqual(['']);
    expect(toggleCount()).toBe('1');

    // Loop back: state-2 → state-1 through the existing-state select.
    const existing = () =>
      el.querySelector<HTMLSelectElement>(
        'app-inspector select[aria-label="To an existing state"]',
      )!;
    expect([...existing().options].map((o) => o.value)).toEqual(['', 'state-1', 'state-2']);
    existing().value = 'state-1';
    existing().dispatchEvent(new Event('change'));
    await settle();
    expect(store.edges().at(-1)).toMatchObject({ source: 'state-2', target: 'state-1' });
    expect(toggleCount()).toBe('2');

    // Re-point a listed transition from the state itself: one undo step.
    await select(['state-1']);
    const row = rows()[0].querySelector('select')!;
    expect(row.value).toBe('state-2');
    row.value = 'end-1';
    row.dispatchEvent(new Event('change'));
    await settle();
    expect(store.edges().find((e) => e.id === 'edge-2')?.target).toBe('end-1');
    store.undo();
    expect(store.edges().find((e) => e.id === 'edge-2')?.target).toBe('state-2');
  });

  it("edits the events of a state's transitions in the Transitions list", async () => {
    const { el, store, select, settle } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'state');
    store.appendNode('state-1', 'end');
    store.updateEdge('edge-2', { event: 'Paid' });
    await select(['state-1']);
    const inputs = () => [
      ...el.querySelectorAll<HTMLInputElement>('app-inspector .transition-row input'),
    ];
    const type = async (input: HTMLInputElement, value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('change'));
      await settle();
    };
    expect(inputs().map((i) => i.value)).toEqual(['Paid', '']);

    // One undo step per edit.
    await type(inputs()[1], 'Refunded');
    expect(store.edges().find((e) => e.id === 'edge-3')?.event).toBe('Refunded');
    store.undo();
    expect(store.edges().find((e) => e.id === 'edge-3')?.event).toBeUndefined();
    store.redo();
    await settle();

    // Same states, kind, event and guard as another transition: refused, the old value is back.
    store.connect('state-1', 'state-2');
    await settle();
    const added = store.edges().at(-1)!;
    await type(inputs()[2], 'Paid');
    expect(store.edges().find((e) => e.id === added.id)?.event).toBeUndefined();
    expect(inputs()[2].value).toBe('');
  });

  describe('editing on the canvas', () => {
    const field = () =>
      document.querySelector<HTMLInputElement>('app-inline-edit input') as HTMLInputElement | null;
    const key = (target: EventTarget, name: string) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
    const nameCard = (el: HTMLElement, text: string) =>
      [...el.querySelectorAll<HTMLElement>('app-node-card')].find((c) =>
        c.textContent?.includes(text),
      )!;

    it('turns the name of a state into a field on double-click; Enter commits as one undo step', async () => {
      const { el, store, settle, select } = await setup();
      store.appendNode('start-1', 'state');
      await settle();
      await select(['state-1']);

      nameCard(el, 'State').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await settle();
      expect(field()).toBeTruthy();
      expect(field()!.value).toBe('State');
      expect(document.activeElement).toBe(field());

      field()!.value = 'Charging';
      key(field()!, 'Enter');
      await settle();
      expect(field()).toBeNull();
      expect(store.nodes()[1].name).toBe('Charging');
      // The keyboard stays in the diagram, not on the page.
      expect(document.activeElement?.tagName).toBe('F-FLOW');
      store.undo();
      expect(store.nodes()[1].name).toBe('State');
    });

    it('opens on F2 for the selected state; Escape cancels and an empty name puts the old one back', async () => {
      const { el, store, settle, select } = await setup();
      store.appendNode('start-1', 'state');
      await settle();
      await select(['state-1']);

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
      await settle();
      field()!.value = 'Typed';
      key(field()!, 'Escape');
      await settle();
      expect(field()).toBeNull();
      expect(store.nodes()[1].name).toBe('State');

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
      await settle();
      field()!.value = '   ';
      field()!.dispatchEvent(new Event('blur')); // leaving the field commits
      await settle();
      expect(store.nodes()[1].name).toBe('State');
      expect(el.querySelector('app-inline-edit')).toBeNull();
    });

    it('edits the event of a transition in its label card', async () => {
      const { el, store, settle, select } = await setup();
      store.appendNode('start-1', 'state');
      store.updateEdge('edge-1', { event: 'Go' });
      await settle();
      await select([], ['edge-1']);

      el.querySelector('app-transition-label button.card')!.dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true }),
      );
      await settle();
      expect(field()!.value).toBe('Go');
      field()!.value = 'Start';
      key(field()!, 'Enter');
      await settle();
      expect(store.edges()[0].event).toBe('Start');
      expect(el.querySelector('app-transition-label .event .text')?.textContent?.trim()).toBe(
        'Start',
      );
      store.undo();
      expect(store.edges()[0].event).toBe('Go');
    });

    it('offers a "+ event" chip on a transition without an event; clicking it edits the event in place', async () => {
      const { el, store, settle } = await setup();
      store.appendNode('start-1', 'state');
      await settle();
      const chip = () => el.querySelector<HTMLButtonElement>('app-transition-label .chip');
      expect(chip()).toBeTruthy();
      expect(chip()!.textContent).toContain('event');

      chip()!.click();
      await settle();
      expect(document.activeElement).toBe(field());
      field()!.value = 'Start';
      key(field()!, 'Enter');
      await settle();
      expect(store.edges()[0].event).toBe('Start');
      // An event: the chip gives way to the card.
      expect(chip()).toBeNull();
    });

    it('hides the chip in view mode and while a path is shown', async () => {
      const { el, store, settle } = await setup();
      store.appendNode('start-1', 'state');
      await settle();
      expect(el.querySelector('.chip')).toBeTruthy();

      el.querySelector<HTMLButtonElement>('button[aria-label*="view mode" i]')?.click();
      await settle();
      expect(el.querySelector('.chip')).toBeNull();
      el.querySelector<HTMLButtonElement>('button[aria-label*="view mode" i]')?.click();
      await settle();
      expect(el.querySelector('.chip')).toBeTruthy();

      [...el.querySelectorAll<HTMLButtonElement>('.menu-button')]
        .find((b) => b.textContent?.trim() === 'Path')!
        .click();
      await settle();
      expect(el.querySelector('.chip')).toBeNull();
    });

    it('does not edit while a path is shown', async () => {
      const { el, store, settle, select } = await setup();
      store.appendNode('start-1', 'state');
      await settle();
      await select(['state-1']);
      [...el.querySelectorAll<HTMLButtonElement>('.menu-button')]
        .find((b) => b.textContent?.trim() === 'Path')!
        .click();
      await settle();
      expect(el.querySelector('.workspace.walking')).toBeTruthy();

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
      nameCard(el, 'State').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await settle();
      expect(field()).toBeNull();
    });
  });

  describe('copy, paste and duplicate', () => {
    async function clipboard(options: { embedded?: boolean } = {}) {
      const editor = await setup(options);
      const { store, settle, fixture, select } = editor;
      store.appendNode('start-1', 'state', { name: 'Paid', event: 'Go' });
      store.appendNode('state-1', 'end', { name: 'Done' });
      await settle();
      const ui = fixture.debugElement.injector.get(EditorStore);
      /** A keydown as the browser sends it; `false` when the page took it for itself. */
      const press = async (
        key: string,
        init: KeyboardEventInit = { ctrlKey: true },
        target: EventTarget = document.body,
      ) => {
        const left = target.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
        );
        await settle();
        return left;
      };
      const names = () => store.nodes().map((n) => n.name);
      await select(['state-1', 'end-1']);
      return { ...editor, ui, press, names };
    }

    it.each([{ ctrlKey: true }, { metaKey: true }])(
      'copies with Ctrl+C and pastes with Ctrl+V, selected, as one undo step (%o)',
      async (modifier) => {
        const { store, ui, press, names, select } = await clipboard();
        const before = store.diagram();
        expect(await press('c', modifier)).toBe(false);
        expect(store.diagram()).toBe(before);
        await select([]);

        expect(await press('v', modifier)).toBe(false);
        expect(names()).toEqual(['Initial', 'Paid', 'Done', 'Paid 2', 'Done 2']);
        expect(store.edges()).toHaveLength(3);
        expect(ui.selection()).toEqual({ nodeIds: ['state-2', 'end-2'], edgeIds: ['edge-3'] });

        store.undo();
        expect(store.diagram()).toBe(before);
      },
    );

    it('duplicates with Ctrl+D as one undo step and leaves the copied states alone', async () => {
      const { store, press, names, select } = await clipboard();
      await select(['end-1']);
      await press('c');
      await select(['start-1', 'state-1']);
      const before = store.diagram();

      expect(await press('d')).toBe(false);
      expect(names()).toEqual(['Initial', 'Paid', 'Done', 'Paid 2']);
      // The transition from the initial state goes to the duplicate too.
      expect(store.edges().at(-1)).toMatchObject({ source: 'start-1', target: 'state-2' });
      store.undo();
      expect(store.diagram()).toBe(before);

      await press('v');
      expect(names()).toEqual(['Initial', 'Paid', 'Done', 'Done 2']);
    });

    it('pastes into the diagram of another tab', async () => {
      const { fixture, press } = await clipboard();
      await press('c');
      // Another tab: the editor goes, one for a document with its own stores comes.
      fixture.destroy();
      const other = createEnvironmentInjector(
        documentProviders('other'),
        TestBed.inject(EnvironmentInjector),
      );
      const second = createComponent(Editor, { environmentInjector: other });
      TestBed.inject(ApplicationRef).attachView(second.hostView);
      await TestBed.inject(ApplicationRef).whenStable();

      expect(await press('v')).toBe(false);

      const store = other.get(DiagramStore);
      expect(store.nodes().map((n) => n.name)).toEqual(['Initial', 'Paid', 'Done']);
      expect(store.edges()).toEqual([
        { id: 'edge-1', source: 'state-1', target: 'end-1', kind: 'forward' },
      ]);
      second.destroy();
      other.destroy();
    });

    it('adds one copy for a held key, and keeps the browser away from it', async () => {
      const { press, names } = await clipboard();
      expect(await press('d', { ctrlKey: true, repeat: true })).toBe(false);
      expect(names()).toHaveLength(3);
    });

    it('leaves the keys to the browser in a text field, in a dialog and with other modifiers', async () => {
      const { el, store, press, select } = await clipboard();
      await press('c');
      const before = store.diagram();
      const input = el.appendChild(document.createElement('input'));
      for (const key of ['c', 'v', 'd']) {
        expect(await press(key, { ctrlKey: true }, input)).toBe(true);
        expect(await press(key, { ctrlKey: true, shiftKey: true })).toBe(true);
        expect(await press(key, { ctrlKey: true, altKey: true })).toBe(true);
        expect(await press(key, {})).toBe(true);
      }
      const dialog = document.body.appendChild(document.createElement('dialog'));
      dialog.setAttribute('open', '');
      for (const key of ['c', 'v', 'd']) expect(await press(key)).toBe(true);
      dialog.remove();

      // Nothing selected: no state to copy or duplicate.
      await select([]);
      expect(await press('c')).toBe(true);
      expect(await press('d')).toBe(true);
      expect(store.diagram()).toBe(before);
    });

    it('leaves Ctrl+V to the browser before anything was copied', async () => {
      const { store, press } = await clipboard();
      const before = store.diagram();
      expect(await press('v')).toBe(true);
      expect(store.diagram()).toBe(before);
    });

    it('copies text selected on the page rather than the states', async () => {
      const { press } = await clipboard();
      const spy = vi
        .spyOn(window, 'getSelection')
        .mockReturnValue({ toString: () => 'some words' } as Selection);
      expect(await press('c')).toBe(true);
      spy.mockRestore();
      expect(await press('v')).toBe(true);
    });

    it('copies while walking through, but changes nothing', async () => {
      const { store, press, settle, el } = await clipboard();
      [...el.querySelectorAll<HTMLButtonElement>('button')]
        .find((b) => b.textContent?.includes('Walkthrough'))!
        .click();
      await settle();
      const before = store.diagram();
      expect(await press('c')).toBe(false);
      expect(await press('v')).toBe(true);
      expect(await press('d')).toBe(true);
      expect(store.diagram()).toBe(before);
    });

    it('works inside VS Code too', async () => {
      const { press, names, post } = await clipboard({ embedded: true });
      await press('c');
      // The host hears of the copy, for its other editors.
      const posted = post.mock.calls.map(([m]) => m).find((m) => m.type === 'copy');
      expect(readCopy(posted.content)?.nodes.map((n) => n.name)).toEqual(['Paid', 'Done']);
      await press('v');
      expect(names()).toHaveLength(5);
    });
  });

  describe('the shortcuts dialog', () => {
    const dialog = (el: HTMLElement) =>
      el.querySelector<HTMLDialogElement>('app-shortcuts-dialog dialog')!;

    it('opens from the "?" button, lists the shortcuts and closes with the close button', async () => {
      const { el, settle } = await setup();
      const button = el.querySelector<HTMLButtonElement>(
        'button[aria-label="Keyboard shortcuts"]',
      )!;
      expect(dialog(el).open).toBe(false);
      button.click();
      await settle();
      expect(dialog(el).open).toBe(true);
      expect(dialog(el).textContent).toContain('Ctrl+Z');
      expect(dialog(el).textContent).toContain('Rename the selected state');
      el.querySelector<HTMLButtonElement>(
        'app-shortcuts-dialog button[aria-label="Close"]',
      )!.click();
      await settle();
      expect(dialog(el).open).toBe(false);
    });

    it('closes on a click outside its content, not on a click inside', async () => {
      const { el, settle } = await setup();
      el.querySelector<HTMLButtonElement>('button[aria-label="Keyboard shortcuts"]')!.click();
      await settle();
      el.querySelector<HTMLElement>('app-shortcuts-dialog .dialog')!.click();
      await settle();
      expect(dialog(el).open).toBe(true);
      dialog(el).click(); // the backdrop is the dialog element
      await settle();
      expect(dialog(el).open).toBe(false);
    });

    it('opens on the ? key, but not while typing in a field', async () => {
      const { el, settle } = await setup();
      const input = document.createElement('input');
      document.body.append(input);
      input.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }));
      await settle();
      expect(dialog(el).open).toBe(false);
      input.remove();

      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '?', shiftKey: true, bubbles: true }),
      );
      await settle();
      expect(dialog(el).open).toBe(true);
    });
  });

  describe('search (Ctrl+F)', () => {
    async function searching(options: { embedded?: boolean } = {}) {
      const editor = await setup(options);
      const { el, store, settle, fixture } = editor;
      store.load(parseDiagram(orderYaml));
      await settle();
      const center = vi.spyOn(FCanvasComponent.prototype, 'centerGroupOrNode');
      const ui = fixture.debugElement.injector.get(EditorStore);
      const field = () => el.querySelector<HTMLInputElement>('app-search-field input');
      const status = () => el.querySelector('app-search-field .status')!.textContent!.trim();
      /** A keydown as the browser sends it; `false` when the page took it for itself. */
      const press = async (
        key: string,
        init: KeyboardEventInit = {},
        target: EventTarget = document.body,
      ) => {
        const left = target.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
        );
        await settle();
        return left;
      };
      const type = async (text: string) => {
        field()!.value = text;
        field()!.dispatchEvent(new Event('input'));
        await settle();
      };
      const enter = (shiftKey = false) => press('Enter', { shiftKey }, field()!);
      const selected = () => [...ui.selection().nodeIds, ...ui.selection().edgeIds];
      const button = (label: string) =>
        el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
      const open = async () => {
        button('Find').click();
        await settle();
      };
      return { ...editor, center, field, status, press, type, enter, selected, button, open };
    }

    it.each([{ ctrlKey: true }, { metaKey: true }])(
      'opens with Ctrl+F or Cmd+F and takes the keyboard, instead of the browser search (%o)',
      async (modifier) => {
        const { field, press } = await searching();
        expect(field()).toBeNull();
        expect(await press('f', modifier)).toBe(false);
        expect(document.activeElement).toBe(field());
      },
    );

    it('opens from the button in the toolbox, and Ctrl+F again selects the text to type over', async () => {
      const { field, type, press, open, button } = await searching();
      await open();
      expect(document.activeElement).toBe(field());
      await type('stock');
      button('Fit to screen').focus();
      await press('f', { ctrlKey: true }, button('Fit to screen'));
      expect(document.activeElement).toBe(field());
      expect([field()!.selectionStart, field()!.selectionEnd]).toEqual([0, 5]);
      expect(await press('f', { ctrlKey: true }, field()!)).toBe(false);
    });

    it('leaves Ctrl+F alone in a text field, in a dialog and with another modifier', async () => {
      const { el, field, press, button, settle } = await searching();
      const input = document.createElement('input');
      document.body.append(input);
      expect(await press('f', { ctrlKey: true }, input)).toBe(true);
      input.remove();
      expect(await press('f', { ctrlKey: true, shiftKey: true })).toBe(true);
      expect(await press('f', { ctrlKey: true, altKey: true })).toBe(true);
      button('Keyboard shortcuts').click();
      await settle();
      const close = el.querySelector<HTMLButtonElement>(
        'app-shortcuts-dialog button[aria-label="Close"]',
      )!;
      expect(await press('f', { ctrlKey: true }, close)).toBe(true);
      expect(field()).toBeNull();
    });

    it('counts states by name and transitions by event and guard, regardless of case', async () => {
      const { open, type, status } = await searching();
      await open();
      expect(status()).toBe('');
      await type('SHIPPING');
      expect(status()).toBe('1 hit');
      // "Charging payment" (its name, command and timer are one hit) and four transitions.
      await type('payment');
      expect(status()).toBe('5 hits');
      await type('Attempts');
      expect(status()).toBe('2 hits');
      await type('nothing like it');
      expect(status()).toBe('No hits');
      await type('   ');
      expect(status()).toBe('');
    });

    it('finds activities, requests, timers and routing slips by name on their state', async () => {
      const { store, settle, open, type, enter, selected } = await searching();
      // Neighbouring rows expect different states: Enter without a hit keeps the selection.
      store.updateNode('state-1', { requests: [{ name: 'CheckAddress' }] });
      store.updateNode('state-2', {
        routingSlips: [{ name: 'Fulfilment', activities: [{ name: 'Pack' }] }],
      });
      await settle();
      await open();
      for (const [text, state] of [
        ['reservestock', 'state-1'],
        ['orderaccepted', 'state-3'],
        ['checkaddress', 'state-1'],
        ['fulfil', 'state-2'],
      ]) {
        await type(text);
        await enter();
        expect(selected(), text).toEqual([state]);
      }
      // The timer's name is on the state that schedules it, and is the event of a transition.
      await type('paymenttimeout');
      await enter();
      expect(selected()).toEqual(['state-2']);
      await enter();
      expect(selected()).toEqual(['edge-8']);
    });

    it('goes through the hits with Enter and Shift+Enter, selecting and centring each, around the ends', async () => {
      const { open, type, enter, selected, status, center, field, button, settle } =
        await searching();
      await open();
      await type('attempts');
      center.mockClear();
      await enter();
      expect(selected()).toEqual(['edge-5']);
      expect(status()).toBe('1 of 2 hits');
      expect(center).toHaveBeenLastCalledWith(labelId('edge-5'), true);
      // A loop has no label node of its own: its state is brought into view.
      await enter();
      expect(selected()).toEqual(['edge-7']);
      expect(center).toHaveBeenLastCalledWith('state-2', true);
      await enter();
      expect(selected()).toEqual(['edge-5']);
      await enter(true);
      expect(selected()).toEqual(['edge-7']);
      expect(document.activeElement).toBe(field());
      button('Next hit').click();
      await settle();
      expect(selected()).toEqual(['edge-5']);
      button('Previous hit').click();
      await settle();
      expect(selected()).toEqual(['edge-7']);
      await type('shipping');
      expect(status()).toBe('1 hit');
      await enter(true);
      expect(selected()).toEqual(['state-3']);
      expect(center).toHaveBeenLastCalledWith('state-3', true);
    });

    it('does nothing on Enter without a hit, and keeps its place when the diagram changes', async () => {
      const { store, settle, open, type, enter, selected, status } = await searching();
      await open();
      await type('nothing like it');
      await enter();
      expect(selected()).toEqual([]);
      await type('attempts');
      await enter();
      await enter();
      store.remove({ nodeIds: [], edgeIds: ['edge-5'] });
      await settle();
      expect(status()).toBe('1 of 1 hit');
    });

    it('closes on Esc, also from its buttons, and gives the focus back to the diagram', async () => {
      const { el, field, open, type, press, button } = await searching();
      const flow = () => el.querySelector<HTMLElement>('f-flow');
      await open();
      await type('stock');
      await press('Escape', {}, field()!);
      expect(field()).toBeNull();
      expect(document.activeElement).toBe(flow());

      await open();
      expect(field()!.value).toBe('');
      await type('stock');
      button('Next hit').focus();
      await press('Escape', {}, button('Next hit'));
      expect(field()).toBeNull();
      expect(document.activeElement).toBe(flow());

      await open();
      button('Close search').click();
      await press('Shift');
      expect(field()).toBeNull();
      expect(document.activeElement).toBe(flow());
    });

    it('works in view mode', async () => {
      const { button, open, type, enter, selected, settle } = await searching();
      button('View mode: hide the + buttons').click();
      await settle();
      await open();
      await type('shipping');
      await enter();
      expect(selected()).toEqual(['state-3']);
    });

    it('works in the editor embedded in VS Code', async () => {
      const { press, type, enter, selected, center } = await searching({ embedded: true });
      await press('f', { ctrlKey: true });
      await type('shipping');
      await enter();
      expect(selected()).toEqual(['state-3']);
      expect(center).toHaveBeenLastCalledWith('state-3', true);
    });

    it('centres a state the keyboard selects under the search field', async () => {
      const { el, open, center, select, settle } = await searching();
      await open();
      const box = (element: Element, left: number, width: number) =>
        vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, 0, width, 50));
      box(el.querySelector('f-flow')!, 0, 1000);
      box(el.querySelector('[data-f-node-id="state-1"]')!, 400, 100);
      box(el.querySelector('app-search-field')!, 300, 400);
      center.mockClear();
      await select(['state-1']);
      await settle();
      expect(center).toHaveBeenCalledWith('state-1', true);
    });
  });

  describe('keyboard shortcuts for adding and editing', () => {
    const press = (key: string, init: KeyboardEventInit = {}, target: EventTarget = window) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));

    it('N adds a state after the selected state through the same prompt; F adds a final state', async () => {
      const { el, store, settle, select, promptForm, submitPrompt } = await setup();
      store.appendNode('start-1', 'state');
      await settle();
      await select(['state-1']);

      press('n');
      await settle();
      expect(promptForm()).toBeTruthy();
      expect(
        promptForm()!.querySelector<HTMLInputElement>('[data-type=state] input')!.checked,
      ).toBe(true);
      expect(document.activeElement).toBe(promptForm()!.querySelector('[name=event]'));
      await submitPrompt('PaymentCharged', 'Charged');
      expect(store.nodes().at(-1)).toMatchObject({ type: 'state', name: 'Charged' });
      expect(store.edges().at(-1)).toMatchObject({ source: 'state-1', event: 'PaymentCharged' });
      expect(promptForm()).toBeNull();

      // The new state is selected, so the keys go on from there.
      await settle();
      press('f');
      await settle();
      expect(promptForm()!.querySelector<HTMLInputElement>('[data-type=end] input')!.checked).toBe(
        true,
      );
      await submitPrompt('', '');
      expect(store.nodes().at(-1)).toMatchObject({ type: 'end' });
      expect(store.edges().at(-1)).toMatchObject({ source: store.nodes().at(-2)!.id });
      expect(el.querySelector('app-state-prompt')).toBeNull();
    });

    it('E edits the event of the selected transition', async () => {
      const { store, settle, select } = await setup();
      store.appendNode('start-1', 'state');
      store.updateEdge('edge-1', { event: 'Go' });
      await settle();
      await select([], ['edge-1']);

      press('e');
      await settle();
      const field = document.querySelector<HTMLInputElement>('app-inline-edit input');
      expect(field?.value).toBe('Go');
    });

    it('ignores a keydown that has no key (autofill)', async () => {
      const { store, settle, select } = await setup();
      store.appendNode('start-1', 'state');
      await settle();
      await select(['state-1']);
      const event = new KeyboardEvent('keydown', { bubbles: true });
      Object.defineProperty(event, 'key', { value: undefined });
      expect(() => window.dispatchEvent(event)).not.toThrow();
    });

    it('does not take the focus from the field the user moved on to', async () => {
      const { el, store, settle, select } = await setup();
      store.appendNode('start-1', 'state');
      await settle();
      await select(['state-1']);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
      await settle();
      const other = document.createElement('input');
      document.body.append(other);
      other.focus();
      document.querySelector('app-inline-edit input')!.dispatchEvent(new Event('blur'));
      await settle();
      expect(document.activeElement).toBe(other);
      expect(el.querySelector('app-inline-edit')).toBeNull();
      other.remove();
    });

    it('does nothing in a field, with a modifier, on a final state, without a selection or while a path is shown', async () => {
      const { el, store, settle, select, promptForm } = await setup();
      store.appendNode('start-1', 'state');
      store.appendNode('state-1', 'end');
      await settle();

      await select(['state-1']);
      const input = document.createElement('input');
      document.body.append(input);
      press('n', {}, input);
      press('n', { ctrlKey: true });
      press('n', { metaKey: true });
      press('n', { altKey: true });
      // A focused button keeps its keys.
      press('n', {}, el.querySelector('f-flow .add-trigger')!);
      await settle();
      expect(promptForm()).toBeNull();
      input.remove();

      await select(['end-1']);
      press('n');
      press('f');
      await settle();
      expect(promptForm()).toBeNull();

      await select([]);
      press('n');
      await settle();
      expect(promptForm()).toBeNull();

      await select(['state-1']);
      [...el.querySelectorAll<HTMLButtonElement>('.menu-button')]
        .find((b) => b.textContent?.trim() === 'Path')!
        .click();
      await settle();
      press('n');
      await settle();
      expect(promptForm()).toBeNull();
    });
  });

  it('draws parallel transitions with a label each, and a state that leads to itself', async () => {
    const { el, store, settle } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'state');
    store.updateEdge('edge-2', { event: 'Paid', guard: 'big' });
    // A second transition between the same states is fine once the first has an event.
    store.connect('state-1', 'state-2');
    store.updateEdge('edge-3', { event: 'Paid', guard: 'small' });
    store.connect('state-2', 'state-2');
    store.updateEdge('edge-4', { event: 'Retry' });
    await settle();

    const labels = [...el.querySelectorAll('.transition app-transition-label .event .text')].map(
      (t) => t.textContent?.trim(),
    );
    expect(labels).toEqual(expect.arrayContaining(['Paid [big]', 'Paid [small]']));
    // The self-transition is part of the diagram: a line with its label on it, routed around.
    expect(el.querySelector('f-connection[aria-label$="on Retry"]')).toBeTruthy();
    expect(
      el.querySelector('f-connection app-transition-label .event .text')?.textContent?.trim(),
    ).toBe('Retry');
    // Two parallel lines and the loop get waypoints; the plain ones do not.
    expect(el.querySelectorAll('f-connection-waypoints').length).toBe(3);
  });

  it('counts the problems in the toolbox, lists them, shows the element and marks it', async () => {
    const { el, store, settle } = await setup();
    const button = () => el.querySelector<HTMLButtonElement>('app-problems-menu button')!;
    expect(button().getAttribute('aria-label')).toBe('Problems: No problems');
    expect(el.querySelector('app-node-card[data-finding]')).toBeNull();

    // A state nothing leads to: unreachable (error) and a dead end (warning).
    store.addNode('state');
    await settle();
    expect(button().getAttribute('aria-label')).toBe('Problems: 1 error, 1 warning');
    expect(button().getAttribute('data-severity')).toBe('error');
    const counts = [...button().querySelectorAll('.count')].map((c) => c.textContent?.trim());
    expect(counts).toEqual(['1', '1']);
    expect(el.querySelector('app-node-card[data-finding="error"]')?.textContent).toContain('State');

    button().click();
    await settle();
    const items = () => [
      ...document.querySelectorAll<HTMLButtonElement>('.cdk-overlay-container .finding'),
    ];
    expect(items().map((i) => i.querySelector('.severity')?.textContent?.trim())).toEqual([
      'error',
      'warning',
    ]);
    expect(items()[0].textContent).toContain('cannot be reached');

    // Picking a finding selects the element, which opens its inspector.
    items()[0].click();
    await settle();
    expect(el.querySelector('app-inspector')?.getAttribute('aria-label')).toBe('State settings');

    // Fixing the problem clears the badge and the marker.
    store.appendNode('start-1', 'end');
    store.connect('start-1', 'state-1');
    store.connect('state-1', 'end-1');
    store.updateEdge('edge-2', { event: 'OrderPlaced', eventSource: 'Shop' });
    store.updateEdge('edge-3', { event: 'OrderShipped', eventSource: 'Shop' });
    await settle();
    expect(button().getAttribute('aria-label')).toBe('Problems: No problems');
    expect(el.querySelector('app-node-card[data-finding]')).toBeNull();
  });

  describe('the top bar on a narrow window', () => {
    it('keeps every label as the accessible name, even when it is hidden, and never wraps one', async () => {
      const { el } = await setup();
      const buttons = [...el.querySelectorAll<HTMLButtonElement>('header.topbar button')].filter(
        (b) => !b.closest('dialog'),
      );
      expect(buttons.length).toBeGreaterThan(5);
      for (const button of buttons) {
        const name =
          button.getAttribute('aria-label') ?? button.textContent?.replace(/\s+/g, ' ').trim();
        expect(name, button.outerHTML.slice(0, 80)).toBeTruthy();
        expect(
          button.getAttribute('title') ?? button.getAttribute('aria-label'),
          name,
        ).toBeTruthy();
      }
      // The labels that give way are marked, so the container queries can hide them visually.
      const labels = [...el.querySelectorAll('header.topbar .menu-button .label')].map((l) =>
        l.textContent?.trim(),
      );
      expect(labels).toEqual(expect.arrayContaining(['Generate C#…', 'Export']));
    });

    it('gives Walkthrough and Path icons of their own', async () => {
      const { el } = await setup();
      const icon = (label: string) =>
        [...el.querySelectorAll<HTMLButtonElement>('header.topbar .menu-button')]
          .find((b) => b.querySelector('.label')?.textContent?.trim() === label)!
          .querySelector('app-icon')!
          .getAttribute('ng-reflect-name') ??
        [...el.querySelectorAll<HTMLButtonElement>('header.topbar .menu-button')]
          .find((b) => b.querySelector('.label')?.textContent?.trim() === label)!
          .querySelector('app-icon')!.innerHTML;
      expect(icon('Walkthrough')).not.toEqual(icon('Path'));
    });
  });

  describe('grid', () => {
    const background = (el: HTMLElement) => el.querySelector<HTMLElement>('f-background')!;
    const pattern = (el: HTMLElement) => el.querySelector('f-background pattern');
    const hidden = (el: HTMLElement) => background(el).style.display === 'none';
    const gapOf = (el: HTMLElement) => pattern(el)?.getAttribute('width');

    it('renders the dot pattern with the Normal gap, and hides it when the grid is off', async () => {
      const { el, fixture, settle } = await setup();
      // jsdom has no layout, so the first fit leaves an arbitrary scale.
      fixture.debugElement
        .query(By.directive(FCanvasComponent))
        .triggerEventHandler('fCanvasChange', { position: { x: 0, y: 0 }, scale: 1 });
      await settle();
      expect(hidden(el)).toBe(false);
      expect(gapOf(el)).toBe('20');
      TestBed.inject(GridPreference).setShown(false);
      await settle();
      expect(hidden(el)).toBe(true);
    });

    it('sets the pattern gap from the size', async () => {
      const { el, fixture, settle } = await setup();
      fixture.debugElement
        .query(By.directive(FCanvasComponent))
        .triggerEventHandler('fCanvasChange', { position: { x: 0, y: 0 }, scale: 1 });
      await settle();
      TestBed.inject(GridPreference).setSize('wide');
      await settle();
      expect(gapOf(el)).toBe('40');
      TestBed.inject(GridPreference).setSize('dense');
      await settle();
      expect(gapOf(el)).toBe('10');
    });

    it('hides the dots when they are closer than 8 screen pixels', async () => {
      const { el, fixture, settle } = await setup();
      // Normal gap 20 × 0.3 = 6 px
      const canvas = fixture.debugElement.query(By.directive(FCanvasComponent));
      canvas.triggerEventHandler('fCanvasChange', { position: { x: 0, y: 0 }, scale: 0.3 });
      await settle();
      expect(hidden(el)).toBe(true);
      canvas.triggerEventHandler('fCanvasChange', { position: { x: 0, y: 0 }, scale: 0.5 });
      await settle();
      expect(hidden(el)).toBe(false);
    });
  });

  describe('view mode', () => {
    const toggle = (el: HTMLElement) =>
      el.querySelector<HTMLButtonElement>('.toolbox [aria-label="View mode: hide the + buttons"]')!;

    it('hides the "+" slots, their dotted lines and the "+" on transitions, and shows them again', async () => {
      const { el, store, settle } = await setup();
      store.appendNode('start-1', 'state');
      await settle();
      expect(slotButton(el)).not.toBeNull();
      expect(el.querySelector('.slot-connection')).not.toBeNull();
      expect(el.querySelector('app-transition-label .insert')).not.toBeNull();
      expect(toggle(el).getAttribute('aria-pressed')).toBe('false');

      toggle(el).click();
      await settle();
      expect(toggle(el).getAttribute('aria-pressed')).toBe('true');
      expect(slotButton(el)).toBeNull();
      expect(el.querySelector('.slot-connection')).toBeNull();
      expect(el.querySelector('app-transition-label .insert')).toBeNull();
      // The diagram itself is untouched.
      expect(el.querySelectorAll('app-node-card').length).toBe(2);

      toggle(el).click();
      await settle();
      expect(toggle(el).getAttribute('aria-pressed')).toBe('false');
      expect(slotButton(el)).not.toBeNull();
      expect(el.querySelector('app-transition-label .insert')).not.toBeNull();
    });

    it('lasts for the session only: a new editor opens in edit mode, and the diagram still edits', async () => {
      const first = await setup();
      toggle(first.el).click();
      await first.settle();
      expect(toggle(first.el).getAttribute('aria-pressed')).toBe('true');
      expect(localStorage.getItem('ariadne.hide-insert')).toBeNull();
      // Other means of editing still work in view mode.
      await first.select(['start-1']);
      expect(first.el.querySelector('app-inspector')).not.toBeNull();
      first.store.appendNode('start-1', 'state');
      await first.settle();
      expect(first.el.querySelectorAll('app-node-card').length).toBe(2);
      expect(slotButton(first.el)).toBeNull();
      first.fixture.destroy();

      TestBed.resetTestingModule();
      const { el } = await setup();
      expect(toggle(el).getAttribute('aria-pressed')).toBe('false');
    });

    it('opens in edit mode even when an earlier version kept view mode, and forgets that', async () => {
      localStorage.setItem('ariadne.hide-insert', '1');
      const { el, store, settle } = await setup();
      store.appendNode('start-1', 'state');
      await settle();
      expect(toggle(el).getAttribute('aria-pressed')).toBe('false');
      expect(slotButton(el)).not.toBeNull();
      expect(localStorage.getItem('ariadne.hide-insert')).toBeNull();
    });

    it('is in the toolbox of VS Code too', async () => {
      const { el, settle } = await setup({ embedded: true });
      toggle(el).click();
      await settle();
      expect(toggle(el).getAttribute('aria-pressed')).toBe('true');
      expect(slotButton(el)).toBeNull();
    });

    it('is off by default', async () => {
      const { el } = await setup();
      expect(toggle(el).getAttribute('aria-pressed')).toBe('false');
    });
  });

  describe('inside VS Code (embedded)', () => {
    it('has no Problems menu in the toolbox: VS Code shows the findings in its Problems view', async () => {
      const { el, store, settle } = await setup({ embedded: true });
      store.addNode('state');
      await settle();
      expect(el.querySelector('app-problems-menu')).toBeNull();
      // The findings are still computed, and still mark the elements on the canvas.
      expect(el.querySelector('app-node-card[data-finding="error"]')).not.toBeNull();
      // No divider is left behind next to the missing menu.
      const toolbox = el.querySelector('.toolbox')!;
      expect(toolbox.querySelector('.divider + .divider')).toBeNull();
    });

    it('has no top bar and no Source button; the panels are buttons of the toolbox', async () => {
      const { el, settle } = await setup({ embedded: true });
      expect(el.querySelector('.topbar')).toBeNull();
      expect(el.textContent).not.toContain('Source');
      const buttons = ['Walkthrough', 'Path', 'Messages'].map((name) =>
        el.querySelector<HTMLButtonElement>(`.toolbox [aria-label="${name}"]`)!,
      );
      expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
        'Walkthrough',
        'Path',
        'Messages',
      ]);
      expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual([
        'false',
        'false',
        'false',
      ]);

      buttons[2].click();
      await settle();
      expect(el.querySelector('app-catalog-panel')).not.toBeNull();
      expect(buttons[2].getAttribute('aria-pressed')).toBe('true');

      // One panel at a time: the walkthrough replaces the catalog.
      buttons[0].click();
      await settle();
      expect(el.querySelector('app-catalog-panel')).toBeNull();
      expect(el.querySelector('app-walkthrough-panel')).not.toBeNull();
      expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
      expect(buttons[2].getAttribute('aria-pressed')).toBe('false');

      buttons[0].click();
      await settle();
      expect(el.querySelector('app-walkthrough-panel')).toBeNull();
    });

    it('shows the notices of the document over the canvas, without the top bar', async () => {
      const { el, fixture, settle } = await setup({ embedded: true });
      expect(el.querySelector('.host-notices .notice-pill')).toBeNull();
      const file = TestBed.inject(DiagramDocument);
      file.setNotice('Migrated from version 1.');
      file.setError('Could not read it.');
      await settle();
      fixture.detectChanges();
      expect(el.querySelector('.host-notices .notice-pill')?.textContent).toContain('Migrated');
      expect(el.querySelector('.host-notices [role="alert"]')?.textContent).toContain('Could not');
      el.querySelector<HTMLButtonElement>('.host-notices [aria-label="Dismiss notice"]')!.click();
      await settle();
      expect(el.querySelector('.host-notices .notice-pill')).toBeNull();
    });

    it('keeps the top bar, with its panels and Source, in the standalone app', async () => {
      const { el } = await setup();
      const labels = [...el.querySelectorAll('.topbar .menu-button')].map((b) =>
        b.textContent?.trim(),
      );
      expect(labels).toEqual(expect.arrayContaining(['Walkthrough', 'Path', 'Messages', 'Source']));
      expect(el.querySelector('.toolbox [aria-label="Walkthrough"]')).toBeNull();
      expect(el.querySelector('.host-notices')).toBeNull();
    });

    it('keeps the Problems menu in the standalone app', async () => {
      const { el } = await setup();
      expect(el.querySelector('.toolbox app-problems-menu')).not.toBeNull();
    });
  });

  it('marks a transition with a problem and opens it from the list', async () => {
    const { el, store, settle } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'end');
    await settle();
    // state-1 → end-1 has no event: a warning, drawn in the warning colour.
    expect(el.querySelector('f-connection[data-finding="warning"]')).toBeTruthy();
    expect(el.querySelectorAll('f-connection[data-finding]')).toHaveLength(1);

    el.querySelector<HTMLButtonElement>('app-problems-menu button')!.click();
    await settle();
    const item = document.querySelector<HTMLButtonElement>('.cdk-overlay-container .finding')!;
    expect(item.textContent).toContain('has no event');
    item.click();
    await settle();
    expect(el.querySelector('app-inspector')?.getAttribute('aria-label')).toBe(
      'Transition settings',
    );
  });

  describe('message catalog', () => {
    async function withMessages() {
      const ctx = await setup();
      const { el, store, settle } = ctx;
      store.appendNode('start-1', 'state');
      store.appendNode('state-1', 'state');
      store.appendNode('state-2', 'end');
      store.updateNode('state-1', {
        activities: [
          { kind: 'command', name: 'ReserveStock' },
          { kind: 'event', name: 'StockRequested' },
        ],
      });
      store.updateEdge('edge-1', { event: 'OrderPlaced', eventSource: 'Shop' });
      store.updateEdge('edge-2', { event: 'StockRequested' });
      await settle();
      const open = async () => {
        [...el.querySelectorAll<HTMLButtonElement>('.menu-button')]
          .find((b) => b.textContent?.trim() === 'Messages')!
          .click();
        await settle();
      };
      const entries = () => [...el.querySelectorAll<HTMLElement>('app-catalog-panel .entry')];
      return { ...ctx, open, entries };
    }

    it('lists the commands and events with where they come from and where they are used', async () => {
      const { el, open, entries } = await withMessages();
      expect(el.querySelector('app-catalog-panel')).toBeNull();
      await open();
      expect(
        entries().map((e) => (e.querySelector('input.name') as HTMLInputElement).value),
      ).toEqual(['ReserveStock', 'OrderPlaced', 'StockRequested']);
      const [command, external, internal] = entries();
      expect(command.textContent).toContain('Sent by State');
      expect(external.textContent).toContain('From outside');
      expect(external.textContent).toContain('From Shop');
      expect(external.textContent).toContain('Triggers Initial → State');
      expect(internal.textContent).toContain('Published by State');
      expect(internal.textContent).toContain('Triggers State → State');
    });

    it('filters by kind and by name', async () => {
      const { el, open, entries, settle } = await withMessages();
      await open();
      const radio = (label: string) =>
        [...el.querySelectorAll<HTMLButtonElement>('app-catalog-panel .segmented button')].find(
          (b) => b.textContent?.trim() === label,
        )!;
      radio('Commands').click();
      await settle();
      expect(entries()).toHaveLength(1);
      radio('Events').click();
      await settle();
      expect(entries()).toHaveLength(2);
      radio('All').click();
      const search = el.querySelector<HTMLInputElement>('app-catalog-panel .search')!;
      search.value = 'stock';
      search.dispatchEvent(new Event('input'));
      await settle();
      expect(entries()).toHaveLength(2);
      search.value = 'nothing like it';
      search.dispatchEvent(new Event('input'));
      await settle();
      expect(entries()).toHaveLength(0);
      expect(el.querySelector('app-catalog-panel .none')?.textContent).toContain(
        'No message matches',
      );
    });

    it('emphasises the states and transitions of a message, and lets go of them again', async () => {
      const { el, open, entries, settle } = await withMessages();
      await open();
      const cards = () =>
        [...el.querySelectorAll('app-node-card')].map((c) => c.getAttribute('data-highlight'));
      expect(cards().every((h) => h === null)).toBe(true);

      // StockRequested: published in State (state-1), reacted to by the edge state-1 → state-2.
      entries()[2].querySelector<HTMLButtonElement>('.pick')!.click();
      await settle();
      expect(cards()).toEqual(['off', 'on', 'on', 'off']);
      expect(el.querySelectorAll('f-connection[data-highlight="on"]')).toHaveLength(1);

      entries()[2].querySelector<HTMLButtonElement>('.pick')!.click();
      await settle();
      expect(cards().every((h) => h === null)).toBe(true);

      // Closing the panel lets go too.
      entries()[0].querySelector<HTMLButtonElement>('.pick')!.click();
      await settle();
      expect(cards().some((h) => h === 'on')).toBe(true);
      el.querySelector<HTMLButtonElement>(
        'app-catalog-panel [aria-label="Close messages"]',
      )!.click();
      await settle();
      expect(el.querySelector('app-catalog-panel')).toBeNull();
      expect(cards().every((h) => h === null)).toBe(true);
    });

    it('renames a message everywhere in one undo step, and says why when it cannot', async () => {
      const { el, store, open, entries, settle } = await withMessages();
      await open();
      const name = (i: number) => entries()[i].querySelector<HTMLInputElement>('input.name')!;

      name(2).value = 'StockAsked';
      name(2).dispatchEvent(new Event('change'));
      await settle();
      expect(store.nodes()[1].activities?.[1].name).toBe('StockAsked');
      expect(store.edges()[1].event).toBe('StockAsked');
      expect(
        entries().map((e) => (e.querySelector('input.name') as HTMLInputElement).value),
      ).toEqual(['ReserveStock', 'OrderPlaced', 'StockAsked']);
      store.undo();
      await settle();
      expect(store.edges()[1].event).toBe('StockRequested');

      // A name another event has: refused, the field goes back, a message tells why.
      name(2).value = 'OrderPlaced';
      name(2).dispatchEvent(new Event('change'));
      await settle();
      expect(name(2).value).toBe('StockRequested');
      expect(el.querySelector('app-catalog-panel .error')?.textContent).toContain(
        'already a event called “OrderPlaced”',
      );
      name(0).value = '  ';
      name(0).dispatchEvent(new Event('change'));
      await settle();
      expect(el.querySelector('app-catalog-panel .error')?.textContent).toContain('needs a name');
    });

    it('shows the fixed names of timeouts and replies without a field to rename them', async () => {
      const { store, open, entries, settle } = await withMessages();
      store.updateNode('state-1', { timers: [{ action: 'schedule', name: 'StockTimeout' }] });
      store.updateEdge('edge-1', { event: 'StockTimeout' });
      await settle();
      await open();
      const timeout = entries().find((e) => e.textContent?.includes('StockTimeout'))!;
      expect(timeout.textContent).toContain('Timeout');
      expect(timeout.querySelector('input.name')).toBeNull();
      expect(timeout.querySelector('.fixed')?.textContent).toContain('StockTimeout');
    });
  });

  describe('path view', () => {
    async function pathView() {
      const ctx = await setup();
      const { el, store, settle } = ctx;
      store.appendNode('start-1', 'state');
      store.appendNode('state-1', 'state');
      store.appendNode('state-2', 'end');
      store.updateNode('state-1', { name: 'Reserving' });
      store.updateNode('state-2', { name: 'Charging' });
      store.updateEdge('edge-1', { event: 'OrderPlaced', eventSource: 'Shop' });
      store.updateEdge('edge-2', { event: 'StockReserved', eventSource: 'Warehouse' });
      store.updateEdge('edge-3', { event: 'PaymentCharged', eventSource: 'Payments' });
      await settle();
      const button = () =>
        [...el.querySelectorAll<HTMLButtonElement>('.menu-button')].find(
          (b) => b.textContent?.trim() === 'Path',
        )!;
      const panel = () => el.querySelector('app-path-panel');
      const paste = async (text: string) => {
        const area = el.querySelector<HTMLTextAreaElement>('app-path-panel textarea')!;
        area.value = text;
        area.dispatchEvent(new Event('input'));
        await settle();
      };
      const open = async () => {
        button().click();
        await settle();
      };
      const highlights = () =>
        [...el.querySelectorAll('app-node-card')].map((c) => c.getAttribute('data-highlight'));
      return { ...ctx, button, panel, paste, open, highlights };
    }

    it('opens a panel, read-only like the walkthrough', async () => {
      const { el, panel, open, button } = await pathView();
      expect(panel()).toBeNull();
      await open();
      expect(panel()).toBeTruthy();
      expect(button().getAttribute('aria-pressed')).toBe('true');
      expect(el.querySelector('.workspace.walking')).toBeTruthy();
      expect(panel()?.textContent).toContain('Nothing to show yet.');
    });

    it('draws a pasted path: states and transitions emphasised, the rest faded, badges on both', async () => {
      const { el, open, paste, highlights } = await pathView();
      await open();
      await paste('- OrderPlaced\n- StockReserved');
      expect(highlights()).toEqual(['on', 'on', 'on', 'off']);
      expect(el.querySelectorAll('f-connection[data-highlight="on"]')).toHaveLength(2);
      expect(
        [...el.querySelectorAll('app-node-card .path-badge')].map((b) => b.textContent?.trim()),
      ).toEqual(['×1', '×1', '×1']);
      expect(
        [...el.querySelectorAll('app-transition-label .path-badge')].map((b) =>
          b.textContent?.trim(),
        ),
      ).toEqual(['1', '2']);
      expect(el.querySelector('app-path-panel .result')?.textContent).toContain(
        'Now in Charging after 2 steps.',
      );
      expect(
        [...el.querySelectorAll('app-path-panel .steps li')].map((l) =>
          l.textContent?.replace(/\s+/g, ' ').trim(),
        ),
      ).toEqual(['OrderPlaced → Reserving', 'StockReserved → Charging']);
    });

    it('says finished when the path ends in a final state, and lists steps it cannot follow', async () => {
      const { el, open, paste } = await pathView();
      await open();
      await paste('- OrderPlaced\n- StockReserved\n- PaymentCharged');
      expect(el.querySelector('app-path-panel .result strong')?.textContent).toContain(
        'Finished in Final',
      );
      await paste('- OrderPlaced\n- Nonsense');
      expect(el.querySelector('app-path-panel .problems')?.textContent).toContain('“Nonsense”');
    });

    it('reports text that is not a path', async () => {
      const { el, open, paste, highlights } = await pathView();
      await open();
      await paste('event: X');
      expect(el.querySelector('app-path-panel [role="alert"]')?.textContent).toContain(
        'list of steps',
      );
      expect(highlights().every((h) => h === null)).toBe(true);
    });

    it('ends when closed, leaving nothing highlighted, and keeps the text for next time', async () => {
      const { el, open, paste, panel, highlights, settle } = await pathView();
      await open();
      await paste('- OrderPlaced');
      el.querySelector<HTMLButtonElement>('app-path-panel [aria-label="Close path"]')!.click();
      await settle();
      expect(panel()).toBeNull();
      expect(highlights().every((h) => h === null)).toBe(true);
      expect(el.querySelector('app-node-card .path-badge')).toBeNull();
      await open();
      expect(el.querySelector<HTMLTextAreaElement>('app-path-panel textarea')!.value).toBe(
        '- OrderPlaced',
      );
    });

    it('is exclusive with the walkthrough: opening one closes the other', async () => {
      const { el, open, panel, settle } = await pathView();
      await open();
      [...el.querySelectorAll<HTMLButtonElement>('.menu-button')]
        .find((b) => b.textContent?.trim() === 'Walkthrough')!
        .click();
      await settle();
      expect(panel()).toBeNull();
      expect(el.querySelector('app-walkthrough-panel')).toBeTruthy();
    });
  });

  describe('path timeline', () => {
    async function timeline(options: { embedded?: boolean } = {}) {
      const ctx = await setup(options);
      const { el, store, settle, fixture } = ctx;
      store.appendNode('start-1', 'state');
      store.appendNode('state-1', 'state');
      store.appendNode('state-2', 'end');
      store.updateNode('state-1', { name: 'Reserving' });
      store.updateNode('state-2', { name: 'Charging' });
      store.updateEdge('edge-1', { event: 'OrderPlaced', eventSource: 'Shop' });
      store.updateEdge('edge-2', { event: 'StockReserved', eventSource: 'Warehouse' });
      store.updateEdge('edge-3', { event: 'PaymentCharged', eventSource: 'Payments' });
      await settle();
      const open = async () => {
        const top = [...el.querySelectorAll<HTMLButtonElement>('.menu-button')].find(
          (b) => b.textContent?.trim() === 'Path',
        );
        (top ?? el.querySelector<HTMLButtonElement>('.toolbox button[aria-label="Path"]')!).click();
        await settle();
      };
      const paste = async (text: string) => {
        const area = el.querySelector<HTMLTextAreaElement>('app-path-panel textarea')!;
        area.value = text;
        area.dispatchEvent(new Event('input'));
        await settle();
      };
      const show = async (label: string) => {
        const radio = [...el.querySelectorAll<HTMLLabelElement>('app-path-panel .view')]
          .find((l) => l.textContent?.trim() === label)!
          .querySelector('input')!;
        radio.click();
        await settle();
      };
      const strip = () => el.querySelector<HTMLElement>('app-path-timeline');
      /** Each entry as it is announced: a step by its label, a state by its name and note. */
      const entries = () =>
        [...(strip()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].map(
          (b) =>
            b.getAttribute('aria-label') ??
            [...b.querySelectorAll('.name, .note')].map((t) => t.textContent?.trim()).join(' '),
        );
      const ui = fixture.debugElement.injector.get(EditorStore);
      return { ...ctx, open, paste, show, strip, entries, ui };
    }

    it('shows the states and steps of the path, left to right, with the state the instance is in', async () => {
      const { open, paste, strip, entries } = await timeline();
      await open();
      expect(strip()).toBeNull();
      await paste('- OrderPlaced\n- StockReserved');
      expect(entries()).toEqual([
        'Initial',
        'Step 1: OrderPlaced',
        'Reserving',
        'Step 2: StockReserved',
        'Charging now',
      ]);
      expect(strip()!.querySelector('[aria-current="step"]')?.textContent).toContain('Charging');
      expect(strip()!.querySelector('.sr-only')?.textContent).toContain(
        '1. OrderPlaced: Initial → Reserving.',
      );
    });

    it('follows the choice in the panel: on the diagram, as a timeline, or both', async () => {
      const { el, open, paste, show, strip } = await timeline();
      await open();
      await paste('- OrderPlaced');
      const highlighted = () => el.querySelectorAll('app-node-card[data-highlight="on"]').length;
      const badges = () => el.querySelectorAll('.path-badge').length;
      expect(strip()).toBeTruthy();
      expect(highlighted()).toBe(2);

      await show('On the diagram');
      expect(strip()).toBeNull();
      expect(highlighted()).toBe(2);
      expect(badges()).toBeGreaterThan(0);

      await show('Timeline');
      expect(strip()).toBeTruthy();
      expect(highlighted()).toBe(0);
      expect(badges()).toBe(0);
    });

    it('selects a state or a step on the diagram when it is clicked', async () => {
      const { open, paste, strip, ui } = await timeline();
      await open();
      await paste('- OrderPlaced\n- StockReserved');
      strip()!.querySelector<HTMLButtonElement>('button[data-edge-id="edge-2"]')!.click();
      expect(ui.selection()).toEqual({ nodeIds: [], edgeIds: ['edge-2'] });
      strip()!.querySelector<HTMLButtonElement>('button[data-node-id="state-1"]')!.click();
      expect(ui.selection()).toEqual({ nodeIds: ['state-1'], edgeIds: [] });
    });

    it('is one tab stop; the arrow keys, Home and End move between the entries', async () => {
      const { open, paste, strip, settle } = await timeline();
      await open();
      await paste('- OrderPlaced\n- StockReserved');
      const stops = () => [...strip()!.querySelectorAll<HTMLButtonElement>('button[tabindex="0"]')];
      expect(stops().map((b) => b.dataset['nodeId'])).toEqual(['state-2']);
      const key = async (key: string) => {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        await settle();
      };
      stops()[0].focus();
      await key('ArrowLeft');
      expect((document.activeElement as HTMLElement).dataset['edgeId']).toBe('edge-2');
      await key('Home');
      expect((document.activeElement as HTMLElement).dataset['nodeId']).toBe('start-1');
      expect(stops()).toHaveLength(1);
      await key('End');
      expect((document.activeElement as HTMLElement).dataset['nodeId']).toBe('state-2');
    });

    it('ends with the problem where the path stopped', async () => {
      const { open, paste, strip } = await timeline();
      await open();
      await paste('- OrderPlaced\n- Nonsense');
      expect(strip()!.querySelector('.problem')?.textContent).toContain('Step 2');
    });

    it('is there in VS Code too, and has nothing for an accessibility check to find', async () => {
      const { el, open, paste, strip } = await timeline({ embedded: true });
      await open();
      await paste('- OrderPlaced\n- StockReserved\n- PaymentCharged');
      expect(strip()?.textContent).toContain('finished');
      expect(await axeFindings(el)).toEqual([]);
    });
  });

  describe('walkthrough', () => {
    async function walking() {
      const ctx = await setup();
      const { el, store, settle } = ctx;
      store.appendNode('start-1', 'state');
      store.appendNode('state-1', 'state');
      store.appendNode('state-2', 'end');
      store.updateNode('state-1', {
        name: 'Reserving',
        activities: [{ kind: 'command', name: 'ReserveStock' }],
      });
      store.updateNode('state-2', { name: 'Charging' });
      store.updateEdge('edge-1', { event: 'OrderPlaced', eventSource: 'Shop' });
      store.updateEdge('edge-2', { event: 'StockReserved', eventSource: 'Warehouse' });
      store.updateEdge('edge-3', { event: 'PaymentCharged', eventSource: 'Payments' });
      await settle();
      const button = () =>
        [...el.querySelectorAll<HTMLButtonElement>('.menu-button')].find(
          (b) => b.textContent?.trim() === 'Walkthrough',
        )!;
      const panel = () => el.querySelector('app-walkthrough-panel');
      const options = () => [
        ...el.querySelectorAll<HTMLButtonElement>('app-walkthrough-panel .option'),
      ];
      const now = () => el.querySelector('app-walkthrough-panel .now .state')?.textContent?.trim();
      const action = (label: string) =>
        [...el.querySelectorAll<HTMLButtonElement>('app-walkthrough-panel .actions button')].find(
          (b) => b.textContent?.trim() === label,
        )!;
      const start = async () => {
        button().click();
        await settle();
      };
      return { ...ctx, button, panel, options, now, action, start };
    }

    it('starts in the initial state and offers the events it reacts to', async () => {
      const { panel, options, now, start } = await walking();
      expect(panel()).toBeNull();
      await start();
      expect(panel()).toBeTruthy();
      expect(now()).toBe('Initial');
      expect(
        options().map((o) => [
          o.querySelector('.event')?.textContent,
          o.querySelector('.target')?.textContent,
        ]),
      ).toEqual([['OrderPlaced', 'Reserving']]);
    });

    it('follows the picked event, highlights it and shows what the next state does', async () => {
      const { el, options, now, start, settle } = await walking();
      await start();
      options()[0].click();
      await settle();
      expect(now()).toBe('Reserving');
      expect(el.querySelector('app-walkthrough-panel .doings')?.textContent).toContain(
        'Send ReserveStock',
      );
      const cards = [...el.querySelectorAll('app-node-card')].map((c) =>
        c.getAttribute('data-highlight'),
      );
      expect(cards).toEqual(['off', 'on', 'off', 'off']);
      expect(el.querySelectorAll('f-connection[data-highlight="on"]')).toHaveLength(1);
      expect(
        [...el.querySelectorAll('app-walkthrough-panel .path li')].map((l) =>
          l.textContent?.replace(/\s+/g, ' ').trim(),
        ),
      ).toEqual(['Initial', 'OrderPlaced → Reserving']);
    });

    it('goes back and restarts, and says when the saga ends', async () => {
      const { el, options, now, action, start, settle } = await walking();
      await start();
      options()[0].click();
      await settle();
      options()[0].click();
      await settle();
      expect(now()).toBe('Charging');
      // The final state: nothing more can happen.
      options()[0].click();
      await settle();
      expect(el.querySelector('app-walkthrough-panel .none')?.textContent).toContain(
        'The saga ends here',
      );
      action('Back').click();
      await settle();
      expect(now()).toBe('Charging');
      action('Restart').click();
      await settle();
      expect(now()).toBe('Initial');
      expect(action('Back').disabled).toBe(true);
      expect(action('Restart').disabled).toBe(true);
    });

    it('copies the path as text', async () => {
      const { options, action, start, settle } = await walking();
      const writeText = vi.fn(async () => undefined);
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      try {
        await start();
        options()[0].click();
        await settle();
        action('Copy path').click();
        await settle();
        expect(writeText).toHaveBeenCalledWith(
          'Initial\n1. OrderPlaced → Reserving\n   Send ReserveStock',
        );
        expect(action('Copied')).toBeTruthy();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('is read-only: no inspector, no "+", no editing from the toolbox or the keyboard', async () => {
      const { el, store, select, start, settle } = await walking();
      const before = store.diagram();
      await select(['state-1']);
      expect(el.querySelector('app-inspector')).toBeTruthy();
      await start();
      expect(el.querySelector('app-inspector')).toBeNull();
      expect(el.querySelector('.slot')).toBeNull();
      expect(el.querySelector('[aria-label="Insert a state here"]')).toBeNull();
      const disabled = (label: string) =>
        el.querySelector<HTMLButtonElement>(`.toolbox [aria-label="${label}"]`)!.disabled;
      for (const label of ['Add the Any state', 'Delete selection', 'Undo', 'Redo']) {
        expect(disabled(label), label).toBe(true);
      }
      expect(el.querySelector<HTMLButtonElement>('.toolbox app-layout-menu button')!.disabled).toBe(
        true,
      );
      expect(el.querySelector<HTMLInputElement>('app-diagram-details input.name')!.readOnly).toBe(
        true,
      );

      // The keyboard does not delete or undo either.
      await select(['state-1']);
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }));
      await settle();
      expect(store.diagram()).toBe(before);
    });

    it('ends when closed: the editor can be edited again and nothing stays highlighted', async () => {
      const { el, options, button, panel, start, settle } = await walking();
      await start();
      options()[0].click();
      await settle();
      el.querySelector<HTMLButtonElement>(
        'app-walkthrough-panel [aria-label="Close walkthrough"]',
      )!.click();
      await settle();
      expect(panel()).toBeNull();
      expect(
        [...el.querySelectorAll('app-node-card')].every((c) => !c.hasAttribute('data-highlight')),
      ).toBe(true);
      expect(el.querySelectorAll('.slot').length).toBeGreaterThanOrEqual(0);
      expect(
        el.querySelector<HTMLButtonElement>('.toolbox [aria-label="Add the Any state"]')!.disabled,
      ).toBe(false);
      // Starting again begins in the initial state.
      button().click();
      await settle();
      expect(el.querySelector('app-walkthrough-panel .now .state')?.textContent?.trim()).toBe(
        'Initial',
      );
    });

    it('ends when the path no longer holds, e.g. after the text was edited', async () => {
      const { store, options, panel, start, settle } = await walking();
      await start();
      options()[0].click();
      await settle();
      store.remove({ edgeIds: ['edge-1'] });
      await settle();
      expect(panel()).toBeNull();
    });

    it('swaps with the message catalog: only one panel at a time', async () => {
      const { el, start, panel, settle } = await walking();
      await start();
      [...el.querySelectorAll<HTMLButtonElement>('.menu-button')]
        .find((b) => b.textContent?.trim() === 'Messages')!
        .click();
      await settle();
      expect(panel()).toBeNull();
      expect(el.querySelector('app-catalog-panel')).toBeTruthy();
      // Walking is over, so the editor is editable again.
      expect(
        el.querySelector<HTMLButtonElement>('.toolbox [aria-label="Add the Any state"]')!.disabled,
      ).toBe(false);
    });
  });

  it("switches off only f-flow's node-drift diagnostic (it misfires while the canvas animates)", async () => {
    const { fixture } = await setup();
    const config = fixture.debugElement.query(By.css('f-flow')).injector.get(F_FLOW_CONFIG);
    expect(config.diagnostics).toEqual({ maxNodePositionDrift: 0 });
  });

  it('edits what is known in code about an event on its transition: shared by all with that event', async () => {
    const { el, store, select, fill, expand } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'state');
    store.appendNode('state-1', 'end');
    store.updateEdge('edge-2', { event: 'PaymentCharged' });
    store.updateEdge('edge-3', { event: 'PaymentCharged' });
    await select([], ['edge-1']);
    // No event, nothing to say about it in code.
    expect(el.querySelector('app-inspector [aria-label="Event in code"]')).toBeNull();

    await select([], ['edge-2']);
    expect(el.querySelector('app-inspector [aria-label="Event in code"] input')).toBeNull();
    await expand('Event in code');
    const inputs = () => [
      ...el.querySelectorAll<HTMLInputElement>('app-inspector [aria-label="Event in code"] input'),
    ];
    expect(inputs().map((i) => i.placeholder)).toEqual(['PaymentCharged', 'CorrelationId']);

    await fill('[aria-label="Event in code"] input[placeholder="PaymentCharged"]', 'ChargePaid');
    await fill('[aria-label="Event in code"] input[placeholder="CorrelationId"]', 'x => x.OrderId');
    expect(store.diagram().events).toEqual([
      { name: 'PaymentCharged', messageType: 'ChargePaid', correlation: 'x => x.OrderId' },
    ]);

    // The other transition on that event shows the same, already open: there is something in it.
    await select([], ['edge-3']);
    expect(inputs().map((i) => i.value)).toEqual(['ChargePaid', 'x => x.OrderId']);
    expect(
      el.querySelector('app-inspector [aria-label="Event in code"] .count')?.textContent,
    ).toContain('2');

    // Clearing both removes the entry.
    await fill('[aria-label="Event in code"] input[placeholder="PaymentCharged"]', '');
    await fill('[aria-label="Event in code"] input[placeholder="CorrelationId"]', '');
    expect(store.diagram().events).toBeUndefined();
  });

  describe('the start path of a sample', () => {
    it('opens the example path when the shell asked for it: the panel, the timeline and both views', async () => {
      const sample = (await findSample('order'))!;
      const { el, store, settle } = await setup({ startPath: sample.path! });
      store.load(parseDiagram(sample.yaml));
      await settle();
      expect(el.querySelector<HTMLTextAreaElement>('app-path-panel textarea')!.value).toContain(
        'OrderReceived',
      );
      expect(el.querySelector('app-path-timeline')).toBeTruthy();
      expect(el.querySelector('app-path-panel .result')?.textContent).toContain('Now in Shipping');
      expect(el.querySelector('app-node-card[data-highlight="on"]')).toBeTruthy();
    });

    it('shows no path when none was asked for', async () => {
      const { el } = await setup();
      expect(el.querySelector('app-path-panel')).toBeNull();
    });
  });

  describe('generate C#', () => {
    async function generating() {
      const ctx = await setup();
      ctx.store.load(parseDiagram(orderYaml));
      await ctx.settle();
      const dialog = () => ctx.el.querySelector('app-generate-dialog dialog') as HTMLDialogElement;
      const button = (label: string) =>
        [...dialog().querySelectorAll<HTMLButtonElement>('button')].find(
          (b) => b.textContent?.trim() === label,
        )!;
      const start = async () => {
        [...ctx.el.querySelectorAll<HTMLButtonElement>('.topbar button')]
          .find((b) => b.textContent?.includes('Generate C#'))!
          .click();
        await vi.waitFor(
          () => {
            ctx.fixture.detectChanges();
            expect(dialog().open).toBe(true);
          },
          { timeout: 15_000 },
        );
      };
      return { ...ctx, dialog, button, start };
    }

    it('shows the generated files, one at a time, with the TODOs marked', async () => {
      const { dialog, start, settle } = await generating();
      await start();
      const tabs = () => [...dialog().querySelectorAll('.tab')].map((t) => t.textContent?.trim());
      expect(tabs()).toEqual(['OrderStateMachine.cs', 'OrderState.cs', 'Contracts.cs']);
      expect(dialog().querySelector('.code')?.textContent).toContain(
        'class OrderStateMachine : MassTransitStateMachine<OrderState>',
      );
      expect(dialog().querySelectorAll('.code .todo').length).toBeGreaterThan(0);

      (dialog().querySelectorAll('.tab')[2] as HTMLButtonElement).click();
      await settle();
      expect(dialog().querySelector('.code')?.textContent).toContain('public record ReserveStock');
      expect(dialog().querySelector('.tab.current')?.textContent?.trim()).toBe('Contracts.cs');
    });

    it('saves all files together, named after the diagram', async () => {
      const { dialog, button, start, settle, storage } = await generating();
      await start();
      button('Save all…').click();
      await settle();
      const [files, folder] = storage.saveFiles.mock.calls[0] as unknown as [TextFile[], string];
      expect(files.map((f) => f.name)).toEqual([
        'OrderStateMachine.cs',
        'OrderState.cs',
        'Contracts.cs',
      ]);
      expect(folder).toBe('untitled.saga.yaml'.replace(/\.saga\.yaml$/, ''));
      expect(dialog().querySelector('.status')?.textContent).toBe('Saved 3 files.');
    });

    it('copies the file that is shown', async () => {
      const { dialog, button, start, settle } = await generating();
      const writeText = vi.fn(async () => undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      await start();
      button('Copy file').click();
      await settle();
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('OrderStateMachine'));
      expect(dialog().querySelector('.status')?.textContent).toBe('OrderStateMachine.cs copied.');
    });

    it('lists what could not be generated', async () => {
      const { store, dialog, start } = await generating();
      store.load(
        parseDiagram(`version: 3
name: Without an event
direction: top-bottom
nodes:
  - id: start-1
    type: start
    name: Initial
  - id: state-1
    type: state
    name: Working
edges:
  - id: edge-1
    source: start-1
    target: state-1
`),
      );
      await start();
      expect(dialog().querySelectorAll('.warnings li').length).toBeGreaterThan(0);
    });
  });

  it('adds the one Any state from the toolbox and opens it', async () => {
    const { el, store, settle } = await setup();
    const add = () => el.querySelector<HTMLButtonElement>('[aria-label="Add the Any state"]')!;
    add().click();
    await settle();
    expect(store.nodes().map((n) => n.type)).toEqual(['start', 'any']);
    expect(el.querySelector('app-inspector')?.getAttribute('aria-label')).toBe(
      'Any state settings',
    );
    expect(el.querySelector('app-node-card[data-type="any"]')).toBeTruthy();

    add().click();
    await settle();
    expect(store.nodes()).toHaveLength(2);
  });

  it('marks events nobody in the saga publishes as external, with their source', async () => {
    const { el, store, select, fill, settle } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'state');
    // OrderReceived arrives from outside, in a state other than the initial one.
    store.updateEdge('edge-2', { event: 'OrderReceived' });
    await select([], ['edge-2']);
    expect(el.querySelector('app-inspector .origin')?.textContent).toContain('External');
    await fill('input[placeholder="e.g. Shop API, Payment service"]', 'Shop API');
    expect(store.edges()[1].eventSource).toBe('Shop API');
    const label = () => el.querySelectorAll('app-transition-label')[1];
    expect(label().querySelector('.event')?.classList).toContain('external');
    expect(label().querySelector('.source')?.textContent?.trim()).toBe('from Shop API');

    // Once the saga publishes it itself, the event is internal.
    store.updateNode('state-1', { activities: [{ kind: 'event', name: 'OrderReceived' }] });
    await settle();
    expect(el.querySelector('app-inspector .origin')?.textContent).toContain(
      'Published by this saga when entering State',
    );
    expect(label().querySelector('.event')?.classList).not.toContain('external');
  });

  it('selects a transition by clicking its label', async () => {
    const { el, store, settle } = await setup();
    store.appendNode('start-1', 'state');
    store.updateEdge('edge-1', { event: 'OrderSubmitted' });
    await settle();
    el.querySelector<HTMLButtonElement>('app-transition-label .card')!.click();
    await settle();
    expect(el.querySelector('app-inspector')?.getAttribute('aria-label')).toBe(
      'Transition settings',
    );
  });

  it('deletes the selection from the inspector', async () => {
    const { el, store, select, settle } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'end');
    await select(['state-1']);
    inspectorButton(el, 'Delete state').click();
    await settle();
    expect(store.nodes().map((n) => n.id)).toEqual(['start-1', 'end-1']);
    expect(store.edges().map((e) => [e.source, e.target])).toEqual([['start-1', 'end-1']]);
    expect(el.querySelector('app-inspector')).toBeNull();
  });

  it('connects by dragging onto a state, or appends a state when dropped on the canvas', async () => {
    const { store, draggable } = await setup();
    store.appendNode('start-1', 'state');
    store.appendNode('state-1', 'end');
    draggable().fCreateConnection.emit(
      new FCreateConnectionEvent('state-1:out', undefined, { x: 10, y: 10 }),
    );
    expect(store.edges().at(-1)).toMatchObject({ source: 'state-1', target: 'state-2' });
    draggable().fCreateConnection.emit(
      new FCreateConnectionEvent('state-2:out', 'end-1:in', { x: 10, y: 10 }),
    );
    expect(store.edges().at(-1)).toMatchObject({ source: 'state-2', target: 'end-1' });
  });

  describe('the layout menu (#113)', () => {
    const trigger = (el: HTMLElement) =>
      el.querySelector<HTMLButtonElement>('.toolbox app-layout-menu button')!;
    const item = (name: string) =>
      [
        ...document.querySelectorAll<HTMLButtonElement>(
          '.cdk-overlay-container [role=menuitemradio]',
        ),
      ].find((b) => b.textContent?.trim() === name)!;
    const choose = async (el: HTMLElement, settle: () => Promise<void>, name: string) => {
      trigger(el).click();
      await settle();
      item(name).click();
      await settle();
    };

    it('says the direction and spacing on its button, and offers four directions and three spacings', async () => {
      const { el, settle } = await setup();
      expect(trigger(el).getAttribute('aria-label')).toBe('Layout: top to bottom, normal spacing');
      trigger(el).click();
      await settle();
      const items = [...document.querySelectorAll('.cdk-overlay-container [role=menuitemradio]')];
      expect(items.map((i) => i.textContent?.trim())).toEqual([
        'Top to bottom',
        'Bottom to top',
        'Left to right',
        'Right to left',
        'Compact',
        'Normal',
        'Spacious',
      ]);
      expect(
        items
          .filter((i) => i.getAttribute('aria-checked') === 'true')
          .map((i) => i.textContent?.trim()),
      ).toEqual(['Top to bottom', 'Normal']);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    it.each([
      ['Bottom to top', 'bottom-top'],
      ['Left to right', 'left-right'],
      ['Right to left', 'right-left'],
    ] as const)(
      'lays the diagram out %s, and puts the connectors on the matching sides',
      async (name, direction) => {
        const { el, store, settle } = await setup();
        store.appendNode('start-1', 'state');
        await settle();
        await choose(el, settle, name);
        expect(store.direction()).toBe(direction);
        expect(el.querySelector('.workspace')?.getAttribute('data-direction')).toBe(direction);
        expect(trigger(el).getAttribute('aria-label')).toBe(
          `Layout: ${name.toLowerCase()}, normal spacing`,
        );
        // In on the upstream side, out on the downstream side.
        const expected = {
          'bottom-top': [EFConnectableSide.BOTTOM, EFConnectableSide.TOP],
          'left-right': [EFConnectableSide.LEFT, EFConnectableSide.RIGHT],
          'right-left': [EFConnectableSide.RIGHT, EFConnectableSide.LEFT],
        }[direction];
        expect([SIDES[direction].in, SIDES[direction].out]).toEqual(expected);
        expect([SIDES['top-bottom'].in, SIDES['top-bottom'].out]).toEqual([
          EFConnectableSide.TOP,
          EFConnectableSide.BOTTOM,
        ]);
      },
    );

    it('sets the spacing, saved in the diagram, and undoes it like an edit', async () => {
      const { el, store, settle } = await setup();
      await choose(el, settle, 'Spacious');
      expect(store.spacing()).toBe('spacious');
      expect(store.diagram().spacing).toBe('spacious');
      expect(trigger(el).getAttribute('aria-label')).toBe(
        'Layout: top to bottom, spacious spacing',
      );
      await choose(el, settle, 'Normal');
      expect(store.diagram().spacing).toBeUndefined();
      store.undo();
      expect(store.spacing()).toBe('spacious');
      store.undo();
      expect(store.spacing()).toBe('normal');
    });

    it('has nothing for an accessibility check to find, open or closed', async () => {
      const { el, settle } = await setup();
      expect(await axeFindings(el)).toEqual([]);
      trigger(el).click();
      await settle();
      expect(
        await axeFindings(document.querySelector<HTMLElement>('.cdk-overlay-container')!),
      ).toEqual([]);
    });
  });

  it('fits the diagram when a layout option changes, but not when it is edited', async () => {
    const { fixture, store, settle } = await setup();
    const canvas = fixture.debugElement.query(By.directive(FCanvasComponent))
      .componentInstance as FCanvasComponent;
    const fit = vi.spyOn(canvas, 'fitToScreen');
    // The one-time fit of the first render (not animated) can land after setup() under load; only
    // the animated fits of a layout change are counted.
    const fits = () => fit.mock.calls.filter(([, animated]) => animated !== false).length;
    /** Lets the layout finish and the deferred fit run. */
    const flush = async () => {
      await settle();
      await new Promise((resolve) => setTimeout(resolve));
    };

    store.setDirection('left-right');
    await flush();
    expect(fits()).toBe(1);

    store.undo();
    await flush();
    expect(fits()).toBe(2);

    store.appendNode(store.nodes()[0].id, 'state');
    await flush();
    expect(fits()).toBe(2);
  });

  describe('a remount (a tab switch) of the same document', () => {
    const canvasOf = (fixture: { debugElement: DebugElement }) =>
      fixture.debugElement.query(By.directive(FCanvasComponent))
        .componentInstance as FCanvasComponent;

    it('comes back with the selection, the panel, the zoom and the position, and does not fit', async () => {
      const { fixture, el, store, settle, select } = await setup();
      const view = TestBed.inject(DocumentView);
      const ui = TestBed.inject(EditorStore);
      // Only a first show fits: nothing was shown before, so nothing is remembered yet.
      expect(view.viewport()).toBeNull();
      store.appendNode('start-1', 'state');
      await settle();
      await select(['state-1']);
      [...el.querySelectorAll<HTMLButtonElement>('.menu-button')]
        .find((b) => b.textContent?.trim() === 'Messages')!
        .click();
      await settle();
      const canvas = canvasOf(fixture);
      canvas.transform.scale = 0.6;
      canvas.transform.position = { x: 40, y: -20 };

      fixture.destroy();
      expect(view.viewport()).toEqual({ scale: 0.6, position: { x: 40, y: -20 } });

      const fit = vi.spyOn(FCanvasComponent.prototype, 'fitToScreen');
      const again = TestBed.createComponent(Editor);
      again.nativeElement.prepend(el.querySelector('app-toolbar') ?? '');
      for (let i = 0; i < 3; i++) {
        await again.whenStable();
        again.detectChanges();
      }
      await new Promise((resolve) => setTimeout(resolve));

      expect(ui.nodeIds()).toEqual(['state-1']);
      expect(view.leftPanel()).toBe('messages');
      expect(again.nativeElement.querySelector('app-catalog-panel')).not.toBeNull();
      expect(canvasOf(again).transform.scale).toBe(0.6);
      expect(canvasOf(again).transform.position).toEqual({ x: 40, y: -20 });
      expect(ui.fitPending()).toBe(false);
      expect(fit).not.toHaveBeenCalled();
      fit.mockRestore();
    });

    it('keeps a walkthrough that was running', async () => {
      const { fixture, el, settle } = await setup();
      [...el.querySelectorAll<HTMLButtonElement>('.menu-button')]
        .find((b) => b.textContent?.trim() === 'Walkthrough')!
        .click();
      await settle();
      const walk = TestBed.inject(WalkthroughStore);
      expect(walk.active()).toBe(true);
      fixture.destroy();

      const again = TestBed.createComponent(Editor);
      again.detectChanges();
      await again.whenStable();
      again.detectChanges();
      expect(walk.active()).toBe(true);
      expect(again.nativeElement.querySelector('app-walkthrough-panel')).not.toBeNull();
    });
  });

  it('offers to add the initial state when the diagram is empty', async () => {
    const { el, store, settle } = await setup();
    store.load({ direction: 'top-bottom', nodes: [], edges: [] });
    await settle();
    [...el.querySelectorAll<HTMLButtonElement>('.empty-state button')][0].click();
    await settle();
    expect(store.nodes().map((n) => n.type)).toEqual(['start']);
    expect(el.querySelector('.empty-state')).toBeNull();
  });

  it('shows file errors and lets them be dismissed', async () => {
    const { el, settle } = await setup();
    TestBed.inject(DiagramDocument).setError('Unsupported format version 7');
    await settle();
    expect(el.querySelector('[role=alert]')?.textContent).toContain('Unsupported format');
    el.querySelector<HTMLButtonElement>('[aria-label="Dismiss error"]')!.click();
    await settle();
    expect(el.querySelector('[role=alert]')).toBeNull();
  });

  describe('source view', () => {
    const sourceButton = (el: HTMLElement) =>
      el.querySelector<HTMLButtonElement>('.topbar .source-toggle')!;

    it('opens next to the canvas with the diagram as YAML, and closes again', async () => {
      const { el, store, editors, settle } = await setup();
      expect(el.querySelector('app-source-panel')).toBeNull();
      expect(sourceButton(el).getAttribute('aria-pressed')).toBe('false');

      sourceButton(el).click();
      await settle();
      expect(el.querySelector('app-source-panel')).not.toBeNull();
      expect(el.querySelector('.workspace')).not.toBeNull(); // the canvas stays
      expect(sourceButton(el).getAttribute('aria-pressed')).toBe('true');
      expect(editors).toHaveLength(1);
      expect(editors[0].text).toBe(serializeDiagram(store.diagram()));

      el.querySelector<HTMLButtonElement>('[aria-label="Close source"]')!.click();
      await settle();
      expect(el.querySelector('app-source-panel')).toBeNull();
      expect(editors[0].destroy).toHaveBeenCalled();
    });

    it('has a labelled button in the top bar that opens the panel again after it was closed', async () => {
      const { el, editors, settle } = await setup();
      const button = sourceButton(el);
      expect(button.textContent?.trim()).toBe('Source');
      expect(button.classList).not.toContain('active');

      button.click();
      await settle();
      expect(button.classList).toContain('active');
      el.querySelector<HTMLButtonElement>('[aria-label="Close source"]')!.click();
      await settle();
      expect(button.classList).not.toContain('active');

      // The button stays where it was, and works again.
      expect(sourceButton(el)).toBe(button);
      button.click();
      await settle();
      expect(el.querySelector('app-source-panel')).not.toBeNull();
      expect(editors).toHaveLength(2);

      // It toggles: pressing it with the panel open closes the panel.
      button.click();
      await settle();
      expect(el.querySelector('app-source-panel')).toBeNull();
    });

    it('is not a second, hidden button in the toolbox', async () => {
      const { el } = await setup();
      expect(el.querySelectorAll('.source-toggle')).toHaveLength(1);
      expect(el.querySelector('.toolbox .source-toggle')).toBeNull();
    });

    it('applies text typed in the panel to the diagram, as one undo step', async () => {
      const { el, store, editors, settle } = await setup();
      sourceButton(el).click();
      await settle();
      const [editor] = editors;
      const typed = editor.text.replace('name: Initial', 'name: Begin');
      editor.options.onChange(typed);
      editor.options.onBlur(); // leaving the editor applies the text without waiting
      await settle();
      expect(store.nodes()[0].name).toBe('Begin');
      expect(el.querySelector('app-node-card')?.textContent).toContain('Begin');
      expect(el.querySelector('app-source-panel [role=status]')?.textContent).toContain('Valid');
      store.undo();
      await settle();
      expect(store.nodes()[0].name).toBe('Initial');
      expect(editor.text).toContain('name: Initial');
    });

    it('shows what is wrong with invalid text and keeps the diagram', async () => {
      const { el, store, editors, settle } = await setup();
      sourceButton(el).click();
      await settle();
      const before = store.diagram();
      editors[0].options.onChange('version: 3\nnodes: {}\n');
      editors[0].options.onBlur();
      await settle();
      expect(store.diagram()).toBe(before);
      const status = el.querySelector('app-source-panel [role=status]')!;
      expect(status.textContent).toContain('nodes must be a list');
      expect(status.textContent).toContain('keeps its last valid state');
    });

    it('names the line of a problem, marks it in the editor, and jumps there', async () => {
      const { el, editors, settle } = await setup();
      sourceButton(el).click();
      await settle();
      const [editor] = editors;
      editor.options.onChange('version: 3\nnodes:\n  - { id: a, type: task, name: A }\n');
      editor.options.onBlur();
      await settle();
      const status = el.querySelector('app-source-panel [role=status]')!;
      expect(status.textContent).toContain('Line 3:20');
      expect(editor.showError).toHaveBeenLastCalledWith({
        message: expect.stringContaining('nodes[0].type must be one of'),
        line: 3,
        column: 20,
      });

      status.querySelector<HTMLButtonElement>('.where')!.click();
      expect(editor.reveal).toHaveBeenCalledWith(3, 20);

      // Fixing the text removes the mark.
      editor.options.onChange(editor.text.replace('task', 'state'));
      editor.options.onBlur();
      await settle();
      expect(editor.showError).toHaveBeenLastCalledWith(null);
      expect(status.textContent).toContain('Valid');
    });

    it('has no line to show for a problem that cannot be placed', async () => {
      const { el, editors, settle } = await setup();
      sourceButton(el).click();
      await settle();
      editors[0].options.onChange('- 1\n');
      editors[0].options.onBlur();
      await settle();
      const status = el.querySelector('app-source-panel [role=status]')!;
      expect(status.textContent).toContain('file must be a mapping');
      expect(status.querySelector('.where')).toBeNull();
      expect(editors[0].showError).toHaveBeenLastCalledWith(null);
    });

    it('follows edits made on the canvas', async () => {
      const { el, store, editors, settle } = await setup();
      sourceButton(el).click();
      await settle();
      store.appendNode('start-1', 'state');
      await settle();
      expect(editors[0].text).toBe(serializeDiagram(store.diagram()));
      expect(editors[0].text).toContain('id: state-1');
    });

    it('is remembered between visits, with its width', async () => {
      const first = await setup();
      first.el.querySelector<HTMLButtonElement>('.topbar .source-toggle')!.click();
      await first.settle();
      const divider = first.el.querySelector<HTMLElement>('[role=separator]')!;
      divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      await first.settle();
      expect(localStorage.getItem('ariadne.source-open')).toBe('1');
      expect(localStorage.getItem('ariadne.source-width')).toBe('464'); // 440 + one step of 24
      first.fixture.destroy();
      TestBed.resetTestingModule();

      const second = await setup();
      expect(second.el.querySelector('app-source-panel')).not.toBeNull();
      expect(second.el.querySelector<HTMLElement>('app-source-panel')!.style.width).toBe('464px');
    });

    it('can be resized with the keyboard, within limits', async () => {
      const { el, settle } = await setup();
      sourceButton(el).click();
      await settle();
      const divider = el.querySelector<HTMLElement>('[role=separator]')!;
      const panel = el.querySelector<HTMLElement>('app-source-panel')!;
      const press = async (key: string, shiftKey = false) => {
        divider.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true }));
        await settle();
      };
      await press('End');
      expect(panel.style.width).toBe('280px');
      await press('ArrowRight');
      expect(panel.style.width).toBe('280px'); // not narrower than the minimum
      await press('ArrowLeft', true);
      expect(panel.style.width).toBe('360px');
    });

    it('does not undo the diagram when Ctrl+Z is pressed while typing in a text field', async () => {
      const { el, store, settle } = await setup();
      store.appendNode('start-1', 'state');
      await settle();
      const field = document.createElement('input');
      el.append(field);
      field.focus();
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }),
      );
      expect(store.nodes()).toHaveLength(2);
    });
  });

  describe('accessibility', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('has no serious axe findings, also with a selection and the source panel open', async () => {
      const { el, store, settle, select } = await setup();
      store.appendNode('start-1', 'state');
      await settle();
      expect(await axeFindings(el)).toEqual([]);

      await select(['start-1']);
      el.querySelector<HTMLButtonElement>('.source-toggle')!.click();
      await settle();
      expect(await axeFindings(el)).toEqual([]);

      await select([], [store.edges()[0].id]);
      expect(await axeFindings(el)).toEqual([]);
    });

    it('labels the theme toggle with the theme it switches to', async () => {
      const { el, fixture } = await setup();
      const toggle = el.querySelector<HTMLButtonElement>('.theme-toggle')!;
      const before = toggle.textContent!.trim();
      toggle.click();
      fixture.detectChanges();
      expect(toggle.textContent!.trim()).not.toBe(before);
    });

    it('names states and transitions for screen readers', async () => {
      const { el, store, settle } = await setup();
      const id = store.appendNode('start-1', 'state')!;
      store.updateNode(id, { name: 'Reserve stock' });
      await settle();
      const label = (selector: string) => el.querySelector(selector)?.getAttribute('aria-label');
      expect(label('app-node-card')).toMatch(/^Initial: /);
      expect(el.querySelector(`app-node-card[aria-label$="Reserve stock"]`)).not.toBeNull();
      expect(label('f-connection')).toMatch(/^Transition from .+ to Reserve stock$/);
    });

    it('does not animate fitting or centring when the user prefers reduced motion', async () => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('reduce'),
        addEventListener: () => {},
      }));
      const { fixture, store, settle } = await setup();
      const canvas = fixture.debugElement.query(By.directive(FCanvasComponent))
        .componentInstance as FCanvasComponent;
      const fit = vi.spyOn(canvas, 'fitToScreen');
      store.setDirection('left-right');
      await settle();
      await new Promise((resolve) => setTimeout(resolve));
      expect(fit).toHaveBeenCalled();
      expect(fit.mock.calls[0][1]).toBe(false);
    });
  });
});
