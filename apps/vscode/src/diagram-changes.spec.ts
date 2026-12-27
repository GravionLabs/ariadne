import { emptyDiagram, parseDiagram, serializeDiagram, type Diagram } from '@ariadne/core';
import { diagramChanges } from './diagram-changes';

const diagram: Diagram = {
  ...emptyDiagram(),
  name: 'Order',
  nodes: [
    { id: 'start-1', type: 'start', name: 'Initial' },
    { id: 's1', type: 'state', name: 'Submitted' },
  ],
};
const text = (d: Diagram): string => serializeDiagram(d);

describe('diagramChanges', () => {
  it('lists the structural and the other changes like `ariadne diff`', () => {
    const now: Diagram = {
      ...diagram,
      description: 'Orders',
      nodes: [diagram.nodes[0]!, { id: 's1', type: 'state', name: 'Accepted' }],
    };
    expect(diagramChanges('order.saga.yaml', text(diagram), text(now))).toEqual({
      kind: 'list',
      text: [
        'Structural changes:',
        '  State Submitted renamed to Accepted',
        '',
        'Other changes:',
        '  Diagram: description changed from none to Orders',
        '2 differences.',
        '',
      ].join('\n'),
    });
  });

  it('leaves out a group without changes', () => {
    const now: Diagram = { ...diagram, nodes: [diagram.nodes[0]!] };
    expect(diagramChanges('order.saga.yaml', text(diagram), text(now))).toEqual({
      kind: 'list',
      text: 'Structural changes:\n  State Submitted removed\n1 difference.\n',
    });
  });

  it('says that a diagram with only other formatting has no changes', () => {
    const now = `# a comment\n${text(diagram)}`;
    expect(parseDiagram(now)).toEqual(parseDiagram(text(diagram)));
    expect(diagramChanges('order.saga.yaml', text(diagram), now)).toEqual({
      kind: 'unchanged',
      message: 'order.saga.yaml has no changes compared with HEAD.',
    });
  });

  it.each([
    ['nodes: [', text(diagram), 'The version of order.saga.yaml at HEAD is not a valid'],
    [text(diagram), 'nodes: [', 'order.saga.yaml is not a valid'],
  ])('names the version that is not a diagram', (atHead, now, start) => {
    const found = diagramChanges('order.saga.yaml', atHead, now);
    expect(found.kind).toBe('invalid');
    expect(found.kind === 'invalid' && found.message.startsWith(start)).toBe(true);
  });
});
