import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Activity, Diagram, parseDiagram, validate } from '@ariadne/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { diffDiagrams } from './diff';
import { generateSaga } from './generate';
import { importSagas } from './import';
import { createNodeParser } from './node';
import { CSharpParser } from './parser';

const samples = resolve(import.meta.dirname, '../../../samples/sagas');
let parser: CSharpParser;

beforeAll(async () => {
  parser = await createNodeParser();
});

/** Generates C# for `diagram` and reads it back. */
async function roundTrip(diagram: Diagram): Promise<Diagram> {
  const { files } = generateSaga(diagram);
  const { sagas } = importSagas(files, parser);
  expect(sagas).toHaveLength(1);
  return sagas[0].diagram;
}

/** What each transition into a final state sends and publishes, by source, event and guard. */
const endings = (d: Diagram) =>
  d.edges.flatMap((e) => {
    const target = d.nodes.find((n) => n.id === e.target)!;
    const source = d.nodes.find((n) => n.id === e.source)!;
    return target.type === 'end'
      ? [[source.name, e.event, e.guard, target.activities ?? []] as const]
      : [];
  });

const goldens = readdirSync(samples).flatMap((dir) =>
  readdirSync(join(samples, dir))
    .filter((f) => f.endsWith('.saga.yaml'))
    .map((f) => ({ name: `${dir}/${f}`, path: join(samples, dir, f) })),
);

