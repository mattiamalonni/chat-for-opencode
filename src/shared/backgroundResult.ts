/**
 * Parser for the `<background-result>` wrapper OpenCode emits when a background job (a shell
 * command, a subagent, a codemode script…) finishes. The chat used to show the raw XML as a notice;
 * this turns it into a compact card instead.
 *
 * OpenCode writes `<background-result name="value" …>` on a line of its own and does not escape the
 * values, so a command may hold quotes, `>` or even something that looks like another attribute. The
 * tag therefore ends at the first `">` that closes a line, and the command (or description) is always
 * its last attribute: everything after `command="` belongs to it.
 */

export interface BackgroundResult {
  kind: string;
  /** Shell job id or script id, used to match the result with the tool that started it. */
  id?: string;
  sessionId?: string;
  state: string;
  command?: string;
  description?: string;
  /** Last meaningful output line, suitable for a one-line card. */
  summary: string;
  /** Full output, kept for an expandable details view. */
  output: string;
}

const OPEN = "<background-result";
const CLOSE = "</background-result>";
const ATTR = /([A-Za-z][\w-]*)="([^"]*)"/g;
/** The free text that closes the opening tag; the values before it are ids and states. */
const LAST = /\s(command|description)="([\s\S]*)"$/;
const MAX_SUMMARY = 200;

/** Index of the `>` that ends the opening tag: the one closing a line, or the first after a quote. */
function openingTagEnd(text: string, start: number): number {
  const closing = /">\r?\n/.exec(text.slice(start));
  if (closing) return start + closing.index + 1;
  const inline = text.indexOf('">', start);
  return inline === -1 ? -1 : inline + 1;
}

function decode(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#10;/g, "\n")
    .replace(/&amp;/g, "&");
}

function summaryOf(output: string): string {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const last = lines.at(-1) ?? "";
  return last.length > MAX_SUMMARY ? `${last.slice(0, MAX_SUMMARY - 1)}…` : last;
}

/** Parse the first `<background-result>` in a synthetic message, if present. */
export function parseBackgroundResult(text: string | undefined, description?: string): BackgroundResult | undefined {
  if (!text) return undefined;
  const start = text.indexOf(OPEN);
  if (start === -1) return undefined;
  const openEnd = openingTagEnd(text, start);
  const close = openEnd === -1 ? -1 : text.indexOf(CLOSE, openEnd + 1);
  if (openEnd === -1 || close === -1) return undefined;

  const attrs: Record<string, string> = {};
  const tag = text.slice(start + OPEN.length, openEnd);
  const last = LAST.exec(tag);
  for (const match of tag.slice(0, last?.index).matchAll(ATTR)) attrs[match[1]] = decode(match[2]);
  if (last) attrs[last[1]] = decode(last[2]);
  const output = decode(text.slice(openEnd + 1, close)).trim();
  return {
    kind: attrs.kind ?? "unknown",
    id: attrs.id,
    sessionId: attrs.sessionID,
    state: attrs.state ?? "completed",
    // The history adapter keeps the full command in `description`; the live inbox item only has
    // the XML. Prefer the attribute so an already-decoded command wins over a truncated copy.
    command: attrs.command || description,
    description,
    summary: summaryOf(output),
    output,
  };
}

/** States that should be presented as a failure rather than a quiet completion. */
export function backgroundFailed(result: BackgroundResult): boolean {
  return /fail|error|cancel|timeout|abort/i.test(result.state);
}
