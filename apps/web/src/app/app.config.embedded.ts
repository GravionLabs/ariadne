import {
  ApplicationConfig,
  ErrorHandler,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { DocumentRegistry } from './document-registry';
import { AppErrorHandler } from './error-handler';
import { EmbeddedSync } from './host/embedded-sync';
import { EditorHost } from './host/editor-host';
import { VsCodeEditorHost } from './host/vscode-editor-host';
import { FileStorage } from './storage/file-storage';
import { NoFileStorage } from './storage/no-file-storage';

/** The `embedded` build (angular.json): the editor in the VS Code webview, replacing `app.config.ts`. */
export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    { provide: ErrorHandler, useClass: AppErrorHandler },
    // The one document exists before the host's first message can arrive: open it, listen, then say `ready`.
    provideAppInitializer(() => inject(DocumentRegistry).open().injector.get(EmbeddedSync).start()),
    // A factory, not `useClass`: a subclass would inherit the default provider of EditorHost.
    { provide: EditorHost, useFactory: () => new VsCodeEditorHost() },
    // The host owns the files; the file actions are not shown.
    { provide: FileStorage, useClass: NoFileStorage },
  ],
};
