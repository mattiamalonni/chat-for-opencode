import type { AgentInfo, CommandSuggestion, SkillSuggestion } from "../../shared/api";
import type { Attachment, PromptDefinition } from "../../shared/protocol";

export const FILE_MENTION_RE = /(^|\s)@([^\s@]*)$/;
export const SKILL_COMMAND_RE = /(^|\s)\/([^\s/]*)$/;
const COMMAND_TOKEN_RE = /(^|\s)\/([^\s/]+)/g;

/** The caret still sits in the query a suggestion list was opened for. */
export function caretInMention(mention: Mention, text: string, caret: number): boolean {
  return caret > mention.start && !/\s/.test(text.slice(mention.start, caret));
}

type TokenRange = { start: number; end: number };

/** Ranges of `/name` tokens that match an actual command or skill in the catalog. */
export function commandTokenRanges(text: string, names: Set<string>): TokenRange[] {
  const ranges: TokenRange[] = [];
  for (const match of text.matchAll(COMMAND_TOKEN_RE)) {
    if (!names.has(match[2])) continue;
    const slash = (match.index ?? 0) + match[1].length;
    ranges.push({ start: slash, end: slash + match[2].length + 1 });
  }
  return ranges;
}

/** How well a suggestion answers the query: its name, then a word of it, then its description. */
export function mentionRank(query: string, names: string[]): number {
  const needle = query.trim().toLowerCase();
  if (!needle) return 0;
  const lower = names.map((name) => name.toLowerCase());
  if (lower.includes(needle)) return 0;
  if (lower.some((name) => name.startsWith(needle))) return 1;
  return lower.some((name) => name.includes(needle)) ? 2 : 3;
}

export type MentionItem =
  | { kind: "file"; item: Attachment }
  | { kind: "skill"; item: SkillSuggestion }
  | { kind: "command"; item: CommandSuggestion }
  | { kind: "prompt"; item: PromptDefinition }
  | { kind: "agent"; item: AgentInfo };
export type Mention = { query: string; start: number; kind: "file" | "skill" | "agent" };
