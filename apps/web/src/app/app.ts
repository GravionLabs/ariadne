import { NgComponentOutlet } from '@angular/common';
import { Component, inject } from '@angular/core';
import { DemoNotice } from './demo-notice';
import { DocumentRegistry } from './document-registry';
import { DraftBanner } from './draft-banner';
import { Editor } from './editor/editor';
import { ErrorBanner } from './error-banner';

@Component({
  imports: [NgComponentOutlet, DemoNotice, DraftBanner, ErrorBanner],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  protected readonly registry = inject(DocumentRegistry);
  protected readonly editor = Editor;
}
