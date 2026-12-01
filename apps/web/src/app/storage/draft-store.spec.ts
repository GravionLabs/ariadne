import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { emptyDiagram, serializeDiagram } from '@ariadne/core';
import { DocumentRegistry, OpenDocument } from '../document-registry';
import { DraftBanner } from '../draft-banner';
import { AppErrors } from '../error-handler';
import { EditorHost } from '../host/editor-host';
import { DiagramStore } from '../model/diagram-store';
import { DiagramDocument } from './diagram-document';
import { DraftRecovery } from './draft-recovery';
import { DRAFT_DELAY_MS, DRAFT_PREFIX, LEGACY_DRAFT_KEY, draftKey } from './draft-store';
import { FileRef, FileStorage } from './file-storage';

class FakeStorage extends FileStorage {
  open = vi.fn(async () => null);
  openFiles = vi.fn(async () => null);
  saveFiles = vi.fn(async () => true);
  save = vi.fn(async (_content: string, ref: FileRef) => ref);
  saveAs = vi.fn(async (_content: string, name: string) => ({ name }));
  exportFile = vi.fn(async () => null);
}

const storedKeys = () =>
  Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
    .filter((k) => k.startsWith(DRAFT_PREFIX))
    .sort();

const stored = (id: string) => {
  const raw = localStorage.getItem(draftKey(id));
  return raw === null
    ? null
    : (JSON.parse(raw) as { id: string; yaml: string; name: string; savedAt: string });
};

function setup(options: { embedded?: boolean } = {}) {
  TestBed.configureTestingModule({
    providers: [
      { provide: FileStorage, useClass: FakeStorage },
      ...(options.embedded
        ? [{ provide: EditorHost, useValue: { embedded: true, post() {}, listen: () => () => {} } }]
        : []),
    ],
  });
  return {
    registry: TestBed.inject(DocumentRegistry),
    storage: TestBed.inject(FileStorage) as FakeStorage,
  };
}

const storeOf = (doc: OpenDocument) => doc.injector.get(DiagramStore);
const fileOf = (doc: OpenDocument) => doc.injector.get(DiagramDocument);

/** Edits a document and lets its draft settle. */
function edit(doc: OpenDocument): void {
  TestBed.tick();
  storeOf(doc).addNode('state');
  TestBed.tick();
  vi.advanceTimersByTime(DRAFT_DELAY_MS);
}

/** A draft as an earlier session left it. */
const leaveDraft = (
  id: string,
  name = 'order.saga.yaml',
  yaml = serializeDiagram(emptyDiagram()),
) =>
  localStorage.setItem(
    draftKey(id),
    JSON.stringify({ id, yaml, name, savedAt: '2026-10-04T10:00:00.000Z' }),
  );

