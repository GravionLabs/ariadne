/** Specs of the demo app as a host: it answers `eventRequested` like a real host would, without sending anything. */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { type Diagram, serializeDiagram, serializeDiagramJson } from '@ariadne/core';
import { provideAriadneViewer } from '@gravionlabs/ariadne-viewer/angular';
import { App, FIRST_STEPS } from './app';

const diagram: Diagram = {
  direction: 'top-bottom',
  name: 'Order',
  nodes: [
    { id: 'start', type: 'start', name: 'Initial' },
    { id: 'reserving', type: 'state', name: 'ReservingStock' },
    { id: 'charging', type: 'state', name: 'ChargingPayment' },
    { id: 'final', type: 'end', name: 'Final' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'reserving', kind: 'forward', event: 'OrderSubmitted' },
    { id: 'e2', source: 'reserving', target: 'charging', kind: 'forward', event: 'StockReserved' },
    { id: 'e3', source: 'reserving', target: 'final', kind: 'forward', event: 'StockUnavailable' },
    { id: 'e4', source: 'charging', target: 'final', kind: 'forward', event: 'PaymentCharged' },
  ],
};

type Element = HTMLElement & { shadowRoot: ShadowRoot };
const settle = () => new Promise((resolve) => setTimeout(resolve));

async function create(): Promise<{ fixture: ComponentFixture<App>; app: App; viewer: Element }> {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), provideAriadneViewer()],
  });
  const fixture = TestBed.createComponent(App);
  fixture.detectChanges();
  await fixture.whenStable();
  const http = TestBed.inject(HttpTestingController);
  http.expectOne('order.saga.yaml').flush(serializeDiagram(diagram));
  http.expectOne('order.saga.json').flush(serializeDiagramJson(diagram));
  await flush(fixture);
  const viewer = (fixture.nativeElement as HTMLElement).querySelector('ariadne-saga') as Element;
  return { fixture, app: fixture.componentInstance, viewer };
}
async function flush(fixture: ComponentFixture<App>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  await settle();
  fixture.detectChanges();
}
const offered = (viewer: Element) =>
  [...viewer.shadowRoot.querySelectorAll<HTMLButtonElement>('.path-events button')].map(
    (b) => b.dataset['event'],
  );
const button = (viewer: Element, event: string) =>
  viewer.shadowRoot.querySelector<HTMLButtonElement>(`.path-events [data-event="${event}"]`)!;
const click = (viewer: Element, event: string) => button(viewer, event).click();
const text = (fixture: ComponentFixture<App>, selector: string) =>
  (fixture.nativeElement as HTMLElement).querySelector(selector)?.textContent?.trim();

describe('the demo app as a host', () => {
  it('extends the path with a requested event, so the viewer offers the next ones', async () => {
    const { fixture, app, viewer } = await create();
    expect(text(fixture, '[data-testid="current-state"]')).toBe('ReservingStock');
    expect(offered(viewer)).toEqual(['StockReserved', 'StockUnavailable']);

    click(viewer, 'StockReserved');
    await flush(fixture);
    expect(app.path().map((s) => s.event)).toEqual(['OrderSubmitted', 'StockReserved']);
    expect(text(fixture, '[data-testid="current-state"]')).toBe('ChargingPayment');
    expect(offered(viewer)).toEqual(['PaymentCharged']);
    expect(app.log()[0]).toMatchObject({
      outcome: 'sent',
      text: 'StockReserved for order-42: ReservingStock → ChargingPayment',
    });
    expect(app.lastRequest()).toMatchObject({ event: 'StockReserved', correlationId: 'order-42' });

    click(viewer, 'PaymentCharged');
    await flush(fixture);
    expect(text(fixture, '[data-testid="current-state"]')).toBe('Final (finished)');
    expect(offered(viewer)).toEqual([]);
  });

  it('rejects a request when the state changed meanwhile and keeps the path', async () => {
    const { fixture, app, viewer } = await create();
    app.stateChangedMeanwhile.set(true);
    await flush(fixture);
    click(viewer, 'StockReserved');
    await flush(fixture);
    expect(app.path()).toEqual(FIRST_STEPS);
    expect(app.stateChangedMeanwhile()).toBe(false);
    expect(app.log()[0]).toMatchObject({
      outcome: 'rejected',
      text: 'StockReserved: order-42 is no longer in ReservingStock',
    });
    // The host settles the viewer: the button no longer waits and the next click is sent.
    expect(button(viewer, 'StockReserved').hasAttribute('aria-busy')).toBe(false);
    expect(button(viewer, 'StockUnavailable').disabled).toBe(false);
    click(viewer, 'StockReserved');
    await flush(fixture);
    expect(app.path().map((s) => s.event)).toEqual(['OrderSubmitted', 'StockReserved']);
  });

  it('puts a changed correlation id into the next request and resets the instance', async () => {
    const { fixture, app, viewer } = await create();
    app.correlationId.set('order-77');
    await flush(fixture);
    click(viewer, 'StockUnavailable');
    await flush(fixture);
    expect(app.lastRequest()?.correlationId).toBe('order-77');
    expect(text(fixture, '[data-testid="current-state"]')).toBe('Final (finished)');

    app.reset();
    await flush(fixture);
    expect(app.path()).toEqual(FIRST_STEPS);
    expect(app.log()).toEqual([]);
    expect(app.lastRequest()).toBeNull();
    expect(offered(viewer)).toEqual(['StockReserved', 'StockUnavailable']);
  });
});