describe('generate → import', () => {
  it('has samples to check', () => {
    expect(goldens.length).toBeGreaterThanOrEqual(4);
  });

  it.each(goldens)('gives back the diagram of $name', async ({ path }) => {
    const diagram = parseDiagram(readFileSync(path, 'utf8'));
    const again = await roundTrip(diagram);
    expect(diffDiagrams(diagram, again)).toEqual([]);
    expect(endings(again)).toEqual(endings(diagram));
    expect(validate(again).filter((f) => f.severity === 'error')).toEqual([]);
  });

  describe('with messages of a final state (ADR 0037)', () => {
    const rejected: Activity = { kind: 'event', name: 'OrderRejected' };
    const refund: Activity = { kind: 'command', name: 'Refund' };
    const completed: Activity = { kind: 'event', name: 'OrderCompleted' };
    const state = (id: string) => ({ id, type: 'state' as const, name: id });
    const end = (id: string, activities?: Activity[]) => ({
      id,
      type: 'end' as const,
      name: 'Final',
      ...(activities ? { activities } : {}),
    });
    const edge = (source: string, target: string, event: string, guard?: string) => ({
      id: `${source}-${target}-${event}`,
      source,
      target,
      kind: 'forward' as const,
      event,
      ...(guard ? { guard } : {}),
    });
    const start = { id: 'a', type: 'start' as const, name: 'Initial' };

    it('gives back the diagram read from Finally(…) after generating it', async () => {
      const content = `
        using MassTransit;
        public class S : MassTransitStateMachine<SState>
        {
            public State Working { get; private set; }
            public Event<Start> Start { get; private set; }
            public Event<Next> Next { get; private set; }
            public Event<Stop> Stop { get; private set; }
            public S()
            {
                Initially(When(Start).TransitionTo(Working));
                During(Working, When(Next).Publish(ctx => new A()).Finalize(), When(Stop).Finalize());
                Finally(x => x.Publish(ctx => new B()));
            }
        }`;
      const [{ diagram }] = importSagas([{ path: 'S.cs', content }], parser).sagas;
      const again = await roundTrip(diagram);
      expect(diffDiagrams(diagram, again)).toEqual([]);
      expect(endings(again)).toEqual([
        [
          'Working',
          'Next',
          undefined,
          [
            { kind: 'event', name: 'A' },
            { kind: 'event', name: 'B' },
          ],
        ],
        ['Working', 'Stop', undefined, [{ kind: 'event', name: 'B' }]],
      ]);
    });

    it.each<[string, Pick<Diagram, 'nodes' | 'edges'>, number]>([
      [
        'one final state shared by two transitions',
        {
          nodes: [start, state('Paying'), state('Packing'), end('z', [rejected, refund])],
          edges: [
            edge('a', 'Paying', 'Placed'),
            edge('Paying', 'Packing', 'Paid'),
            edge('Paying', 'z', 'PaymentFailed'),
            edge('Packing', 'z', 'StockLost'),
          ],
        },
        1,
      ],
      [
        'two final states behind an IfElse',
        {
          nodes: [start, state('Paying'), end('y', [completed]), end('z', [rejected, refund])],
          edges: [
            edge('a', 'Paying', 'Placed'),
            edge('Paying', 'y', 'Checked', 'ok'),
            edge('Paying', 'z', 'Checked', '!(ok)'),
          ],
        },
        2,
      ],
      [
        'a silent and a speaking transition',
        {
          nodes: [start, state('Paying'), end('y'), end('z', [completed, completed])],
          edges: [
            edge('a', 'Paying', 'Placed'),
            edge('Paying', 'y', 'Cancelled'),
            edge('Paying', 'z', 'Paid'),
          ],
        },
        2,
      ],
      [
        'a join that several states feed',
        {
          nodes: [
            start,
            state('Paying'),
            state('Packing'),
            { id: 'j', type: 'join', name: 'Ready' },
            end('z', [completed]),
          ],
          edges: [
            edge('a', 'Paying', 'Placed'),
            edge('a', 'Packing', 'Picked'),
            edge('Paying', 'j', 'Paid'),
            edge('Packing', 'j', 'Packed'),
            edge('j', 'z', 'Ready'),
          ],
        },
        1,
      ],
    ])('gives back %s', async (_, parts, finals) => {
      const diagram: Diagram = { direction: 'top-bottom', ...parts };
      const { sagas, warnings } = importSagas(generateSaga(diagram).files, parser);
      expect(warnings).toEqual([]);
      const again = sagas[0].diagram;
      expect(diffDiagrams(diagram, again)).toEqual([]);
      expect(endings(again)).toEqual(endings(diagram));
      expect(again.nodes.filter((n) => n.type === 'end')).toHaveLength(finals);
    });
  });

  it('keeps guards: one guarded edge as When(E, filter), a pair as IfElse', async () => {
    const diagram: Diagram = {
      direction: 'top-bottom',
      nodes: [
        { id: 'a', type: 'start', name: 'Initial' },
        { id: 'b', type: 'state', name: 'Big' },
        { id: 'c', type: 'state', name: 'Small' },
        { id: 'z', type: 'end', name: 'Final' },
      ],
      edges: [
        {
          id: 'e1',
          source: 'a',
          target: 'b',
          kind: 'forward',
          event: 'Placed',
          guard: 'amount > 100',
        },
        {
          id: 'e2',
          source: 'a',
          target: 'c',
          kind: 'forward',
          event: 'Placed',
          guard: '!(amount > 100)',
        },
        { id: 'e3', source: 'b', target: 'z', kind: 'forward', event: 'Done', guard: 'paid' },
        { id: 'e4', source: 'c', target: 'z', kind: 'forward', event: 'Done' },
      ],
    };
    const code = generateSaga(diagram).files.find((f) => f.path === 'SagaStateMachine.cs')!.content;
    expect(code).toContain('.IfElse(context => true /* TODO guard: amount > 100 */,');
    const again = await roundTrip(diagram);
    expect(again.edges.map((e) => [e.source, e.target, e.event, e.guard])).toEqual(
      [
        ['a', 'b', 'Placed', 'amount > 100'],
        ['a', 'c', 'Placed', '!(amount > 100)'],
        ['b', 'z', 'Done', 'paid'],
        ['c', 'z', 'Done', undefined],
      ].map(([s, t, ...rest]) => [
        again.nodes.find(
          (n) => n.name === { a: 'Initial', b: 'Big', c: 'Small', z: 'Final' }[s as string],
        )!.id,
        again.nodes.find(
          (n) => n.name === { a: 'Initial', b: 'Big', c: 'Small', z: 'Final' }[t as string],
        )!.id,
        ...rest,
      ]),
    );
  });

  it('keeps requests and timeouts of the states an IfElse leads into', async () => {
    const diagram: Diagram = {
      direction: 'top-bottom',
      nodes: [
        { id: 'a', type: 'start', name: 'Initial' },
        {
          id: 'b',
          type: 'state',
          name: 'Waiting',
          timers: [{ action: 'schedule', name: 'Reminder', delay: '5m' }],
        },
        { id: 'c', type: 'state', name: 'Refunding', requests: [{ name: 'Refund' }] },
        { id: 'z', type: 'end', name: 'Final' },
      ],
      edges: [
        { id: 'e1', source: 'a', target: 'b', kind: 'forward', event: 'Checked', guard: 'ok' },
        { id: 'e2', source: 'a', target: 'c', kind: 'forward', event: 'Checked', guard: '!(ok)' },
        { id: 'e3', source: 'b', target: 'z', kind: 'forward', event: 'Reminder' },
        { id: 'e4', source: 'c', target: 'z', kind: 'forward', event: 'Refund.Completed' },
      ],
    };
    const code = generateSaga(diagram).files.find((f) => f.path === 'SagaStateMachine.cs')!.content;
    expect(code).toContain('.IfElse(context => true /* TODO guard: ok */,');
    expect(diffDiagrams(diagram, await roundTrip(diagram))).toEqual([]);
  });

  it('keeps requests, their timeouts and their three answers', async () => {
    const diagram: Diagram = {
      direction: 'top-bottom',
      nodes: [
        { id: 'a', type: 'start', name: 'Initial' },
        {
          id: 'b',
          type: 'state',
          name: 'Validating',
          requests: [{ name: 'ValidateAddress', timeout: '30s' }, { name: 'CheckStock' }],
          activities: [{ kind: 'event', name: 'Started' }],
        },
        {
          id: 'c',
          type: 'state',
          name: 'Checking',
          requests: [{ name: 'Slow', timeout: 'about a week' }],
        },
        { id: 'z', type: 'end', name: 'Final' },
      ],
      edges: [
        { id: 'e1', source: 'a', target: 'b', kind: 'forward', event: 'Placed' },
        { id: 'e2', source: 'b', target: 'c', kind: 'forward', event: 'ValidateAddress.Completed' },
        { id: 'e3', source: 'b', target: 'z', kind: 'forward', event: 'ValidateAddress.Faulted' },
        {
          id: 'e4',
          source: 'b',
          target: 'z',
          kind: 'forward',
          event: 'ValidateAddress.TimeoutExpired',
        },
        { id: 'e5', source: 'c', target: 'z', kind: 'forward', event: 'Slow.Completed' },
      ],
    };
    const { files, warnings } = generateSaga(diagram);
    expect(warnings).toEqual([]);
    const code = files.find((f) => f.path === 'SagaStateMachine.cs')!.content;
    expect(code).toContain(
      'Request(() => ValidateAddress, x => x.ValidateAddressRequestId, r => r.Timeout = TimeSpan.FromSeconds(30));',
    );
    expect(code).toContain('When(ValidateAddress.Completed)');
    expect(code).not.toContain('Event(() => ValidateAddress');
    const again = await roundTrip(diagram);
    expect(again.nodes.map((n) => n.requests)).toEqual(diagram.nodes.map((n) => n.requests));
    expect(again.edges.map((e) => e.event)).toEqual(diagram.edges.map((e) => e.event));
  });

  it('keeps timeouts: the delay, the order of Schedule and Unschedule, and the timeout path', async () => {
    const diagram: Diagram = {
      direction: 'top-bottom',
      nodes: [
        { id: 'a', type: 'start', name: 'Initial' },
        {
          id: 'b',
          type: 'state',
          name: 'Waiting',
          timers: [
            { action: 'schedule', name: 'PaymentTimeout', delay: '5m' },
            { action: 'schedule', name: 'Reminder', delay: 'a day or so' },
            { action: 'schedule', name: 'Nag' },
          ],
        },
        {
          id: 'c',
          type: 'state',
          name: 'Paid',
          timers: [
            { action: 'unschedule', name: 'PaymentTimeout' },
            { action: 'unschedule', name: 'Reminder' },
          ],
        },
        { id: 'z', type: 'end', name: 'Final' },
      ],
      edges: [
        { id: 'e1', source: 'a', target: 'b', kind: 'forward', event: 'Placed' },
        { id: 'e2', source: 'b', target: 'c', kind: 'forward', event: 'PaymentReceived' },
        { id: 'e3', source: 'b', target: 'z', kind: 'forward', event: 'PaymentTimeout' },
        { id: 'e4', source: 'c', target: 'z', kind: 'forward', event: 'Done' },
      ],
    };
    const { files, warnings } = generateSaga(diagram);
    expect(warnings).toEqual([]);
    const code = files.find((f) => f.path === 'SagaStateMachine.cs')!.content;
    expect(code).toContain('s.Delay = TimeSpan.FromMinutes(5);');
    expect(code).toContain('When(PaymentTimeout.Received)');
    expect(code).not.toContain('Event(() => PaymentTimeout');
    const again = await roundTrip(diagram);
    expect(again.nodes.map((n) => n.timers)).toEqual(diagram.nodes.map((n) => n.timers));
    expect(again.edges.map((e) => e.event)).toEqual(diagram.edges.map((e) => e.event));
  });

  it('keeps joins: the events they wait for, and the way on', async () => {
    const diagram: Diagram = {
      direction: 'top-bottom',
      nodes: [
        { id: 'a', type: 'start', name: 'Initial' },
        { id: 'b', type: 'state', name: 'Booking' },
        { id: 'j', type: 'join', name: 'BookingReady' },
        { id: 'c', type: 'state', name: 'Confirming' },
        { id: 'z', type: 'end', name: 'Final' },
      ],
      edges: [
        { id: 'e1', source: 'a', target: 'b', kind: 'forward', event: 'Placed' },
        { id: 'e2', source: 'b', target: 'j', kind: 'forward', event: 'FlightHeld' },
        { id: 'e3', source: 'b', target: 'j', kind: 'forward', event: 'PaymentAuthorized' },
        { id: 'e4', source: 'j', target: 'c', kind: 'forward', event: 'BookingReady' },
        { id: 'e5', source: 'c', target: 'z', kind: 'forward', event: 'Done' },
      ],
    };
    const { files, warnings } = generateSaga(diagram);
    expect(warnings).toEqual([]);
    const code = files.find((f) => f.path === 'SagaStateMachine.cs')!.content;
    expect(code).toContain(
      'CompositeEvent(() => BookingReady, x => x.BookingReadyStatus, FlightHeld, PaymentAuthorized);',
    );
    expect(code).not.toContain('Event(() => BookingReady)');
    const again = await roundTrip(diagram);
    const nodesOf = (d: Diagram) => d.nodes.map((n) => `${n.type} ${n.name}`).sort();
    expect(nodesOf(again)).toEqual(nodesOf(diagram));
    expect(again.edges.map((e) => e.event)).toEqual(diagram.edges.map((e) => e.event));
    expect(validate(again).filter((f) => f.severity === 'error')).toEqual([]);
  });

  it('writes the way out of a join in every state that feeds it', async () => {
    const diagram: Diagram = {
      direction: 'top-bottom',
      nodes: [
        { id: 'a', type: 'start', name: 'Initial' },
        { id: 'b', type: 'state', name: 'Paying' },
        { id: 'd', type: 'state', name: 'Packing' },
        { id: 'j', type: 'join', name: 'Ready' },
        { id: 'z', type: 'end', name: 'Final' },
      ],
      edges: [
        { id: 'e1', source: 'a', target: 'b', kind: 'forward', event: 'Placed' },
        { id: 'e2', source: 'a', target: 'd', kind: 'forward', event: 'Picked' },
        { id: 'e3', source: 'b', target: 'j', kind: 'forward', event: 'Paid' },
        { id: 'e4', source: 'd', target: 'j', kind: 'forward', event: 'Packed' },
        { id: 'e5', source: 'j', target: 'z', kind: 'forward', event: 'Ready' },
      ],
    };
    const code = generateSaga(diagram).files.find((f) => f.path === 'SagaStateMachine.cs')!.content;
    expect(code.match(/When\(Ready\)/g)).toHaveLength(2);
    const again = await roundTrip(diagram);
    expect(again.edges.filter((e) => e.event === 'Ready')).toHaveLength(1);
  });

  it('keeps the saga metadata of the diagram', async () => {
    const diagram = parseDiagram(readFileSync(goldens[0].path, 'utf8'));
    const again = await roundTrip(diagram);
    expect(again.saga).toEqual(diagram.saga);
    expect(again.events).toEqual(diagram.events);
  });

  it('survives names that are not identifiers, outside events, DuringAny and Ignore', async () => {
    const diagram: Diagram = {
      saga: { className: 'FlowMachine', namespace: 'Acme' },
      direction: 'top-bottom',
      nodes: [
        { id: 'a', type: 'start', name: 'Initial' },
        {
          id: 'b',
          type: 'state',
          name: 'waiting for payment',
          activities: [
            { kind: 'command', name: 'charge card' },
            { kind: 'event', name: 'PaymentRequested' },
          ],
          ignores: ['Ping'],
        },
        { id: 'c', type: 'state', name: 'Shipping' },
        { id: 'x', type: 'any', name: 'Any' },
        { id: 'z', type: 'end', name: 'Final' },
      ],
      edges: [
        {
          id: '1',
          source: 'a',
          target: 'b',
          kind: 'forward',
          event: 'order placed',
          eventSource: 'Shop',
        },
        {
          id: '2',
          source: 'b',
          target: 'c',
          kind: 'forward',
          event: 'PaymentCharged',
          guard: 'amount > 0',
        },
        { id: '3', source: 'b', target: 'b', kind: 'forward', event: 'PaymentRetried' },
        { id: '4', source: 'c', target: 'z', kind: 'forward', event: 'Shipped' },
        { id: '5', source: 'x', target: 'z', kind: 'forward', event: 'Cancelled' },
      ],
    };
    expect(diffDiagrams(diagram, await roundTrip(diagram))).toEqual([]);
  });
});

