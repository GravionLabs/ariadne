import { PANEL_FEATURES, parseFeatures } from './features';

describe('parseFeatures', () => {
  it('reads space and comma separated names, in a fixed order', () => {
    expect(parseFeatures('problems  walkthrough')).toEqual(['walkthrough', 'problems']);
    expect(parseFeatures('messages,problems')).toEqual(['messages', 'problems']);
  });

  it('reads events, which has no panel of its own', () => {
    expect(parseFeatures('events walkthrough')).toEqual(['walkthrough', 'events']);
    expect(PANEL_FEATURES).not.toContain('events');
  });

  it('ignores unknown names and accepts lists, null and nothing', () => {
    expect(parseFeatures('walkthrough editing')).toEqual(['walkthrough']);
    expect(parseFeatures(['messages', 'x'])).toEqual(['messages']);
    expect(parseFeatures(null)).toEqual([]);
    expect(parseFeatures(undefined)).toEqual([]);
    expect(parseFeatures('')).toEqual([]);
  });
});
