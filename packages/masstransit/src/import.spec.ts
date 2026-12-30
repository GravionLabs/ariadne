import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Diagram, parseDiagram, serializeDiagram, validate } from '@ariadne/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { IMPORT_LIMITS, ImportResult, SourceFile, importSagas } from './import';
import { createNodeParser } from './node';
import { CSharpParser } from './parser';

const samples = resolve(import.meta.dirname, '../../../samples/sagas');
let parser: CSharpParser;

beforeAll(async () => {
  parser = await createNodeParser();
});

/** The .cs files of one sample directory. */
function sample(dir: string): SourceFile[] {
  return readdirSync(join(samples, dir))
    .filter((f) => f.endsWith('.cs'))
    .map((f) => ({ path: `${dir}/${f}`, content: readFileSync(join(samples, dir, f), 'utf8') }));
}

/** A saga state machine around `body` (the constructor's statements) and `members`. */
function saga(body: string, members = '', extra = ''): SourceFile[] {
  const content = `
using MassTransit;
namespace Demo { ${extra}
public class DemoStateMachine : MassTransitStateMachine<DemoState>
{
    public State Working { get; private set; }
    public State Waiting { get; private set; }
    public Event<Start> Start { get; private set; }
    public Event<Next> Next { get; private set; }
    public Event<Stop> Stop { get; private set; }
    ${members}
    public DemoStateMachine()
    {
        ${body}
    }
}}`;
  return [{ path: 'Demo.cs', content }];
}

const only = (result: ImportResult): Diagram => {
  expect(result.sagas).toHaveLength(1);
  return result.sagas[0].diagram;
};
const edgesOf = (d: Diagram) =>
  d.edges.map((e) => {
    const name = (id: string) => d.nodes.find((n) => n.id === id)!.name;
    return `${name(e.source)} -${e.event}${e.guard ? ` [${e.guard}]` : ''}-> ${name(e.target)}`;
  });
const messages = (r: ImportResult) => r.warnings.map((w) => w.message);

