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
