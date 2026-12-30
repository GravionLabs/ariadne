import { Diagram, DiagramEdge, DiagramNode } from './diagram';

/** What a merge dropped: an element of the existing diagram that the new input no longer has. */
export interface MergeRemoval {
  kind: 'node' | 'edge';
  id: string;
  /** For people: `State “Reserving” removed, its description is lost`. */
  message: string;
}

export interface MergeResult {
  diagram: Diagram;
  removed: MergeRemoval[];
}

/** The fields of a node that a person writes and that stay as they are in the existing file. */
const NODE_KEPT = ['description', 'color', 'retry', 'timeout', 'compensation'] as const;

const edgeKey = (e: Pick<DiagramEdge, 'source' | 'target' | 'event' | 'guard'>): string =>
  JSON.stringify([e.source, e.target, e.event ?? null, e.guard ?? null]);

const looseKey = (e: Pick<DiagramEdge, 'source' | 'target' | 'event'>): string =>
  JSON.stringify([e.source, e.target, e.event ?? null]);

/** For a transition into a final state: what stays when it moves to another final node. */
const finalKey = (e: Pick<DiagramEdge, 'source' | 'event' | 'guard'>): string =>
  JSON.stringify([e.source, e.event ?? null, e.guard ?? null]);

/** The transitions into a final state of a diagram, by {@link finalKey}. */
function finalTransitions(diagram: Diagram): Map<string, DiagramEdge[]> {
  const finals = new Set(diagram.nodes.filter((n) => n.type === 'end').map((n) => n.id));
  const byKey = new Map<string, DiagramEdge[]>();
  for (const e of diagram.edges) {
    if (finals.has(e.target)) byKey.set(finalKey(e), [...(byKey.get(finalKey(e)) ?? []), e]);
  }
  return byKey;
}

export interface MergeOptions {
  /**
   * Whether `existing` sets its direction itself (`ParsedDiagram.directionSet`). When it does not,
   * the direction of `incoming` is taken. Default `true`.
   */
  existingDirectionSet?: boolean;
}

/**
 * Merges a diagram that comes from code (or any tool) into the one a person has been editing, by the
 * rules of `docs/specs/diagram-merge.md`: structure comes from `incoming`; name and description of
 * the diagram, direction, spacing, per node description, color, retry, timeout and compensation,
 * per edge eventSource and kind come from `existing` (where it sets them). Nodes are matched by id,
 * edges by source, target, event and guard; a transition into a final state that now leads into
 * another one by source, event and guard; or, when the guard changed, by source, target and event.
 * The last two need to be unique on both sides. The order of `existing` is kept, new elements are appended (a new
 * edge whose id is taken gets the next free `edge-n`). Elements only `existing` has are dropped and
 * reported.
 */
