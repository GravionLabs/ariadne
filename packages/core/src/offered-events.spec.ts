import orderSaga from '../../../docs/examples/order.saga.yaml?raw';
import { describe, expect, it } from 'vitest';
import { Diagram, DiagramEdge, DiagramNode } from './diagram';
import { parseDiagram } from './diagram-yaml';
import { offeredEvents } from './index';

const state = (id: string, extra: Partial<DiagramNode> = {}): DiagramNode => ({
  id,
  type: 'state',
  name: id,
  ...extra,
});

let edges = 0;
const on = (source: string, target: string, event?: string, guard?: string): DiagramEdge => ({
  id: `edge-${++edges}`,
  source,
  target,
  kind: 'forward',
  ...(event ? { event } : {}),
  ...(guard ? { guard } : {}),
});

const saga = (nodes: DiagramNode[], transitions: DiagramEdge[], extra: Partial<Diagram> = {}) => ({
  direction: 'top-bottom' as const,
  nodes: [{ id: 'start-1', type: 'start' as const, name: 'Initial' }, ...nodes],
  edges: [on('start-1', 'waiting', 'Submitted'), ...transitions],
  ...extra,
});

const events = (diagram: Diagram, stateId = 'waiting') =>
  offeredEvents(diagram, stateId).map((e) => e.event);

describe('offeredEvents', () => {
  it('offers an event from outside with its message type, correlation and transitions', () => {
    const diagram = saga(
      [state('waiting'), state('paid')],
      [on('waiting', 'paid', 'PaymentReceived')],
      {
        events: [
          { name: 'PaymentReceived', messageType: 'Payment', correlation: 'x => x.OrderId' },
        ],
      },
    );
    expect(offeredEvents(diagram, 'waiting')).toEqual([
      {
        event: 'PaymentReceived',
        messageType: 'Payment',
        correlation: 'x => x.OrderId',
        transitions: [{ transition: diagram.edges[1].id, target: 'paid', targetName: 'paid' }],
      },
    ]);
  });

  it('falls back to the event name and CorrelationId when no event entry describes it', () => {
    const diagram = saga([state('waiting'), state('paid')], [on('waiting', 'paid', 'Paid')]);
    expect(offeredEvents(diagram, 'waiting')[0]).toMatchObject({
      messageType: 'Paid',
      correlation: 'CorrelationId',
    });
  });

  it('makes several guarded transitions on one event one entry, in transition order', () => {
    const diagram = saga(
      [state('waiting'), state('small'), state('large')],
      [
        on('waiting', 'small', 'Paid', 'amount <= 100'),
        on('waiting', 'large', 'Paid', 'amount > 100'),
        on('waiting', 'small', 'Cancelled'),
      ],
    );
    const offered = offeredEvents(diagram, 'waiting');
    expect(offered.map((e) => e.event)).toEqual(['Paid', 'Cancelled']);
    expect(offered[0].transitions.map((t) => [t.target, t.guard])).toEqual([
      ['small', 'amount <= 100'],
      ['large', 'amount > 100'],
    ]);
  });

  it('leaves out events the saga publishes itself', () => {
    const diagram = saga(
      [state('waiting', { activities: [{ kind: 'event', name: 'Checked' }] }), state('done')],
      [on('waiting', 'done', 'Checked'), on('waiting', 'done', 'Approved')],
    );
    expect(events(diagram)).toEqual(['Approved']);
  });

  it('leaves out timeouts, request replies, faults and timeouts', () => {
    const diagram = saga(
      [
        state('waiting', {
          timers: [{ action: 'schedule', name: 'PaymentTimeout', delay: '30s' }],
          requests: [{ name: 'Check' }],
        }),
        state('done'),
      ],
      [
        on('waiting', 'done', 'PaymentTimeout'),
        on('waiting', 'done', 'Check.Completed'),
        on('waiting', 'done', 'Check.Faulted'),
        on('waiting', 'done', 'Check.TimeoutExpired'),
        on('waiting', 'done', 'Approved'),
      ],
    );
    expect(events(diagram)).toEqual(['Approved']);
  });

  it('leaves out the outcomes of a routing slip', () => {
    const diagram = saga(
      [state('waiting', { routingSlips: [{ name: 'Fulfil', activities: [] }] }), state('done')],
      [
        on('waiting', 'done', 'Fulfil.Completed'),
        on('waiting', 'done', 'Fulfil.Faulted'),
        on('waiting', 'done', 'Approved'),
      ],
    );
    expect(events(diagram)).toEqual(['Approved']);
  });

  it('offers what leads into a join, never the composite event of the join', () => {
    const diagram = saga(
      [state('waiting'), { id: 'join-1', type: 'join', name: 'BothDone' }, state('done')],
      [on('waiting', 'join-1', 'Shipped'), on('join-1', 'done', 'BothDone')],
    );
    expect(events(diagram)).toEqual(['Shipped']);
    expect(events(diagram, 'join-1')).toEqual([]);
  });

  it('leaves out events the state ignores, also those of the Any node', () => {
    const diagram = saga(
      [
        state('waiting', { ignores: ['Cancel'] }),
        state('other'),
        { id: 'any-1', type: 'any', name: 'Any state' },
        state('cancelled'),
      ],
      [on('any-1', 'cancelled', 'Cancel'), on('waiting', 'other', 'Go')],
    );
    expect(events(diagram)).toEqual(['Go']);
    expect(events(diagram, 'other')).toEqual(['Cancel']);
  });

  it('adds the transitions of the Any node', () => {
    const diagram = saga(
      [state('waiting'), { id: 'any-1', type: 'any', name: 'Any state' }, state('cancelled')],
      [on('any-1', 'cancelled', 'Cancel')],
    );
    expect(offeredEvents(diagram, 'waiting')[0].transitions[0]).toMatchObject({
      target: 'cancelled',
      targetName: 'cancelled',
    });
  });

  it('leaves out transitions without an event', () => {
    const diagram = saga([state('waiting'), state('done')], [on('waiting', 'done')]);
    expect(offeredEvents(diagram, 'waiting')).toEqual([]);
  });

  it('offers nothing in the initial state, a final state or an unknown state', () => {
    const order = parseDiagram(orderSaga);
    expect(offeredEvents(order, 'start-1')).toEqual([]);
    expect(offeredEvents(order, 'end-1')).toEqual([]);
    expect(offeredEvents(order, 'nope')).toEqual([]);
  });

  it('offers the events of a state of the order sample', () => {
    const order = parseDiagram(orderSaga);
    expect(offeredEvents(order, 'state-1').map((e) => e.event)).toEqual([
      'StockReserved',
      'StockUnavailable',
    ]);
  });
});
