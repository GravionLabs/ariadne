import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  effect,
  inject,
  linkedSignal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { DocumentRegistry } from './document-registry';
import { documentShortcutCode } from './document-shortcut';
import { EditorHost } from './host/editor-host';
import { Icon } from './editor/icon';
import { DiagramDocument } from './storage/diagram-document';
import { UnsavedDialog } from './unsaved-dialog';

/** One tab per open document (ADR 0025): switch with a click or the keyboard, close with a button. */
@Component({
  selector: 'app-tab-bar',
  imports: [Icon, UnsavedDialog],
  host: { '(window:keydown)': 'onWindowKeydown($event)' },
  templateUrl: './tab-bar.html',
  styleUrl: './tab-bar.scss',
})
export class TabBar {
  protected readonly registry = inject(DocumentRegistry);
  protected readonly embedded = inject(EditorHost).embedded;
  private readonly injector = inject(Injector);
  private readonly unsaved = viewChild.required(UnsavedDialog);
  private readonly tabs = viewChildren<ElementRef<HTMLButtonElement>>('tab');

  constructor() {
    // A tab that is out of sight (a long strip scrolls) comes into view when it becomes the active one.
    effect(() => {
      const id = this.registry.activeId();
      afterNextRender(
        () => this.tab(id)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }),
        {
          injector: this.injector,
        },
      );
    });
  }

  /** The tab that holds the tab stop (roving focus); it follows the active document. */
  protected readonly focusId = linkedSignal(() => this.registry.activeId());

  protected file(id: string): DiagramDocument {
    return this.registry
      .documents()
      .find((d) => d.id === id)!
      .injector.get(DiagramDocument);
  }

  protected label(id: string): string {
    const file = this.file(id);
    return file.dirty() ? `${file.name()}, Unsaved changes` : file.name();
  }

  protected activate(id: string): void {
    this.registry.activate(id);
    this.focusId.set(id);
  }

  /**
   * Closes a document; a dirty one asks first (Save writes and then closes, Discard closes, Cancel
   * keeps it), and the last one leaves an empty untitled document.
   */
  protected async close(id: string): Promise<void> {
    const file = this.file(id);
    if (file.dirty()) {
      const choice = await this.unsaved().ask(file.name());
      if (choice === 'cancel') return;
      // A save that fails or is cancelled keeps the document, shown, so that its error is seen.
      if (choice === 'save' && !(await file.save())) {
        this.activate(id);
        return;
      }
    }
    this.registry.close(id);
    if (this.registry.documents().length === 0) this.registry.open();
    this.focusId.set(this.registry.activeId());
    afterNextRender(() => this.tab(this.focusId())?.focus(), { injector: this.injector });
  }

  /**
   * Alt+1..8 show tab n, Alt+9 the last tab (as in browsers), Alt+PageUp / Alt+PageDown the previous
   * / next one (around the ends), Alt+W closes the active tab.
   */
  protected onWindowKeydown(event: KeyboardEvent): void {
    if (this.embedded) return;
    const code = documentShortcutCode(event);
    if (!code) return;
    const ids = this.registry.documents().map((d) => d.id);
    const current = this.registry.activeId();
    let target: string | undefined;
    const digit = /^Digit([1-9])$/.exec(code);
    if (digit) {
      const n = Number(digit[1]);
      target = n === 9 ? ids[ids.length - 1] : ids[n - 1];
    } else if (code === 'PageUp' || code === 'PageDown') {
      const step = code === 'PageUp' ? -1 : 1;
      target = ids[(ids.indexOf(current ?? '') + step + ids.length) % ids.length];
    } else if (code === 'KeyW') {
      event.preventDefault();
      if (current) void this.close(current);
      return;
    } else {
      return;
    }
    event.preventDefault();
    if (target) this.activate(target);
  }

  protected onKeydown(event: KeyboardEvent, id: string): void {
    const ids = this.registry.documents().map((d) => d.id);
    const index = ids.indexOf(id);
    let target: string | undefined;
    switch (event.key) {
      case 'ArrowRight':
        target = ids[(index + 1) % ids.length];
        break;
      case 'ArrowLeft':
        target = ids[(index - 1 + ids.length) % ids.length];
        break;
      case 'Home':
        target = ids[0];
        break;
      case 'End':
        target = ids[ids.length - 1];
        break;
      case 'Delete':
        event.preventDefault();
        void this.close(id);
        return;
      default:
        return;
    }
    event.preventDefault();
    this.activate(target);
    this.tab(target)?.focus();
  }

  /** Middle click closes, as in an editor; the wheel scrolls the strip sideways. */
  protected onAuxClick(event: MouseEvent, id: string): void {
    if (event.button !== 1) return;
    event.preventDefault();
    void this.close(id);
  }

  protected onWheel(event: WheelEvent): void {
    if (event.deltaX !== 0 || event.deltaY === 0) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).scrollLeft += event.deltaY;
  }

  private tab(id: string | null): HTMLButtonElement | undefined {
    return this.tabs()
      .map((t) => t.nativeElement)
      .find((t) => t.dataset['id'] === id);
  }
}
