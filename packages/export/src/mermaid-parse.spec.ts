// @vitest-environment jsdom
// Mermaid sanitizes labels with DOMPurify, which needs a DOM.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Diagram, parseDiagram } from '@ariadne/core';
import mermaid from 'mermaid';
import { diagramToMermaid } from './mermaid';

const root = resolve(import.meta.dirname, '../../..');

/** Every diagram file of the sample library and the examples. */
const samples = ['samples/library', 'docs/examples'].flatMap((dir) =>
  readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.saga\.(yaml|json)$/.test(file))
    .map((file) => join(dir, file)),
);

/** What Mermaid draws: it holds `#58;` as a placeholder and turns it into the character last. */
const drawn = (s: string): string =>
  s.replace(/ﬂ°°(\d+)¶ß/g, (_, code) => String.fromCharCode(Number(code)));

describe("diagramToMermaid, read by Mermaid's parser", () => {
  it('finds the samples of both folders', () => {
    expect(samples.some((s) => s.startsWith('samples/library'))).toBe(true);
    expect(samples.some((s) => s.startsWith('docs/examples'))).toBe(true);
  });

  it.each(samples)('parses the export of %s', async (sample) => {
    const diagram = parseDiagram(readFileSync(join(root, sample), 'utf8'));
    await expect(mermaid.parse(diagramToMermaid(diagram))).resolves.toBeTruthy();
  });

  it('draws a colon in a state name, a label, a guard, an event source, a delay and a note', async () => {
    const diagram: Diagram = {
      direction: 'top-bottom',
      nodes: [
        { id: 'a', type: 'state', name: 'Phase: one' },
        {
          id: 'b',
          type: 'state',
          name: 'B',
          activities: [{ kind: 'command', name: 'Ns:Send' }],
          timers: [{ action: 'schedule', name: 'Retry', delay: '00:05:00' }],
          ignores: ['urn:Ping'],
        },
      ],
      edges: [
        {
          id: 'x',
          source: 'a',
          target: 'b',
          kind: 'compensation',
          event: 'urn:Failed',
          eventSource: 'Shop: API',
          guard: 'retry ? 1 : 2',
        },
      ],
    };
    const out = diagramToMermaid(diagram);
    await expect(mermaid.parse(out)).resolves.toBeTruthy();

    const { db } = await mermaid.mermaidAPI.getDiagramFromText(out);
    const { nodes, edges } = (
      db as unknown as {
        getData(): { nodes: { label?: string }[]; edges: { label?: string }[] };
      }
    ).getData();
    const labels = [...nodes, ...edges].map((item) => drawn(item.label ?? ''));
    expect(labels).toContain('Phase: one');
    expect(labels).toContain(
      'compensate: urn:Failed [retry ? 1 : 2] (from Shop: API) / Send Ns:Send',
    );
    expect(labels).toContain('Schedules Retry in 00:05:00 · Ignores urn:Ping');
  });
});