describe('the sample sagas', () => {
  const dirs = readdirSync(samples);

  it.each(dirs)('%s: matches the expected diagram, which is a valid file', (dir) => {
    const result = importSagas(sample(dir), parser);
    expect(result.sagas).toHaveLength(1);
    const expected = readFileSync(
      join(samples, dir, `${result.sagas[0].className}.saga.yaml`),
      'utf8',
    );
    const written = serializeDiagram(result.sagas[0].diagram);
    expect(written).toBe(expected);
    // What the editor can open: it parses back, and has no error.
    expect(validate(parseDiagram(written)).filter((f) => f.severity === 'error')).toEqual([]);
  });

  it('order: states, events, transitions and the activities on the states they lead into', () => {
    const result = importSagas(sample('order'), parser);
    const d = only(result);
    expect(edgesOf(d)).toEqual([
      'Initial -OrderSubmitted-> ReservingStock',
      'ReservingStock -StockReserved-> ChargingPayment',
      'ReservingStock -StockUnavailable-> Final',
      'ChargingPayment -PaymentCharged-> Shipping',
      'ChargingPayment -PaymentFailed-> Final',
      'Shipping -OrderShipped-> Final',
    ]);
    expect(d.nodes.filter((n) => n.activities).map((n) => [n.name, n.activities])).toEqual([
      ['ReservingStock', [{ kind: 'command', name: 'ReserveStock' }]],
      ['ChargingPayment', [{ kind: 'command', name: 'ChargePayment' }]],
      ['Shipping', [{ kind: 'command', name: 'ShipOrder' }]],
      ['Final', [{ kind: 'event', name: 'OrderRejected' }]],
      ['Final', [{ kind: 'event', name: 'OrderCompleted' }]],
    ]);
    expect(d.saga).toEqual({
      className: 'OrderStateMachine',
      namespace: 'Shop.Orders',
      instanceType: 'OrderState',
      stateProperty: 'CurrentState',
    });
    expect(d.events).toEqual([
      { name: 'OrderSubmitted', correlation: 'CorrelateById(context => context.Message.OrderId)' },
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('order: events no state publishes are outside events, with no source (unknown in code)', () => {
    const d = only(importSagas(sample('order'), parser));
    expect(d.edges.every((e) => e.eventSource === undefined)).toBe(true);
  });

  it('booking: decisions, an outside event in later states, Ignore, DuringAny and correlation', () => {
    const result = importSagas(sample('booking'), parser);
    const d = only(result);
    expect(edgesOf(d)).toEqual([
      'Initial -BookingRequested-> AwaitingPayment',
      'AwaitingPayment -PaymentReceived-> Confirmed',
      'AwaitingPayment -CancelRequested-> Cancelled',
      'Confirmed -CancelRequested-> Cancelled',
      'Confirmed -TripStarted-> Final',
      'Any state -Abort-> Final',
    ]);
    expect(d.nodes.find((n) => n.name === 'Cancelled')?.ignores).toEqual(['PaymentReceived']);
    expect(d.nodes.find((n) => n.type === 'any')).toBeTruthy();
    expect(d.events?.find((e) => e.name === 'PaymentReceived')?.correlation).toBe(
      'CorrelateBy((saga, context) => saga.BookingId == context.Message.BookingId)',
    );
    expect(result.warnings).toEqual([]);
    expect(validate(d).filter((f) => f.severity === 'error')).toEqual([]);
  });

  it('when-enter: WhenEnter and the transitions put their activities on the right state', () => {
    const d = only(importSagas(sample('when-enter'), parser));
    expect(d.nodes.find((n) => n.name === 'Packing')?.activities).toEqual([
      { kind: 'command', name: 'PrintLabel' },
      { kind: 'event', name: 'ParcelBeingPacked' },
    ]);
    expect(d.nodes.find((n) => n.name === 'InTransit')?.activities).toEqual([
      { kind: 'event', name: 'ParcelDispatched' },
    ]);
  });

  it('helpers: partial classes of two files are merged and helper methods are followed', () => {
    const result = importSagas(sample('helpers'), parser);
    const d = only(result);
    expect(d.nodes.map((n) => n.name)).toEqual(['Initial', 'Open', 'Assigned', 'Closed', 'Final']);
    expect(edgesOf(d)).toEqual([
      'Initial -TicketOpened-> Open',
      'Open -TicketAssigned-> Assigned',
      'Open -TicketClosed-> Closed',
      'Assigned -TicketClosed-> Final',
    ]);
    // A helper that returns a whole handler, and a helper that wraps one.
    expect(d.nodes.find((n) => n.name === 'Assigned')?.activities).toEqual([
      { kind: 'command', name: 'NotifyAgent' },
    ]);
    expect(d.nodes.find((n) => n.name === 'Closed')?.activities).toEqual([
      { kind: 'event', name: 'TicketClosedNotice' },
    ]);
    expect(d.nodes.find((n) => n.name === 'Final')?.activities).toEqual([
      { kind: 'event', name: 'TicketResolved' },
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('helpers: the files can be given in any order, and one file alone finds what it can', () => {
    const [main, states] = sample('helpers');
    const reversed = importSagas([states, main], parser);
    expect(serializeDiagram(only(reversed))).toBe(
      serializeDiagram(only(importSagas([main, states], parser))),
    );
    // Without the file that declares the states, they are still found where they are used.
    const alone = importSagas([states.path.endsWith('States.cs') ? main : states], parser);
    expect(
      alone.warnings.some((w) => w.message.includes('is not declared in the given files')),
    ).toBe(true);
  });

  it('base-class: the base class of the project is read first, and is no saga of its own', () => {
    const result = importSagas(sample('base-class'), parser);
    const d = only(result);
    expect(d.saga).toMatchObject({ className: 'FancyStateMachine', instanceType: 'FancyState' });
    expect(d.events?.map((e) => e.name)).toEqual(['FancyCancelled', 'FancyHappened']);
    expect(edgesOf(d)).toEqual([
      'Any state -FancyCancelled-> Final',
      'Initial -FancyHappened-> Done',
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('base-class: without the file of the base class, the saga is not found, and that is said', () => {
    const result = importSagas(
      sample('base-class').filter((f) => f.path.endsWith('FancyStateMachine.cs')),
      parser,
    );
    expect(result.sagas).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatchObject({ path: 'base-class/FancyStateMachine.cs', line: 17 });
    expect(result.warnings[0].message).toContain('AuditedStateMachine<FancyState>');
  });

  it('extensions: extension methods are followed, overloads told apart by their arguments', () => {
    const result = importSagas(sample('extensions'), parser);
    const d = only(result);
    expect(edgesOf(d)).toEqual([
      'Initial -Requested-> OnLoan',
      'OnLoan -Returned-> Closed',
      'OnLoan -Overdue-> Closed',
    ]);
    expect(d.nodes.find((n) => n.name === 'Closed')?.activities).toEqual([
      { kind: 'event', name: 'LoanClosed' },
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('extension-blocks: the methods of C# 14 extension blocks are followed', () => {
    const result = importSagas(sample('extension-blocks'), parser);
    expect(edgesOf(only(result))).toEqual([
      'Initial -Submitted-> Accepted',
      'Accepted -Paid-> Shipping',
      'Accepted -Withdrawn-> Cancelled',
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('records where each state and transition is in the code', () => {
    const [saga1] = importSagas(sample('order'), parser).sagas;
    expect(saga1.locations.states['state-reserving-stock']).toEqual({
      path: 'order/OrderStateMachine.cs',
      line: 54,
    });
    expect(saga1.locations.transitions['edge-1']).toEqual({
      path: 'order/OrderStateMachine.cs',
      line: 26,
    });
    expect(Object.keys(saga1.locations.transitions)).toHaveLength(6);
  });

  it('is the same every time', () => {
    const run = () => serializeDiagram(only(importSagas(sample('booking'), parser)));
    expect(run()).toBe(run());
  });
});

describe('importSagas on small sagas', () => {
  it('finds a state machine with a braced namespace, a qualified base and a field-declared state', () => {
    const files: SourceFile[] = [
      {
        path: 'A.cs',
        content: `namespace A { namespace B {
          class S : MassTransit.MassTransitStateMachine<I> {
            public State Busy;
            public Event<Go> Go;
            S() { Initially(When(Go).TransitionTo(Busy)); }
          } } }`,
      },
    ];
    const d = only(importSagas(files, parser));
    expect(d.saga).toMatchObject({ className: 'S', namespace: 'A.B', instanceType: 'I' });
    expect(edgesOf(d)).toEqual(['Initial -Go-> Busy']);
  });

  it('finds several sagas in several files, each with its own diagram', () => {
    const one = saga('Initially(When(Start).TransitionTo(Working));').map((f) => ({
      ...f,
      path: 'One.cs',
    }));
    const two = saga('Initially(When(Stop).TransitionTo(Waiting));').map((f) => ({
      path: 'Two.cs',
      content: f.content.replaceAll('DemoStateMachine', 'OtherStateMachine'),
    }));
    const result = importSagas([...one, ...two], parser);
    expect(result.sagas.map((s) => s.className)).toEqual(['DemoStateMachine', 'OtherStateMachine']);
    expect(result.sagas.map((s) => s.name)).toEqual(['DemoStateMachine', 'OtherStateMachine']);
    expect(edgesOf(result.sagas[1].diagram)).toEqual(['Initial -Stop-> Waiting']);
  });

  it('keeps classes with the same name in different namespaces apart, and merges partial parts', () => {
    const machine = (ns: string, body: string) => `namespace ${ns} {
      partial class OrderStateMachine : MassTransitStateMachine<S> {
        public State A { get; set; }
        public Event<E> E { get; set; }
        OrderStateMachine() { ${body} }
      } }`;
    const result = importSagas(
      [
        { path: 'Shop/Order.cs', content: machine('Shop', 'Initially(When(E).TransitionTo(A));') },
        {
          path: 'Shop/Order.More.cs',
          content:
            'namespace Shop { partial class OrderStateMachine { public State B { get; set; } } }',
        },
        { path: 'Billing/Order.cs', content: machine('Billing', 'During(A, When(E).Finalize());') },
      ],
      parser,
    );
    expect(result.sagas.map((s) => [s.name, s.diagram.saga?.namespace])).toEqual([
      ['Shop.OrderStateMachine', 'Shop'],
      ['Billing.OrderStateMachine', 'Billing'],
    ]);
    expect(result.sagas[0].diagram.nodes.map((n) => n.name)).toEqual(['Initial', 'A', 'B']);
    expect(edgesOf(result.sagas[1].diagram)).toEqual(['A -E-> Final']);
  });

  const nested = (name: string, body: string, base = 'MassTransitStateMachine<S>') => `
    public class ${name} : ${base} {
      public ${name}() { ${body} }
      public State Accepted { get; private set; }
      public Event<E> Submitted { get; private set; }
    }`;
  const file = (content: string, path = 'Sagas.cs') => ({ path, content });
  const accept = 'Initially(When(Submitted).TransitionTo(Accepted));';
  const accepted = ['Initial -Submitted-> Accepted'];

  it('reads a state machine nested in classes, at any depth', () => {
    const result = importSagas(
      [
        file(`namespace Shop;
          public static class Sagas { ${nested('OrderStateMachine', accept)}
            class A { class B { ${nested('DeepStateMachine', accept)} } } }`),
      ],
      parser,
    );
    expect(result.warnings).toEqual([]);
    expect(result.sagas.map((s) => [s.name, s.diagram.saga?.namespace])).toEqual([
      ['OrderStateMachine', 'Shop'],
      ['DeepStateMachine', 'Shop'],
    ]);
    expect(result.sagas.map((s) => edgesOf(s.diagram))).toEqual([accepted, accepted]);
  });

  it.each([
    ['unqualified, from the same outer class', 'Audited<S>', ''],
    ['unqualified, from deeper inside', 'Audited<S>', 'class Inner'],
    ['qualified, from outside', 'Sagas.Audited<S>', 'class Other'],
    ['qualified with the namespace', 'global::Shop.Sagas.Audited<S>', 'class Other'],
  ])('finds a nested base class: %s', (_what, base, wrapper) => {
    const machine = nested('OrderStateMachine', 'ConfigureSubmit();', base);
    const inside = wrapper === 'class Inner';
    const result = importSagas(
      [
        file(`namespace Shop {
          public class Sagas {
            public abstract class Audited<T> : MassTransitStateMachine<T> {
              protected void ConfigureSubmit() { ${accept} }
            }
            ${inside ? `${wrapper} { ${machine} }` : ''}
            ${wrapper ? '' : machine}
          }
          ${wrapper && !inside ? `${wrapper} { ${machine} }` : ''}
        }`),
      ],
      parser,
    );
    expect(result.warnings).toEqual([]);
    expect(edgesOf(only(result))).toEqual(accepted);
  });

  it('keeps nested classes with the same name in different outer classes apart', () => {
    const scenario = (outer: string, state: string) => `
      public partial class ${outer} {
        public abstract class Base : MassTransitStateMachine<S> { public State ${state} { get; set; } }
        public static class Ext {
          public static EventActivityBinder<S, E> Go(this EventActivityBinder<S, E> b) =>
            b.TransitionTo(${state});
        }
        ${nested('OrderStateMachine', 'Initially(When(Submitted).Go());', 'Base')}
      }`;
    const result = importSagas(
      [
        file(scenario('Happy', 'Done')),
        file(scenario('Sad', 'Broken'), 'Sad.cs'),
        file('partial class Sad { partial class OrderStateMachine { State Late; } }', 'More.cs'),
      ],
      parser,
    );
    expect(result.warnings).toEqual([]);
    expect(result.sagas.map((s) => [s.name, edgesOf(s.diagram), s.files])).toEqual([
      ['Happy.OrderStateMachine', ['Initial -Submitted-> Done'], ['Sagas.cs']],
      ['Sad.OrderStateMachine', ['Initial -Submitted-> Broken'], ['Sad.cs', 'More.cs']],
    ]);
    expect(result.sagas[1].diagram.nodes.map((n) => n.name)).toContain('Late');
  });

  it('names a nested saga after its namespace alone when that tells it apart', () => {
    const machine = nested('OrderStateMachine', accept);
    const result = importSagas(
      [file(`namespace A { class T { ${machine} } } namespace B { ${machine} }`)],
      parser,
    );
    expect(result.sagas.map((s) => s.name)).toEqual(['A.OrderStateMachine', 'B.OrderStateMachine']);
  });

  it('prefers a top-level extension method to one nested in an unrelated class', () => {
    const extension = (state: string) => `static class Ext {
      public static void Go(this EventActivityBinder<S, E> b) => b.TransitionTo(${state}); }`;
    const result = importSagas(
      [
        file(`${extension('Accepted')} class Tests { ${extension('Other')} }
          ${nested('OrderStateMachine', 'Initially(When(Submitted).Go());')}`),
      ],
      parser,
    );
    expect(result.warnings).toEqual([]);
    expect(edgesOf(only(result))).toEqual(accepted);
  });

  it('skips a nested state machine whose instance type an outer class leaves open', () => {
    const result = importSagas(
      [file(`class Tests<S> { ${nested('OrderStateMachine', accept)} }`)],
      parser,
    );
    expect(result).toEqual({ sagas: [], warnings: [] });
  });

  it.each([
    'class Outer { class Plain { public State X { get; set; } } }',
    'class Outer { class Request : Messages.Request {} }',
    'class Outer { class Request : Request {} }',
    'class Outer : Fixture { class Inner { void M() { } } }',
  ])('reads nested classes that are no saga as nothing, without warnings: %s', (content) => {
    expect(importSagas([file(content)], parser)).toEqual({ sagas: [], warnings: [] });
  });

  it('warns once, for the nested class, about its unknown base', () => {
    const result = importSagas(
      [file(`class Tests : Fixture { ${nested('OrderStateMachine', accept, 'Audited<S>')} }`)],
      parser,
    );
    expect(messages(result)).toEqual([
      expect.stringContaining('OrderStateMachine derives from Audited<S>'),
    ]);
  });

  it('reads classes that are no saga as nothing, without warnings', () => {
    const files = [
      { path: 'P.cs', content: 'public class Plain { public State X { get; set; } }' },
    ];
    expect(importSagas(files, parser)).toEqual({ sagas: [], warnings: [] });
    expect(importSagas([], parser)).toEqual({ sagas: [], warnings: [] });
  });

  it('warns that a sub-state is drawn as an ordinary state, naming it and its parent', () => {
    const result = importSagas(
      saga(
        `SubState(() => Paused, Working);
        this.SubState(() => Waiting, x => x.Sub, Working);
        SubState(() => Paused);`,
        'public State Paused { get; private set; }',
      ),
      parser,
    );
    expect(messages(result)).toEqual([
      'DemoStateMachine: SubState(Paused, Working): Paused is drawn as an ordinary state, not as a sub-state of Working.',
      'DemoStateMachine: SubState(Waiting, Working): Waiting is drawn as an ordinary state, not as a sub-state of Working.',
      'DemoStateMachine: SubState(…) is not shown in the diagram yet.',
    ]);
    expect(result.warnings.map((w) => [w.path, w.line])).toEqual([
      ['Demo.cs', 14],
      ['Demo.cs', 15],
      ['Demo.cs', 16],
    ]);
  });

  it('warns that the int form of InstanceState loses the mapping, and reads the property', () => {
    const plain = importSagas(saga('InstanceState(x => x.CurrentState);'), parser);
    expect(plain.warnings).toEqual([]);
    const result = importSagas(
      saga('InstanceState(x => x.CurrentState, Working, Waiting, Paused);'),
      parser,
    );
    expect(only(result).saga?.stateProperty).toBe('CurrentState');
    expect(result.warnings).toEqual([
      {
        path: 'Demo.cs',
        line: 14,
        message:
          'DemoStateMachine: InstanceState(…): the int mapping of the states and their order (Working, Waiting, Paused) are not kept.',
      },
    ]);
  });

  it('warns about a call of the constructor that it does not read, each time', () => {
    const result = importSagas(
      saga(
        `Configure(Working);
        this.Register<Start>();
        Configure(Waiting);`,
      ),
      parser,
    );
    expect(result.warnings).toEqual([
      { path: 'Demo.cs', line: 14, message: 'DemoStateMachine: Configure(…) is not read.' },
      { path: 'Demo.cs', line: 15, message: 'DemoStateMachine: Register(…) is not read.' },
      { path: 'Demo.cs', line: 16, message: 'DemoStateMachine: Configure(…) is not read.' },
    ]);
  });

  it('stays silent on calls that change nothing, helper methods and calls on other objects', () => {
    const result = importSagas(
      saga(
        `Name("demo");
        State(() => Working);
        SetCompleted(x => Task.FromResult(true));
        SetCompletedWhenFinalized();
        Helper();
        Console.WriteLine("x");
        Other();`,
        'private void Helper() { }',
      ),
      parser,
    );
    expect(messages(result)).toEqual(['DemoStateMachine: Other(…) is not read.']);
  });

  it('warns about OnMissingInstance and InsertOnInitial of an event, and keeps its correlation', () => {
    const result = importSagas(
      saga(
        `Event(() => Start, x =>
        {
            x.CorrelateById(m => m.Message.Id);
            x.OnMissingInstance(m => m.Discard());
            x.InsertOnInitial = true;
        });
        Event(() => Next, x => x.OnMissingInstance(m => m.Fault()));
        Initially(When(Start).TransitionTo(Working));`,
      ),
      parser,
    );
    expect(result.warnings.map((w) => [w.line, w.message])).toEqual([
      [17, 'DemoStateMachine: OnMissingInstance(…) is not shown in the diagram.'],
      [18, 'DemoStateMachine: InsertOnInitial is not shown in the diagram.'],
      [20, 'DemoStateMachine: OnMissingInstance(…) is not shown in the diagram.'],
    ]);
    expect(only(result).events?.find((e) => e.name === 'Start')?.correlation).toBe(
      'CorrelateById(m => m.Message.Id)',
    );
  });

  it('keeps the saga in its state when a handler has no transition: a transition to itself', () => {
    const d = only(importSagas(saga('During(Working, When(Next).Then(x => { }));'), parser));
    expect(edgesOf(d)).toEqual(['Working -Next-> Working']);
  });

  it('reads Finalize as a transition into the final state, and shows the end node only then', () => {
    const none = only(importSagas(saga('Initially(When(Start).TransitionTo(Working));'), parser));
    expect(none.nodes.some((n) => n.type === 'end')).toBe(false);
    const some = only(importSagas(saga('During(Working, When(Stop).Finalize());'), parser));
    expect(edgesOf(some)).toEqual(['Working -Stop-> Final']);
    expect(some.nodes.filter((n) => n.type === 'end')).toHaveLength(1);
  });

  it('reads TransitionTo(Final) like Finalize', () => {
    const d = only(importSagas(saga('During(Working, When(Stop).TransitionTo(Final));'), parser));
    expect(edgesOf(d)).toEqual(['Working -Stop-> Final']);
  });

  it('takes several states in During: one transition from each', () => {
    const d = only(importSagas(saga('During(Working, Waiting, When(Stop).Finalize());'), parser));
    expect(edgesOf(d)).toEqual(['Working -Stop-> Final', 'Waiting -Stop-> Final']);
  });

  it('turns the filter of When(E, filter) into a guard', () => {
    const d = only(
      importSagas(
        saga('During(Working, When(Next, ctx => ctx.Message.Total > 100).TransitionTo(Waiting));'),
        parser,
      ),
    );
    expect(edgesOf(d)).toEqual(['Working -Next [ctx.Message.Total > 100]-> Waiting']);
  });

  it('reads Send/SendAsync as commands and Publish/PublishAsync as events, from the message created', () => {
    const d = only(
      importSagas(
        saga(`Initially(When(Start)
          .Send(ctx => new A(ctx.Saga.CorrelationId))
          .SendAsync(new Uri("queue:b"), ctx => new B())
          .PublishAsync(ctx => new C())
          .Publish<D>(new { })
          .Publish(ctx => ctx.Init<E>(new { }))
          .TransitionTo(Working));`),
        parser,
      ),
    );
    expect(d.nodes.find((n) => n.name === 'Working')?.activities).toEqual([
      { kind: 'command', name: 'A' },
      { kind: 'command', name: 'B' },
      { kind: 'event', name: 'C' },
      { kind: 'event', name: 'D' },
      { kind: 'event', name: 'E' },
    ]);
  });

  it('keeps every activity of transitions into the same state, once, and says they differ', () => {
    const result = importSagas(
      saga(`
        Initially(When(Start).Send(ctx => new A()).TransitionTo(Working));
        During(Waiting,
          When(Next).Send(ctx => new A()).Publish(ctx => new B()).TransitionTo(Working),
          When(Stop).TransitionTo(Working));`),
      parser,
    );
    expect(only(result).nodes.find((n) => n.name === 'Working')?.activities).toEqual([
      { kind: 'command', name: 'A' },
      { kind: 'event', name: 'B' },
    ]);
    expect(messages(result)).toContain(
      'DemoStateMachine: Transitions into Working do different things; the diagram shows them all on the state.',
    );
  });

  it('puts the activities of WhenEnter first, and does not repeat one a transition has too', () => {
    const d = only(
      importSagas(
        saga(`
          Initially(When(Start).Send(ctx => new A()).TransitionTo(Working));
          WhenEnter(Working, b => b.Publish(ctx => new B()).Send(ctx => new A()));`),
        parser,
      ),
    );
    expect(d.nodes.find((n) => n.name === 'Working')?.activities).toEqual([
      { kind: 'event', name: 'B' },
      { kind: 'command', name: 'A' },
    ]);
  });

  it('warns at each place about a transition in WhenEnter, which is not drawn', () => {
    const result = importSagas(
      saga(`Initially(When(Start).TransitionTo(Working));
        WhenEnter(Working, b => b.Publish(ctx => new B())
          .TransitionTo(Waiting)
          .Finalize()
          .Send(ctx => new A()));
        WhenEnter(Waiting, b => b.TransitionTo(Working));`),
      parser,
    );
    expect(result.warnings.map((w) => [w.path, w.line, w.message])).toEqual(
      [
        [16, 'Working moves on to Waiting'],
        [17, 'Working moves on to Final'],
        [19, 'Waiting moves on to Working'],
      ].map(([line, move]) => [
        'Demo.cs',
        line,
        `DemoStateMachine: ${move} when it is entered (WhenEnter); a transition without an event is not drawn.`,
      ]),
    );
    const d = only(result);
    expect(edgesOf(d)).toEqual(['Initial -Start-> Working']);
    expect(d.nodes.map((n) => n.name)).toEqual(['Initial', 'Working', 'Waiting']);
    expect(d.nodes.find((n) => n.name === 'Working')?.activities).toEqual([
      { kind: 'event', name: 'B' },
      { kind: 'command', name: 'A' },
    ]);
  });

  it('warns about a TransitionTo in WhenEnter whose state cannot be read', () => {
    const result = importSagas(
      saga(`Initially(When(Start).TransitionTo(Working));
        WhenEnter(Working, b => b.TransitionTo());`),
      parser,
    );
    expect(messages(result)).toEqual([
      'DemoStateMachine: TransitionTo(…) names no state that could be read.',
    ]);
  });

  it('warns, with the line, about what is not shown yet, and about code that is left out', () => {
    const result = importSagas(
      saga(`Initially(When(Start)
          .Then(ctx => { })
          .Then(ctx => { })
          .Switch(ctx => ctx.Message.Kind)
          .TransitionTo(Working));
        WhenLeave(Working, b => b.Then(c => { }));`),
      parser,
    );
    expect(messages(result)).toEqual([
      'DemoStateMachine: Then(…) runs code; it is left out of the diagram.',
      'DemoStateMachine: Switch(…) is not shown in the diagram yet.',
      'DemoStateMachine: WhenLeave(…) is not shown in the diagram yet.',
    ]);
    // `Then` is said once, at its first place; the others where they are.
    expect(result.warnings.map((w) => w.line)).toEqual([15, 17, 19]);
    expect(edgesOf(only(result))).toEqual(['Initial -Start-> Working']);
  });

  it('says so for declarations in the constructor that are not drawn, instead of dropping them', () => {
    const result = importSagas(
      saga(`Fault<Start>(Start);
        OnUnhandledEvent(x => x.Ignore());
        Initially(When(Start).TransitionTo(Working));`),
      parser,
    );
    expect(messages(result)).toEqual([
      'DemoStateMachine: Fault(…) is not shown in the diagram yet.',
      'DemoStateMachine: OnUnhandledEvent(…) is not shown in the diagram yet.',
    ]);
  });

  it('reads If and IfElse as guarded transitions, the rest of an IfElse being the way out', () => {
    const d = only(
      importSagas(
        saga(`Initially(When(Start)
            .Publish(ctx => new B())
            .If(ctx => ctx.Message.Big, then => then.Send(ctx => new A()).TransitionTo(Working)));
          During(Working,
            When(Next).IfElse(ctx => ctx.Message.Fast,
              yes => yes.TransitionTo(Waiting),
              no => no.Finalize()));`),
        parser,
      ),
    );
    expect(edgesOf(d)).toEqual([
      'Initial -Start [ctx.Message.Big]-> Working',
      'Working -Next [ctx.Message.Fast]-> Waiting',
      'Working -Next [!(ctx.Message.Fast)]-> Final',
    ]);
    expect(d.nodes.find((n) => n.name === 'Working')?.activities).toEqual([
      { kind: 'event', name: 'B' },
      { kind: 'command', name: 'A' },
    ]);
  });

  it('reads a TransitionTo after an If as the one way out: the If only passes through', () => {
    const result = importSagas(
      saga(`Initially(When(Start)
            .Publish(ctx => new B())
            .If(ctx => ctx.Message.Big, then => then.Send(ctx => new A()).TransitionTo(Working))
            .Publish(ctx => new C())
            .TransitionTo(Waiting));`),
      parser,
    );
    const d = only(result);
    expect(edgesOf(d)).toEqual(['Initial -Start-> Waiting']);
    expect(d.nodes.find((n) => n.name === 'Waiting')?.activities).toEqual([
      { kind: 'event', name: 'B' },
      { kind: 'command', name: 'A' },
      { kind: 'event', name: 'C' },
    ]);
    expect(messages(result)).toEqual([
      'DemoStateMachine: When ctx.Message.Big holds, the saga passes through Working on its way to Waiting: drawn as one transition.',
      'DemoStateMachine: A only when ctx.Message.Big holds: shown as always.',
    ]);
    expect(result.warnings.map((w) => w.line)).toEqual([16, 16]);
  });

  it('warns about an If that cannot be read or is nested, and about code in a branch', () => {
    const result = importSagas(
      saga(`Initially(When(Start)
          .If(ctx => true, then => then.Then(c => { }).If(c => true, t => t.TransitionTo(Waiting)).TransitionTo(Working)));`),
      parser,
    );
    expect(messages(result)).toEqual([
      'DemoStateMachine: Then(…) runs code; it is left out of the diagram.',
      'DemoStateMachine: If(…) is not shown in the diagram yet.',
    ]);
  });

  const slipCall = (name: string) => `.Then(context =>
    {
        // Routing slip: ${name}
        var builder = new RoutingSlipBuilder(context.Saga.CorrelationId);
        builder.AddActivity("Pack", new Uri("queue:pack_execute"));
    })`;

  it('reads requests, timeouts and routing slips in the branches of an IfElse', () => {
    const result = importSagas(
      saga(
        `Initially(When(Start).TransitionTo(Working));
        During(Working,
          When(Next).IfElse(ctx => ctx.Message.Ok,
            ok => ok.Schedule(Reminder, ctx => new ReminderDue())${slipCall('Fulfil')}.TransitionTo(Waiting),
            no => no.Unschedule(Reminder).Request(Refund, ctx => new RefundPayment()).TransitionTo(Refunding)));`,
        'public State Refunding { get; private set; }',
      ),
      parser,
    );
    const d = only(result);
    expect(messages(result)).toEqual([]);
    const node = (name: string) => d.nodes.find((n) => n.name === name);
    expect(node('Waiting')?.timers).toEqual([{ action: 'schedule', name: 'Reminder' }]);
    expect(node('Waiting')?.routingSlips).toEqual([
      { name: 'Fulfil', activities: [{ name: 'Pack' }] },
    ]);
    expect(node('Waiting')?.requests).toBeUndefined();
    expect(node('Refunding')?.requests).toEqual([{ name: 'Refund' }]);
    expect(node('Refunding')?.timers).toEqual([{ action: 'unschedule', name: 'Reminder' }]);
    expect(node('Refunding')?.routingSlips).toBeUndefined();
    expect(node('Working')?.timers).toBeUndefined();
  });

  it('shows what a branch without a transition does as always, in the order of the chain', () => {
    const result = importSagas(
      saga(`Initially(When(Start)
          .Schedule(First, ctx => new Remind())
          .If(ctx => ctx.Message.Big, then => then.Unschedule(First).Request(Ask, ctx => new AskIt())${slipCall('Fulfil')})
          .Schedule(Last, ctx => new Remind())
          .TransitionTo(Working));`),
      parser,
    );
    const d = only(result);
    expect(edgesOf(d)).toEqual(['Initial -Start-> Working']);
    const working = d.nodes.find((n) => n.name === 'Working');
    expect(working?.requests).toEqual([{ name: 'Ask' }]);
    expect(working?.timers).toEqual([
      { action: 'schedule', name: 'First' },
      { action: 'unschedule', name: 'First' },
      { action: 'schedule', name: 'Last' },
    ]);
    expect(working?.routingSlips?.map((s) => s.name)).toEqual(['Fulfil']);
    expect(messages(result)).toEqual([
      'DemoStateMachine: Ask, unschedule First, routing slip Fulfil only when ctx.Message.Big holds: shown as always.',
    ]);
  });

  it('shows what a branch that keeps the state does on entering that state', () => {
    const result = importSagas(
      saga(`Initially(When(Start).TransitionTo(Working));
        During(Working, When(Next).If(ctx => ctx.Message.Big, then => then.Request(Ask, ctx => new AskIt())));`),
      parser,
    );
    expect(only(result).nodes.find((n) => n.name === 'Working')?.requests).toEqual([
      { name: 'Ask' },
    ]);
    expect(messages(result)).toEqual([
      'DemoStateMachine: Next keeps the saga in Working; Ask is shown on entering it.',
      'DemoStateMachine: Transitions into Working do different things; the diagram shows them all on the state.',
    ]);
  });

  it('reads a request: the declaration, the call on entry and the three answers', () => {
    const result = importSagas(
      saga(`Request(() => Ask, x => x.RequestId, r => r.Timeout = TimeSpan.FromSeconds(30));
        Initially(When(Start).Request(Ask, ctx => new AskIt()).TransitionTo(Working));
        During(Working,
          When(Ask.Completed).TransitionTo(Waiting),
          When(Ask.Faulted).Finalize(),
          When(Ask.TimeoutExpired).TransitionTo(Waiting));`),
      parser,
    );
    const d = only(result);
    expect(messages(result)).toEqual([]);
    expect(d.nodes.find((n) => n.name === 'Working')?.requests).toEqual([
      { name: 'Ask', timeout: '30s' },
    ]);
    expect(edgesOf(d)).toEqual([
      'Initial -Start-> Working',
      'Working -Ask.Completed-> Waiting',
      'Working -Ask.Faulted-> Final',
      'Working -Ask.TimeoutExpired-> Waiting',
    ]);
  });

  it('keeps the request of a further response, so two requests give two event names', () => {
    const result = importSagas(
      saga(
        `Request(() => CheckStock);
        Request(() => Ship);
        Initially(When(Start).Request(CheckStock, ctx => new CheckIt()).Request(Ship, ctx => new ShipIt()).TransitionTo(Working));
        During(Working,
          When(CheckStock.Completed2).TransitionTo(Waiting),
          When(CheckStock.Completed3).Finalize(),
          When(Ship.Completed2).TransitionTo(Waiting));
        During(Waiting, Ignore(CheckStock.Completed2));`,
        `public Request<DemoState, CheckIt, InStock, Out, Later> CheckStock { get; private set; }
        public Request<DemoState, ShipIt, Shipped, Held> Ship { get; private set; }`,
      ),
      parser,
    );
    const d = only(result);
    expect(messages(result)).toEqual([]);
    expect(edgesOf(d)).toEqual([
      'Initial -Start-> Working',
      'Working -CheckStock.Completed2-> Waiting',
      'Working -CheckStock.Completed3-> Final',
      'Working -Ship.Completed2-> Waiting',
    ]);
    expect(d.nodes.find((n) => n.name === 'Waiting')?.ignores).toEqual(['CheckStock.Completed2']);
  });

  it('reads a request made in WhenEnter, keeps an odd timeout as written, and a request without one', () => {
    const d = only(
      importSagas(
        saga(`Request(() => Ask, x => x.RequestId, r => r.Timeout = Settings.AskTimeout);
          Request(() => Check, x => x.CheckId);
          Initially(When(Start).TransitionTo(Working));
          WhenEnter(Working, b => b.Request(Ask, ctx => new AskIt()).Request(Check, ctx => new CheckIt()));`),
        parser,
      ),
    );
    expect(d.nodes.find((n) => n.name === 'Working')?.requests).toEqual([
      { name: 'Ask', timeout: 'Settings.AskTimeout' },
      { name: 'Check' },
    ]);
  });

  describe('messages on the way into the final state (ADR 0037)', () => {
    /** The transitions into a final state: where from, on what, into which node with which messages. */
    const endings = (d: Diagram) =>
      d.edges.flatMap((e) => {
        const target = d.nodes.find((n) => n.id === e.target)!;
        if (target.type !== 'end') return [];
        const source = d.nodes.find((n) => n.id === e.source)!.name;
        const sent = (target.activities ?? []).map((a) => `${a.kind} ${a.name}`);
        return [`${source} ${e.event}: ${[target.id, ...sent].join(', ')}`];
      });
    const endIds = (d: Diagram) => d.nodes.filter((n) => n.type === 'end').map((n) => n.id);
    const ready = 'public Event Ready { get; private set; }';
    const composite = 'CompositeEvent(() => Ready, x => x.Flags, Next, Stop);';

    it('draws one final node per ordered list of messages, in the order of the transitions', () => {
      const result = importSagas(
        saga(`Initially(When(Start).Publish(ctx => new OrderLost()).Send(ctx => new Refund()).Finalize());
          During(Working,
            When(Next).Send(ctx => new Refund()).Publish(ctx => new OrderLost()).Finalize(),
            When(Stop).Finalize());
          During(Waiting,
            When(Start).Publish(ctx => new OrderLost()).Finalize(),
            When(Next).Publish(ctx => new OrderLost()).Send(ctx => new Refund()).Finalize(),
            When(Stop).Send(ctx => new OrderLost()).Finalize());`),
        parser,
      );
      const d = only(result);
      expect(endings(d)).toEqual([
        'Initial Start: end-order-lost, event OrderLost, command Refund',
        'Working Next: end-refund, command Refund, event OrderLost',
        'Working Stop: end-1',
        'Waiting Start: end-order-lost-1, event OrderLost',
        'Waiting Next: end-order-lost, event OrderLost, command Refund',
        'Waiting Stop: end-order-lost-2, command OrderLost',
      ]);
      expect(endIds(d)).toEqual([
        'end-order-lost',
        'end-refund',
        'end-1',
        'end-order-lost-1',
        'end-order-lost-2',
      ]);
      expect(d.nodes.filter((n) => n.type === 'end').every((n) => n.name === 'Final')).toBe(true);
      expect(result.warnings).toEqual([]);
    });

    it('keeps end-1 for the node without messages, whatever a message is called', () => {
      const d = only(
        importSagas(
          saga(`During(Working,
            When(Next).Publish(ctx => new _1()).Finalize(),
            When(Stop).Finalize());`),
          parser,
        ),
      );
      expect(endings(d)).toEqual(['Working Next: end-1-1, event _1', 'Working Stop: end-1']);
    });

    it.each(['Finally(', 'WhenEnter(Final, '])(
      '%s…) adds its messages to every transition into the final state, after their own',
      (call) => {
        const result = importSagas(
          saga(`During(Working,
              When(Next).Publish(ctx => new A()).Finalize(),
              When(Stop).Finalize());
            ${call}x => x.Publish(ctx => new B()));`),
          parser,
        );
        expect(endings(only(result))).toEqual([
          'Working Next: end-a, event A, event B',
          'Working Stop: end-b, event B',
        ]);
        expect(result.warnings).toEqual([]);
      },
    );

    it('adds the messages of several calls in the order of the source, also through a helper', () => {
      const result = importSagas(
        saga(
          `During(Working, When(Stop).Finalize());
          Finally(x => x.Publish(ctx => new B()).Send(ctx => new C()));
          WhenEnter(Final, x => x.Publish(ctx => new D()));
          Closing();
          Finally(x => x.Publish(ctx => new B()));`,
          'void Closing() { Finally(x => x.Send(ctx => new E())); }',
        ),
        parser,
      );
      expect(endings(only(result))).toEqual([
        'Working Stop: end-b, event B, command C, event D, command E, event B',
      ]);
      expect(result.warnings).toEqual([]);
    });

    it('warns at each line about what a final state cannot show, and keeps the messages', () => {
      const result = importSagas(
        saga(`During(Working, When(Stop).Finalize());
          Finally(x => x
            .Request(Ask, ctx => new AskIt())
            .Schedule(Reminder, ctx => new Remind())
            .Then(ctx => Log(ctx))
            .Publish(ctx => new B()));
          WhenEnter(Final, x => x
            .Unschedule(Reminder)
            .ThenAsync(async context =>
            {
              var builder = new RoutingSlipBuilder(NewId.NextGuid());
              builder.AddActivity("Ship", new Uri("queue:ship_execute"));
            })
            .TransitionTo(Working));`),
        parser,
      );
      const cannot = (thing: string) =>
        `DemoStateMachine: ${thing} on the way into the final state cannot be shown: a final state only sends and publishes messages.`;
      expect(result.warnings.map((w) => [w.path, w.line, w.message])).toEqual([
        ['Demo.cs', 16, cannot('Ask')],
        ['Demo.cs', 17, cannot('schedule Reminder')],
        ['Demo.cs', 18, 'DemoStateMachine: Then(…) runs code; it is left out of the diagram.'],
        ['Demo.cs', 21, cannot('unschedule Reminder')],
        ['Demo.cs', 22, cannot('routing slip RoutingSlip')],
        [
          'Demo.cs',
          27,
          'DemoStateMachine: Final moves on to Working when it is entered (WhenEnter); a transition without an event is not drawn.',
        ],
      ]);
      expect(endings(only(result))).toEqual(['Working Stop: end-b, event B']);
    });

    it('warns about a Finally or WhenEnter(Final, …) whose code cannot be read', () => {
      const result = importSagas(
        saga(`During(Working, When(Stop).Finalize());
          Finally(Closing);
          Finally(x => { Log(x); x.Publish(ctx => new B()); });
          WhenEnter(Final, x => { Log(x); x.Publish(ctx => new B()); });`),
        parser,
      );
      expect(messages(result)).toEqual([
        'DemoStateMachine: Finally(…) could not be read.',
        'DemoStateMachine: Finally(…) could not be read.',
        'DemoStateMachine: WhenEnter(…) could not be read.',
      ]);
    });

    it('says once that the messages are not shown when no transition is drawn into the final state', () => {
      const result = importSagas(
        saga(`During(Working, When(Next).TransitionTo(Waiting));
          During(Final, When(Stop).Finalize());
          Finally(x => x.Publish(ctx => new B()));
          WhenEnter(Final, x => x.Send(ctx => new C()));`),
        parser,
      );
      expect(endIds(only(result))).toEqual([]);
      expect(result.warnings.map((w) => [w.line, w.message])).toEqual([
        [
          16,
          'DemoStateMachine: The messages of the final state (B, C) are not shown: no drawn transition leads into the final state.',
        ],
        [
          15,
          'DemoStateMachine: When(Stop) leaves the final state, which a diagram cannot show: not drawn.',
        ],
      ]);
    });

    it('still warns about WhenEnter(Initial, …)', () => {
      const result = importSagas(
        saga(`During(Working, When(Stop).Finalize());
          WhenEnter(Initial, x => x.Publish(ctx => new B()));`),
        parser,
      );
      expect(messages(result)).toEqual([
        'DemoStateMachine: WhenEnter(Initial, …): nothing is shown in the initial state.',
      ]);
      expect(endings(only(result))).toEqual(['Working Stop: end-1']);
    });

    it('reads TransitionTo(Final), DuringAny and a message published twice', () => {
      const d = only(
        importSagas(
          saga(`During(Working, When(Next).Publish(ctx => new B()).Publish(ctx => new B()).TransitionTo(Final));
            DuringAny(When(Stop).Publish(ctx => new B()).Finalize());`),
          parser,
        ),
      );
      expect(endings(d)).toEqual([
        'Working Next: end-b, event B, event B',
        'Any state Stop: end-b-1, event B',
      ]);
    });

    it('gives each branch its own messages, in the order the code sends them', () => {
      const result = importSagas(
        saga(`During(Working,
            When(Next)
              .Publish(ctx => new First())
              .IfElse(ctx => ctx.Message.Ok,
                yes => yes.Publish(ctx => new Accepted()).Finalize(),
                no => no.Send(ctx => new Refund()).TransitionTo(Final))
              .Publish(ctx => new Last()),
            When(Stop).If(ctx => ctx.Message.Now, then => then.Publish(ctx => new Stopped()).Finalize()));`),
        parser,
      );
      expect(endings(only(result))).toEqual([
        'Working Next: end-first, event First, event Accepted, event Last',
        'Working Next: end-first-1, event First, command Refund, event Last',
        'Working Stop: end-stopped, event Stopped',
      ]);
      expect(result.warnings).toEqual([]);
    });

    it('keeps that order behind an If the saga only passes through', () => {
      const d = only(
        importSagas(
          saga(`During(Working, When(Next)
            .If(ctx => ctx.Message.Vip, then => then.Publish(ctx => new Greeted()))
            .Publish(ctx => new Checked())
            .IfElse(ctx => ctx.Message.Ok,
              yes => yes.Publish(ctx => new Accepted()).Finalize(),
              no => no.TransitionTo(Waiting))
            .Publish(ctx => new Last())
            .TransitionTo(Waiting));`),
          parser,
        ),
      );
      expect(endings(d)).toEqual([
        'Working Next: end-greeted, event Greeted, event Checked, event Accepted, event Last',
      ]);
    });

    it('follows helper and extension methods', () => {
      const d = only(
        importSagas(
          saga(
            'During(Working, Lost(Next), When(Stop).Say().Finalize());',
            `EventActivityBinder<DemoState, Next> Lost(Event<Next> e) =>
              When(e).Publish(ctx => new OrderLost()).Finalize();`,
            `public static class Says {
              public static EventActivityBinder<DemoState, T> Say<T>(this EventActivityBinder<DemoState, T> b) =>
                b.Send(ctx => new Goodbye());
            }`,
          ),
          parser,
        ),
      );
      expect(endings(d)).toEqual([
        'Working Next: end-order-lost, event OrderLost',
        'Working Stop: end-goodbye, command Goodbye',
      ]);
    });

    it('draws no final node for a transition that is not drawn', () => {
      const d = only(
        importSagas(
          saga(`Initially(When(Start).TransitionTo(Working));
            During(Final, When(Next).Publish(ctx => new B()).Finalize());`),
          parser,
        ),
      );
      expect(endIds(d)).toEqual([]);
    });

    it('reads the way out of a join; handlers that send the same give no warning', () => {
      const result = importSagas(
        saga(
          `${composite}
          During(Working, When(Next), When(Ready).Publish(ctx => new Done()).Finalize());
          During(Waiting, When(Stop), When(Ready).Publish(ctx => new Done()).Finalize());`,
          ready,
        ),
        parser,
      );
      expect(endings(only(result))).toEqual(['Ready Ready: end-done, event Done']);
      expect(result.warnings).toEqual([]);
    });

    it('draws the first of the handlers of a composite event, and names what the others send once', () => {
      const result = importSagas(
        saga(
          `${composite}
          During(Working,
            When(Next), When(Stop),
            When(Ready).Publish(ctx => new Done()).Finalize());
          During(Waiting, When(Ready).Publish(ctx => new Done()).Send(ctx => new Refund()).Finalize());
          During(Late, When(Ready).Publish(ctx => new Expired()).Send(ctx => new Refund()).Finalize());`,
          `${ready} public State Late { get; private set; }`,
        ),
        parser,
      );
      expect(endings(only(result))).toEqual(['Ready Ready: end-done, event Done']);
      expect(messages(result)).toEqual([
        'DemoStateMachine: The handlers of Ready send different messages on the way into the final state: those of the first are drawn, Refund, Expired left out.',
      ]);
      expect(result.warnings.map((w) => w.line)).toEqual([18]);
    });

    it('says that the handlers differ also when the others only send less', () => {
      const result = importSagas(
        saga(
          `${composite}
          During(Working,
            When(Next), When(Stop),
            When(Ready).Publish(ctx => new Done()).Finalize());
          During(Waiting, When(Ready).Finalize());`,
          ready,
        ),
        parser,
      );
      expect(messages(result)).toEqual([
        'DemoStateMachine: The handlers of Ready send different messages on the way into the final state: those of the first are drawn.',
      ]);
    });

    const slip = `Then(ctx =>
      {
          // Routing slip: Undo
          var builder = new RoutingSlipBuilder(NewId.NextGuid());
      })`;

    it('names only requests, timers and routing slips in the warning, and draws the messages', () => {
      const result = importSagas(
        saga(`During(Working, When(Next)
            .Publish(ctx => new B())
            .Request(Ask, ctx => new AskIt())
            .Unschedule(Reminder)
            .${slip}
            .Finalize());`),
        parser,
      );
      expect(endings(only(result))).toEqual(['Working Next: end-b, event B']);
      expect(messages(result)).toEqual([
        'DemoStateMachine: Ask, unschedule Reminder, routing slip Undo on the way into the final state cannot be shown: a final state only sends and publishes messages.',
      ]);
    });

    it('gives that warning also for a handler of a composite event that is not drawn, once per thing', () => {
      const result = importSagas(
        saga(
          `${composite}
          During(Working, When(Next), When(Stop), When(Ready).Unschedule(Reminder).Finalize());
          During(Waiting, When(Ready).Unschedule(Reminder).Request(Ask, ctx => new AskIt()).Finalize());`,
          ready,
        ),
        parser,
      );
      const why =
        'on the way into the final state cannot be shown: a final state only sends and publishes messages.';
      expect(messages(result).sort()).toEqual([
        `DemoStateMachine: Ask ${why}`,
        `DemoStateMachine: unschedule Reminder ${why}`,
      ]);
    });
  });

  it('reads a timeout: the declaration, Schedule and Unschedule in order, and Received as the event', () => {
    const result = importSagas(
      saga(`Schedule(() => Reminder, x => x.TimeoutId, s =>
          { s.Delay = TimeSpan.FromMinutes(5); s.Received = e => e.CorrelateById(c => c.Message.CorrelationId); });
        Initially(When(Start).Schedule(Reminder, ctx => new Remind()).TransitionTo(Working));
        During(Working,
          When(Reminder.Received).Unschedule(Reminder).TransitionTo(Waiting),
          When(Next).Unschedule(Reminder).TransitionTo(Waiting));`),
      parser,
    );
    const d = only(result);
    expect(messages(result)).toEqual([]);
    expect(d.nodes.find((n) => n.name === 'Working')?.timers).toEqual([
      { action: 'schedule', name: 'Reminder', delay: '5m' },
    ]);
    expect(d.nodes.find((n) => n.name === 'Waiting')?.timers).toEqual([
      { action: 'unschedule', name: 'Reminder' },
    ]);
    expect(edgesOf(d)).toEqual([
      'Initial -Start-> Working',
      'Working -Reminder-> Waiting',
      'Working -Next-> Waiting',
    ]);
  });

  it('reads AnyReceived of a schedule as its timeout, like Received', () => {
    const d = only(
      importSagas(
        saga(`Schedule(() => Reminder, x => x.TimeoutId, s => s.Delay = TimeSpan.FromMinutes(5));
          Initially(When(Start).Schedule(Reminder, ctx => new Remind()).TransitionTo(Working));
          During(Working, When(Reminder.AnyReceived).TransitionTo(Waiting));`),
        parser,
      ),
    );
    expect(edgesOf(d)).toEqual(['Initial -Start-> Working', 'Working -Reminder-> Waiting']);
  });

  it('reads a timeout set in WhenEnter, with a delay that is not a plain duration', () => {
    const d = only(
      importSagas(
        saga(`Schedule(() => Reminder, x => x.TimeoutId, s => s.Delay = Settings.ReminderDelay);
          Initially(When(Start).TransitionTo(Working));
          WhenEnter(Working, b => b.Schedule(Reminder, ctx => new Remind()).Publish(ctx => new B()));`),
        parser,
      ),
    );
    expect(d.nodes.find((n) => n.name === 'Working')?.timers).toEqual([
      { action: 'schedule', name: 'Reminder', delay: 'Settings.ReminderDelay' },
    ]);
  });

  it('reads a CompositeEvent as a join: handlers that stay lead into it, its own handler leaves it', () => {
    const result = importSagas(
      saga(
        `CompositeEvent(() => Ready, x => x.Flags, Next, Stop);
        Initially(When(Start).TransitionTo(Working));
        During(Working,
          When(Next),
          When(Stop),
          When(Ready).TransitionTo(Waiting));
        During(Waiting, When(Ready).TransitionTo(Waiting));`,
        'public Event Ready { get; private set; }',
      ),
      parser,
    );
    const d = only(result);
    expect(messages(result)).toEqual([]);
    expect(d.nodes.filter((n) => n.type === 'join').map((n) => n.name)).toEqual(['Ready']);
    expect(edgesOf(d)).toEqual([
      'Initial -Start-> Working',
      'Working -Next-> Ready',
      'Working -Stop-> Ready',
      'Ready -Ready-> Waiting',
    ]);
  });

  it('draws a join once when several states handle the composite event', () => {
    const d = only(
      importSagas(
        saga(
          `CompositeEvent(() => Ready, x => x.Flags, Next, Stop);
          Initially(When(Start).TransitionTo(Working));
          During(Working, When(Next), When(Ready).TransitionTo(Waiting));
          During(Waiting, When(Stop), When(Ready).TransitionTo(Waiting));`,
          'public Event Ready { get; private set; }',
        ),
        parser,
      ),
    );
    expect(edgesOf(d).filter((e) => e.includes('Ready -Ready'))).toEqual([
      'Ready -Ready-> Waiting',
    ]);
  });

  it('warns about what a join cannot show: options, a member that moves on, activities, no use', () => {
    const result = importSagas(
      saga(
        `CompositeEvent(() => Ready, x => x.Flags, CompositeEventOptions.IncludeInitial, Next, Stop);
        CompositeEvent(() => Unused, x => x.Other, Odd, Even);
        Initially(When(Start).TransitionTo(Working));
        During(Working,
          When(Next).Publish(ctx => new B()),
          When(Stop).TransitionTo(Waiting),
          When(Ready).TransitionTo(Waiting));`,
        'public Event Ready { get; private set; } public Event Unused { get; private set; } public Event<Odd> Odd { get; private set; } public Event<Even> Even { get; private set; }',
      ),
      parser,
    );
    expect(messages(result)).toEqual([
      'DemoStateMachine: CompositeEventOptions.IncludeInitial is not shown in the diagram.',
      'DemoStateMachine: Stop counts towards the join Ready but moves the saga on: drawn as an ordinary transition, not into the join.',
      'DemoStateMachine: The join Unused is not used by any transition: not drawn.',
      'DemoStateMachine: B on Next, which counts towards the join Ready, cannot be shown.',
    ]);
  });

  describe('routing slips (ADR 0023)', () => {
    const members = `
      public Event<RoutingSlipCompleted> SlipDone { get; private set; }
      public Event<RoutingSlipFaulted> SlipFailed { get; private set; }`;
    const events = `
      Event(() => SlipDone, x => x.CorrelateById(c => c.Message.TrackingNumber));
      Event(() => SlipFailed, x => x.CorrelateById(c => c.Message.TrackingNumber));`;

    it('reads the slip a transition builds, with its itinerary, and names its outcomes after it', () => {
      const result = importSagas(
        saga(
          `${events}
          Initially(When(Start)
            .ThenAsync(async context =>
            {
                // Routing slip: Fulfil
                var builder = new RoutingSlipBuilder(context.Saga.CorrelationId);
                builder.AddActivity("Reserve", new Uri("queue:reserve_execute")); // compensates
                builder.AddActivity(nameof(Charge), new Uri("queue:charge_execute"), new { Amount = 1 }); // compensates
                builder.AddActivity("Notify", new Uri("queue:notify_execute"));
                await builder.AddSubscription(context.ReceiveContext.InputAddress, RoutingSlipEvents.Completed | RoutingSlipEvents.Faulted);
                await context.Execute(builder.Build());
            })
            .TransitionTo(Working));
          During(Working,
            When(SlipDone).TransitionTo(Waiting),
            When(SlipFailed).Finalize());`,
          members,
        ),
        parser,
      );
      const d = only(result);
      expect(messages(result)).toEqual([]);
      expect(d.nodes.find((n) => n.name === 'Working')?.routingSlips).toEqual([
        {
          name: 'Fulfil',
          activities: [
            { name: 'Reserve', compensates: true },
            { name: 'Charge', compensates: true },
            { name: 'Notify' },
          ],
        },
      ]);
      expect(edgesOf(d)).toEqual([
        'Initial -Start-> Working',
        'Working -Fulfil.Completed-> Waiting',
        'Working -Fulfil.Faulted-> Final',
      ]);
      // Their correlation is Courier's: not kept as event metadata of the diagram.
      expect(d.events?.map((e) => e.name) ?? []).not.toContain('SlipDone');
    });

    it('reads a slip started in WhenEnter, named after its builder variable without a comment', () => {
      const d = only(
        importSagas(
          saga(
            `${events}
            Initially(When(Start).TransitionTo(Working));
            WhenEnter(Working, b => b.ThenAsync(async context =>
            {
                var shipOrder = new RoutingSlipBuilder(NewId.NextGuid());
                shipOrder.AddActivity("Pack", new Uri("queue:pack_execute"));
                await context.Execute(shipOrder.Build());
            }));
            During(Working, When(SlipDone).Finalize(), When(SlipFailed).Finalize());`,
            members,
          ),
          parser,
        ),
      );
      expect(d.nodes.find((n) => n.name === 'Working')?.routingSlips).toEqual([
        { name: 'ShipOrder', activities: [{ name: 'Pack' }] },
      ]);
      expect(edgesOf(d)).toContain('Working -ShipOrder.Completed-> Final');
    });

    it('keeps an outcome as written, with a warning, when its state starts no slip; other code still warns', () => {
      const result = importSagas(
        saga(
          `${events}
          Initially(When(Start).Then(c => Console.WriteLine("x")).TransitionTo(Working));
          During(Working, When(SlipDone).Finalize());`,
          members,
        ),
        parser,
      );
      expect(messages(result)).toEqual([
        'DemoStateMachine: Then(…) runs code; it is left out of the diagram.',
        'DemoStateMachine: SlipDone is the outcome of a routing slip, but Working starts none: shown as it is.',
      ]);
      expect(edgesOf(only(result))).toContain('Working -SlipDone-> Final');
    });
  });

  it('does not draw what cannot be drawn, and says so', () => {
    const result = importSagas(
      saga(`
        Initially(When(Start).Then(ctx => { }));
        DuringAny(When(Stop).Then(ctx => { }));
        During(Working, When(Next).TransitionTo(Initial));`),
      parser,
    );
    expect(only(result).edges).toEqual([]);
    expect(messages(result)).toEqual(
      expect.arrayContaining([
        'DemoStateMachine: When(Start) stays in or returns to the initial state: not drawn.',
        'DemoStateMachine: DuringAny(When(Stop)…) leads nowhere: not drawn.',
        'DemoStateMachine: When(Next) stays in or returns to the initial state: not drawn.',
      ]),
    );
  });

  it('names a state that is used but not declared, and says so', () => {
    const result = importSagas(saga('Initially(When(Start).TransitionTo(Inherited));'), parser);
    expect(only(result).nodes.map((n) => n.name)).toContain('Inherited');
    expect(messages(result)).toContain(
      'DemoStateMachine: The state Inherited is not declared in the given files.',
    );
  });

  it('takes the names before the first handler of During as states, declared or not', () => {
    const result = importSagas(
      saga(`During(Inherited, Working, When(Next).TransitionTo(Waiting));
        During(Base.Other, Ignore(Stop));`),
      parser,
    );
    const d = only(result);
    expect(edgesOf(d)).toEqual(['Inherited -Next-> Waiting', 'Working -Next-> Waiting']);
    expect(d.nodes.find((n) => n.name === 'Other')?.ignores).toEqual(['Stop']);
    expect(messages(result)).toEqual([
      'DemoStateMachine: The state Inherited is not declared in the given files.',
      'DemoStateMachine: The state Other is not declared in the given files.',
    ]);
    expect(result.warnings.map((w) => w.line)).toEqual([14, 15]);
  });

  it('reads the helper methods the constructor calls, in order, and calls qualified with this', () => {
    const result = importSagas(
      saga(
        'this.Initially(When(Start).TransitionTo(Working)); ConfigureStates();',
        `void ConfigureStates() { this.During(Working, When(Next).TransitionTo(Waiting)); this.More(); }
         void More() => During(Waiting, When(Stop).Finalize());`,
      ),
      parser,
    );
    expect(edgesOf(only(result))).toEqual([
      'Initial -Start-> Working',
      'Working -Next-> Waiting',
      'Waiting -Stop-> Final',
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('reads a helper method in another part of a partial class', () => {
    const result = importSagas(
      [
        {
          path: 'P.cs',
          content: `partial class P : MassTransitStateMachine<S> {
            public State A { get; set; }
            public Event<E> E { get; set; }
            P() { Configure(); }
          }`,
        },
        {
          path: 'P.Setup.cs',
          content: 'partial class P { void Configure() { Initially(When(E).TransitionTo(A)); } }',
        },
      ],
      parser,
    );
    expect(edgesOf(only(result))).toEqual(['Initial -E-> A']);
  });

  it('stops following helper methods at the depth limit, and says so', () => {
    const result = importSagas(
      saga('Initially(When(Start).TransitionTo(Working)); Loop();', 'void Loop() => Loop();'),
      parser,
    );
    expect(messages(result)).toEqual([
      'DemoStateMachine: Loop(…) is more than 6 helper methods deep: it is not read.',
    ]);
  });

  it('passes the arguments of a helper method in: a state given as a parameter', () => {
    const result = importSagas(
      saga(
        'Initially(Go(When(Start), Working));',
        'EventActivityBinder<DemoState, Start> Go(EventActivityBinder<DemoState, Start> b, State to) => b.TransitionTo(to);',
      ),
      parser,
    );
    expect(edgesOf(only(result))).toEqual(['Initial -Start-> Working']);
  });

  it('warns, with the line, about each statement of the constructor it does not read', () => {
    const result = importSagas(
      saga(`foreach (var s in new[] { 1 }) { During(Working, When(Next).TransitionTo(Waiting)); }
        if (true) { }
        void Local() { }
        // a comment is fine
        ;`),
      parser,
    );
    expect(messages(result)).toEqual([
      'DemoStateMachine: This loop is not read: what it declares is missing from the diagram.',
      'DemoStateMachine: This if statement is not read: what it declares is missing from the diagram.',
      'DemoStateMachine: This local function is not read: what it declares is missing from the diagram.',
    ]);
    expect(result.warnings.map((w) => w.line)).toEqual([14, 15, 16]);
  });

  it('does not draw a transition out of the final state, and says so', () => {
    const result = importSagas(
      saga(`Initially(When(Start).TransitionTo(Working));
        During(Final, When(Next).TransitionTo(Working));`),
      parser,
    );
    const d = only(result);
    expect(edgesOf(d)).toEqual(['Initial -Start-> Working']);
    expect(d.edges.every((e) => e.source)).toBe(true);
    expect(messages(result)).toEqual([
      'DemoStateMachine: When(Next) leaves the final state, which a diagram cannot show: not drawn.',
    ]);
  });

  it('keeps an Ignore with a filter, and says that it is conditional', () => {
    const result = importSagas(
      saga(`Initially(When(Start).TransitionTo(Working));
        During(Working, Ignore(Next, x => x.Message.Late));`),
      parser,
    );
    expect(only(result).nodes.find((n) => n.name === 'Working')?.ignores).toEqual(['Next']);
    expect(messages(result)).toEqual([
      'DemoStateMachine: Ignore(Next, …) ignores Next only when its filter holds; the diagram shows it as always ignored.',
    ]);
    expect(result.warnings.map((w) => w.line)).toEqual([15]);
  });

  it('warns about a handler it cannot read, and a message type it cannot find', () => {
    const result = importSagas(
      saga('Initially(Handlers(), When(Start).Send(ctx => Make()).TransitionTo(Working));'),
      parser,
    );
    expect(messages(result)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('The message type of Send(…) could not be read.'),
      ]),
    );
    expect(edgesOf(only(result))).toEqual(['Initial -Start-> Working']);
  });

  it('gives states with the same slug different ids', () => {
    const d = only(
      importSagas(
        saga('', 'public State FooBar { get; set; } public State Foo_Bar { get; set; }'),
        parser,
      ),
    );
    const ids = d.nodes.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('survives a file that is not valid C#', () => {
    const result = importSagas([{ path: 'Broken.cs', content: 'class { ( ' }], parser);
    expect(result.sagas).toEqual([]);
  });
});

describe('importSagas with base classes', () => {
  const base = {
    path: 'Base.cs',
    content: `
using Machine = MassTransit.MassTransitStateMachine<Shared.Placeholder>;
namespace Shared {
  public abstract class Audited<TSaga> : global::MassTransit.MassTransitStateMachine<TSaga> where TSaga : class {
    public State Archived { get; set; }
    public Event<Archive> Archive { get; set; }
    protected Audited() { DuringAny(When(Archive).TransitionTo(Archived)); Configure(); }
    protected virtual void Configure() { Initially(When(Archive).Finalize()); }
  }
  public abstract class Tracked<TInstance, TOther> : Audited<TInstance> where TInstance : class { }
}`,
  };

  it('follows a chain of generic bases to the instance type, the base first; abstract bases are no sagas', () => {
    const result = importSagas(
      [
        base,
        {
          path: 'Order.cs',
          content: `
namespace Shop {
  public class OrderMachine : Shared.Tracked<OrderState, int> {
    public State Open { get; set; }
    public Event<Placed> Placed { get; set; }
    public OrderMachine() { Initially(When(Placed).TransitionTo(Open)); }
    protected override void Configure() { During(Open, When(Placed).TransitionTo(Open)); }
  }
}`,
        },
      ],
      parser,
    );
    const d = only(result);
    expect(d.saga).toMatchObject({
      className: 'OrderMachine',
      namespace: 'Shop',
      instanceType: 'OrderState',
    });
    expect(d.nodes.map((n) => n.name)).toEqual(['Initial', 'Archived', 'Open', 'Any state']);
    // Configure of the derived class hides the one of the base.
    expect(edgesOf(d)).toEqual([
      'Any state -Archive-> Archived',
      'Open -Placed-> Open',
      'Initial -Placed-> Open',
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('reads a base behind a using alias, and says so for a cycle of bases', () => {
    const result = importSagas(
      [
        {
          path: 'A.cs',
          content: `using SM = MassTransit.MassTransitStateMachine<AState>;
            class A : SM { public State Open { get; set; } public Event<E> E { get; set; }
              A() { Initially(When(E).TransitionTo(Open)); } }
            class X : Y { X() { Initially(When(E).TransitionTo(Open)); } }
            class Y : X { }`,
        },
      ],
      parser,
    );
    expect(result.sagas.map((s) => s.diagram.saga?.instanceType)).toEqual(['AState']);
    expect(messages(result)).toEqual([
      'X: its base classes form a cycle (X → Y → X); it is not read.',
      'Y: its base classes form a cycle (Y → X → Y); it is not read.',
    ]);
  });
});

describe('importSagas with extension methods', () => {
  const machine = (handler: string): SourceFile => ({
    path: 'M.cs',
    content: `class M : MassTransitStateMachine<S> {
  public State A { get; set; }
  public State B { get; set; }
  public Event<E> E { get; set; }
  M() { Initially(When(E).TransitionTo(B)); During(B, ${handler}); }
}`,
  });
  const extensions = (methods: string): SourceFile => ({
    path: 'Ext.cs',
    content: `static class Ext {\n${methods}\n}`,
  });

  it('follows an extension method, with a default value for a parameter not passed', () => {
    const result = importSagas(
      [
        machine('When(E).Go(A)'),
        extensions(`public static B Go<B>(this B b, State to, bool loud = true) =>
          b.Publish(c => new Moved()).TransitionTo(to);`),
      ],
      parser,
    );
    const d = only(result);
    expect(edgesOf(d)).toEqual(['Initial -E-> B', 'B -E-> A']);
    expect(d.nodes.find((n) => n.name === 'A')?.activities).toEqual([
      { kind: 'event', name: 'Moved' },
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('says so for a call that fits several extension methods, where the call is', () => {
    const result = importSagas(
      [
        machine('When(E).Go(A)'),
        extensions(`public static B Go<B>(this B b, State to) => b.TransitionTo(to);
          public static B Go<B>(this B b, State to, int n = 0) => b.TransitionTo(to);`),
      ],
      parser,
    );
    expect(result.warnings).toEqual([
      {
        path: 'M.cs',
        line: 5,
        message:
          'M: Go(…) could be any of 2 extension methods with 1 arguments; it is left out of the diagram.',
      },
    ]);
  });

  it('places warnings about code in an extension method in its file, and stops at the depth limit', () => {
    const result = importSagas(
      [
        machine('When(E).Go(A)'),
        extensions(`public static B Go<B>(this B b, State to) =>
          b.Then(c => Log()).Deeper().TransitionTo(to);
          public static B Deeper<B>(this B b) => b.Deeper();`),
      ],
      parser,
    );
    expect(edgesOf(only(result))).toEqual(['Initial -E-> B', 'B -E-> A']);
    expect(result.warnings).toEqual([
      {
        path: 'Ext.cs',
        line: 4,
        message: 'M: Deeper(…) is more than 6 helper methods deep: it is not read.',
      },
      { path: 'Ext.cs', line: 3, message: 'M: Then(…) runs code; it is left out of the diagram.' },
    ]);
  });

  const block = (methods: string, receiver = 'B b'): SourceFile =>
    extensions(`extension<B>(${receiver}) {\n${methods}\n}`);

  it('follows a method of an extension block like an extension method', () => {
    const result = importSagas(
      [
        machine('When(E).Go(A)'),
        block(`public B Go(State to, bool loud = true) =>
          b.Publish(c => new Moved()).TransitionTo(to);`),
      ],
      parser,
    );
    const d = only(result);
    expect(edgesOf(d)).toEqual(['Initial -E-> B', 'B -E-> A']);
    expect(d.nodes.find((n) => n.name === 'A')?.activities).toEqual([
      { kind: 'event', name: 'Moved' },
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('says so for a call that fits a method of a block and another extension method', () => {
    const result = importSagas(
      [
        machine('When(E).Go(A)'),
        extensions(`public static B Go<B>(this B b, State to) => b.TransitionTo(to);
          extension<B>(B b) { public B Go(State to) { return b.TransitionTo(to); } }`),
      ],
      parser,
    );
    expect(messages(result)).toEqual([
      'M: Go(…) could be any of 2 extension methods with 1 arguments; it is left out of the diagram.',
    ]);
  });

  it('follows methods of an extension block six levels deep, and no further', () => {
    const chain = (length: number) =>
      block(
        Array.from({ length }, (_, i) =>
          i < length - 1
            ? `public B Go${i}(State to) => b.Go${i + 1}(to);`
            : `public B Go${i}(State to) => b.TransitionTo(to);`,
        ).join('\n'),
      );
    const six = importSagas([machine('When(E).Go0(A)'), chain(6)], parser);
    expect(edgesOf(only(six))).toEqual(['Initial -E-> B', 'B -E-> A']);
    expect(six.warnings).toEqual([]);
    const seven = importSagas([machine('When(E).Go0(A)'), chain(7)], parser);
    expect(messages(seven)).toEqual([
      'M: Go6(…) is more than 6 helper methods deep: it is not read.',
    ]);
  });

  it.each([
    ['a static member of a block', block('public static B Go(State to) => default!;')],
    ['a method of a block without a receiver name', block('public B Go(State to) => this;', 'B')],
  ])('does not take %s for an extension method', (_what, file) => {
    const result = importSagas([machine('When(E).Go(A)'), file], parser);
    expect(edgesOf(only(result))).toEqual(['Initial -E-> B', 'B -E-> B']);
    expect(messages(result)).toEqual(['M: Go(…) runs code; it is left out of the diagram.']);
  });

  it('does not take a static method of a class that is not static for an extension', () => {
    const result = importSagas(
      [
        machine('When(E).Go(A)'),
        {
          path: 'Ext.cs',
          content: 'class Ext { public static B Go<B>(this B b, State to) => b.TransitionTo(to); }',
        },
      ],
      parser,
    );
    expect(edgesOf(only(result))).toEqual(['Initial -E-> B', 'B -E-> B']);
    expect(messages(result)).toEqual(['M: Go(…) runs code; it is left out of the diagram.']);
  });
});

describe('createCSharpParser', () => {
  it('takes the tree-sitter runtime and the grammar as bytes too, as a bundler hands them over', async () => {
    const { readFile } = await import('node:fs/promises');
    const { createRequire } = await import('node:module');
    const { createCSharpParser } = await import('./parser');
    const require = createRequire(import.meta.url);
    const fromBytes = await createCSharpParser({
      grammar: new Uint8Array(
        await readFile(require.resolve('tree-sitter-c-sharp/tree-sitter-c_sharp.wasm')),
      ),
      runtime: new Uint8Array(
        await readFile(require.resolve('web-tree-sitter/web-tree-sitter.wasm')),
      ),
    });
    const files = sample('order');
    expect(serializeDiagram(only(importSagas(files, fromBytes)))).toBe(
      serializeDiagram(only(importSagas(files, parser))),
    );
  });
});

describe('importSagas limits', () => {
  const content = (bytes: number) => `// ${'x'.repeat(bytes - 4)}\n`;

  it('reads a file of exactly the largest size', () => {
    const file = { path: 'Big.cs', content: content(IMPORT_LIMITS.maxFileBytes) };
    expect(new TextEncoder().encode(file.content).byteLength).toBe(IMPORT_LIMITS.maxFileBytes);
    expect(importSagas([file], parser)).toEqual({ sagas: [], warnings: [] });
  });

  it('skips a file one byte over with a warning on that file, and reads the others', () => {
    const big = { path: 'Big.cs', content: content(IMPORT_LIMITS.maxFileBytes + 1) };
    const result = importSagas([big, ...sample('order')], parser);
    expect(result.warnings.filter((w) => w.path === 'Big.cs')).toEqual([
      {
        path: 'Big.cs',
        line: 1,
        message: 'This file is 2 MB; Ariadne imports C# files up to 2 MB. It was skipped.',
      },
    ]);
    expect(result.sagas).toHaveLength(1);
  });

  it('counts bytes, not characters', () => {
    const wide = { path: 'Wide.cs', content: `// ${'é'.repeat(IMPORT_LIMITS.maxFileBytes / 2)}\n` };
    expect(wide.content.length).toBeLessThan(IMPORT_LIMITS.maxFileBytes);
    expect(importSagas([wide], parser).warnings.map((w) => w.path)).toEqual(['Wide.cs']);
  });
});
