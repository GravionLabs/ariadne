import { ChangeDetectionStrategy, Component, computed, signal, viewChild } from '@angular/core';
import type { Diagram, PathStep, ResolvedPath } from '@ariadne/core';
import type { SagaEventRequestDetail, SagaSelectDetail } from '@gravionlabs/ariadne-viewer';
import { AriadneSaga } from '@gravionlabs/ariadne-viewer/angular';

/** One line of the simulated host's log. */
export interface HostLogEntry {
  at: string;
  outcome: 'sent' | 'rejected';
  text: string;
}

/** Where the instance starts, as an app would have it from its own API. */
export const FIRST_STEPS: readonly PathStep[] = [{ event: 'OrderSubmitted', at: '10:00:00' }];

const now = (): string => new Date().toLocaleTimeString([], { hour12: false });

/**
 * The demo app is the host of `<ariadne-saga>`: the viewer offers the events of the current state, this app
 * simulates what a real host does with `eventRequested` (ADR 0034). Nothing is sent anywhere.
 */
@Component({
  selector: 'app-root',
  imports: [AriadneSaga],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
})
export class App {
  /** The instance's history; the host extends it after it "published" an event. */
  readonly path = signal<readonly PathStep[]>(FIRST_STEPS);
  readonly correlationId = signal('order-42');
  /** Simulates another process that moved the instance on: the next request is rejected. */
  readonly stateChangedMeanwhile = signal(false);
  readonly lastRequest = signal<SagaEventRequestDetail | null>(null);
  readonly log = signal<readonly HostLogEntry[]>([]);

  /** The viewer: told to offer the events again when the host rejects a request. */
  private readonly viewer = viewChild.required(AriadneSaga);
  protected readonly diagram = signal<Diagram | null>(null);
  protected readonly resolved = signal<ResolvedPath | null>(null);
  protected readonly selected = signal('nothing');
  protected readonly lastRequestJson = computed(() => {
    const request = this.lastRequest();
    return request ? JSON.stringify(request, null, 2) : null;
  });
  protected readonly currentState = computed(() => {
    const resolved = this.resolved();
    if (!resolved?.current) return '…';
    const name = this.diagram()?.nodes.find((n) => n.id === resolved.current)?.name;
    return (name ?? resolved.current) + (resolved.finished ? ' (finished)' : '');
  });

  /** What a host does with `eventRequested`: check the state again, publish, hand the new history back. */
  request(detail: SagaEventRequestDetail): void {
    const { event, correlationId, state, transitions } = detail;
    this.lastRequest.set(detail);
    if (this.stateChangedMeanwhile() || state.id !== this.resolved()?.current) {
      this.stateChangedMeanwhile.set(false);
      this.#write('rejected', `${event}: ${correlationId} is no longer in ${state.name}`);
      // No new path: the requested button waits for the host until it is told.
      this.viewer().settle();
      return;
    }
    // A real host publishes `detail.messageType` with the correlation id on its own bus here.
    this.path.update((steps) => [...steps, { event, at: now() }]);
    const to = transitions.map((t) => t.targetName).join(' or ');
    this.#write('sent', `${event} for ${correlationId}: ${state.name} → ${to}`);
  }

  reset(): void {
    this.path.set(FIRST_STEPS);
    this.log.set([]);
    this.lastRequest.set(null);
    this.stateChangedMeanwhile.set(false);
  }

  protected describe({ selection }: SagaSelectDetail): string {
    return selection ? `${selection.kind} ${selection.id}` : 'nothing';
  }

  protected onInput(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected onCheck(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  #write(outcome: HostLogEntry['outcome'], text: string): void {
    this.log.update((entries) => [{ at: now(), outcome, text }, ...entries]);
  }
}
