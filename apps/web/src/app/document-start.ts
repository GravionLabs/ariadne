import { Injectable } from '@angular/core';

/**
 * What the shell asks the editor of a new document to show once it is there: the example path of a
 * sample opened with `?sample=order&path=example`. The editor takes it once, when it is created.
 */
@Injectable()
export class DocumentStart {
  private path: string | null = null;

  /** Asks for `text` to be shown as a path. */
  showPath(text: string): void {
    this.path = text;
  }

  /** The path to show, once; `null` when there is none. */
  takePath(): string | null {
    const path = this.path;
    this.path = null;
    return path;
  }
}
