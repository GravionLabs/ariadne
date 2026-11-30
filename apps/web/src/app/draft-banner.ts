import { DatePipe } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { DocumentRegistry } from './document-registry';
import { DraftStore } from './storage/draft-store';

/** Offers the unsaved edits of an earlier session (a crash, a closed tab, a reload) back. */
@Component({
  selector: 'app-draft-banner',
  imports: [DatePipe],
  templateUrl: './draft-banner.html',
  styleUrl: './draft-banner.scss',
})
export class DraftBanner {
  private readonly registry = inject(DocumentRegistry);
  /** The active document's drafts; 
ull while none is open. */
  protected readonly drafts = computed(
    () => this.registry.active()?.injector.get(DraftStore) ?? null,
  );
}
