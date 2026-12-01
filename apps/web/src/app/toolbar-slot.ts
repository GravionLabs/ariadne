import { Injectable, TemplateRef, computed, signal } from '@angular/core';

/** What the mounted editor puts into the shell's toolbar; the templates keep the editor's context. */
export interface ToolbarTemplates {
  /** Next to the file actions: Generate, Export. */
  start: TemplateRef<unknown>;
  /** Notices and errors of the document, in front of the file name. */
  pills: TemplateRef<unknown>;
  /** The panel and view toggles at the right end. */
  tools: TemplateRef<unknown>;
}

@Injectable({ providedIn: 'root' })
export class ToolbarSlot {
  private readonly current = signal<{ owner: object; templates: ToolbarTemplates } | null>(null);
  readonly templates = computed(() => this.current()?.templates ?? null);

  set(owner: object, templates: ToolbarTemplates): void {
    this.current.set({ owner, templates });
  }

  /** Only the owner clears it: a new editor may have set its own before the old one is gone. */
  clear(owner: object): void {
    if (this.current()?.owner === owner) this.current.set(null);
  }
}
