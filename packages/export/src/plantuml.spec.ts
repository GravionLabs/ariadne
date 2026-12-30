import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Diagram, DiagramNode, parseDiagram } from '@ariadne/core';
import { diagramToPlantUml } from './plantuml';

const root = resolve(import.meta.dirname, '../../..');
const load = (file: string): Diagram => parseDiagram(readFileSync(join(root, file), 'utf8'));

const librarySamples = readdirSync(join(root, 'samples/library'), {
  recursive: true,
  encoding: 'utf8',
})
  .filter((file) => /\.saga\.(yaml|json)$/.test(file))
  .map((file) => join('samples/library', file));

/** A saga with every kind of element the export writes. */
const everything: Diagram = {
  direction: 'top-bottom',
  name: 'Everything',
  nodes: [
    { id: 's', type: 'start', name: 'Initial' },
    {
      id: 'a',
      type: 'state',
      name: 'Reserving',
      activities: [{ kind: 'command', name: 'ReserveStock' }],
      compensation: { name: 'ReleaseStock' },
      requests: [{ name: 'CheckFraud', timeout: '10s' }],
      timers: [{ action: 'schedule', name: 'Expiry', delay: '2d' }],
      routingSlips: [{ name: 'Fulfil', activities: [{ name: 'Pack', compensates: true }] }],
      ignores: ['Ping'],
    },
    { id: 'any', type: 'any', name: 'Any' },
    { id: 'j', type: 'join', name: 'Ready' },
    { id: 'e', type: 'end', name: 'Done' },
  ],
  edges: [
    {
      id: '1',
      source: 's',
      target: 'a',
      kind: 'forward',
      event: 'Placed',
      eventSource: 'Shop',
    },
    {
      id: '2',
      source: 'a',
      target: 'j',
      kind: 'forward',
      event: 'Paid',
      guard: 'total > 0',
    },
    { id: '3', source: 'j', target: 'e', kind: 'forward', event: 'Ready' },
    {
      id: '4',
      source: 'any',
      target: 'e',
      kind: 'forward',
      event: 'Cancelled',
    },
    {
      id: '5',
      source: 'e',
      target: 'a',
      kind: 'compensation',
      event: 'Failed',
    },
  ],
};

const lone = (node: Partial<DiagramNode>): string =>
  diagramToPlantUml({
    direction: 'top-bottom',
    nodes: [{ id: 'n', type: 'state', name: 'N', ...node }],
    edges: [],
  });

const finished: Diagram = {
  direction: 'top-bottom',
  nodes: [
    { id: 's', type: 'state', name: 'Shipping' },
    {
      id: 'e',
      type: 'end',
      name: 'Completed',
      activities: [{ kind: 'event', name: 'OrderCompleted' }],
    },
  ],
  edges: [{ id: '1', source: 's', target: 'e', kind: 'forward', event: 'Event' }],
};

