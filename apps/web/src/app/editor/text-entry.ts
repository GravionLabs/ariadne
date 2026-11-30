/** Whether `target` is a field the user types in: it has its own undo history and shortcuts. */
export function isTextEntry(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

/**
 * Saving or opening while a field has an edit that is not applied yet (the inspector commits on
 * blur, the source editor after a pause): leave the field first, then come back to it.
 */
export function commitTyping(target: EventTarget | null): void {
  if (!isTextEntry(target)) return;
  const field = target as HTMLElement;
  field.blur();
  queueMicrotask(() => field.focus());
}
