import {
  AfterViewInit,
  Component,
  ElementRef,
  computed,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { DiagramStore } from '../model/diagram-store';
import { Icon } from './icon';
import { searchDiagram } from './search';

/**
 * The search over the diagram (`Ctrl+F`): counts the hits while typing; Enter and Shift+Enter go to
 * the next and the previous one, which the editor selects and brings into view. The focus stays in
 * the field until Esc or the close button.
 */
@Component({
  selector: 'app-search-field',
  imports: [Icon],
  host: { role: 'search', '(keydown)': 'onKeydown($event)' },
  templateUrl: './search-field.html',
  styleUrl: './search-field.scss',
})
export class SearchField implements AfterViewInit {
  private readonly store = inject(DiagramStore);

  /** The id of the state or transition to show. */
  readonly picked = output<string>();
  readonly closed = output<void>();

  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');
  protected readonly query = signal('');
  protected readonly hits = computed(() => searchDiagram(this.store.diagram(), this.query()));
  /** The hit last gone to, by id: an edit can add or remove hits before it. */
  private readonly current = signal<string | null>(null);

  protected readonly status = computed(() => {
    if (!this.query().trim()) return '';
    const count = this.hits().length;
    if (count === 0) return 'No hits';
    const index = this.hits().indexOf(this.current() ?? '');
    const hits = count === 1 ? 'hit' : 'hits';
    return index < 0 ? `${count} ${hits}` : `${index + 1} of ${count} ${hits}`;
  });

  ngAfterViewInit(): void {
    this.focus();
  }

  /** Puts the keyboard into the field with its text selected, so that typing replaces it. */
  focus(): void {
    const input = this.field().nativeElement;
    input.focus();
    input.select();
  }

  protected type(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    this.current.set(null);
  }

  /** Goes `by` hits on from the current one, around the ends. */
  protected step(by: 1 | -1): void {
    const hits = this.hits();
    if (hits.length === 0) return;
    const at = hits.indexOf(this.current() ?? '');
    const next = at < 0 ? (by > 0 ? 0 : hits.length - 1) : (at + by + hits.length) % hits.length;
    this.current.set(hits[next]);
    this.picked.emit(hits[next]);
  }

  protected onKeydown(event: KeyboardEvent): void {
    // An input method uses Enter and Esc for its own suggestions.
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closed.emit();
    } else if (event.key === 'Enter' && event.target === this.field().nativeElement) {
      event.preventDefault();
      this.step(event.shiftKey ? -1 : 1);
    } else if ((event.ctrlKey || event.metaKey) && event.key?.toLowerCase() === 'f') {
      // Pressed again: stay in this search instead of the browser's.
      event.preventDefault();
      this.focus();
    }
  }
}
