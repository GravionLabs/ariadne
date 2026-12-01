import { NgComponentOutlet } from '@angular/common';
import { Component, EnvironmentInjector, ProviderToken, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { emptyDiagram } from '@ariadne/core';
import { DiagramExport } from './export/diagram-export';
import { DocumentRegistry } from './document-registry';
import { DiagramLayout } from './editor/diagram-layout';
import { DocumentView } from './editor/document-view';
import { EditorStore } from './editor/editor-store';
import { PathStore } from './editor/path-store';
import { WalkthroughStore } from './editor/walkthrough-store';
import { DiagramStore } from './model/diagram-store';
import { DiagramDocument } from './storage/diagram-document';
import { DraftStore } from './storage/draft-store';
import { FileStorage } from './storage/file-storage';

class NoStorage extends FileStorage {
  open = vi.fn(async () => null);
  openFiles = vi.fn(async () => null);
  saveFiles = vi.fn(async () => true);
  save = vi.fn(async () => null);
  saveAs = vi.fn(async () => null);
  exportFile = vi.fn(async () => null);
}

@Component({ selector: 'app-probe', template: '{{ store.nodes().length }}' })
class Probe {
  readonly store = inject(DiagramStore);
}

@Component({
  imports: [NgComponentOutlet],
  template: '<ng-container [ngComponentOutlet]="probe" [ngComponentOutletInjector]="injector" />',
})
class Host {
  readonly probe = Probe;
  injector = inject(EnvironmentInjector);
}

describe('DocumentRegistry', () => {
  let registry: DocumentRegistry;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [{ provide: FileStorage, useClass: NoStorage }] });
    registry = TestBed.inject(DocumentRegistry);
  });

  const storeOf = (id: string) =>
    registry
      .documents()
      .find((d) => d.id === id)!
      .injector.get(DiagramStore);

  it('starts empty, and opening makes the new document the active one', () => {
    expect(registry.active()).toBeNull();
    const a = registry.open();
    expect(a.kind).toBe('saga');
    expect(registry.documents()).toEqual([a]);
    expect(registry.activeId()).toBe(a.id);
    const b = registry.open();
    expect(registry.active()).toBe(b);
  });

  it('keeps each document as it was while another one is active', () => {
    const a = registry.open();
    const b = registry.open();
    registry.activate(a.id);
    const storeA = storeOf(a.id);
    const docA = a.injector.get(DiagramDocument);
    storeA.addNode('state');
    storeA.undo();
    storeA.redo();
    const diagramA = storeA.diagram();
    expect(docA.dirty()).toBe(true);
    expect(registry.anyDirty()).toBe(true);

    registry.activate(b.id);
    storeOf(b.id).addNode('state');
    storeOf(b.id).addNode('state');
    registry.activate(a.id);

    expect(storeOf(a.id)).toBe(storeA);
    expect(storeA.diagram()).toBe(diagramA);
    expect(docA.dirty()).toBe(true);
    expect(storeA.canUndo()).toBe(true);
    expect(storeA.canRedo()).toBe(false);
    expect(storeOf(b.id).diagram()).not.toBe(diagramA);
    expect(b.injector.get(DiagramStore)).not.toBe(storeA);
  });

  it('gives each document its own editor state: selection, walkthrough, path, layout and view', () => {
    const a = registry.open();
    const b = registry.open();
    const tokens: ProviderToken<unknown>[] = [
      EditorStore,
      WalkthroughStore,
      PathStore,
      DiagramLayout,
      DocumentView,
    ];
    for (const token of tokens) {
      expect(a.injector.get(token)).not.toBe(b.injector.get(token));
      expect(a.injector.get(token)).toBe(a.injector.get(token));
    }
    a.injector.get(EditorStore).selectNode('state-1');
    expect(b.injector.get(EditorStore).hasSelection()).toBe(false);
  });

  it('anyDirty is false while nothing is edited', () => {
    registry.open();
    registry.open();
    expect(registry.anyDirty()).toBe(false);
  });

  it('closing destroys the stores of the document and activates a neighbour', () => {
    const a = registry.open();
    const b = registry.open();
    const c = registry.open();
    registry.activate(b.id);
    registry.close(b.id);
    expect(registry.documents()).toEqual([a, c]);
    expect(registry.active()).toBe(c);
    // Destroyed after the next render, once no view of it is left.
    TestBed.tick();
    expect(() => b.injector.get(DiagramStore)).toThrow(/destroyed/i);

    registry.close(a.id);
    registry.close(c.id);
    expect(registry.active()).toBeNull();
    expect(registry.activeId()).toBeNull();
  });

  it('closing another document leaves the active one alone', () => {
    const a = registry.open();
    const b = registry.open();
    registry.close(a.id);
    expect(registry.active()).toBe(b);
  });

  it('opens a restored document with its own id, diagram and name, unsaved', () => {
    const saga = { ...emptyDiagram(), name: 'Recovered' };
    const a = registry.open({ id: 'kept', diagram: saga, name: 'order.saga.yaml' });
    expect(a.id).toBe('kept');
    expect(registry.activeId()).toBe('kept');
    expect(storeOf('kept').diagram()).toEqual(saga);
    const doc = a.injector.get(DiagramDocument);
    expect(doc.name()).toBe('order.saga.yaml');
    expect(doc.dirty()).toBe(true);
  });

  it('makes ids that differ from each other, and refuses an id that is open', () => {
    const ids = [registry.open().id, registry.open().id];
    expect(new Set(ids).size).toBe(2);
    expect(() => registry.open({ id: ids[0] })).toThrow(/already open/);
    expect(registry.documents()).toHaveLength(2);
  });

  it('activate ignores an unknown id', () => {
    const a = registry.open();
    registry.activate('nope');
    expect(registry.active()).toBe(a);
  });

  it('has no document store at root: only a document injector provides them', () => {
    registry.open();
    expect(() => TestBed.inject(DiagramStore)).toThrow(/No provider/);
    expect(() => TestBed.inject(DiagramDocument)).toThrow(/No provider/);
    expect(() => TestBed.inject(DiagramExport)).toThrow(/No provider/);
    expect(() => TestBed.inject(DraftStore)).toThrow(/No provider/);
  });

  it('mounts a component with the injector of the document: inject(DiagramStore) is its own', () => {
    const a = registry.open();
    const b = registry.open();
    a.injector.get(DiagramStore).addNode('state');
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.injector = a.injector;
    fixture.detectChanges();
    const shown = () => (fixture.nativeElement as HTMLElement).textContent?.trim();
    expect(shown()).toBe(String(a.injector.get(DiagramStore).nodes().length));
    expect(shown()).not.toBe(String(b.injector.get(DiagramStore).nodes().length));
  });
});