describe('DraftStore', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('writes nothing for a diagram that was not changed', () => {
    const { registry } = setup();
    registry.open();
    TestBed.tick();
    vi.advanceTimersByTime(10 * DRAFT_DELAY_MS);
    expect(storedKeys()).toEqual([]);
  });

  it('writes a draft under the id of the document one second after the last edit, not before', () => {
    const { registry } = setup();
    const doc = registry.open();
    TestBed.tick();
    storeOf(doc).addNode('state');
    TestBed.tick();
    vi.advanceTimersByTime(DRAFT_DELAY_MS - 1);
    expect(storedKeys()).toEqual([]);
    vi.advanceTimersByTime(1);

    expect(storedKeys()).toEqual([draftKey(doc.id)]);
    expect(stored(doc.id)).toMatchObject({
      id: doc.id,
      yaml: serializeDiagram(storeOf(doc).diagram()),
      name: fileOf(doc).name(),
    });
    expect(new Date(stored(doc.id)!.savedAt).getTime()).not.toBeNaN();
  });

  it('waits for the last of several quick edits and writes once', () => {
    const { registry } = setup();
    const doc = registry.open();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    TestBed.tick();
    for (let i = 0; i < 3; i++) {
      storeOf(doc).addNode('state');
      TestBed.tick();
      vi.advanceTimersByTime(DRAFT_DELAY_MS / 2);
    }
    vi.advanceTimersByTime(DRAFT_DELAY_MS);

    expect(setItem).toHaveBeenCalledTimes(1);
    expect(stored(doc.id)!.yaml).toBe(serializeDiagram(storeOf(doc).diagram()));
  });

  it('writes one key per document', () => {
    const { registry } = setup();
    const a = registry.open();
    const b = registry.open();
    edit(a);
    edit(b);

    expect(storedKeys()).toEqual([draftKey(a.id), draftKey(b.id)].sort());
  });

  it('saving one document removes only its key', async () => {
    const { registry } = setup();
    const a = registry.open();
    const b = registry.open();
    edit(a);
    edit(b);

    await fileOf(a).save();
    TestBed.tick();

    expect(storedKeys()).toEqual([draftKey(b.id)]);
  });

  it('closing one document removes only its key', () => {
    const { registry } = setup();
    const a = registry.open();
    const b = registry.open();
    edit(a);
    edit(b);

    registry.close(a.id);
    TestBed.tick();

    expect(storedKeys()).toEqual([draftKey(b.id)]);
  });

  it('does not write a draft of a document closed in the meantime', () => {
    const { registry } = setup();
    const doc = registry.open();
    TestBed.tick();
    storeOf(doc).addNode('state');
    TestBed.tick();
    registry.close(doc.id);
    vi.advanceTimersByTime(10 * DRAFT_DELAY_MS);
    expect(storedKeys()).toEqual([]);
  });

  it('removes the draft when the changes are discarded for a new diagram', () => {
    const { registry } = setup();
    const doc = registry.open();
    edit(doc);

    fileOf(doc).newDiagram();
    TestBed.tick();

    expect(storedKeys()).toEqual([]);
  });

  it('removes the draft when the diagram is back in its saved state', () => {
    const { registry } = setup();
    const doc = registry.open();
    edit(doc);
    expect(storedKeys()).toHaveLength(1);

    storeOf(doc).undo();
    TestBed.tick();

    expect(storedKeys()).toEqual([]);
  });

  it('does not write a draft that a save made unnecessary in the meantime', async () => {
    const { registry } = setup();
    const doc = registry.open();
    TestBed.tick();
    storeOf(doc).addNode('state');
    TestBed.tick();
    await fileOf(doc).save();
    TestBed.tick();
    vi.advanceTimersByTime(10 * DRAFT_DELAY_MS);
    expect(storedKeys()).toEqual([]);
  });

  describe('when storage is not available', () => {
    it('keeps working when writing fails (full or blocked)', () => {
      const { registry } = setup();
      const doc = registry.open();
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError');
      });
      TestBed.tick();
      storeOf(doc).addNode('state');
      TestBed.tick();
      expect(() => vi.advanceTimersByTime(DRAFT_DELAY_MS)).not.toThrow();
      expect(storeOf(doc).nodes()).toHaveLength(2);
    });

    it('keeps working when removing fails', () => {
      const { registry } = setup();
      const doc = registry.open();
      edit(doc);
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError');
      });
      expect(() => {
        fileOf(doc).newDiagram();
        TestBed.tick();
        registry.close(doc.id);
      }).not.toThrow();
    });
  });

  describe('in a host (VS Code)', () => {
    it('keeps nothing: the host keeps the document', () => {
      leaveDraft('old');
      const { registry } = setup({ embedded: true });
      const doc = registry.open();
      edit(doc);
      registry.close(doc.id);

      expect(storedKeys()).toEqual([draftKey('old')]);
      expect(stored('old')!.savedAt).toBe('2026-10-04T10:00:00.000Z');
    });
  });
});

