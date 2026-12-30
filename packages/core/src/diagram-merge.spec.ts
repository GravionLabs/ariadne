import rawCases from '../../../docs/specs/diagram-merge.cases.json';
import { describe, expect, it } from 'vitest';
import { mergeDiagram } from './diagram-merge';
import { serializeDiagramJson, validateDiagram, validateDiagramWithNotes } from './diagram-yaml';

interface Case {
  name: string;
  existing: unknown;
  incoming: unknown;
  expected: unknown;
  removed: string[];
}

const cases = rawCases as Case[];

describe('mergeDiagram: the shared cases of docs/specs/diagram-merge.md', () => {
  for (const c of cases) {
    // oxlint-disable-next-line vitest/valid-title -- `name` is a string (Case); the rule does not read types
    it(c.name, () => {
      const existing = validateDiagramWithNotes(c.existing);
      const { diagram, removed } = mergeDiagram(existing.diagram, validateDiagram(c.incoming), {
        existingDirectionSet: existing.directionSet,
      });
      expect(serializeDiagramJson(diagram)).toBe(serializeDiagramJson(validateDiagram(c.expected)));
      expect(removed.map((r) => r.message)).toEqual(c.removed);
    });
  }

  it('fills what the file leaves open from the new input', () => {
    const existing = validateDiagram({
      version: 3,
      nodes: [{ id: 's', type: 'start', name: 'I' }],
      edges: [],
    });
    const incoming = validateDiagram({
      version: 3,
      name: 'From code',
      nodes: [{ id: 's', type: 'start', name: 'I' }],
      edges: [],
    });
    expect(mergeDiagram(existing, incoming).diagram.name).toBe('From code');
  });

  const final = (id: string) => ({ id, type: 'end', name: 'Final' });
  const finals = [{ id: 'a', type: 'state', name: 'A' }, final('end-1'), final('end-2')];
  const done = (id: string, target: string, guard: string, eventSource?: string) => ({
    id,
    source: 'a',
    target,
    event: 'Done',
    guard,
    ...(eventSource ? { eventSource } : {}),
  });

  it('matches a moved final transition before a changed guard can take its edge', () => {
    const existing = validateDiagram({
      version: 3,
      nodes: finals,
      edges: [done('other', 'end-2', 'small', 'Bank'), done('moved', 'end-1', 'big', 'Shop')],
    });
    const incoming = validateDiagram({
      version: 3,
      nodes: finals,
      edges: [done('x', 'end-2', 'big')],
    });
    const { diagram, removed } = mergeDiagram(existing, incoming);
    expect(diagram.edges).toMatchObject([{ id: 'moved', target: 'end-2', eventSource: 'Shop' }]);
    expect(removed.map((r) => r.id)).toEqual(['other']);
  });

  it('matches no moved final transition when the file has two candidates', () => {
    const nodes = [...finals, final('end-3')];
    const existing = validateDiagram({
      version: 3,
      nodes,
      edges: [done('one', 'end-1', 'ok'), done('two', 'end-2', 'ok')],
    });
    const incoming = validateDiagram({ version: 3, nodes, edges: [done('x', 'end-3', 'ok')] });
    expect(mergeDiagram(existing, incoming).removed.map((r) => r.id)).toEqual(['one', 'two']);
  });
});
