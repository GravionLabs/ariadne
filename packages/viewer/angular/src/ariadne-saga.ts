import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { isPlatformBrowser } from '@angular/common';
import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  effect,
  ElementRef,
  inject,
  input,
  output,
  PLATFORM_ID,
} from '@angular/core';
import type {
  AriadneSagaElement,
  PathStep,
  ResolvedPath,
  SagaEmphasis,
  SagaErrorDetail,
  SagaEventRequestDetail,
  SagaLoadDetail,
  SagaSelectDetail,
  SagaSelection,
  SagaWalkDetail,
  ViewerDirection,
  ViewerFeature,
  ViewerTheme,
  PathView,
} from '@gravionlabs/ariadne-viewer';

/**
 * `<ariadne-saga>` in Angular templates: the viewer's custom element with signal inputs and outputs.
 * The component's host *is* the element (register it once with `provideAriadneViewer()`), so there is
 * no wrapper element in the DOM.
 *
 * `url` is loaded with the host's `HttpClient` (interceptors, auth and base URLs apply), `source` is
 * the YAML or JSON text (the content decides, not the URL); `diagram` is a parsed object and wins over
 * both; `source` wins over `url`. On the server nothing is rendered or loaded; the
 * browser fills the element in after hydration.
 */
@Component({
  selector: 'ariadne-saga',
  // No markup of its own: the custom element is the host; an empty .html would only add a resource to the package.
  // oxlint-disable-next-line @angular-eslint/component-max-inline-declarations
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AriadneSaga {
  private readonly element = inject<ElementRef<AriadneSagaElement>>(ElementRef).nativeElement;
  private readonly http = inject(HttpClient);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  /** Where to load the `.saga.yaml` from, with `HttpClient`. */
  readonly url = input<string>();
  /** The saga as YAML or JSON text. */
  readonly source = input<string>();
  /** The saga as a parsed object (e.g. `await response.json()`); wins over `source` and `url`. */
  readonly diagram = input<unknown>();
  /** fetch's `credentials` mode for `url`; `include` sends cookies cross-origin (`withCredentials`). */
  readonly credentials = input<'omit' | 'same-origin' | 'include'>();
  /** Request headers of `url`, e.g. a bearer token (interceptors apply as well). */
  readonly headers = input<Record<string, string | string[]>>();
  /** Overrides the direction of the file. */
  readonly direction = input<ViewerDirection>();
  readonly theme = input<ViewerTheme>();
  /** Opt-in extras: `walkthrough`, `messages`, `problems`, `events`. */
  readonly features = input<readonly ViewerFeature[]>();
  /** States (id or name) and transitions (id) to pick out, e.g. where a running instance is. */
  readonly emphasis = input<SagaEmphasis | null>();
  /** The picked state or transition (setting it does not emit `selected`). */
  readonly selection = input<SagaSelection | null>();
  /** The steps a saga instance took; drawn on the diagram, updated as the instance moves on. */
  readonly path = input<readonly PathStep[] | null>();
  /** Keep what the path did not take at full strength. */
  readonly showUntaken = input(false, { transform: booleanAttribute });
  /** Where the path is shown: on the diagram (the default), as a timeline under it, or both. */
  readonly pathView = input<PathView>('diagram');
  /** The instance's correlation id; only passed on in `eventRequested`. */
  readonly correlationId = input<string | null>();

  /** The saga was read and drawn. */
  readonly loaded = output<SagaLoadDetail>();
  /** Nothing is shown: a failed request, an invalid file, or a newer format version. */
  readonly failed = output<SagaErrorDetail>();
  /** The user picked a state or transition, or cleared the selection. */
  readonly selected = output<SagaSelectDetail>();
  /** The walkthrough moved: its transitions and states. */
  readonly walkthroughChanged = output<SagaWalkDetail>();
  /** The `path` was resolved against the diagram: the transitions and the problems found. */
  readonly pathResolved = output<ResolvedPath>();
  /** With the feature `events`: the user picked an event to send. Ariadne sends nothing; the host does. */
  readonly eventRequested = output<SagaEventRequestDetail>();

  /** After a rejected request (no new `path`): offer the events again. */
  settle(): void {
    if (this.browser) this.element.settle();
  }

  constructor() {
    if (!this.browser) return;
    const el = this.element;
    const forward = <T>(type: string, emit: (detail: T) => void) =>
      el.addEventListener(type, (event) => emit((event as CustomEvent<T>).detail));
    forward('load', (d: SagaLoadDetail) => this.loaded.emit(d));
    forward('error', (d: SagaErrorDetail) => this.failed.emit(d));
    forward('select', (d: SagaSelectDetail) => this.selected.emit(d));
    forward('walkthrough', (d: SagaWalkDetail) => this.walkthroughChanged.emit(d));
    forward('pathresolved', (d: ResolvedPath) => this.pathResolved.emit(d));
    forward('eventrequested', (d: SagaEventRequestDetail) => this.eventRequested.emit(d));

    effect(() => (el.direction = this.direction() ?? null));
    effect(() => (el.theme = this.theme() ?? null));
    effect(() => (el.features = this.features() ?? null));
    effect(() => (el.emphasis = this.emphasis() ?? null));
    effect(() => {
      const selection = this.selection();
      if (selection !== undefined) el.selection = selection;
    });
    effect(() => (el.path = this.path() ?? null));
    effect(() => (el.showUntaken = this.showUntaken()));
    effect(() => (el.pathView = this.pathView()));
    effect(() => (el.correlationId = this.correlationId() ?? null));

    effect(() => (el.diagram = this.diagram() ?? null));

    effect((onCleanup) => {
      const source = this.source();
      const url = this.url();
      const given = this.diagram() != null;
      const headers = this.headers();
      const withCredentials = this.credentials() === 'include';
      if (source != null) {
        el.source = source;
        return;
      }
      el.source = null;
      if (given || !url) return;
      el.showLoading();
      const request = this.http
        .get(url, {
          responseType: 'text',
          withCredentials,
          headers: new HttpHeaders({
            Accept: 'application/json, application/yaml;q=0.9, */*;q=0.5',
            ...headers,
          }),
        })
        .subscribe({
          next: (text) => (el.source = text),
          error: (e: HttpErrorResponse) =>
            el.showError({
              kind: 'network',
              ...(e.status && { status: e.status }),
              message: e.status
                ? `${url} could not be loaded (${`${e.status} ${e.statusText}`.trim()}).`
                : `${url} could not be loaded: ${e.message}`,
            }),
        });
      onCleanup(() => request.unsubscribe());
    });
  }
}
