import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';

export type LeftPanel = 'messages' | 'walkthrough' | 'path';

export interface Viewport {
  scale: number;
  position: { x: number; y: number };
}

interface DocumentViewState {
  /** Where the canvas was when the editor went away; `null` before the first show: fit then. */
  viewport: Viewport | null;
  /** The layout options the canvas last showed; a remount with the same key needs no fit. */
  layoutKey: string | null;
  /** The panel on the left of the canvas; it belongs to the walkthrough or path that is running. */
  leftPanel: LeftPanel | null;
}

/**
 * What the editor shows of a document beyond its content, kept in the document injector: the
 * editor is created anew on every tab switch and must come back as it was left. Not persisted.
 */
export const DocumentView = signalStore(
  withState<DocumentViewState>({ viewport: null, layoutKey: null, leftPanel: null }),
  withMethods((store) => ({
    remember(viewport: Viewport | null, layoutKey: string | null): void {
      patchState(store, { viewport, layoutKey });
    },

    setLeftPanel(leftPanel: LeftPanel | null): void {
      patchState(store, { leftPanel });
    },
  })),
);

export type DocumentView = InstanceType<typeof DocumentView>;
