import { TestBed } from '@angular/core/testing';
import { emptyDiagram, serializeDiagram } from '@ariadne/core';
import { App } from './app';
import { DocumentRegistry } from './document-registry';
import { AppErrors } from './error-handler';
import { EditorHost } from './host/editor-host';
import { CSHARP_IMPORTER } from './import/csharp-parser';
import { realImporter } from './import/real-importer.testing';
import { BrowserFileStorage } from './storage/browser-file-storage';
import { DiagramDocument } from './storage/diagram-document';
import { FileRef, FileStorage, OpenedFile, TextFile } from './storage/file-storage';
import order from '../../../../samples/sagas/order/OrderStateMachine.cs';
import './editor/native-dialog.testing';

// jsdom has no ResizeObserver; f-flow uses it to track node sizes.
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};

const YAML = serializeDiagram(emptyDiagram());

describe('The file actions of the shell', () => {
  const original = location.href;
  afterEach(() => {
    history.replaceState(null, '', original);
    vi.restoreAllMocks();
    delete (window as unknown as Record<string, unknown>)['showOpenFilePicker'];
    delete (window as unknown as Record<string, unknown>)['showSaveFilePicker'];
  });

  const storage = {
    open: vi.fn(async (): Promise<OpenedFile | null> => null),
    save: vi.fn(async (): Promise<FileRef | null> => null),
    saveAs: vi.fn(async (): Promise<FileRef | null> => null),
    openFiles: vi.fn(async (): Promise<TextFile[] | null> => null),
    saveFiles: vi.fn(async () => true),
  };

  async function render(options: { embedded?: boolean; browser?: boolean; start?: string } = {}) {
    localStorage.clear();
    for (const fn of Object.values(storage)) fn.mockClear();
    if (options.start) history.replaceState(null, '', `/app/${options.start}`);
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        options.browser
          ? { provide: FileStorage, useClass: BrowserFileStorage }
          : { provide: FileStorage, useValue: storage },
        { provide: CSHARP_IMPORTER, useValue: realImporter },
        ...(options.embedded
          ? [
              {
                provide: EditorHost,
                useValue: { embedded: true, post: () => {}, listen: () => () => {} },
              },
            ]
          : []),
      ],
    }).compileComponents();
    const registry = TestBed.inject(DocumentRegistry);
    registry.open();
    const fixture = TestBed.createComponent(App);
    const el = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        await fixture.whenStable();
        fixture.detectChanges();
      }
    };
    await settle();
    const action = (label: string) =>
      [...el.querySelectorAll<HTMLButtonElement>('.file-actions button')].find((b) =>
        b.textContent?.includes(label),
      )!;
    const tabs = () => [...el.querySelectorAll<HTMLElement>('[role=tab]')];
    const active = () => registry.active()!.injector.get(DiagramDocument);
    return { el, registry, settle, action, tabs, active, fixture };
  }

  describe('New', () => {
    it('asks for a name and opens a second tab; the first keeps its changes', async () => {
      const { el, registry, settle, action, tabs, active } = await render();
      const first = active();
      first.openSample(emptyDiagram(), 'first.saga.yaml');
      await settle();
      action('New').click();
      await settle();
      const dialog = el.querySelector('app-new-diagram-dialog')!;
      expect(dialog.querySelector('dialog[open]')).toBeTruthy();
      const name = dialog.querySelector<HTMLInputElement>('input')!;
      name.value = 'Order Saga';
      name.dispatchEvent(new Event('input'));
      await settle();
      dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
      await settle();
      expect(tabs()).toHaveLength(2);
      expect(registry.documents()).toHaveLength(2);
      expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
      expect(active()).not.toBe(first);
      expect(active().name()).toBe('untitled.saga.yaml');
      expect(first.name()).toBe('first.saga.yaml');
      expect(first.dirty()).toBe(true);
    });

    it('opens nothing when the popup is cancelled', async () => {
      const { el, settle, action, tabs } = await render();
      action('New').click();
      await settle();
      el.querySelector<HTMLDialogElement>('app-new-diagram-dialog dialog')!.close();
      await settle();
      expect(tabs()).toHaveLength(1);
    });
  });

  describe('Samples', () => {
    it('opens the sample in a new tab, unsaved, under the name of its file', async () => {
      const { el, settle, action, tabs, active } = await render();
      action('Samples').click();
      await settle();
      el.querySelector<HTMLButtonElement>('app-samples-dialog [data-sample-id=booking]')!.click();
      await settle();
      expect(tabs()).toHaveLength(2);
      expect(active().name()).toBe('BookingStateMachine.saga.yaml');
      expect(active().dirty()).toBe(true);
    });
  });

  describe('Open', () => {
    const file = (name: string, ref: Partial<FileRef> = {}): OpenedFile => ({
      ref: { name, ...ref },
      content: YAML,
    });

    it('opens the file in a new tab', async () => {
      const { settle, action, tabs, active } = await render();
      storage.open.mockResolvedValueOnce(file('order.saga.yaml'));
      action('Open').click();
      await settle();
      expect(tabs()).toHaveLength(2);
      expect(active().name()).toBe('order.saga.yaml');
      expect(active().dirty()).toBe(false);
    });

    it('does nothing when the picker is cancelled', async () => {
      const { settle, action, tabs } = await render();
      action('Open').click();
      await settle();
      expect(tabs()).toHaveLength(1);
    });

    it('activates the tab that has the file, comparing names when there are no handles', async () => {
      const { registry, settle, action, tabs, active } = await render();
      storage.open.mockResolvedValueOnce(file('order.saga.yaml'));
      action('Open').click();
      await settle();
      const orderId = registry.activeId();
      action('New').click();
      await settle();
      expect(tabs()).toHaveLength(2);
      registry.activate(registry.documents()[0].id);
      storage.open.mockResolvedValueOnce(file('order.saga.yaml'));
      action('Open').click();
      await settle();
      expect(tabs()).toHaveLength(2);
      expect(registry.activeId()).toBe(orderId);
      expect(active().name()).toBe('order.saga.yaml');
    });

    it('compares the handles when both files have one: the same entry under another name is the same file', async () => {
      const handle = (name: string, key: string) => ({
        name,
        key,
        getFile: async () => new File([YAML], name),
        isSameEntry: async (other: { key: string }) => other.key === key,
      });
      const picks = [
        handle('order.saga.yaml', 'a'),
        handle('order.saga.yaml', 'b'),
        handle('renamed.saga.yaml', 'a'),
      ];
      Object.assign(window, {
        showOpenFilePicker: vi.fn(async () => [picks.shift()]),
        showSaveFilePicker: vi.fn(),
      });
      const { registry, settle, action, tabs } = await render({ browser: true });
      action('Open').click();
      await vi.waitFor(() => expect(tabs()).toHaveLength(2));
      const a = registry.activeId();
      // Same name, another file: a tab of its own.
      action('Open').click();
      await vi.waitFor(() => expect(tabs()).toHaveLength(3));
      expect(registry.activeId()).not.toBe(a);
      // The first file again, now under another name: its tab is shown.
      action('Open').click();
      await vi.waitFor(() => expect(registry.activeId()).toBe(a));
      await settle();
      expect(tabs()).toHaveLength(3);
    });

    it('opens no tab for a file that is not a diagram, and says why on the document it came from', async () => {
      const { settle, action, tabs, active, registry } = await render();
      const before = registry.activeId();
      storage.open.mockResolvedValueOnce({
        ref: { name: 'bad.saga.yaml' },
        content: 'version: 99',
      });
      action('Open').click();
      await settle();
      expect(tabs()).toHaveLength(1);
      expect(registry.activeId()).toBe(before);
      expect(active().error()).toBeTruthy();
    });

    it('opens with Ctrl+O', async () => {
      const { settle, tabs } = await render();
      storage.open.mockResolvedValueOnce(file('order.saga.yaml'));
      const event = new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, cancelable: true });
      window.dispatchEvent(event);
      await settle();
      expect(event.defaultPrevented).toBe(true);
      expect(tabs()).toHaveLength(2);
    });
  });

  describe('Save and Save as', () => {
    it('write the active document; Save is the primary action while it has unsaved changes', async () => {
      const { registry, settle, action, active } = await render();
      expect(action('Save').classList).not.toContain('primary');
      active().openSample(emptyDiagram(), 'a.saga.yaml');
      await settle();
      expect(action('Save').classList).toContain('primary');
      action('Save').click();
      await settle();
      expect(storage.save).toHaveBeenCalledWith(expect.any(String), { name: 'a.saga.yaml' });
      action('Save as').click();
      await settle();
      expect(storage.saveAs).toHaveBeenCalledTimes(1);
      registry.open();
      await settle();
      action('Save').click();
      await settle();
      expect(storage.saveAs).toHaveBeenLastCalledWith(expect.any(String), 'untitled.saga.yaml');
    });

    it('answer Ctrl+S and Ctrl+Shift+S, after the field the user is in applied its edit', async () => {
      const { el, settle } = await render();
      const field = document.createElement('input');
      const blur = vi.fn();
      field.addEventListener('blur', blur);
      el.append(field);
      field.focus();
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }),
      );
      await settle();
      expect(blur).toHaveBeenCalled();
      expect(storage.saveAs).toHaveBeenCalledTimes(1);
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'S', ctrlKey: true, shiftKey: true }),
      );
      expect(storage.saveAs).toHaveBeenCalledTimes(2);
    });
  });

  describe('Import C#', () => {
    const files: TextFile[] = [{ name: 'OrderStateMachine.cs', content: order }];

    async function importing() {
      const ctx = await render();
      storage.openFiles.mockResolvedValue(files);
      const dialog = () => ctx.el.querySelector('app-import-dialog dialog') as HTMLDialogElement;
      ctx.action('Import C#').click();
      await vi.waitFor(
        () => {
          ctx.fixture.detectChanges();
          expect(dialog().open).toBe(true);
        },
        { timeout: 15_000 },
      );
      const button = (label: string) =>
        [...dialog().querySelectorAll<HTMLButtonElement>('button')].find(
          (b) => b.textContent?.trim() === label,
        )!;
      return { ...ctx, dialog, button };
    }

    it('asks for C# files; cancelled, nothing opens', async () => {
      const { action, settle, tabs } = await render();
      action('Import C#').click();
      await settle();
      expect(storage.openFiles).toHaveBeenCalledWith({
        extensions: ['.cs'],
        description: 'C# source files',
      });
      expect(tabs()).toHaveLength(1);
    });

    it('opens the saga that was found in a new, unsaved tab', async () => {
      const { button, settle, tabs, active } = await importing();
      button('Open as new diagram').click();
      await settle();
      expect(tabs()).toHaveLength(2);
      expect(active().dirty()).toBe(true);
      expect(active().name()).toBe('untitled.saga.yaml');
      expect(TestBed.inject(DocumentRegistry).active()).toBe(
        TestBed.inject(DocumentRegistry).documents()[1],
      );
    });

    it('opens nothing when the dialog is closed', async () => {
      const { button, settle, tabs } = await importing();
      button('Cancel').click();
      await settle();
      expect(tabs()).toHaveLength(1);
    });
  });

  describe('from the address (?sample=)', () => {
    it('opens the sample in a tab, unsaved, and takes the parameter out of the address', async () => {
      const { settle, tabs, active } = await render({ start: '?sample=order&x=1' });
      await vi.waitFor(() => expect(tabs()).toHaveLength(2));
      await settle();
      expect(active().name()).toBe('order.saga.yaml');
      expect(active().dirty()).toBe(true);
      expect(location.search).toBe('?x=1');
    });

    it('says so for an id that is no sample', async () => {
      const { tabs } = await render({ start: '?sample=nope' });
      await vi.waitFor(() =>
        expect(TestBed.inject(AppErrors).current()?.message).toBe('There is no sample nope.'),
      );
      expect(tabs()).toHaveLength(1);
    });

    it('shows the example path of the sample with path=example', async () => {
      const { el, settle, tabs } = await render({ start: '?sample=order&path=example' });
      await vi.waitFor(() => expect(tabs()).toHaveLength(2));
      await vi.waitFor(() => expect(el.querySelector('app-path-timeline')).toBeTruthy());
      await settle();
      expect(el.querySelector<HTMLTextAreaElement>('app-path-panel textarea')!.value).toContain(
        'OrderReceived',
      );
    });

    it('says so for a path it cannot show, and still opens the sample', async () => {
      const { tabs } = await render({ start: '?sample=order&path=yesterday' });
      await vi.waitFor(() => expect(tabs()).toHaveLength(2));
      expect(TestBed.inject(AppErrors).current()?.message).toBe(
        'There is no path “yesterday”: use path=example.',
      );
    });
  });

  describe('Document shortcuts (Alt)', () => {
    const press = (code: string, init: KeyboardEventInit = {}, target: EventTarget = window) => {
      const event = new KeyboardEvent('keydown', {
        code,
        altKey: true,
        bubbles: true,
        cancelable: true,
        ...init,
      });
      target.dispatchEvent(event);
      return event;
    };

    async function threeTabs() {
      const ctx = await render();
      ctx.registry.open();
      ctx.registry.open();
      await ctx.settle();
      return { ...ctx, ids: ctx.registry.documents().map((d) => d.id) };
    }

    it('switch to tab n with Alt+1..9, by code (Option+key types a character on macOS)', async () => {
      const { registry, settle, ids } = await threeTabs();
      expect(press('Digit1', { key: '¡' }).defaultPrevented).toBe(true);
      expect(registry.activeId()).toBe(ids[0]);
      press('Digit2');
      expect(registry.activeId()).toBe(ids[1]);
      press('Digit9');
      expect(registry.activeId()).toBe(ids[2]);
      press('Digit8');
      expect(registry.activeId()).toBe(ids[2]);
      await settle();
    });

    it('step to the previous and next tab with Alt+PageUp and Alt+PageDown, around the ends', async () => {
      const { registry, ids } = await threeTabs();
      press('PageDown');
      expect(registry.activeId()).toBe(ids[0]);
      press('PageUp');
      expect(registry.activeId()).toBe(ids[2]);
      press('PageUp');
      expect(registry.activeId()).toBe(ids[1]);
    });

    it('close the active tab with Alt+W; a tab with unsaved changes asks first', async () => {
      const { el, registry, settle, ids, active } = await threeTabs();
      press('KeyW');
      await settle();
      expect(registry.documents().map((d) => d.id)).toEqual([ids[0], ids[1]]);
      active().openSample(emptyDiagram(), 'a.saga.yaml');
      await settle();
      press('KeyW');
      await settle();
      const dialog = el.querySelector<HTMLDialogElement>('app-unsaved-dialog dialog')!;
      expect(dialog.open).toBe(true);
      expect(registry.documents()).toHaveLength(2);
      [...dialog.querySelectorAll<HTMLButtonElement>('button')]
        .find((b) => b.textContent?.trim() === 'Discard')!
        .click();
      await settle();
      expect(registry.documents()).toHaveLength(1);
    });

    it('open the New dialog with Alt+N', async () => {
      const { el, settle } = await render();
      expect(press('KeyN').defaultPrevented).toBe(true);
      await settle();
      expect(el.querySelector('app-new-diagram-dialog dialog[open]')).toBeTruthy();
    });

    it('do nothing in a text field, with another modifier, or while a dialog is open', async () => {
      const { el, registry, settle, ids } = await threeTabs();
      const field = document.createElement('input');
      el.append(field);
      for (const code of ['Digit1', 'PageUp', 'KeyW', 'KeyN']) {
        expect(press(code, {}, field).defaultPrevented).toBe(false);
        expect(press(code, { ctrlKey: true }).defaultPrevented).toBe(false);
        expect(press(code, { shiftKey: true }).defaultPrevented).toBe(false);
      }
      await settle();
      expect(registry.activeId()).toBe(ids[2]);
      expect(registry.documents()).toHaveLength(3);
      expect(el.querySelector('dialog[open]')).toBeNull();
      press('KeyN');
      await settle();
      expect(press('Digit1').defaultPrevented).toBe(false);
      expect(registry.activeId()).toBe(ids[2]);
    });

    it('do nothing inside VS Code (embedded)', async () => {
      const { el, registry, settle } = await render({ embedded: true });
      registry.open();
      await settle();
      const before = registry.activeId();
      for (const code of ['Digit1', 'PageUp', 'KeyW', 'KeyN']) {
        expect(press(code).defaultPrevented).toBe(false);
      }
      await settle();
      expect(registry.activeId()).toBe(before);
      expect(registry.documents()).toHaveLength(2);
      expect(el.querySelector('dialog[open]')).toBeNull();
    });
  });

  describe('inside VS Code (embedded)', () => {
    it('has no file actions and no tab bar, and leaves Ctrl+S and the address to the host', async () => {
      const { el, tabs } = await render({ embedded: true, start: '?sample=order' });
      expect(el.querySelector('.file-actions')).toBeNull();
      expect(el.querySelector('[aria-label="Open documents"]')).toBeNull();
      const save = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true });
      window.dispatchEvent(save);
      expect(save.defaultPrevented).toBe(false);
      expect(storage.saveAs).not.toHaveBeenCalled();
      expect(tabs()).toHaveLength(0);
      expect(location.search).toBe('?sample=order');
    });
  });
});
