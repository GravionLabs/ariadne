import { Injectable, computed, signal } from '@angular/core';

export type GridSize = 'dense' | 'normal' | 'wide';

/** The gap between two dots in canvas units; Normal is the gap the canvas always had. */
export const GRID_GAPS: Record<GridSize, number> = { dense: 10, normal: 20, wide: 40 };

/** Dots closer than this many screen pixels are hidden instead of turning into a haze. */
export const MIN_DOT_SPACING = 8;

const SHOWN_KEY = 'ariadne.grid';
const SIZE_KEY = 'ariadne.grid-size';

/**
 * The canvas grid, a per-user view preference (not part of a diagram file): shown or hidden and
 * how dense. It is root-provided, so every open document shares it, and it is remembered in
 * `localStorage` like the theme. Anything unreadable falls back to shown and Normal.
 */
@Injectable({ providedIn: 'root' })
export class GridPreference {
  readonly shown = signal(readShown());
  readonly size = signal(readSize());
  /** Gap between dots in canvas units. */
  readonly gap = computed(() => GRID_GAPS[this.size()]);

  setShown(shown: boolean): void {
    this.shown.set(shown);
    remember(SHOWN_KEY, shown ? '1' : '0');
  }

  setSize(size: GridSize): void {
    this.size.set(size);
    remember(SIZE_KEY, size);
  }

  /** Whether the dots are far enough apart on screen at this canvas scale. */
  visibleAt(scale: number): boolean {
    return this.shown() && this.gap() * scale >= MIN_DOT_SPACING;
  }
}

function readShown(): boolean {
  return read(SHOWN_KEY) !== '0';
}

function readSize(): GridSize {
  const value = read(SIZE_KEY);
  return value === 'dense' || value === 'wide' ? value : 'normal';
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered: fine.
  }
}
