import { Diagram, serializeDiagram } from '@ariadne/core';
import {
  AriadneSagaElement,
  defineAriadneSaga,
  PENDING_TIMEOUT_MS,
  SagaEventRequestDetail,
} from './saga-element';

// Charging payment offers PaymentCharged and PaymentFailed (two guarded ways) from outside, Cancel
// through the Any node, and reacts to PaymentChecked, which the saga publishes itself.
const diagram: Diagram = {
  direction: 'top-bottom',
  name: 'Order',
  events: [{ name: 'PaymentCharged', messageType: 'ChargePayment', correlation: 'x => x.OrderId' }],
  nodes: [
    { id: 'start', type: 'start', name: 'Initial' },
    { id: 'reserving', type: 'state', name: 'Reserving stock', ignores: ['Cancel'] },
    {
      id: 'charging',
      type: 'state',
      name: 'Charging payment',
      activities: [{ kind: 'event', name: 'PaymentChecked' }],
    },
    { id: 'any', type: 'any', name: 'Any state' },
    { id: 'completed', type: 'end', name: 'Completed' },
    { id: 'cancelled', type: 'end', name: 'Cancelled' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'reserving', kind: 'forward', event: 'OrderSubmitted' },
    { id: 'e2', source: 'reserving', target: 'charging', kind: 'forward', event: 'StockReserved' },
    { id: 'e3', source: 'charging', target: 'completed', kind: 'forward', event: 'PaymentCharged' },
    {
      id: 'e4',
      source: 'charging',
      target: 'reserving',
      kind: 'forward',
      event: 'PaymentFailed',
      guard: 'retry',
    },
    {
      id: 'e5',
      source: 'charging',
      target: 'cancelled',
      kind: 'forward',
      event: 'PaymentFailed',
      guard: 'fraud',
    },
    { id: 'e6', source: 'charging', target: 'completed', kind: 'forward', event: 'PaymentChecked' },
    { id: 'e7', source: 'any', target: 'cancelled', kind: 'forward', event: 'Cancel' },
  ],
};

defineAriadneSaga();

const next = <T>(element: Element, type: string) =>
  new Promise<CustomEvent<T>>((resolve) =>
    element.addEventListener(type, (e) => resolve(e as CustomEvent<T>), { once: true }),
  );
const open = async (attributes: Record<string, string> = { features: 'events' }) => {
  const element = document.createElement('ariadne-saga') as AriadneSagaElement;
  element.setAttribute('source', serializeDiagram(diagram));
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  const loaded = next(element, 'load');
  document.body.append(element);
  await loaded;
  return element;
};
const actions = (e: AriadneSagaElement) => [
  ...e.shadowRoot!.querySelectorAll<HTMLButtonElement>('.path-events button'),
];
const offered = (e: AriadneSagaElement) => actions(e).map((b) => b.dataset['event']);
const charging = [{ event: 'OrderSubmitted' }, { event: 'StockReserved' }];

afterEach(() => document.body.replaceChildren());

describe('events of the current state', () => {
  it('offers the events from outside of the current state, Any included, in transition order', async () => {
    const element = await open();
    element.path = charging;
    expect(offered(element)).toEqual(['PaymentCharged', 'PaymentFailed', 'Cancel']);
  });

  it('never offers an event the saga publishes itself, nor one the state ignores', async () => {
    const element = await open();
    element.path = charging;
    expect(offered(element)).not.toContain('PaymentChecked');
    element.path = [{ event: 'OrderSubmitted' }];
    expect(offered(element)).toEqual(['StockReserved']);
  });

  it('shows the target and guard of each way an event can take', async () => {
    const element = await open();
    element.path = charging;
    const failed = actions(element)[1];
    expect(failed.querySelector('.to')!.textContent).toBe(
      '→ Reserving stock [retry] · Cancelled [fraud]',
    );
    expect(failed.getAttribute('aria-label')).toBe(
      'Send PaymentFailed: to Reserving stock [retry] or Cancelled [fraud]',
    );
  });

  it('offers nothing without the feature, without a path, or once the instance has finished', async () => {
    const without = await open({});
    without.path = charging;
    expect(actions(without)).toHaveLength(0);

    const element = await open();
    expect(actions(element)).toHaveLength(0);
    element.path = [...charging, { event: 'PaymentCharged' }];
    expect(actions(element)).toHaveLength(0);
  });

  it('offers nothing when the path has problems: where the instance is, is not known', async () => {
    const element = await open();
    element.path = [...charging, { event: 'Nonsense' }];
    expect(element.resolvedPath?.problems).not.toHaveLength(0);
    expect(actions(element)).toHaveLength(0);
  });

  it('follows the feature and the path as the host changes them', async () => {
    const element = await open({});
    element.path = charging;
    element.features = ['events'];
    expect(offered(element)).toHaveLength(3);
    element.path = [{ event: 'OrderSubmitted' }];
    expect(offered(element)).toEqual(['StockReserved']);
    element.features = null;
    expect(actions(element)).toHaveLength(0);
  });

  it('raises eventrequested with what the host needs to send the message, and sends nothing', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const element = await open({ features: 'events', 'correlation-id': 'order-42' });
    element.path = charging;
    const requested = next<SagaEventRequestDetail>(document.body, 'eventrequested');
    actions(element)[0].click();
    const event = await requested;
    expect(event.bubbles && event.composed).toBe(true);
    expect(event.detail).toEqual({
      correlationId: 'order-42',
      state: { id: 'charging', name: 'Charging payment' },
      event: 'PaymentCharged',
      messageType: 'ChargePayment',
      correlation: 'x => x.OrderId',
      transitions: [{ transition: 'e3', target: 'completed', targetName: 'Completed' }],
    });
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRestore();
  });

  it('passes the correlation id through as set, without loading the saga again', async () => {
    const element = await open();
    element.path = charging;
    let loads = 0;
    element.addEventListener('load', () => loads++);
    element.correlationId = 'order-7';
    expect(element.getAttribute('correlation-id')).toBe('order-7');
    await Promise.resolve();
    expect(loads).toBe(0);

    const requested = next<SagaEventRequestDetail>(element, 'eventrequested');
    actions(element)[2].click();
    expect((await requested).detail).toMatchObject({
      correlationId: 'order-7',
      event: 'Cancel',
      messageType: 'Cancel',
      correlation: 'CorrelationId',
    });
    element.correlationId = null;
    const again = next<SagaEventRequestDetail>(element, 'eventrequested');
    actions(element)[2].click();
    expect((await again).detail.correlationId).toBeNull();
  });

  it('labels the actions as a group for the current state, outside the live status', async () => {
    const element = await open();
    element.path = charging;
    const group = element.shadowRoot!.querySelector('.path-events')!;
    expect(group.getAttribute('role')).toBe('group');
    expect(group.getAttribute('aria-label')).toBe('Events to send in Charging payment');
    expect(group.closest('[role="status"]')).toBeNull();
    expect(actions(element).every((b) => b.type === 'button')).toBe(true);
  });

  it('does not pick a state when an action is clicked', async () => {
    const element = await open();
    element.path = charging;
    let selects = 0;
    element.addEventListener('select', () => selects++);
    actions(element)[0].click();
    expect(selects).toBe(0);
  });
});

