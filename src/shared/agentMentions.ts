/**
 * `#agent` mentions in the composer. The extension types agents with `#` (so `@` stays reserved for
 * files), while OpenCode expects `@agent` in the prompt text plus an `agents` attachment naming it:
 * only the `@name` in the text reaches the model. `#` and `@` have the same length, so the mention
 * offsets are the same before and after the rewrite. Shared by the webview (suggestions and
 * highlighting) and the host (rewrite on send).
 */
import type { AgentInfo } from "./api";

/** The `#query` being typed right before the caret. */
export const AGENT_MENTION_RE = /(^|\s)#([^\s#]*)$/;
/** A complete `#name` token; the name cannot end with `.` or `-`, so `#explore.` names `explore`. */
const AGENT_TOKEN_RE = /(^|\s)#(\w(?:[\w.-]*\w)?)/g;

export interface AgentMention {
  name: string;
  mention: { start: number; end: number; text: string };
}

/** Agents that can be mentioned: the subagents OpenCode lets a prompt delegate to, never hidden ones. */
export function mentionableAgents(agents: readonly AgentInfo[]): AgentInfo[] {
  return agents.filter((a) => !a.hidden && a.mode !== "primary");
}

/** Ranges of `#name` tokens naming a known agent; `#123` or a typo stays plain text. */
export function agentTokenRanges(text: string, names: ReadonlySet<string>): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  for (const match of text.matchAll(AGENT_TOKEN_RE)) {
    if (!names.has(match[2])) continue;
    const hash = (match.index ?? 0) + match[1].length;
    ranges.push({ start: hash, end: hash + match[2].length + 1 });
  }
  return ranges;
}

/** Rewrites each known `#name` to `@name` and lists the agents it names, in OpenCode's prompt shape. */
export function resolveAgentMentions(text: string, names: ReadonlySet<string>): { text: string; agents: AgentMention[] } {
  const ranges = agentTokenRanges(text, names);
  if (ranges.length === 0) return { text, agents: [] };
  let out = text;
  const agents: AgentMention[] = [];
  for (const { start, end } of ranges) {
    out = `${out.slice(0, start)}@${out.slice(start + 1)}`;
    agents.push({ name: text.slice(start + 1, end), mention: { start, end, text: `@${text.slice(start + 1, end)}` } });
  }
  return { text: out, agents };
}
