import { TestBed } from '@angular/core/testing';
import { GridPreference } from '../grid-preference';
import { GridMenu } from './grid-menu';

describe('GridMenu', () => {
  function setup() {
    localStorage.clear();
    const fixture = TestBed.createComponent(GridMenu);
    fixture.detectChanges();
    const grid = TestBed.inject(GridPreference);
    const trigger = () => fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    const item = (selector: string) =>
      document.querySelector<HTMLButtonElement>(`.grid-menu ${selector}`)!;
    const click = (button: HTMLButtonElement) => {
      button.click();
      fixture.detectChanges();
    };
    click(trigger());
    return { fixture, grid, trigger, item, click };
  }

  afterEach(() => {
    localStorage.clear();
    document.querySelector('.cdk-overlay-container')?.replaceChildren();
  });

  it('offers the Show grid checkbox and the three sizes', () => {
    const { item } = setup();
    expect(item('[role=menuitemcheckbox]').getAttribute('aria-checked')).toBe('true');
    const sizes = [...document.querySelectorAll('.grid-menu [role=menuitemradio]')];
    expect(sizes.map((s) => s.textContent?.trim())).toEqual(['Dense', 'Normal', 'Wide']);
    expect(item('[data-size=normal]').getAttribute('aria-checked')).toBe('true');
  });

  it('switches the grid off and keeps the menu open and the size selectable', () => {
    const { grid, trigger, item, click, fixture } = setup();
    click(item('[role=menuitemcheckbox]'));
    expect(grid.shown()).toBe(false);
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(trigger().getAttribute('aria-label')).toBe('Grid: hidden');
    click(item('[data-size=wide]'));
    fixture.detectChanges();
    expect(grid.size()).toBe('wide');
    expect(item('[data-size=wide]').getAttribute('aria-checked')).toBe('true');
    expect(grid.shown()).toBe(false);
  });

  it('describes the state on the button', () => {
    const { trigger, item, click } = setup();
    click(item('[data-size=dense]'));
    expect(trigger().getAttribute('aria-label')).toBe('Grid: shown, dense');
  });
});
