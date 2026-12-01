import { Provider } from '@angular/core';
import { DOCUMENT_ID } from './document-id';
import { DiagramExport } from './export/diagram-export';
import { EmbeddedSync } from './host/embedded-sync';
import { DocumentStart } from './document-start';
import { DiagramLayout } from './editor/diagram-layout';
import { DocumentView } from './editor/document-view';
import { EditorStore } from './editor/editor-store';
import { PathStore } from './editor/path-store';
import { WalkthroughStore } from './editor/walkthrough-store';
import { DiagramStore } from './model/diagram-store';
import { DiagramDocument } from './storage/diagram-document';
import { DraftStore } from './storage/draft-store';

/**
 * The providers of one open document: its stores and the services that work on them, and the
 * editor state (selection, walkthrough, path, viewport) that must survive the editor being
 * recreated on a tab switch. The `DocumentRegistry` creates one injector from them per document,
 * `id` being the document's id.
 */
export function documentProviders(id: string): Provider[] {
  return [
    { provide: DOCUMENT_ID, useValue: id },
    DiagramStore,
    DiagramDocument,
    DiagramExport,
    DraftStore,
    EmbeddedSync,
    DocumentStart,
    DiagramLayout,
    EditorStore,
    PathStore,
    WalkthroughStore,
    DocumentView,
  ];
}
