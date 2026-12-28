import { Diagram, Direction, joinEventsOf } from '@ariadne/core';
import { stateIds, stateNotes, transitionLabel } from './describe';
import { replaceLineBreaks } from './text';

/** A character as PlantUML's `<U+XXXX>`, which it draws and never reads as syntax. */
const literal = (chars: string): string =>
  [...chars]
    .map((c) => `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`)
    .join('');

/**
 * What PlantUML would read in a line of text instead of drawing it:
 * - creole markup (`**`, `__`, `--`, `//`, `[[`, `~`), and a list, heading, table or rule at the start;
 * - tags, icons and `<<stereotypes>>` (`<`), and character references (`&#`);
 * - `"` ends a quoted name, `\` starts `\n` or `\t`, and `%` calls a preprocessor function
 *   (`%getenv(…)` would put a variable of whoever draws the diagram into it).
 */
const SYNTAX = /([-*_/[])\1+|^[-*#=|._]|&(?=#)|["%~\\<]/g;

/**
 * Text in a title, a name, a label or a note. A line break is written as `\n`. A colon needs
 * nothing: only the first one after a transition or `note` separates the text.
 */
const text = (s: string): string =>
  replaceLineBreaks(s.replace(/\r\n?/g, '\n').trim(), '\n')
    .split('\n')
    .map((line) => line.replace(SYNTAX, literal))
    .join('\\n');

/**
 * PlantUML can say that a diagram runs down or to the right. For up and to the left it has no
 * such statement, so every transition says it. Left to right turns the arrows with the diagram:
 * `-up->` points to the left there (and `-left->` would put all states on one rank).
 */
const DIRECTION: Readonly<Record<Direction, { statement?: string; arrow: string }>> = {
  'top-bottom': { statement: 'top to bottom direction', arrow: '-->' },
  'left-right': { statement: 'left to right direction', arrow: '-->' },
  'bottom-top': { arrow: '-up->' },
  'right-left': { statement: 'left to right direction', arrow: '-up->' },
};

/**
 * The diagram as PlantUML state diagram text, with the content of the Mermaid export: the initial
 * state is `[*]`, a final state is a named state with `--> [*]`, a join is a bar with a note, the
 * Any node is a state, and states that have a compensation are amber.
 */
export function diagramToPlantUml(diagram: Diagram): string {
  const ids = stateIds(diagram.nodes.filter((n) => n.type !== 'start'));
  const nodes = new Map(diagram.nodes.map((n) => [n.id, n]));
  const ref = (id: string) => (nodes.get(id)?.type === 'start' ? '[*]' : ids.get(id)!);
  const joins = joinEventsOf(diagram);
  const { statement, arrow } = DIRECTION[diagram.direction] ?? DIRECTION['top-bottom'];
  const name = diagram.name?.trim();
  const lines = [
    '@startuml',
    ...(name ? [`title ${text(name)}`] : []),
    ...(statement ? [statement] : []),
    'hide empty description',
  ];

  for (const node of diagram.nodes) {
    if (node.type === 'start') continue;
    const id = ids.get(node.id)!;
    // A join is a bar that shows no name, so a note carries it (below).
    const stereotype = node.type === 'join' ? ' <<join>>' : '';
    const color = node.compensation ? ' #fef3c7;line:f59e0b;text:92400e' : '';
    if (stereotype) lines.push(`state ${id}${stereotype}${color}`);
    else if (id !== node.name || color) {
      // PlantUML does not take an empty name; a no-break space draws one.
      lines.push(`state "${text(node.name) || literal('\u00a0')}" as ${id}${color}`);
    }
  }
  for (const edge of diagram.edges) {
    const target = nodes.get(edge.target);
    if (!nodes.has(edge.source) || !target) continue;
    const label = text(transitionLabel(edge, target));
    lines.push(`${ref(edge.source)} ${arrow} ${ref(edge.target)}${label ? ` : ${label}` : ''}`);
  }
  for (const node of diagram.nodes) {
    if (node.type === 'end') lines.push(`${ids.get(node.id)} ${arrow} [*]`);
  }
  for (const node of diagram.nodes) {
    const notes = stateNotes(node, joins);
    if (notes.length)
      lines.push(`note right of ${ids.get(node.id)} : ${notes.map(text).join('\\n')}`);
  }
  lines.push('@enduml');
  return `${lines.join('\n')}\n`;
}