describe('DraftRecovery', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  const recover = (options: { embedded?: boolean } = {}) => {
    const context = setup(options);
    return {
      ...context,
      recovery: TestBed.inject(DraftRecovery),
      errors: TestBed.inject(AppErrors),
    };
  };

  it('finds nothing when there is none', () => {
    expect(recover().recovery.found()).toEqual([]);
  });

  it('finds every draft, with its name and time, and leaves them stored until answered', () => {
    const saga = { ...emptyDiagram(), name: 'Recovered' };
    leaveDraft('a', 'order.saga.yaml', serializeDiagram(saga));
    leaveDraft('b', 'payment.saga.yaml');
    localStorage.setItem('ariadne:other', 'x');
    const { recovery } = recover();
    TestBed.tick();
    vi.advanceTimersByTime(10 * DRAFT_DELAY_MS);

    expect(recovery.found().map((f) => f.draft)).toEqual([
      { id: 'a', name: 'order.saga.yaml', savedAt: '2026-10-04T10:00:00.000Z', diagram: saga },
      expect.objectContaining({ id: 'b', name: 'payment.saga.yaml' }),
    ]);
    expect(storedKeys()).toEqual([draftKey('a'), draftKey('b')]);
  });

  it('starts without drafts when reading fails', () => {
    leaveDraft('a');
    vi.spyOn(Storage.prototype, 'key').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(recover().recovery.found()).toEqual([]);
  });

  it('restores a draft as a document of its own with the same id, unsaved, tied to no file', () => {
    const saga = { ...emptyDiagram(), name: 'Recovered' };
    leaveDraft('a', 'order.saga.yaml', serializeDiagram(saga));
    const { recovery, registry } = recover();
    const own = registry.open();
    edit(own);

    recovery.restore(recovery.found()[0]);

    expect(recovery.found()).toEqual([]);
    expect(registry.documents().map((d) => d.id)).toEqual([own.id, 'a']);
    expect(registry.activeId()).toBe('a');
    const doc = registry.active()!;
    expect(storeOf(doc).diagram()).toEqual(saga);
    expect(fileOf(doc).name()).toBe('order.saga.yaml');
    expect(fileOf(doc).dirty()).toBe(true);
    expect(fileOf(doc).file()).toEqual({ name: 'order.saga.yaml' });
  });

  it('replaces the pristine start document, so no empty tab is left', () => {
    leaveDraft('a');
    leaveDraft('b');
    const { recovery, registry } = recover();
    registry.open();

    recovery.restoreAll();

    expect(registry.documents().map((d) => d.id)).toEqual(['a', 'b']);
  });

  it.each([
    ['edited', async (doc: OpenDocument) => edit(doc)],
    [
      'saved',
      async (doc: OpenDocument) => {
        fileOf(doc).newDiagram();
        await fileOf(doc).save();
      },
    ],
  ])('keeps a start document that was %s', async (_what, touch) => {
    leaveDraft('a');
    const { recovery, registry } = recover();
    const start = registry.open();
    await touch(start);

    recovery.restore(recovery.found()[0]);

    expect(registry.documents().map((d) => d.id)).toEqual([start.id, 'a']);
  });

  it('keeps the restored document writing under the same key until it is saved', async () => {
    leaveDraft('a');
    const { recovery, registry, storage } = recover();
    recovery.restore(recovery.found()[0]);
    TestBed.tick();
    vi.advanceTimersByTime(DRAFT_DELAY_MS);
    expect(stored('a')!.savedAt).not.toBe('2026-10-04T10:00:00.000Z');

    await fileOf(registry.active()!).save();
    TestBed.tick();

    expect(storage.save).toHaveBeenCalledWith(expect.any(String), { name: 'order.saga.yaml' });
    expect(storedKeys()).toEqual([]);
  });

  it('never gives a new document the id of a draft that waits', () => {
    leaveDraft('doc-1');
    const { registry, recovery } = recover();
    const ids = Array.from({ length: 20 }, () => registry.open().id);
    expect(new Set(ids).size).toBe(20);
    expect(ids).not.toContain('doc-1');
    expect(recovery.found()).toHaveLength(1);
  });

  it('throws one draft away and leaves the others', () => {
    leaveDraft('a');
    leaveDraft('b');
    const { recovery, registry } = recover();

    recovery.discard(recovery.found()[0]);

    expect(storedKeys()).toEqual([draftKey('b')]);
    expect(recovery.found().map((f) => f.draft?.id)).toEqual(['b']);
    expect(registry.documents()).toEqual([]);
  });

  it('restores all of them, each as a tab', () => {
    leaveDraft('a');
    leaveDraft('b');
    const { recovery, registry } = recover();
    recovery.restoreAll();
    expect(registry.documents().map((d) => d.id)).toEqual(['a', 'b']);
    expect(recovery.found()).toEqual([]);
  });

  describe('a draft that cannot be read', () => {
    it.each([
      ['not JSON', 'oops {'],
      ['JSON that is not a draft', JSON.stringify({ hello: 'world' })],
      ['a draft without a name', JSON.stringify({ yaml: 'version: 3', savedAt: 'x' })],
      [
        'a draft whose YAML is not a diagram',
        JSON.stringify({ yaml: 'version: 99', name: 'a', savedAt: 'x' }),
      ],
      [
        'a draft whose YAML is broken',
        JSON.stringify({ yaml: 'nodes: [', name: 'a', savedAt: 'x' }),
      ],
      ['JSON null', 'null'],
    ])('is reported, and can still be discarded: %s', (_what, raw) => {
      localStorage.setItem(draftKey('bad'), raw);
      leaveDraft('good');
      const { recovery, errors } = recover();

      expect(errors.current()?.message).toContain(draftKey('bad'));
      expect(recovery.found().map((f) => [f.key, f.draft?.id ?? null])).toEqual([
        [draftKey('bad'), null],
        [draftKey('good'), 'good'],
      ]);

      recovery.discard(recovery.found()[0]);

      expect(storedKeys()).toEqual([draftKey('good')]);
    });

    it('is not opened by Restore all', () => {
      localStorage.setItem(draftKey('bad'), 'oops {');
      const { recovery, registry } = recover();
      recovery.restoreAll();
      expect(registry.documents()).toEqual([]);
    });
  });

  describe('the draft of the previous version', () => {
    it('is found once and moved to a key of a new id', () => {
      localStorage.setItem(
        LEGACY_DRAFT_KEY,
        JSON.stringify({
          yaml: serializeDiagram(emptyDiagram()),
          name: 'old.saga.yaml',
          savedAt: '2026-10-04T10:00:00.000Z',
        }),
      );
      const { recovery } = recover();

      const [item] = recovery.found();
      expect(item.draft).toMatchObject({ name: 'old.saga.yaml' });
      expect(localStorage.getItem(LEGACY_DRAFT_KEY)).toBeNull();
      expect(storedKeys()).toEqual([draftKey(item.draft!.id)]);
      expect(stored(item.draft!.id)!.name).toBe('old.saga.yaml');
    });

    it('is reported when it cannot be read, and discarded from its old key', () => {
      localStorage.setItem(LEGACY_DRAFT_KEY, 'oops {');
      const { recovery, errors } = recover();

      expect(errors.current()?.message).toContain(LEGACY_DRAFT_KEY);
      recovery.discard(recovery.found()[0]);
      expect(localStorage.getItem(LEGACY_DRAFT_KEY)).toBeNull();
    });
  });

  describe('in a host (VS Code)', () => {
    it('finds nothing: the host keeps the document', () => {
      leaveDraft('a');
      expect(recover({ embedded: true }).recovery.found()).toEqual([]);
    });
  });
});

