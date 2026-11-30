import {
  ApplicationConfig,
  ErrorHandler,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { DocumentRegistry } from './document-registry';
import { AppErrorHandler } from './error-handler';
import { BrowserFileStorage } from './storage/browser-file-storage';
import { FileStorage } from './storage/file-storage';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    { provide: ErrorHandler, useClass: AppErrorHandler },
    // The app starts with one untitled document.
    provideAppInitializer(() => void inject(DocumentRegistry).open()),
    { provide: FileStorage, useClass: BrowserFileStorage },
  ],
};
