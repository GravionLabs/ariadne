import { Provider } from '@angular/core';
import { DiagramExport } from './export/diagram-export';
import { EmbeddedSync } from './host/embedded-sync';
import { DocumentStart } from './document-start';
import { DiagramStore } from './model/diagram-store';
import { DiagramDocument } from './storage/diagram-document';
import { DraftStore } from './storage/draft-store';

/**
 * The providers of one open document: its stores and the services that work on them. The
 * `DocumentRegistry` creates one injector from them per document.
 */
export function documentProviders(): Provider[] {
  return [DiagramStore, DiagramDocument, DiagramExport, DraftStore, EmbeddedSync, DocumentStart];
}