@Component({ imports: [DraftBanner], template: '<app-draft-banner />' })
class Host {}

describe('DraftBanner', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => localStorage.clear());

  const render = async () => {
    const { registry } = setup();
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    return { fixture, registry };
  };
  const element = (fixture: { nativeElement: unknown }) => fixture.nativeElement as HTMLElement;
  const button = (fixture: { nativeElement: unknown }, label: string) =>
    element(fixture).querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const buttonText = (fixture: { nativeElement: unknown }, text: string) =>
    [...element(fixture).querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;

  it('shows nothing without a draft', async () => {
    const { fixture } = await render();
    expect(element(fixture).querySelector('.banner')).toBeNull();
  });

  it('lists every draft found, with its name and time', async () => {
    leaveDraft('a', 'order.saga.yaml');
    leaveDraft('b', 'payment.saga.yaml');
    const { fixture } = await render();
    const banner = element(fixture).querySelector('.banner')!;
    expect(banner.getAttribute('role')).toBe('status');
    const items = [...banner.querySelectorAll('li')].map((li) => li.textContent);
    expect(items).toHaveLength(2);
    expect(items[0]).toContain('Unsaved changes to order.saga.yaml from');
    expect(items[1]).toContain('payment.saga.yaml');
  });

  it('Restore opens that draft as a tab and the others stay listed', async () => {
    leaveDraft('a', 'order.saga.yaml');
    leaveDraft('b', 'payment.saga.yaml');
    const { fixture, registry } = await render();

    button(fixture, 'Restore payment.saga.yaml').click();
    await fixture.whenStable();

    expect(registry.documents().map((d) => d.id)).toEqual(['b']);
    expect(element(fixture).querySelectorAll('li')).toHaveLength(1);
    expect(button(fixture, 'Restore order.saga.yaml')).not.toBeNull();
  });

  it('Restore all opens a tab per draft and removes the banner', async () => {
    leaveDraft('a');
    leaveDraft('b');
    const { fixture, registry } = await render();

    buttonText(fixture, 'Restore all').click();
    await fixture.whenStable();

    expect(registry.documents().map((d) => d.id)).toEqual(['a', 'b']);
    expect(element(fixture).querySelector('.banner')).toBeNull();
  });

  it('Discard all removes every draft and the banner', async () => {
    leaveDraft('a');
    leaveDraft('b');
    const { fixture, registry } = await render();

    buttonText(fixture, 'Discard all').click();
    await fixture.whenStable();

    expect(element(fixture).querySelector('.banner')).toBeNull();
    expect(storedKeys()).toEqual([]);
    expect(registry.documents()).toEqual([]);
  });

  it('offers only Discard for a draft that could not be read', async () => {
    localStorage.setItem(draftKey('bad'), 'oops {');
    const { fixture } = await render();
    const item = element(fixture).querySelector('li')!;
    expect(item.textContent).toContain('could not be read');
    expect(item.querySelectorAll('button')).toHaveLength(1);

    button(fixture, 'Discard the unreadable draft').click();
    await fixture.whenStable();

    expect(element(fixture).querySelector('.banner')).toBeNull();
    expect(storedKeys()).toEqual([]);
  });
});