export function mergeDiagram(
  existing: Diagram,
  incoming: Diagram,
  options: MergeOptions = {},
): MergeResult {
  const removed: MergeRemoval[] = [];

  const oldNodes = new Map(existing.nodes.map((n) => [n.id, n]));
  const newNodes = new Map(incoming.nodes.map((n) => [n.id, n]));
  const nodes: DiagramNode[] = [];
  for (const old of existing.nodes) {
    const fresh = newNodes.get(old.id);
    if (!fresh) {
      const lost = NODE_KEPT.filter((k) => old[k] !== undefined);
      removed.push({
        kind: 'node',
        id: old.id,
        message: `“${old.name}” removed${lost.length ? `, its ${lost.join(', ')} ${lost.length === 1 ? 'is' : 'are'} lost` : ''}`,
      });
      continue;
    }
    nodes.push(mergeNode(old, fresh));
  }
  for (const fresh of incoming.nodes) if (!oldNodes.has(fresh.id)) nodes.push(fresh);

  const nameOf = (id: string) =>
    existing.nodes.find((n) => n.id === id)?.name ??
    incoming.nodes.find((n) => n.id === id)?.name ??
    id;
  const newEdges = new Map(incoming.edges.map((e) => [edgeKey(e), e]));
  // An edge whose guard changed is still the same edge when it is the only one with its source,
  // target and event on both sides.
  const count = (edges: DiagramEdge[]) => {
    const n = new Map<string, number>();
    for (const e of edges) n.set(looseKey(e), (n.get(looseKey(e)) ?? 0) + 1);
    return n;
  };
  const oldLoose = count(existing.edges);
  const newLoose = count(incoming.edges);
  const oldFinal = finalTransitions(existing);
  const newFinal = finalTransitions(incoming);
  // The guard is the same: nothing of the edge changed, or it leads into another final state.
  const sameGuard = (old: DiagramEdge): DiagramEdge | undefined => {
    const exact = newEdges.get(edgeKey(old));
    if (exact) return exact;
    const before = oldFinal.get(finalKey(old));
    const after = newFinal.get(finalKey(old));
    return before?.length === 1 && before[0] === old && after?.length === 1 ? after[0] : undefined;
  };
  const changedGuard = (old: DiagramEdge): DiagramEdge | undefined => {
    if (oldLoose.get(looseKey(old)) !== 1 || newLoose.get(looseKey(old)) !== 1) return undefined;
    return incoming.edges.find((e) => looseKey(e) === looseKey(old));
  };
  // All matches that keep the guard come first, so that a changed guard cannot take their edge.
  const matches = new Map<DiagramEdge, DiagramEdge>();
  const used = new Set<DiagramEdge>();
  for (const match of [sameGuard, changedGuard]) {
    for (const old of existing.edges) {
      if (matches.has(old)) continue;
      const fresh = match(old);
      if (!fresh || used.has(fresh)) continue;
      matches.set(old, fresh);
      used.add(fresh);
    }
  }
  const edges: DiagramEdge[] = [];
  for (const old of existing.edges) {
    const fresh = matches.get(old);
    if (!fresh) {
      removed.push({
        kind: 'edge',
        id: old.id,
        message: `Transition ${nameOf(old.source)} → ${nameOf(old.target)}${old.event ? ` on ${old.event}` : ''} removed${old.eventSource ? ', its eventSource is lost' : ''}`,
      });
      continue;
    }
    edges.push({
      ...fresh,
      id: old.id,
      kind: old.kind,
      ...(old.eventSource !== undefined ? { eventSource: old.eventSource } : {}),
    });
  }
  // A new edge keeps its id unless a kept edge (or an earlier new one) has it: then it takes the
  // next free `edge-n`.
  const taken = new Set([...edges, ...incoming.edges].map((e) => e.id));
  const assigned = new Set(edges.map((e) => e.id));
  let next = Math.max(0, ...[...taken].map((id) => Number(/^edge-(\d+)$/.exec(id)?.[1] ?? 0))) + 1;
  for (const fresh of incoming.edges) {
    if (used.has(fresh)) continue;
    let id = fresh.id;
    if (assigned.has(id)) {
      while (taken.has(`edge-${next}`)) next++;
      id = `edge-${next++}`;
      taken.add(id);
    }
    assigned.add(id);
    edges.push(id === fresh.id ? fresh : { ...fresh, id });
  }

  const diagram: Diagram = {
    ...incoming,
    direction: options.existingDirectionSet === false ? incoming.direction : existing.direction,
    nodes,
    edges,
  };
  if (existing.name !== undefined) diagram.name = existing.name;
  if (existing.description !== undefined) diagram.description = existing.description;
  if (existing.spacing !== undefined) diagram.spacing = existing.spacing;
  return { diagram, removed };
}

function mergeNode(old: DiagramNode, fresh: DiagramNode): DiagramNode {
  const merged: DiagramNode = { ...fresh };
  for (const key of NODE_KEPT) {
    if (old[key] !== undefined) (merged as unknown as Record<string, unknown>)[key] = old[key];
  }
  return merged;
}