describe('diagramToPlantUml', () => {
  it('renders the order sample', () => {
    expect(diagramToPlantUml(load('docs/examples/order.saga.yaml'))).toMatchSnapshot();
  });

  it('writes every kind of element', () => {
    expect(diagramToPlantUml(everything)).toBe(
      [
        '@startuml',
        'title Everything',
        'top to bottom direction',
        'hide empty description',
        'state "Reserving" as Reserving #fef3c7;line:f59e0b;text:92400e',
        'state Ready <<join>>',
        '[*] --> Reserving : Placed (from Shop) / Send ReserveStock',
        'Reserving --> Ready : Paid [total > 0]',
        'Ready --> Done : Ready',
        'Any --> Done : Cancelled',
        'Done --> Reserving : compensate: Failed / Send ReserveStock',
        'Done --> [*]',
        'note right of Reserving : Requests CheckFraud (timeout 10s)\\nRouting slip Fulfil: Pack (undo: Pack)\\nSchedules Expiry in 2d\\nIgnores Ping',
        'note right of Ready : Ready when Paid have all arrived',
        '@enduml',
        '',
      ].join('\n'),
    );
  });

  it.each([
    ['spaces', 'Awaiting order', 'state "Awaiting order" as Awaiting_order'],
    ['quotes', 'Say "hi"', 'state "Say <U+0022>hi<U+0022>" as Say_hi'],
    ['colons', 'Phase: one', 'state "Phase: one" as Phase_one'],
    ['line breaks', 'Two \r\n lines', 'state "Two\\nlines" as Two_lines'],
    [
      'creole markup',
      '**a** __b__ --c-- //d// ~e',
      'state "<U+002A><U+002A>a<U+002A><U+002A> <U+005F><U+005F>b<U+005F><U+005F> <U+002D><U+002D>c<U+002D><U+002D> <U+002F><U+002F>d<U+002F><U+002F> <U+007E>e" as a___b___c_d_e',
    ],
    ['a list marker', '* item', 'state "<U+002A> item" as item'],
    [
      'tags and links',
      '<b> [[x]] &#38;',
      'state "<U+003C>b> <U+005B><U+005B>x]] <U+0026>#38;" as b_x_38',
    ],
    ['a backslash', 'C:\\new', 'state "C:<U+005C>new" as C_new'],
    ['a preprocessor call', "%getenv('X')", 'state "<U+0025>getenv(\'X\')" as getenv_X'],
    ['no name', '', 'state "<U+00A0>" as s_state'],
  ])('writes a name with %s', (_, name, line) => {
    expect(lone({ name })).toContain(`\n${line}\n`);
  });

  it('writes such text in a title, a transition and a note', () => {
    const out = diagramToPlantUml({
      direction: 'top-bottom',
      name: 'The "big"\nsaga',
      nodes: [
        { id: 'a', type: 'state', name: 'A', ignores: ['"x": %y\nz'] },
        { id: 'b', type: 'state', name: 'B' },
      ],
      edges: [
        {
          id: '1',
          source: 'a',
          target: 'b',
          kind: 'forward',
          event: '"q": a\nb',
        },
      ],
    });
    expect(out).toContain('\ntitle The <U+0022>big<U+0022>\\nsaga\n');
    expect(out).toContain('\nA --> B : <U+0022>q<U+0022>: a\\nb\n');
    expect(out).toContain('\nnote right of A : Ignores <U+0022>x<U+0022>: <U+0025>y\\nz\n');
  });

  it.each(['Remove', 'restore', 'REMOVE'])(
    'does not start a transition with %s, which PlantUML reads as a command',
    (name) => {
      const out = diagramToPlantUml({
        direction: 'top-bottom',
        nodes: [
          { id: 'a', type: 'state', name },
          { id: 'b', type: 'state', name: 'Done' },
        ],
        edges: [
          { id: '1', source: 'a', target: 'b', kind: 'forward', event: 'Fin' },
          { id: '2', source: 'a', target: 'a', kind: 'forward', event: 'Again' },
        ],
      });
      expect(out).toContain(`\nstate "${name}" as s_${name}\n`);
      expect(out).toContain(`\ns_${name} --> Done : Fin\n`);
      expect(out).toContain(`\ns_${name} --> s_${name} : Again\n`);
    },
  );

  it.each([
    ['top-bottom', 'top to bottom direction', '-->'],
    ['left-right', 'left to right direction', '-->'],
    ['bottom-top', undefined, '-up->'],
    ['right-left', 'left to right direction', '-up->'],
  ] as const)('keeps the direction %s', (direction, statement, arrow) => {
    const out = diagramToPlantUml({ ...everything, direction });
    expect(out.split('\n').filter((l) => l.endsWith(' direction'))).toEqual(
      statement ? [statement] : [],
    );
    expect(out).toContain(`\nReady ${arrow} Done : Ready\n`);
    expect(out).toContain(`\nDone ${arrow} [*]\n`);
  });

  it('skips transitions to missing states and handles an empty diagram', () => {
    expect(
      diagramToPlantUml({
        direction: 'top-bottom',
        nodes: [],
        edges: [{ id: 'x', source: 'no', target: 'where', kind: 'forward' }],
      }),
    ).toBe('@startuml\ntop to bottom direction\nhide empty description\n@enduml\n');
  });

  it('finds the library samples', () => {
    expect(librarySamples.length).toBeGreaterThanOrEqual(5);
  });

  it.each(librarySamples)('exports %s', (sample) => {
    expect(diagramToPlantUml(load(sample))).toMatch(/^@startuml\n[\s\S]+ --> [\s\S]+\n@enduml\n$/);
  });
});

describe('a final state with messages', () => {
  it('labels the transition into it with what it publishes', () => {
    expect(diagramToPlantUml(finished)).toContain(': Event / Publish OrderCompleted');
  });
});
