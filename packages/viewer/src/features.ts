/**
 * The opt-in extras of the viewer, switched on with `features="walkthrough messages problems events"`.
 * `events` offers the events of the instance's current state (the `path`) for the host to send (ADR 0034).
 */
export const FEATURES = ['walkthrough', 'messages', 'problems', 'events'] as const;
export type ViewerFeature = (typeof FEATURES)[number];

/** The features with a tab and a panel of their own; `events` shows its actions with the path instead. */
export const PANEL_FEATURES = ['walkthrough', 'messages', 'problems'] as const;
export type PanelFeature = (typeof PANEL_FEATURES)[number];

/** Reads the `features` attribute (space or comma separated); unknown names are ignored. */
export function parseFeatures(
  value: string | readonly string[] | null | undefined,
): ViewerFeature[] {
  const names = typeof value === 'string' ? value.split(/[\s,]+/) : [...(value ?? [])];
  return FEATURES.filter((f) => names.includes(f));
}
