import { isTextEntry } from './editor/text-entry';

/**
 * The `event.code` of an Alt shortcut for the open documents (ADR 0025), or `null` when the event
 * is not one: another modifier is held (Ctrl+Alt is AltGr on Windows), the key is held down, a
 * field has the focus, or a dialog is open. Matched on the code, not the key, because on macOS
 * Option+key produces a character.
 */
export function documentShortcutCode(event: KeyboardEvent): string | null {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat)
    return null;
  if (isTextEntry(event.target) || document.querySelector('dialog[open]')) return null;
  return event.code ?? null;
}
