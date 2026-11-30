import { CdkConnectedOverlay, CdkOverlayOrigin, ConnectedPosition } from '@angular/cdk/overlay';
import { Component, Injector, afterNextRender, computed, inject, signal } from '@angular/core';
import { GridPreference, GridSize } from '../grid-preference';
import { Icon } from './icon';

const SIZES: readonly { id: GridSize; label: string }[] = [
  { id: 'dense', label: 'Dense' },
  { id: 'normal', label: 'Normal' },
  { id: 'wide', label: 'Wide' },
];

/**
 * The toolbox's grid menu (#644): show or hide the canvas dots and choose how far apart they are.
 * A per-user view preference shared by all documents, not part of a diagram file. Unlike the
 * layout menu it stays open after a choice, so the grid can be tuned while looking at it.
 */
@Component({
  selector: 'app-grid-menu',
  imports: [CdkConnectedOverlay, CdkOverlayOrigin, Icon],
  templateUrl: './grid-menu.html',
  styleUrl: './grid-menu.scss',
})
export class GridMenu {
  protected readonly grid = inject(GridPreference);
  private readonly injector = inject(Injector);

  protected readonly sizes = SIZES;
  protected readonly isOpen = signal(false);
  protected readonly positions: ConnectedPosition[] = [
    { originX: 'center', originY: 'top', overlayX: 'center', overlayY: 'bottom', offsetY: -8 },
    { originX: 'center', originY: 'bottom', overlayX: 'center', overlayY: 'top', offsetY: 8 },
  ];
  protected readonly summary = computed(() => {
    const size = SIZES.find((s) => s.id === this.grid.size())?.label ?? 'Normal';
    return this.grid.shown() ? `Grid: shown, ${size.toLowerCase()}` : 'Grid: hidden';
  });

  protected toggle(): void {
    this.isOpen.update((open) => !open);
    if (this.isOpen()) {
      afterNextRender(
        () => document.querySelector<HTMLElement>('.grid-menu [role=menuitemcheckbox]')?.focus(),
        { injector: this.injector },
      );
    }
  }

  protected close(): void {
    this.isOpen.set(false);
  }

  protected onOverlayKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') return this.close();
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const items = [
      ...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role^=menuitem]'),
    ];
    const next = items.indexOf(document.activeElement as HTMLElement) + step;
    items[(next + items.length) % items.length]?.focus();
  }
}
