import { NgComponentOutlet } from '@angular/common';
import { Component, effect, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { DemoNotice } from './demo-notice';
import { DocumentRegistry } from './document-registry';
import { DraftBanner } from './draft-banner';
import { Editor } from './editor/editor';
import { ErrorBanner } from './error-banner';
import { FileActions } from './file-actions';
import { EditorHost } from './host/editor-host';
import { DiagramDocument } from './storage/diagram-document';
import { TabBar } from './tab-bar';

@Component({
  imports: [NgComponentOutlet, DemoNotice, DraftBanner, ErrorBanner, FileActions, TabBar],
  host: { '(window:beforeunload)': 'onBeforeUnload($event)' },
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  protected readonly registry = inject(DocumentRegistry);
  protected readonly editor = Editor;
  private readonly embedded = inject(EditorHost).embedded;

  /** Leaving the page with unsaved changes in any document asks first (not in a host, which owns the files). */
  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    if (!this.embedded && this.registry.anyDirty()) event.preventDefault();
  }

  constructor() {
    const title = inject(Title);
    // The window title follows the active document; the webview of an embedded editor has none.
    if (!this.embedded) {
      effect(() => {
        const name = this.registry.active()?.injector.get(DiagramDocument).name();
        title.setTitle(name ? `${name} – Ariadne` : 'Ariadne');
      });
    }
  }
}
