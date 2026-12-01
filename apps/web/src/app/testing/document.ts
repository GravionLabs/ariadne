import { Provider } from '@angular/core';
import { documentProviders } from '../document-providers';

/** The providers of one document, for specs that need its stores in the test bed. */
export function provideDocument(id = 'doc-test'): Provider[] {
  return documentProviders(id);
}
