import { Provider } from '@angular/core';
import { DiagramExport } from '../export/diagram-export';
import { EmbeddedSync } from '../host/embedded-sync';
import { DiagramStore } from '../model/diagram-store';
import { DiagramDocument } from '../storage/diagram-document';
import { DraftStore } from '../storage/draft-store';

/**
 * The providers of one open document: its stores and the services that work on them. The
 * `DocumentRegistry` creates one injector from them per document; specs add them to the test bed.
 */
export function provideDocument(): Provider[] {
  return [DiagramStore, DiagramDocument, DiagramExport, DraftStore, EmbeddedSync];
}
