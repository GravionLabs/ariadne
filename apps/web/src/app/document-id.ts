import { InjectionToken } from '@angular/core';

/** The id of the document an injector belongs to; it names the document's draft in storage. */
export const DOCUMENT_ID = new InjectionToken<string>('DOCUMENT_ID');

/** A new document id; random, so it is not one a draft of an earlier session already has. */
export function newDocumentId(): string {
  return `doc-${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;
}
