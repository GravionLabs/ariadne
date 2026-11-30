import {
  EnvironmentInjector,
  Injectable,
  ProviderToken,
  computed,
  createEnvironmentInjector,
  inject,
  signal,
} from '@angular/core';
import { DiagramDocument } from './storage/diagram-document';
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
  private nextId = 1;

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

  /** Opens an empty document and makes it the active one. */
  open(): OpenDocument {
    const document: OpenDocument = {
      id: `doc-${this.nextId++}`,
      kind: 'saga',
      injector: createEnvironmentInjector(documentProviders(), this.parent),
    };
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
    documents[index].injector.destroy();
  }

  /** The active document's instance of `token`; a root consumer reads document state through this. */
  activeGet<T>(token: ProviderToken<T>): T | null {
    return this.active()?.injector.get(token) ?? null;
  }
}
