import { Diagram } from '@ariadne/core';

/**
 * The ids of what `query` finds, regardless of case: states by their name or by the name of an
 * activity, request, timer or routing slip on them, then transitions by their event or guard.
 * Each state and transition is one hit, however often the text is in it.
 */
export function searchDiagram(diagram: Diagram, query: string): string[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const has = (...texts: (string | undefined)[]) =>
    texts.some((text) => text?.toLowerCase().includes(needle));
  const states = diagram.nodes.filter((node) =>
    has(
      node.name,
      ...[
        ...(node.activities ?? []),
        ...(node.requests ?? []),
        ...(node.timers ?? []),
        ...(node.routingSlips ?? []),
      ].map((item) => item.name),
    ),
  );
  const transitions = diagram.edges.filter((edge) => has(edge.event, edge.guard));
  return [...states, ...transitions].map((item) => item.id);
}
