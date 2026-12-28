/**
 * The message protocol between the extension host and the editor in the webview
 * (docs/specs/vscode-protocol.md). Every message is a plain object with `v` (the protocol version)
 * and `type`; anything else is ignored, so a stray message from another script cannot do harm.
 */
import { FORMAT_VERSION, serializeDiagramJson, validateDiagram, type edits } from '@ariadne/core';

export const PROTOCOL_VERSION = 1;

/** VS Code's theme kinds, as the editor's themes know them. */
export type ThemeKind = 'light' | 'dark' | 'high-contrast' | 'high-contrast-light';

export const THEME_KINDS: readonly ThemeKind[] = [
  'light',
  'dark',
  'high-contrast',
  'high-contrast-light',
];

/** Settings of the extension that the editor needs (`ariadne.editor.*`). */
export interface EditorSettings {
  autoLayout: boolean;
}

export const DEFAULT_SETTINGS: EditorSettings = { autoLayout: true };

/** What "Go to code" is asked for: a state or a transition of the diagram, by its id. */
export interface CodeTarget {
  kind: 'state' | 'transition';
  id: string;
}

/** Host → editor. */
export type HostMessage =
  /** The document to show, the theme and the settings; the answer to `ready`. */
  | { v: 1; type: 'init'; text: string; theme: ThemeKind; settings: EditorSettings }
  /** The document text changed outside the editor (text editor, git, undo, revert). */
  | { v: 1; type: 'documentChanged'; text: string }
  | { v: 1; type: 'theme'; kind: ThemeKind }
  /** States copied in another editor (`content`: see {@link writeCopy}); they can be pasted here. */
  | { v: 1; type: 'clipboard'; content: string };

/** Editor → host. */
export type EditorMessage =
  /** The editor is loaded and waits for `init`. */
  | { v: 1; type: 'ready' }
  /** The user changed the diagram; `text` is the whole new document (deterministic YAML). */
  | { v: 1; type: 'edit'; text: string }
  /** Something the user should know, e.g. the document cannot be read. */
  | { v: 1; type: 'error'; message: string }
  /** The user wants to see the document as text ("Open as text"). */
  | { v: 1; type: 'showAsText' }
  /** The user wants to see a state or transition in the C# the diagram names (`saga.source`). */
  | { v: 1; type: 'goToCode'; target: CodeTarget }
  /** The user copied states (`content`: see {@link writeCopy}), for the other editors. */
  | { v: 1; type: 'copy'; content: string };

export type Message = HostMessage | EditorMessage;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isTheme = (value: unknown): value is ThemeKind =>
  typeof value === 'string' && (THEME_KINDS as readonly string[]).includes(value);

/** Copied states as the `content` of a `copy` or `clipboard` message: a diagram file in JSON. */
export function writeCopy({ nodes, edges }: edits.Fragment): string {
  return serializeDiagramJson({ direction: 'top-bottom', nodes, edges });
}

/**
 * The copied states in `content`, or `null` if it is not a copy: not a diagram of this format
 * version, or one without a state.
 */
export function readCopy(content: unknown): edits.Fragment | null {
  if (typeof content !== 'string') return null;
  try {
    const file: unknown = JSON.parse(content);
    if (!isObject(file) || file['version'] !== FORMAT_VERSION) return null;
    const { nodes, edges } = validateDiagram(file);
    return nodes.length ? { nodes, edges } : null;
  } catch {
    return null;
  }
}

function readSettings(value: unknown): EditorSettings {
  const settings = isObject(value) ? value : {};
  return {
    autoLayout:
      typeof settings['autoLayout'] === 'boolean'
        ? settings['autoLayout']
        : DEFAULT_SETTINGS.autoLayout,
  };
}

/** A message from the host, or `null` if `data` is not one (wrong shape, other version). */
export function parseHostMessage(data: unknown): HostMessage | null {
  if (!isObject(data) || data['v'] !== PROTOCOL_VERSION) return null;
  switch (data['type']) {
    case 'init':
      return typeof data['text'] === 'string' && isTheme(data['theme'])
        ? {
            v: 1,
            type: 'init',
            text: data['text'],
            theme: data['theme'],
            settings: readSettings(data['settings']),
          }
        : null;
    case 'documentChanged':
      return typeof data['text'] === 'string'
        ? { v: 1, type: 'documentChanged', text: data['text'] }
        : null;
    case 'theme':
      return isTheme(data['kind']) ? { v: 1, type: 'theme', kind: data['kind'] } : null;
    case 'clipboard':
      return typeof data['content'] === 'string' && readCopy(data['content'])
        ? { v: 1, type: 'clipboard', content: data['content'] }
        : null;
    default:
      return null;
  }
}

/** A message from the editor, or `null` if `data` is not one. */
export function parseEditorMessage(data: unknown): EditorMessage | null {
  if (!isObject(data) || data['v'] !== PROTOCOL_VERSION) return null;
  switch (data['type']) {
    case 'ready':
      return { v: 1, type: 'ready' };
    case 'showAsText':
      return { v: 1, type: 'showAsText' };
    case 'goToCode': {
      const target = data['target'];
      return isObject(target) &&
        (target['kind'] === 'state' || target['kind'] === 'transition') &&
        typeof target['id'] === 'string'
        ? { v: 1, type: 'goToCode', target: { kind: target['kind'], id: target['id'] } }
        : null;
    }
    case 'edit':
      return typeof data['text'] === 'string' ? { v: 1, type: 'edit', text: data['text'] } : null;
    case 'error':
      return typeof data['message'] === 'string'
        ? { v: 1, type: 'error', message: data['message'] }
        : null;
    case 'copy':
      return typeof data['content'] === 'string' && readCopy(data['content'])
        ? { v: 1, type: 'copy', content: data['content'] }
        : null;
    default:
      return null;
  }
}
