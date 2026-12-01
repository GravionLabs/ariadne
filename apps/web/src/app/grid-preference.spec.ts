import { TestBed } from '@angular/core/testing';
import { GRID_GAPS, GridPreference, MIN_DOT_SPACING } from './grid-preference';

describe('GridPreference', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  const create = () => TestBed.inject(GridPreference);

  it('shows the Normal grid by default', () => {
    const grid = create();
    expect(grid.shown()).toBe(true);
    expect(grid.size()).toBe('normal');
    expect(grid.gap()).toBe(GRID_GAPS.normal);
  });

  it('sets the gap for each size: Dense half, Wide double', () => {
    const grid = create();
    grid.setSize('dense');
    expect(grid.gap()).toBe(GRID_GAPS.normal / 2);
    grid.setSize('wide');
    expect(grid.gap()).toBe(GRID_GAPS.normal * 2);
  });

  it('restores both choices from storage', () => {
    localStorage.setItem('ariadne.grid', '0');
    localStorage.setItem('ariadne.grid-size', 'wide');
    const grid = create();
    expect(grid.shown()).toBe(false);
    expect(grid.size()).toBe('wide');
  });

  it('remembers a change for the next start', () => {
    const grid = create();
    grid.setShown(false);
    grid.setSize('dense');
    expect(localStorage.getItem('ariadne.grid')).toBe('0');
    expect(localStorage.getItem('ariadne.grid-size')).toBe('dense');
  });

  it('falls back to shown and Normal for invalid stored values', () => {
    localStorage.setItem('ariadne.grid', 'maybe');
    localStorage.setItem('ariadne.grid-size', 'huge');
    const grid = create();
    expect(grid.shown()).toBe(true);
    expect(grid.size()).toBe('normal');
  });

  it('hides the dots closer than 8 screen pixels and never shows them when off', () => {
    const grid = create();
    expect(grid.visibleAt(MIN_DOT_SPACING / GRID_GAPS.normal)).toBe(true);
    expect(grid.visibleAt(MIN_DOT_SPACING / GRID_GAPS.normal - 0.01)).toBe(false);
    grid.setSize('dense');
    expect(grid.visibleAt(0.5)).toBe(false);
    expect(grid.visibleAt(1)).toBe(true);
    grid.setShown(false);
    expect(grid.visibleAt(1)).toBe(false);
  });
});