describe('generate → import with routing slips', () => {
  it('gives back the slips, their itineraries and their outcomes', async () => {
    const diagram: Diagram = {
      direction: 'top-bottom',
      nodes: [
        { id: 'a', type: 'start', name: 'Initial' },
        {
          id: 'p',
          type: 'state',
          name: 'Provisioning',
          routingSlips: [
            {
              name: 'Provision',
              activities: [{ name: 'CreateTenant', compensates: true }, { name: 'SendMail' }],
            },
          ],
        },
        { id: 'b', type: 'state', name: 'Active' },
        { id: 'z', type: 'end', name: 'Final' },
      ],
      edges: [
        { id: '1', source: 'a', target: 'p', kind: 'forward', event: 'Requested' },
        { id: '2', source: 'p', target: 'b', kind: 'forward', event: 'Provision.Completed' },
        { id: '3', source: 'p', target: 'z', kind: 'forward', event: 'Provision.Faulted' },
      ],
    };
    const again = await roundTrip(diagram);
    expect(diffDiagrams(diagram, again)).toEqual([]);
    expect(again.nodes.find((n) => n.name === 'Provisioning')?.routingSlips).toEqual(
      diagram.nodes[1].routingSlips,
    );
    expect(validate(again).filter((f) => f.code.includes('slip'))).toEqual([]);
  });
});

