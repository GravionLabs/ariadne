import { Injectable, inject, signal } from '@angular/core';
import { DocumentRegistry, OpenDocument } from '../document-registry';
import { DiagramStore } from '../model/diagram-store';
import { DiagramDocument } from './diagram-document';
import { newDocumentId } from '../document-id';
import { AppErrors } from '../error-handler';
import { EditorHost } from '../host/editor-host';
import {
  DRAFT_PREFIX,
  Draft,
  LEGACY_DRAFT_KEY,
  draftKey,
  parseDraft,
  removeStored,
  writeDraft,
} from './draft-store';

/** A draft an earlier session left: one that was read, or one that could not be. */
export interface FoundDraft {
  /** The storage key it was found under. */
  key: string;
  /** The draft; `null` when the record cannot be read (it can still be discarded). */
  draft: Draft | null;
}

/**
 * The drafts an earlier session left behind (a crash, a closed tab, a reload): at start it scans
 * `localStorage` for `ariadne:draft:*` and holds what it found for the user to restore or discard.
 * A restored draft opens as a document of its own that keeps the draft's id, so it keeps writing
 * under the same key. A record that cannot be read is reported and can still be discarded.
 *
 * The draft of the single-document versions (`ariadne:draft`) is moved to a key of its own on the
 * way. Not in a host (VS Code): its hot exit keeps the documents, so nothing is found.
 */
@Injectable({ providedIn: 'root' })
export class DraftRecovery {
  private readonly registry = inject(DocumentRegistry);
  private readonly errors = inject(AppErrors);

  /** The drafts from the last session, until restored or discarded. */
  readonly found = signal<readonly FoundDraft[]>([]);

  constructor() {
    if (inject(EditorHost).embedded) return;
    this.found.set(this.scan());
  }

  /** Opens a draft as an unsaved document in a tab of its own. */
  restore(item: FoundDraft): void {
    this.take(item);
    const { draft } = item;
    if (!draft) return;
    // A draft that could not be moved off the old key must not be found again.
    if (item.key !== draftKey(draft.id)) removeStored(item.key);
    const open = this.registry.documents().find((d) => d.id === draft.id);
    if (open) {
      this.registry.activate(open.id);
      return;
    }
    const start = this.pristineStart();
    this.registry.open({ id: draft.id, diagram: draft.diagram, name: draft.name });
    if (start) this.registry.close(start.id);
  }

  /** The only open document, when it is the untouched one the app started with. */
  private pristineStart(): OpenDocument | null {
    const [only, ...rest] = this.registry.documents();
    if (!only || rest.length > 0) return null;
    const file = only.injector.get(DiagramDocument);
    const untouched =
      !file.dirty() && file.file() === null && !only.injector.get(DiagramStore).canUndo();
    return untouched ? only : null;
  }

  /** Throws a draft away. */
  discard(item: FoundDraft): void {
    this.take(item);
    removeStored(item.key);
  }

  restoreAll(): void {
    for (const item of this.found()) this.restore(item);
  }

  discardAll(): void {
    for (const item of this.found()) this.discard(item);
  }

  private take(item: FoundDraft): void {
    this.found.update((all) => all.filter((f) => f !== item));
  }

  private scan(): FoundDraft[] {
    const open = new Set(this.registry.documents().map((d) => d.id));
    let keys: string[];
    try {
      keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '');
    } catch {
      return [];
    }
    const found: FoundDraft[] = [];
    for (const key of keys.filter((k) => k.startsWith(DRAFT_PREFIX)).sort()) {
      const id = key.slice(DRAFT_PREFIX.length);
      if (!open.has(id)) found.push(this.read(key, id));
    }
    const legacy = this.migrateLegacy();
    return legacy ? [...found, legacy] : found;
  }

  /** The draft of an earlier version, written under a new id and removed from the old key. */
  private migrateLegacy(): FoundDraft | null {
    let raw: string | null;
    try {
      raw = localStorage.getItem(LEGACY_DRAFT_KEY);
    } catch {
      return null;
    }
    if (raw === null) return null;
    const item = this.read(LEGACY_DRAFT_KEY, '', raw);
    if (!item.draft) return item;
    const id = newDocumentId();
    const draft = { ...item.draft, id };
    // Only when the new key is safe is the old one let go.
    if (!writeDraft(id, draft)) return { key: LEGACY_DRAFT_KEY, draft };
    removeStored(LEGACY_DRAFT_KEY);
    return { key: draftKey(id), draft };
  }

  private read(key: string, id: string, stored?: string): FoundDraft {
    try {
      const raw = stored ?? localStorage.getItem(key);
      if (raw === null) throw new Error('it is gone');
      return { key, draft: parseDraft(id, raw) };
    } catch (e) {
      this.errors.report(`A saved draft could not be read (${key}): ${(e as Error).message}`);
      return { key, draft: null };
    }
  }
}
