import { NgComponentOutlet } from '@angular/common';
import { Component, effect, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { DemoNotice } from './demo-notice';
import { DocumentRegistry } from './document-registry';
import { DraftBanner } from './draft-banner';
import { Editor } from './editor/editor';
import { ErrorBanner } from './error-banner';
import { EditorHost } from './host/editor-host';
import { DiagramDocument } from './storage/diagram-document';
import { TabBar } from './tab-bar';

@Component({
  imports: [NgComponentOutlet, DemoNotice, DraftBanner, ErrorBanner, TabBar],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  protected readonly registry = inject(DocumentRegistry);
  protected readonly editor = Editor;

  constructor() {
    const title = inject(Title);
    // The window title follows the active document; the webview of an embedded editor has none.
    if (!inject(EditorHost).embedded) {
      effect(() => {
        const name = this.registry.active()?.injector.get(DiagramDocument).name();
        title.setTitle(name ? `${name} – Ariadne` : 'Ariadne');
      });
    }
  }
}