describe('diffDiagrams', () => {
  const base = (): Diagram => ({
    direction: 'top-bottom',
    nodes: [
      { id: 'a', type: 'start', name: 'Initial' },
      { id: 'b', type: 'state', name: 'Working', activities: [{ kind: 'command', name: 'DoIt' }] },
      { id: 'z', type: 'end', name: 'Final' },
    ],
    edges: [
      { id: '1', source: 'a', target: 'b', kind: 'forward', event: 'Started' },
      { id: '2', source: 'b', target: 'z', kind: 'forward', event: 'Done' },
    ],
  });

  it('finds nothing between a diagram and itself, whatever the layout and notes say', () => {
    const other = base();
    other.name = 'Another title';
    other.nodes[1].description = 'Notes';
    other.nodes[1].color = 'red';
    other.direction = 'left-right';
    expect(diffDiagrams(base(), other)).toEqual([]);
  });

  it('compares names as the identifiers the code would have', () => {
    const other = base();
    other.nodes[1].name = 'working';
    expect(diffDiagrams(base(), other)).toEqual([]);
  });

  it('lists missing and extra states, transitions and activities', () => {
    const code = base();
    code.nodes[1].name = 'Busy';
    code.nodes[1].activities = [{ kind: 'event', name: 'Started' }];
    code.edges[1].event = 'Finished';
    const messages = diffDiagrams(base(), code).map((d) => `${d.kind} ${d.change}: ${d.message}`);
    expect(messages).toEqual([
      'state missing: State Working is in the diagram, not in the code.',
      'state extra: State Busy is in the code, not in the diagram.',
      'transition missing: Transition Initial → Working on Started is in the diagram, not in the code.',
      'transition missing: Transition Working → Final on Done is in the diagram, not in the code.',
      'transition extra: Transition Initial → Busy on Started is in the code, not in the diagram.',
      'transition extra: Transition Busy → Final on Finished is in the code, not in the diagram.',
      'activity missing: State Working sends DoIt is in the diagram, not in the code.',
      'activity extra: State Busy publishes Started is in the code, not in the diagram.',
    ]);
  });

  it('lists missing, extra and changed routing slips', () => {
    const withSlip = (activities: { name: string; compensates?: boolean }[]): Diagram => {
      const d = base();
      d.nodes[1].routingSlips = [{ name: 'Fulfil', activities }];
      return d;
    };
    const diagram = withSlip([{ name: 'Reserve', compensates: true }, { name: 'Ship' }]);
    expect(
      diffDiagrams(diagram, withSlip([{ name: 'reserve', compensates: true }, { name: 'ship' }])),
    ).toEqual([]);
    expect(diffDiagrams(diagram, withSlip([{ name: 'Reserve' }, { name: 'Ship' }]))).toEqual([
      {
        kind: 'routingSlip',
        change: 'changed',
        message:
          'State Working starts routing slip Fulfil: Reserve (compensates) → Ship in the diagram, Reserve → Ship in the code.',
      },
    ]);
    expect(diffDiagrams(diagram, base()).map((d) => d.message)).toEqual([
      'State Working starts routing slip Fulfil is in the diagram, not in the code.',
    ]);
    expect(diffDiagrams(base(), diagram).map((d) => d.change)).toEqual(['extra']);
  });

  it('writes every name and value in a message with the quote function', () => {
    const diagram = base();
    diagram.nodes[1].routingSlips = [{ name: 'Fulfil', activities: [{ name: 'Reserve' }] }];
    diagram.nodes[1].ignores = ['Late'];
    const code = base();
    code.nodes[1].routingSlips = [{ name: 'Fulfil', activities: [{ name: 'Ship' }] }];
    code.events = [{ name: 'Started', correlation: 'CorrelateById(m => m.Message.Id)' }];
    code.edges.pop();
    const quote = (value: string) => `<${value}>`;
    expect(diffDiagrams(diagram, code, quote).map((d) => d.message)).toEqual([
      'Transition <Working> → <Final> on <Done> is in the diagram, not in the code.',
      'State <Working> ignores <Late> is in the diagram, not in the code.',
      'State <Working> starts routing slip <Fulfil>: <Reserve> in the diagram, <Ship> in the code.',
      'Event <Started> is <Started>, correlated by <CorrelationId> in the diagram, <Started>, correlated by <CorrelateById(m => m.Message.Id)> in the code.',
    ]);
    expect(diffDiagrams(base(), { ...base(), nodes: [], edges: [] }, quote)[0].message).toBe(
      'State <Working> is in the diagram, not in the code.',
    );
  });

  it('reports a changed message type or correlation of an event', () => {
    const code = base();
    code.events = [
      {
        name: 'Started',
        messageType: 'StartRequested',
        correlation: 'CorrelateById(m => m.Message.Id)',
      },
    ];
    expect(diffDiagrams(base(), code)).toEqual([
      {
        kind: 'event',
        change: 'changed',
        message:
          'Event Started is Started, correlated by CorrelationId in the diagram, StartRequested, correlated by CorrelateById(m => m.Message.Id) in the code.',
      },
    ]);
  });

  /** `Shipping` ends on two events; each entry of `finals` is one final node and its messages. */
  const ending = (finals: Activity[][], targets: [number, number]): Diagram => ({
    direction: 'top-bottom',
    nodes: [
      { id: 'b', type: 'state', name: 'Shipping' },
      ...finals.map((activities, i) => ({
        id: `end-${i}`,
        type: 'end' as const,
        name: 'Final',
        activities,
      })),
    ],
    edges: ['OrderShipped', 'OrderCollected'].map((event, i) => ({
      id: String(i),
      source: 'b',
      target: `end-${targets[i]}`,
      kind: 'forward' as const,
      event,
    })),
  });
  const completed: Activity = { kind: 'event', name: 'OrderCompleted' };

  it('names the transition into a final state that lacks a message', () => {
    const invoice: Activity = { kind: 'command', name: 'SendInvoice' };
    const diagram = ending([[completed, invoice], []], [0, 1]);
    const code = ending([[], [completed, invoice]], [0, 1]);
    const said = (change: string, event: string, what: string, where: string) => ({
      kind: 'activity',
      change,
      message: `Transition Shipping → Final on ${event} ${what} is ${where}.`,
    });
    const gone = 'in the diagram, not in the code';
    const added = 'in the code, not in the diagram';
    expect(diffDiagrams(diagram, code)).toEqual([
      said('missing', 'OrderShipped', 'publishes OrderCompleted', gone),
      said('missing', 'OrderShipped', 'sends SendInvoice', gone),
      said('extra', 'OrderCollected', 'publishes OrderCompleted', added),
      said('extra', 'OrderCollected', 'sends SendInvoice', added),
    ]);
  });

  it('finds nothing between one final state and two with the same message', () => {
    const one = ending([[completed]], [0, 0]);
    const two = ending([[completed], [completed]], [0, 1]);
    expect(diffDiagrams(one, two)).toEqual([]);
    expect(diffDiagrams(two, one)).toEqual([]);
  });

  it('compares the messages of a transition from a join into a final state', () => {
    const joined = (activities: Activity[]): Diagram => ({
      direction: 'top-bottom',
      nodes: [
        { id: 'j', type: 'join', name: 'Ready' },
        { id: 'z', type: 'end', name: 'Final', activities },
      ],
      edges: [{ id: '1', source: 'j', target: 'z', kind: 'forward' }],
    });
    expect(diffDiagrams(joined([completed]), joined([])).map((d) => d.message)).toEqual([
      'Transition Ready → Final on Ready publishes OrderCompleted is in the diagram, not in the code.',
    ]);
  });
});
