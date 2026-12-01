import {
  EnvironmentInjector,
  Injectable,
  ProviderToken,
  afterNextRender,
  computed,
  createEnvironmentInjector,
  inject,
  signal,
} from '@angular/core';
import { Diagram } from '@ariadne/core';
import { DiagramDocument } from './storage/diagram-document';
import { DraftStore } from './storage/draft-store';
import { UNTITLED_NAME } from './storage/file-storage';
import { newDocumentId } from './document-id';
import { documentProviders } from './document-providers';

/** One open document. Its stores live in `injector` and die with it. */
export interface OpenDocument {
  id: string;
  /** What the document is; every document is a saga for now. */
  kind: 'saga';
  injector: EnvironmentInjector;
}

/**
 * The open documents and the one shown (ADR 0025). Each document has its own environment injector
 * with its own stores, so switching copies nothing: it only changes which injector the shell mounts
 * the editor with.
 */
@Injectable({ providedIn: 'root' })
export class DocumentRegistry {
  private readonly parent = inject(EnvironmentInjector);
  private readonly state = signal<{ documents: readonly OpenDocument[]; activeId: string | null }>({
    documents: [],
    activeId: null,
  });

  readonly documents = computed(() => this.state().documents);
  readonly activeId = computed(() => this.state().activeId);
  /** The document shown; `null` when none is open. */
  readonly active = computed(() => {
    const { documents, activeId } = this.state();
    return documents.find((d) => d.id === activeId) ?? null;
  });
  /** Whether any open document has unsaved changes. */
  readonly anyDirty = computed(() =>
    this.state().documents.some((d) => d.injector.get(DiagramDocument).dirty()),
  );

  /**
   * Opens a document and makes it the active one: an empty one, or with `diagram` (a restored
   * draft, unsaved, under `name`). `id` keeps a restored document's id, so it writes its draft under
   * the same key; without one, a new id is made that no open document has and that a draft left
   * by an earlier session is not likely to have.
   */
  open(options: { id?: string; diagram?: Diagram; name?: string } = {}): OpenDocument {
    const id = options.id ?? newDocumentId();
    if (this.state().documents.some((d) => d.id === id)) {
      throw new Error(`Document ${id} is already open.`);
    }
    const document: OpenDocument = {
      id,
      kind: 'saga',
      injector: createEnvironmentInjector(documentProviders(id), this.parent),
    };
    // Nothing else asks for it, and it has to watch the document from the start.
    document.injector.get(DraftStore);
    if (options.diagram) {
      document.injector
        .get(DiagramDocument)
        .openDraft(options.diagram, options.name ?? UNTITLED_NAME);
    }
    this.state.update(({ documents }) => ({
      documents: [...documents, document],
      activeId: document.id,
    }));
    return document;
  }

  activate(id: string): void {
    if (this.state().documents.some((d) => d.id === id)) {
      this.state.update((s) => ({ ...s, activeId: id }));
    }
  }

  /** Closes a document and destroys its stores; the neighbour becomes active if it was active. */
  close(id: string): void {
    const { documents, activeId } = this.state();
    const index = documents.findIndex((d) => d.id === id);
    if (index < 0) return;
    const rest = documents.filter((d) => d.id !== id);
    const next = activeId === id ? (rest[Math.min(index, rest.length - 1)]?.id ?? null) : activeId;
    this.state.set({ documents: rest, activeId: next });
    // The editor of the closed document is still mounted until the next render; destroying its
    // injector first makes the editor read destroyed stores.
    afterNextRender(() => documents[index].injector.destroy(), { injector: this.parent });
  }

  /** The active document's instance of `token`; a root consumer reads document state through this. */
  activeGet<T>(token: ProviderToken<T>): T | null {
    return this.active()?.injector.get(token) ?? null;
  }
}
