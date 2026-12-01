/**
 * GitHub-style callout markers live in the Markdown itself, so they round-trip
 * perfectly: `> [!NOTE]` stays exactly as written. The editor hides the marker
 * and styles the surrounding blockquote instead of rewriting the document.
 */

export type CalloutKind =
  | "note"
  | "tip"
  | "important"
  | "warning"
  | "caution"
  | "info"
  | "success"
  | "danger";

const CALLOUT_PATTERN =
  /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|INFO|SUCCESS|DANGER)\][ \t]*/i;

export interface CalloutMarker {
  kind: CalloutKind;
  /** Length of the marker including its trailing spaces. */
  markerLength: number;
  /** The callout body once the marker is removed. */
  rest: string;
}

export function parseCalloutMarker(text: string): CalloutMarker | null {
  const match = CALLOUT_PATTERN.exec(text);
  if (!match) return null;
  return {
    kind: match[1].toLowerCase() as CalloutKind,
    markerLength: match[0].length,
    rest: text.slice(match[0].length),
  };
}
