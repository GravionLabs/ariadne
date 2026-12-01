import { TestBed } from '@angular/core/testing';
import { emptyDiagram } from '@ariadne/core';
import { App } from './app';
import { DocumentRegistry } from './document-registry';
import { BrowserFileStorage } from './storage/browser-file-storage';
import { DiagramDocument } from './storage/diagram-document';
import { FileStorage } from './storage/file-storage';

// jsdom has no ResizeObserver; f-flow uses it to track node sizes.
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [{ provide: FileStorage, useClass: BrowserFileStorage }],
    }).compileComponents();
  });

  it('renders the title and the editor canvas', async () => {
    TestBed.inject(DocumentRegistry).open();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')?.textContent).toContain('Ariadne');
    expect(el.querySelector('app-editor f-flow f-canvas')).toBeTruthy();
    expect(el.querySelectorAll('[role=tab]')).toHaveLength(1);
  });

  it('puts the name of the active document in the window title', async () => {
    const registry = TestBed.inject(DocumentRegistry);
    registry.open();
    const second = registry.open();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    expect(document.title).toBe('untitled.saga.yaml – Ariadne');
    second.injector.get(DiagramDocument).openSample(emptyDiagram(), 'order.saga.yaml');
    await fixture.whenStable();
    expect(document.title).toBe('order.saga.yaml – Ariadne');
  });

  it('puts the toolbar above the tab bar, and the tab bar above the editor', async () => {
    TestBed.inject(DocumentRegistry).open();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const order = [...el.children].map((child) => child.tagName.toLowerCase());
    expect(order.slice(0, 3)).toEqual(['app-toolbar', 'app-tab-bar', 'div']);
    expect(el.querySelector('.stage app-editor')).toBeTruthy();
    // The editor's own controls are in the toolbar, not in the editor.
    expect(el.querySelector('app-toolbar app-export-menu')).toBeTruthy();
    expect(el.querySelector('app-toolbar .source-toggle')).toBeTruthy();
    expect(el.querySelector('app-editor .topbar')).toBeNull();
  });

  it('shows the name of the active document and its unsaved marker in the tab bar only', async () => {
    const registry = TestBed.inject(DocumentRegistry);
    const first = registry.open();
    const second = registry.open();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const tab = () => el.querySelector('app-tab-bar .tab.active');
    const refresh = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    expect(el.querySelector('app-toolbar .file-name')).toBeNull();
    expect(tab()?.querySelector('.tab-name')?.textContent?.trim()).toBe('untitled.saga.yaml');
    expect(tab()?.querySelector('.dirty-dot')).toBeNull();
    const document2 = second.injector.get(DiagramDocument);
    document2.openSample(emptyDiagram(), 'order.saga.yaml');
    await refresh();
    expect(tab()?.querySelector('.tab-name')?.textContent?.trim()).toBe('order.saga.yaml');
    expect(tab()?.querySelector('.dirty-dot')).toBeTruthy();
    registry.activate(first.id);
    await refresh();
    expect(tab()?.querySelector('.tab-name')?.textContent?.trim()).toBe('untitled.saga.yaml');
    expect(tab()?.querySelector('.dirty-dot')).toBeNull();
    registry.activate(second.id);
    document2.newDiagram();
    await refresh();
    expect(tab()?.querySelector('.tab-name')?.textContent?.trim()).toBe('untitled.saga.yaml');
    expect(tab()?.querySelector('.dirty-dot')).toBeNull();
  });

  describe('leaving the page', () => {
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    it('asks only while some document has unsaved changes, whichever tab is shown', async () => {
      const registry = TestBed.inject(DocumentRegistry);
      const first = registry.open();
      registry.open();
      const fixture = TestBed.createComponent(App);
      await fixture.whenStable();
      expect(leave()).toBe(false);
      first.injector.get(DiagramDocument).openSample(emptyDiagram(), 'order.saga.yaml');
      expect(registry.active()).not.toBe(first);
      expect(leave()).toBe(true);
      registry.close(first.id);
      expect(leave()).toBe(false);
    });
  });
});