describe('a requested event waits for the host', () => {
  const requests = (element: AriadneSagaElement) => {
    const events: string[] = [];
    element.addEventListener('eventrequested', (e) =>
      events.push((e as CustomEvent<SagaEventRequestDetail>).detail.event),
    );
    return events;
  };
  const pending = (element: AriadneSagaElement) =>
    actions(element).map((b) => [
      b.dataset['event'],
      b.getAttribute('aria-busy'),
      b.hasAttribute('data-pending'),
      b.disabled,
      b.getAttribute('part'),
    ]);
  const idle = [
    ['PaymentCharged', null, false, false, 'button event'],
    ['PaymentFailed', null, false, false, 'button event'],
    ['Cancel', null, false, false, 'button event'],
  ];

  afterEach(() => vi.useRealTimers());

  it('marks the clicked button pending and disables the others', async () => {
    const element = await open();
    element.path = charging;
    actions(element)[1].click();
    expect(pending(element)).toEqual([
      ['PaymentCharged', null, false, true, 'button event'],
      ['PaymentFailed', 'true', true, false, 'button event pending'],
      ['Cancel', null, false, true, 'button event'],
    ]);
  });

  it('raises no second eventrequested while one is pending', async () => {
    const element = await open();
    element.path = charging;
    const events = requests(element);
    actions(element)[0].click();
    actions(element)[0].click();
    actions(element)[2].click(); // disabled: a real click does nothing; a scripted one is ignored
    expect(events).toEqual(['PaymentCharged']);
  });

  it('offers the events of a new path without anything pending', async () => {
    const element = await open();
    element.path = charging;
    actions(element)[0].click();
    element.path = [{ event: 'OrderSubmitted' }];
    expect(offered(element)).toEqual(['StockReserved']);
    expect(actions(element)[0].hasAttribute('data-pending')).toBe(false);
    const events = requests(element);
    actions(element)[0].click();
    expect(events).toEqual(['StockReserved']);
  });

  it('is released by a new correlation id', async () => {
    const element = await open();
    element.path = charging;
    actions(element)[0].click();
    element.correlationId = 'order-8';
    expect(pending(element)).toEqual(idle);
  });

  it('is released by settle(), and a click raises again', async () => {
    const element = await open();
    element.path = charging;
    const events = requests(element);
    actions(element)[0].click();
    element.settle();
    expect(pending(element)).toEqual(idle);
    actions(element)[0].click();
    expect(events).toEqual(['PaymentCharged', 'PaymentCharged']);
    element.settle();
    element.settle(); // nothing pending: does nothing
    expect(pending(element)).toEqual(idle);
  });

  it('is released after the timeout', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const element = await open();
    element.path = charging;
    actions(element)[0].click();
    vi.advanceTimersByTime(PENDING_TIMEOUT_MS - 1);
    expect(actions(element)[0].hasAttribute('data-pending')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(pending(element)).toEqual(idle);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves no timer behind: a new path, settle() and a removed element clear it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const element = await open();
    element.path = charging;
    actions(element)[0].click();
    expect(vi.getTimerCount()).toBe(1);
    element.path = charging;
    expect(vi.getTimerCount()).toBe(0);
    actions(element)[0].click();
    element.settle();
    expect(vi.getTimerCount()).toBe(0);
    actions(element)[0].click();
    element.remove();
    expect(vi.getTimerCount()).toBe(0);
  });
});
