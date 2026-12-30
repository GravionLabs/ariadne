import { describe, expect, it } from 'vitest';
import { Diagram, DiagramEdge, DiagramNode } from './diagram';
import { compareDiagrams, DiagramChange } from './diagram-compare';

const state = (id: string, name: string, extra: Partial<DiagramNode> = {}): DiagramNode => ({
  id,
  type: 'state',
  name,
  ...extra,
});

const edge = (source: string, target: string, extra: Partial<DiagramEdge> = {}): DiagramEdge => ({
  id: `${source}-${target}-${extra.event ?? ''}-${extra.guard ?? ''}`,
  source,
  target,
  kind: 'forward',
  ...extra,
});

const diagram = (
  nodes: DiagramNode[] = [],
  edges: DiagramEdge[] = [],
  extra: Partial<Diagram> = {},
): Diagram => ({ direction: 'top-bottom', nodes, edges, ...extra });

const said = (changes: DiagramChange[]): string[] => changes.map((c) => c.describe());

/** The two states of the transition tests. */
const nodes = [state('a', 'Reserving'), state('b', 'Charging'), state('c', 'Shipping')];

describe('compareDiagrams', () => {
  it('finds nothing in two empty diagrams, or in one diagram and itself', () => {
    expect(compareDiagrams(diagram(), diagram())).toEqual({ structure: [], other: [] });
    const full = diagram(
      [state('a', 'A', { activities: [{ kind: 'command', name: 'X' }], ignores: ['E'] })],
      [edge('a', 'a', { event: 'Again' })],
    );
    expect(compareDiagrams(full, structuredClone(full))).toEqual({ structure: [], other: [] });
  });

  it('does not compare the ids of transitions, the order in the file or defaults written out', () => {
    const before = diagram(nodes, [
      edge('a', 'b', { event: 'Reserved' }),
      edge('b', 'c', { event: 'Charged' }),
    ]);
    const after = diagram(
      [...nodes].reverse(),
      [
        { ...edge('b', 'c', { event: 'Charged' }), id: 'x' },
        { ...edge('a', 'b', { event: 'Reserved' }), id: 'y' },
      ],
      {
        spacing: 'normal',
        events: [{ name: 'Reserved', messageType: 'Reserved', correlation: 'CorrelationId' }],
      },
    );
    expect(compareDiagrams(before, after)).toEqual({ structure: [], other: [] });
  });

  it('matches states by id: renamed, added and removed', () => {
    const { structure } = compareDiagrams(
      diagram([state('a', 'Reserving'), state('b', 'Charging')]),
      diagram([state('a', 'ReservingStock'), state('c', 'Shipping')]),
    );
    expect(said(structure)).toEqual([
      'State Reserving renamed to ReservingStock',
      'State Charging removed',
      'State Shipping added',
    ]);
    expect(structure[0]).toMatchObject({
      change: 'renamed',
      from: 'Reserving',
      to: 'ReservingStock',
    });
  });

  it('matches transitions by source, event and guard: a new target is a change', () => {
    const { structure } = compareDiagrams(
      diagram(nodes, [edge('a', 'b', { event: 'Reserved', guard: 'ok' })]),
      diagram(nodes, [edge('a', 'c', { event: 'Reserved', guard: 'ok' })]),
    );
    expect(said(structure)).toEqual([
      'Transition from Reserving on Reserved [ok]: target changed from Charging to Shipping',
    ]);
    expect(structure[0]).toMatchObject({ change: 'changed', from: 'Charging', to: 'Shipping' });
  });

  it('adds the ids when the old and the new target have the same name', () => {
    const final = (id: string): DiagramNode => ({ id, type: 'end', name: 'Final' });
    const all = [state('a', 'Shipping'), final('end-1'), final('end-2')];
    const { structure } = compareDiagrams(
      diagram(all, [edge('a', 'end-1', { event: 'Shipped' })]),
      diagram(all, [edge('a', 'end-2', { event: 'Shipped' })]),
    );
    expect(said(structure)).toEqual([
      'Transition from Shipping on Shipped: target changed from Final (end-1) to Final (end-2)',
    ]);
  });

  it('reports another event or guard as a removed and an added transition', () => {
    const { structure } = compareDiagrams(
      diagram(nodes, [edge('a', 'b', { event: 'Reserved', guard: 'small' })]),
      diagram(nodes, [edge('a', 'b', { event: 'Reserved', guard: 'large' })]),
    );
    expect(said(structure)).toEqual([
      'Transition Reserving → Charging on Reserved [small] removed',
      'Transition Reserving → Charging on Reserved [large] added',
    ]);
  });

  it('keeps transitions that share source, event and guard apart by their target', () => {
    const both = [edge('a', 'b', { event: 'E' }), edge('a', 'c', { event: 'E' })];
    expect(
      compareDiagrams(diagram(nodes, both), diagram(nodes, [...both].reverse())).structure,
    ).toEqual([]);
    expect(
      said(compareDiagrams(diagram(nodes, both), diagram(nodes, [both[1]!])).structure),
    ).toEqual(['Transition Reserving → Charging on E removed']);
    expect(
      said(compareDiagrams(diagram(nodes, [both[0]!]), diagram(nodes, both)).structure),
    ).toEqual(['Transition Reserving → Shipping on E added']);
  });

  it('reports the kind of a transition as structure, its event source as other', () => {
    const { structure, other } = compareDiagrams(
      diagram(nodes, [edge('a', 'b', { event: 'E' })]),
      diagram(nodes, [edge('a', 'b', { event: 'E', kind: 'compensation', eventSource: 'API' })]),
    );
    expect(said(structure)).toEqual([
      'Transition Reserving → Charging on E: kind changed from forward to compensation',
    ]);
    expect(said(other)).toEqual([
      'Transition Reserving → Charging on E: event source changed from none to API',
    ]);
  });

  it('reports added, removed and changed events', () => {
    const { structure } = compareDiagrams(
      diagram(nodes, [edge('a', 'b', { event: 'Old' }), edge('b', 'c', { event: 'Kept' })]),
      diagram(nodes, [edge('a', 'b', { event: 'New' }), edge('b', 'c', { event: 'Kept' })], {
        events: [{ name: 'Kept', messageType: 'KeptMessage', correlation: 'x => x.OrderId' }],
      }),
    );
    expect(said(structure.filter((c) => c.element === 'event'))).toEqual([
      'Event Old removed',
      'Event New added',
      'Event Kept: message type changed from Kept to KeptMessage',
      'Event Kept: correlation changed from CorrelationId to x => x.OrderId',
    ]);
  });

  it('reports what states do on entry: activities, requests, timers, slips and ignores', () => {
    const before = state('a', 'A', {
      activities: [{ kind: 'command', name: 'Reserve' }],
      requests: [{ name: 'Check', timeout: '5s' }],
      timers: [{ action: 'schedule', name: 'Expired', delay: '1m' }],
      routingSlips: [{ name: 'Fulfil', activities: [{ name: 'Pick' }] }],
      ignores: ['Late'],
    });
    const after = state('a', 'A', {
      activities: [{ kind: 'event', name: 'Reserve' }],
      requests: [{ name: 'Check', timeout: '9s' }, { name: 'Verify' }],
      timers: [{ action: 'schedule', name: 'Expired', delay: '2m' }],
      routingSlips: [{ name: 'Fulfil', activities: [{ name: 'Pick', compensates: true }] }],
      ignores: ['Early'],
    });
    const result = compareDiagrams(diagram([before]), diagram([after]));
    expect(said(result.structure.filter((c) => c.element !== 'event'))).toEqual([
      'State A no longer sends Reserve',
      'State A now publishes Reserve',
      'State A now makes request Verify',
      'Timer Expired of state A: delay changed from 1m to 2m',
      'Routing slip Fulfil of state A: itinerary changed from Pick to Pick (compensates)',
      'State A no longer ignores Late',
      'State A now ignores Early',
    ]);
    expect(said(result.other)).toEqual(['Request Check of state A: timeout changed from 5s to 9s']);
  });

  it('reports the removal of each of them, and lists what an added state does', () => {
    const busy = state('a', 'A', {
      requests: [{ name: 'Check' }],
      timers: [{ action: 'unschedule', name: 'Expired' }],
      routingSlips: [{ name: 'Fulfil', activities: [] }],
    });
    expect(said(compareDiagrams(diagram([busy]), diagram([state('a', 'A')])).structure)).toEqual([
      'State A no longer makes request Check',
      'State A no longer unschedules timer Expired',
      'State A no longer starts routing slip Fulfil',
    ]);
    expect(said(compareDiagrams(diagram(), diagram([busy])).structure)).toEqual([
      'State A added',
      'State A now makes request Check',
      'State A now unschedules timer Expired',
      'State A now starts routing slip Fulfil',
    ]);
  });

  it('reports a changed order of activities, but not of ignored events', () => {
    const activities = [
      { kind: 'command' as const, name: 'First' },
      { kind: 'command' as const, name: 'Second' },
    ];
    const { structure } = compareDiagrams(
      diagram([state('a', 'A', { activities, ignores: ['X', 'Y'] })]),
      diagram([state('a', 'A', { activities: [...activities].reverse(), ignores: ['Y', 'X'] })]),
    );
    expect(said(structure)).toEqual([
      'State A: order of the activities changed from send First, send Second to send Second, send First',
    ]);
  });

  it('counts an activity that is there twice', () => {
    const once = [{ kind: 'command' as const, name: 'Again' }];
    const { structure } = compareDiagrams(
      diagram([state('a', 'A', { activities: once })]),
      diagram([state('a', 'A', { activities: [...once, ...structuredClone(once)] })]),
    );
    expect(said(structure)).toEqual(['State A now sends Again']);
  });

  it('reports the type and compensation of a state as structure', () => {
    const { structure, other } = compareDiagrams(
      diagram([state('a', 'A')]),
      diagram([state('a', 'A', { type: 'join', compensation: { name: 'Undo' } })]),
    );
    expect(said(structure)).toEqual([
      'State A: type changed from state to join',
      'State A: compensation changed from none to Undo',
    ]);
    expect(other).toEqual([]);
  });

  it('lists direction, spacing, color, description, retry and timeout as other changes', () => {
    const { structure, other } = compareDiagrams(
      diagram([state('a', 'A', { compensation: { name: 'Undo' } })]),
      diagram(
        [
          state('a', 'A', {
            color: 'red',
            description: 'Waits.',
            retry: '3 times',
            timeout: '30s',
            compensation: { name: 'Undo', description: 'Gives back.' },
          }),
        ],
        [],
        {
          direction: 'left-right',
          spacing: 'compact',
          name: 'Order',
          description: 'Orders.',
          saga: { className: 'OrderStateMachine' },
        },
      ),
    );
    expect(structure).toEqual([]);
    expect(said(other)).toEqual([
      'State A: color changed from none to red',
      'State A: description changed from none to Waits.',
      'State A: retry changed from none to 3 times',
      'State A: timeout changed from none to 30s',
      'State A: compensation description changed from none to Gives back.',
      'Diagram: name changed from none to Order',
      'Diagram: description changed from none to Orders.',
      'Diagram: direction changed from top-bottom to left-right',
      'Diagram: spacing changed from normal to compact',
      'Diagram: class changed from none to OrderStateMachine',
    ]);
  });

  it('quotes the values of a diagram, not its own words', () => {
    const [change] = compareDiagrams(
      diagram([state('a', 'A')]),
      diagram([state('a', 'A', { color: 'red' })]),
    ).other;
    expect(change!.describe((v) => `<${v}>`)).toBe('State <A>: color changed from none to <red>');
  });
});
