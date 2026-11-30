import { provideDocument } from '../testing/document';
import { TestBed } from '@angular/core/testing';
import { DiagramStore } from '../model/diagram-store';
import { DiagramDocument } from './diagram-document';
import { FileRef, FileStorage, OpenedFile } from './file-storage';
import { serializeDiagram, serializeDiagramJson } from '@ariadne/core';

class FakeFileStorage extends FileStorage {
  opened: OpenedFile | null = null;
  saveAsName: string | null = 'chosen.saga.yaml';
  readonly written: { name: string; content: string }[] = [];

  open = vi.fn(async () => this.opened);
  save = vi.fn(async (content: string, ref: FileRef) => {
    this.written.push({ name: ref.name, content });
    return ref;
  });
  saveAs = vi.fn(async (content: string) => {
    if (!this.saveAsName) return null;
    this.written.push({ name: this.saveAsName, content });
    return { name: this.saveAsName };
  });
  openFiles = vi.fn(async () => null);
  saveFiles = vi.fn(async () => true);
  exportFile = vi.fn(async (_content: Blob, name: string) => ({ name }));
}

describe('DiagramDocument', () => {
  let storage: FakeFileStorage;
  let store: DiagramStore;
  let doc: DiagramDocument;

  beforeEach(() => {
    storage = new FakeFileStorage();
    TestBed.configureTestingModule({
      providers: [...provideDocument(), { provide: FileStorage, useValue: storage }],
    });
    store = TestBed.inject(DiagramStore);
    doc = TestBed.inject(DiagramDocument);
  });

  it('starts clean and untitled, and becomes dirty on edits', () => {
    expect(doc.name()).toBe('untitled.saga.yaml');
    expect(doc.dirty()).toBe(false);
    store.addNode('state');
    expect(doc.dirty()).toBe(true);
    store.undo();
    expect(doc.dirty()).toBe(false);
  });

  it('asks for a location on first save, then saves in place', async () => {
    store.addNode('state');
    expect(await doc.save()).toBe(true);
    expect(storage.saveAs).toHaveBeenCalledWith(expect.any(String), 'untitled.saga.yaml');
    expect(doc.name()).toBe('chosen.saga.yaml');
    expect(doc.dirty()).toBe(false);

    store.addNode('end');
    await doc.save();
    expect(storage.save).toHaveBeenCalledTimes(1);
    expect(storage.written.at(-1)).toEqual({
      name: 'chosen.saga.yaml',
      content: serializeDiagram(store.diagram()),
    });
  });

  it('stays dirty and says why when the file cannot be written', async () => {
    store.addNode('state');
    storage.opened = { ref: { name: 'a.saga.yaml' }, content: serializeDiagram(store.diagram()) };
    await doc.open();
    store.addNode('state');
    storage.save.mockRejectedValue(new Error('disk full'));

    expect(await doc.save()).toBe(false);

    expect(doc.dirty()).toBe(true);
    expect(doc.error()).toBe('disk full');
    // The edits are still there, to save again.
    expect(store.nodes().map((n) => n.id)).toEqual(['start-1', 'state-1', 'state-2']);
  });

  it('stays dirty when saving is cancelled', async () => {
    storage.saveAsName = null;
    store.addNode('state');
    expect(await doc.save()).toBe(false);
    expect(doc.dirty()).toBe(true);
  });

  it('opens a sample under its file name, unsaved, and saving suggests that name', async () => {
    const sample = { ...store.diagram(), name: 'OrderSaga' };
    doc.openSample(sample, 'order.saga.yaml');
    expect(store.diagram()).toEqual(sample);
    expect(doc.name()).toBe('order.saga.yaml');
    expect(doc.dirty()).toBe(true);

    await doc.saveAs();
    expect(storage.saveAs).toHaveBeenLastCalledWith(expect.any(String), 'order.saga.yaml');

    doc.openSample(sample, 'order.saga.yaml');
    // Not tied to a file: the platform decides (the browser asks where, as for Save as).
    await doc.save();
    expect(storage.save).toHaveBeenLastCalledWith(expect.any(String), { name: 'order.saga.yaml' });
  });

  it('opens a file into the store with a fresh history', async () => {
    store.addNode('state');
    storage.opened = {
      ref: { name: 'order.yaml' },
      content:
        'version: 1\nnodes:\n  - { id: start-1, type: start, name: Go, position: { x: 1, y: 2 } }\n',
    };
    expect(await doc.open()).toBe(true);
    expect(store.nodes().map((n) => n.name)).toEqual(['Go']);
    expect(store.canUndo()).toBe(false);
    expect(doc.name()).toBe('order.yaml');
    expect(doc.dirty()).toBe(false);
  });

  it('reads a file the shell has already picked, without asking the storage', async () => {
    const picked = {
      ref: { name: 'picked.saga.yaml' },
      content: serializeDiagram(store.diagram()),
    };
    expect(await doc.open(picked)).toBe(true);
    expect(storage.open).not.toHaveBeenCalled();
    expect(doc.name()).toBe('picked.saga.yaml');
    expect(doc.dirty()).toBe(false);
  });

  describe('files from before activities moved to states (format version 2)', () => {
    const v2 = [
      'version: 2',
      'nodes:',
      '  - { id: start-1, type: start, name: Initial }',
      '  - { id: state-1, type: state, name: Reserving stock }',
      'edges:',
      '  - id: edge-1',
      '    source: start-1',
      '    target: state-1',
      '    event: OrderReceived',
      '    activities: [{ command: ReserveStock }]',
      '',
    ].join('\n');

    it('migrates them, tells the user, and counts the file as unsaved', async () => {
      storage.opened = { ref: { name: 'order.yaml' }, content: v2 };
      expect(await doc.open()).toBe(true);
      expect(store.nodes()[1].activities).toEqual([{ kind: 'command', name: 'ReserveStock' }]);
      expect(doc.notice()).toContain('"Reserving stock"');
      expect(doc.dirty()).toBe(true);
      expect(doc.name()).toBe('order.yaml');
    });

    it('is clean again after saving the migrated file, and the notice goes away', async () => {
      storage.opened = { ref: { name: 'order.yaml' }, content: v2 };
      await doc.open();
      expect(await doc.save()).toBe(true);
      expect(doc.dirty()).toBe(false);
      expect(storage.written.at(-1)?.content).toContain('version: 3');
      expect(storage.written.at(-1)?.content).not.toMatch(/edges:[\s\S]*activities:/);
    });

    it('clears the notice when another diagram is opened or created', async () => {
      storage.opened = { ref: { name: 'order.yaml' }, content: v2 };
      await doc.open();
      doc.newDiagram();
      expect(doc.notice()).toBeNull();

      storage.opened = { ref: { name: 'order.yaml' }, content: v2 };
      await doc.open();
      storage.opened = { ref: { name: 'v3.yaml' }, content: 'version: 3\n' };
      await doc.open();
      expect(doc.notice()).toBeNull();
      expect(doc.dirty()).toBe(false);
    });
  });

  it('reports invalid files and keeps the current diagram', async () => {
    store.addNode('state');
    storage.opened = { ref: { name: 'bad.yaml' }, content: 'version: 7' };
    expect(await doc.open()).toBe(false);
    expect(doc.error()).toMatch(/Unsupported format version 7/);
    expect(store.nodes().map((n) => n.id)).toEqual(['start-1', 'state-1']);
    expect(doc.name()).toBe('untitled.saga.yaml');
  });

  it('refuses a file over the size limit with the message, and keeps the current diagram', async () => {
    store.addNode('state');
    storage.opened = {
      ref: { name: 'huge.saga.yaml' },
      content: `version: 3\nname: ${'x'.repeat(5_000_000)}\n`,
    };
    expect(await doc.open()).toBe(false);
    expect(doc.error()).toBe('The file is 5 MB; Ariadne reads diagrams up to 5 MB.');
    expect(store.nodes().map((n) => n.id)).toEqual(['start-1', 'state-1']);
    expect(doc.name()).toBe('untitled.saga.yaml');
  });

  describe('opening JSON', () => {
    const json = () => serializeDiagramJson(store.diagram());

    it('opens as an unsaved YAML document with a note, and Save asks where', async () => {
      store.addNode('state');
      storage.opened = { ref: { name: 'order.json' }, content: json() };
      doc.newDiagram();
      expect(await doc.open()).toBe(true);
      expect(store.nodes().map((n) => n.id)).toEqual(['start-1', 'state-1']);
      expect(doc.name()).toBe('order.saga.yaml');
      expect(doc.dirty()).toBe(true);
      expect(doc.notice()).toBe('Opened from JSON; saving writes order.saga.yaml.');

      await doc.save();
      // The ref has no handle (like a sample's), so the storage turns Save into Save As.
      expect(storage.save).toHaveBeenCalledWith(expect.any(String), { name: 'order.saga.yaml' });
      expect(storage.written.at(-1)?.content).toBe(serializeDiagram(store.diagram()));
      expect(doc.dirty()).toBe(false);
    });

    it('rejects invalid JSON with line and column and keeps the diagram', async () => {
      store.addNode('state');
      storage.opened = {
        ref: { name: 'bad.json' },
        content: '{\n  "version": 3,\n  "nodes": [\n    { "id": 1 }\n  ]\n}\n',
      };
      expect(await doc.open()).toBe(false);
      expect(doc.error()).toMatch(/\(line \d+, column \d+\)$/);
      expect(store.nodes().map((n) => n.id)).toEqual(['start-1', 'state-1']);
      expect(doc.name()).toBe('untitled.saga.yaml');
    });

    it('rejects JSON with a syntax error with its position', async () => {
      storage.opened = { ref: { name: 'bad.json' }, content: '{\n  "version": 3,\n}' };
      expect(await doc.open()).toBe(false);
      expect(doc.error()).toMatch(/line 3/);
    });
  });

  it('starts a new diagram with just a start node', () => {
    store.addNode('state');
    doc.newDiagram();
    expect(store.nodes().map((n) => n.type)).toEqual(['start']);
    expect(doc.dirty()).toBe(false);
  });

  it('suggests a file name from the diagram name for an untitled diagram', async () => {
    store.setDetails({ name: 'Order Saga — Überweisung #2' });
    await doc.saveAs();
    expect(storage.saveAs).toHaveBeenCalledWith(
      expect.any(String),
      'order-saga-uberweisung-2.saga.yaml',
    );
  });

  it('keeps suggesting the current file name once the diagram has one', async () => {
    store.addNode('state');
    await doc.save();
    store.setDetails({ name: 'Order Saga' });
    await doc.saveAs();
    expect(storage.saveAs).toHaveBeenLastCalledWith(expect.any(String), 'chosen.saga.yaml');
  });

  it('counts a changed name as an unsaved change', async () => {
    await doc.save();
    store.setDetails({ name: 'Order Saga' });
    expect(doc.dirty()).toBe(true);
  });
});

describe('DiagramDocument.newDiagram with details', () => {
  it('starts a clean diagram with the given name and description', () => {
    TestBed.configureTestingModule({
      providers: [...provideDocument(), { provide: FileStorage, useValue: {} }],
    });
    const store = TestBed.inject(DiagramStore);
    const doc = TestBed.inject(DiagramDocument);
    store.addNode('state');
    doc.newDiagram({ name: ' Order Saga ', description: 'About it' });
    expect(store.diagram()).toMatchObject({ name: 'Order Saga', description: 'About it' });
    expect(store.nodes().map((n) => n.type)).toEqual(['start']);
    expect(store.canUndo()).toBe(false);
    expect(doc.dirty()).toBe(false);
  });
});
