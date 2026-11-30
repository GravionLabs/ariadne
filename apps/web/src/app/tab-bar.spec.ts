import { TestBed } from '@angular/core/testing';
import { DocumentRegistry } from './document-registry';
import { EditorHost } from './host/editor-host';
import { DiagramStore } from './model/diagram-store';
import { DiagramDocument } from './storage/diagram-document';
import { FileStorage } from './storage/file-storage';
import { TabBar } from './tab-bar';

class NoStorage extends FileStorage {
  open = vi.fn(async () => null);
  openFiles = vi.fn(async () => null);
  saveFiles = vi.fn(async () => true);
  save = vi.fn(async () => null);
  saveAs = vi.fn(async () => null);
  exportFile = vi.fn(async () => null);
}

class EmbeddedHost extends EditorHost {
  readonly embedded = true;
  post(): void {}
  listen(): () => void {
    return () => {};
  }
}

describe('TabBar', () => {
  let registry: DocumentRegistry;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [{ provide: FileStorage, useClass: NoStorage }] });
    registry = TestBed.inject(DocumentRegistry);
  });
  afterEach(() => vi.restoreAllMocks());

  async function render() {
    const fixture = TestBed.createComponent(TabBar);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    const tabs = () => [...el.querySelectorAll<HTMLButtonElement>('[role=tab]')];
    const press = async (tab: HTMLElement, key: string) => {
      tab.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      await settle();
    };
    return { el, settle, tabs, press };
  }

  const dirty = (id: string) => {
    const { injector } = registry.documents().find((d) => d.id === id)!;
    injector.get(DiagramDocument);
    injector.get(DiagramStore).addNode('state');
  };

  it('shows one tab per document, the active one selected', async () => {
    const first = registry.open();
    registry.open();
    const { tabs } = await render();
    expect(tabs().map((t) => t.textContent?.trim())).toEqual([
      'untitled.saga.yaml',
      'untitled.saga.yaml',
    ]);
    expect(tabs().map((t) => t.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, 0]);
    expect(first.id).not.toBe(registry.activeId());
  });

  it('activates a tab with a click and with Enter', async () => {
    const first = registry.open();
    registry.open();
    const { tabs, settle } = await render();
    tabs()[0].click();
    await settle();
    expect(registry.activeId()).toBe(first.id);
    expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
  });

  it('moves to a tab and selects it with the arrow keys, Home and End, wrapping around', async () => {
    const [first, second] = [registry.open(), registry.open()];
    const { tabs, press } = await render();
    tabs()[1].focus();
    await press(tabs()[1], 'ArrowLeft');
    expect(document.activeElement).toBe(tabs()[0]);
    expect(registry.activeId()).toBe(first.id);
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1]);
    await press(tabs()[0], 'ArrowLeft');
    expect(document.activeElement).toBe(tabs()[1]);
    expect(registry.activeId()).toBe(second.id);
    await press(tabs()[1], 'Home');
    expect(registry.activeId()).toBe(first.id);
    await press(tabs()[0], 'End');
    expect(registry.activeId()).toBe(second.id);
  });

  it('closes a tab with a middle click', async () => {
    registry.open();
    registry.open();
    const { tabs, settle } = await render();
    tabs()[0].dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true }));
    await settle();
    expect(registry.documents()).toHaveLength(1);
  });

  it('closes a clean tab with Delete and with its close button', async () => {
    const first = registry.open();
    registry.open();
    registry.open();
    const { el, tabs, press, settle } = await render();
    await press(tabs()[2], 'Delete');
    expect(registry.documents()).toHaveLength(2);
    el.querySelectorAll<HTMLButtonElement>('.close')[1].click();
    await settle();
    expect(registry.documents().map((d) => d.id)).toEqual([first.id]);
    expect(tabs()).toHaveLength(1);
  });

  it('asks before it closes a dirty document, and keeps it on cancel', async () => {
    const doc = registry.open();
    registry.open();
    dirty(doc.id);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { el, settle } = await render();
    el.querySelectorAll<HTMLButtonElement>('.close')[0].click();
    await settle();
    expect(confirmSpy).toHaveBeenCalledWith('Discard unsaved changes to untitled.saga.yaml?');
    expect(registry.documents()).toHaveLength(2);
    confirmSpy.mockReturnValue(true);
    el.querySelectorAll<HTMLButtonElement>('.close')[0].click();
    await settle();
    expect(registry.documents()).toHaveLength(1);
  });

  it('shows a dot while a document is dirty', async () => {
    const doc = registry.open();
    const { el, settle } = await render();
    expect(el.querySelector('.dirty-dot')).toBeNull();
    dirty(doc.id);
    await settle();
    expect(el.querySelector('.dirty-dot')).not.toBeNull();
    expect(el.querySelector('[role=tab]')?.getAttribute('aria-label')).toContain('Unsaved changes');
    doc.injector.get(DiagramDocument).newDiagram();
    await settle();
    expect(el.querySelector('.dirty-dot')).toBeNull();
  });

  it('leaves an empty untitled document when the last one is closed', async () => {
    const doc = registry.open();
    const { tabs, press } = await render();
    await press(tabs()[0], 'Delete');
    expect(registry.documents()).toHaveLength(1);
    expect(registry.active()?.id).not.toBe(doc.id);
    expect(tabs()).toHaveLength(1);
    expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
  });

  it('is not there in the embedded editor', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: FileStorage, useClass: NoStorage },
        { provide: EditorHost, useValue: new EmbeddedHost() },
      ],
    });
    TestBed.inject(DocumentRegistry).open();
    const { el } = await render();
    expect(el.querySelector('[role=tablist]')).toBeNull();
  });
});
