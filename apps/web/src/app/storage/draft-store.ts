import { DestroyRef, Injectable, effect, inject, untracked } from '@angular/core';
import { Diagram, parseDiagram, serializeDiagram } from '@ariadne/core';
import { DOCUMENT_ID } from '../document-id';
import { EditorHost } from '../host/editor-host';
import { DiagramStore } from '../model/diagram-store';
import { DiagramDocument } from './diagram-document';

/** What is kept of the unsaved edits of one document. */
interface DraftRecord {
  /** The id of the document; the key says the same. */
  id: string;
  yaml: string;
  /** The file name the diagram had. */
  name: string;
  /** When it was kept, ISO 8601. */
  savedAt: string;
}

/** A draft read from storage and checked. */
export interface Draft {
  id: string;
  diagram: Diagram;
  name: string;
  savedAt: string;
}

/** `localStorage` keys of the drafts start with this; the document's id follows. */
export const DRAFT_PREFIX = 'ariadne:draft:';
/** The one key of the single-document versions; read once, then written under a document id. */
export const LEGACY_DRAFT_KEY = 'ariadne:draft';
/** How long after the last edit the draft is written. */
export const DRAFT_DELAY_MS = 1000;

export const draftKey = (id: string): string => `${DRAFT_PREFIX}${id}`;

/** Reads a stored draft; throws if the text is not a draft. */
export function parseDraft(id: string, raw: string): Draft {
  const record = JSON.parse(raw) as Partial<DraftRecord> | null;
  if (
    typeof record?.yaml !== 'string' ||
    typeof record.name !== 'string' ||
    typeof record.savedAt !== 'string'
  ) {
    throw new Error('it is not a draft');
  }
  return { id, diagram: parseDiagram(record.yaml), name: record.name, savedAt: record.savedAt };
}

/** Writes a draft under the key of `id`; storage can be full or blocked, then nothing is kept. */
export function writeDraft(id: string, draft: Omit<Draft, 'id'>): boolean {
  const record: DraftRecord = {
    id,
    yaml: serializeDiagram(draft.diagram),
    name: draft.name,
    savedAt: draft.savedAt,
  };
  try {
    localStorage.setItem(draftKey(id), JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

/** Removes a key; blocked storage has nothing to remove. */
export function removeStored(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Blocked: nothing to remove.
  }
}

/**
 * Keeps the unsaved edits of one document in `localStorage` under `ariadne:draft:<id>`, so a crash,
 * a closed tab or a reload does not lose them: while the document has unsaved changes a draft is
 * written (one second after the last edit), and it is removed as soon as there is nothing unsaved
 * (saved, discarded, a new diagram, undone back to the saved state) or the document is closed. What
 * a session left behind is found and offered back by `DraftRecovery`.
 *
 * Not used in a host (VS Code): its hot exit keeps the document. Storage can be missing, full or
 * blocked (private windows): then nothing is kept.
 */
@Injectable()
export class DraftStore {
  private readonly file = inject(DiagramDocument);
  private readonly store = inject(DiagramStore);
  private readonly id = inject(DOCUMENT_ID);
  private readonly active = !inject(EditorHost).embedded;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    if (!this.active) return;
    effect(() => {
      const dirty = this.file.dirty();
      const diagram = this.store.diagram();
      const name = this.file.name();
      untracked(() => (dirty ? this.schedule(diagram, name) : this.clear()));
    });
    // Closing the document throws its edits away (the user was asked); a page that goes away
    // destroys nothing, so its draft stays for the next start.
    inject(DestroyRef).onDestroy(() => this.clear());
  }

  private schedule(diagram: Diagram, name: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(
      () => writeDraft(this.id, { diagram, name, savedAt: new Date().toISOString() }),
      DRAFT_DELAY_MS,
    );
  }

  /** Nothing is unsaved (any more): no draft. */
  private clear(): void {
    clearTimeout(this.timer);
    removeStored(draftKey(this.id));
  }
}
