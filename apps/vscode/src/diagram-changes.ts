import {
  compareDiagrams,
  comparisonText,
  DiagramFormatError,
  parseDiagram,
  type Diagram,
} from '@ariadne/core';

/** What "Show Changes Since Last Commit" has to show: the list, or one message instead. */
export type DiagramChanges =
  | { kind: 'list'; text: string }
  | { kind: 'unchanged'; message: string }
  | { kind: 'invalid'; message: string };

/**
 * The changes from the text of a diagram at `HEAD` to its text now, in the words of `ariadne diff`.
 * A change of the file that says nothing about the diagram (formatting, comments) is no change.
 */
export function diagramChanges(name: string, atHead: string, now: string): DiagramChanges {
  let which = `The version of ${name} at HEAD`;
  let before: Diagram;
  let after: Diagram;
  try {
    before = parseDiagram(atHead);
    which = name;
    after = parseDiagram(now);
  } catch (e) {
    if (!(e instanceof DiagramFormatError)) throw e;
    return { kind: 'invalid', message: `${which} is not a valid saga diagram: ${e.message}` };
  }
  const text = comparisonText(compareDiagrams(before, after));
  return text
    ? { kind: 'list', text }
    : { kind: 'unchanged', message: `${name} has no changes compared with HEAD.` };
}
