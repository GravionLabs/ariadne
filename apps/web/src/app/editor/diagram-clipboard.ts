import { Injectable } from '@angular/core';
import { edits } from '@ariadne/core';

/**
 * What `Ctrl+C` took, for all open documents, so it can be pasted into another tab. Kept in the
 * page, not on the system clipboard: nothing to ask permission for, and other programs keep theirs.
 * Inside a host, a copy of one of its other editors arrives here too (`EmbeddedSync`).
 */
@Injectable({ providedIn: 'root' })
export class DiagramClipboard {
  content: edits.Fragment | null = null;
}
