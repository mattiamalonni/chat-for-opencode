import { selectToolFiles, type ChatState, type ToolPart, type UiAssistantMessage } from "../shared/chatReducer";
import type { StringKey } from "../shared/strings";
import { isSubagentTool, toolInputSummary, toolObject } from "../shared/subagents";
import { isCheck, shellCommand, stillRunning, toolFailed } from "../shared/toolOutcome";
import type { ConversationItem } from "./conversationItem";

type Translate = (key: StringKey, ...args: (string | number)[]) => string;
type Kind = "edit" | "command" | "read" | "search" | "subagent" | "other";

const KINDS: Record<string, Kind> = {
  edit: "edit",
  write: "edit",
  patch: "edit",
  apply_patch: "edit",
  multiedit: "edit",
  shell: "command",
  bash: "command",
  read: "read",
  grep: "search",
  glob: "search",
  list: "search",
};
const kindOf = (part: ToolPart): Kind => (isSubagentTool(part) ? "subagent" : Object.hasOwn(KINDS, part.name) ? KINDS[part.name] : "other");

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
const firstLine = (text: unknown) => (typeof text === "string" ? text.trim().split("\n")[0] : "");
const unique = (values: string[]) => [...new Set(values.filter(Boolean))];

/** The files a call works on: what it reported once done, else the path it was given. */
function pathsOf(part: ToolPart): string[] {
  const reported = selectToolFiles(part).map((f) => f.file);
  if (reported.length > 0) return reported;
  const input = toolObject(part);
  return [firstLine(input.filePath) || firstLine(input.path) || firstLine(input.file)].filter(Boolean);
}

/** What the call is about, short enough for one line. */
function subjectOf(part: ToolPart): string {
  const input = toolObject(part);
  switch (kindOf(part)) {
    case "edit":
    case "read":
      return unique(pathsOf(part).map(baseName)).join(", ");
    case "command":
      return firstLine(input.command) || toolInputSummary(part);
    case "search":
      return firstLine(input.pattern) || firstLine(input.query) || firstLine(input.path);
    default:
      return toolInputSummary(part);
  }
}

/** What tells two calls apart in full: two files can share a name, two scripts their first line. */
function targetOf(part: ToolPart): string {
  const { description: _, ...input } = toolObject(part);
  const kind = kindOf(part);
  // What was asked for, not what was reported: a failed call reports nothing.
  const path = kind === "edit" || kind === "read" ? firstLine(input.filePath) || firstLine(input.path) || firstLine(input.file) : "";
  return path ? `${kind}:${path}` : `${part.name}:${JSON.stringify(input)}`;
}

/** Every tool call inside an item, however deep it is folded. */
export function toolsOf(items: ConversationItem[]): ToolPart[] {
  return items.flatMap((item) =>
    item.kind === "tool"
      ? [item.part]
      : item.kind === "tools"
        ? item.parts
        : item.kind === "step"
          ? toolsOf(item.details)
          : item.kind === "work"
            ? toolsOf(item.items)
            : [],
  );
}

function errorsOf(items: ConversationItem[]): number {
  return items.reduce(
    (sum, item) => sum + (item.kind === "status" && item.message.error ? 1 : item.kind === "step" ? errorsOf(item.details) : 0),
    0,
  );
}

const finished = (part: ToolPart) => part.status === "completed" || part.status === "error";

/** The calls that failed and were not put right: for each one only its last run counts. */
function standingFailures(tools: ToolPart[]): ToolPart[] {
  return tools.filter(
    (part, i) => toolFailed(part) && !tools.slice(i + 1).some((next) => finished(next) && targetOf(next) === targetOf(part)),
  );
}

/** What went wrong inside a closed fold; a single failed call is named, so nothing else takes the blame. */
export function failuresOf(items: ConversationItem[]): { count: number; call?: string } {
  const failed = standingFailures(toolsOf(items));
  const count = failed.length + errorsOf(items);
  return { count, call: count === 1 && failed.length === 1 ? subjectOf(failed[0]) || failed[0].name : undefined };
}

/**
 * How many errors in `items` were still standing at the end of the turn: a test that failed and then
 * passed is not one. `later` is what the turn did after `items`.
 */
export function standingErrors(items: ConversationItem[], later: ConversationItem[] = []): number {
  const own = new Set(toolsOf(items));
  return standingFailures(toolsOf([...items, ...later])).filter((part) => own.has(part)).length + errorsOf(items);
}

/** The files edited by the calls that went well. */
export function editedFiles(tools: ToolPart[]): string[] {
  return unique(tools.filter((part) => kindOf(part) === "edit" && !toolFailed(part)).flatMap(pathsOf));
}

/** One line for a closed step, the most consequential work first: "Edited cart.ts · npm test". */
export function describeWork(items: ConversationItem[], t: Translate): string {
  // A single failed call is named on its own, next to this line.
  const named = failuresOf(items).call !== undefined;
  const tools = toolsOf(items).filter((part) => !(named && toolFailed(part)));
  const of = (kind: Kind) => tools.filter((part) => kindOf(part) === kind);
  const out: string[] = [];

  const edited = unique(of("edit").flatMap(pathsOf));
  if (edited.length === 1) out.push(t("workEdited", baseName(edited[0])));
  else if (edited.length > 1) out.push(t("workEditedFiles", edited.length));

  const commands = of("command").map(subjectOf).filter(Boolean);
  if (unique(commands).length === 1) out.push(commands[0]);
  else if (commands.length > 1) out.push(t("workCommands", commands.length));

  for (const part of of("subagent")) out.push(subjectOf(part) || t("subagent"));

  const read = unique(of("read").flatMap(pathsOf));
  if (read.length === 1) out.push(t("workRead", baseName(read[0])));
  else if (read.length > 1) out.push(t("workReadFiles", read.length));

  const searches = of("search").map(subjectOf).filter(Boolean);
  if (unique(searches).length === 1) out.push(t("workSearched", searches[0]));
  else if (searches.length > 1) out.push(t("workSearches", searches.length));

  out.push(...unique(of("other").map((part) => part.name)));
  if (out.length > 0) return out.join(" · ");
  // A call whose input is still being written has a name and nothing else.
  if (tools.length > 0) return unique(tools.map((part) => part.name)).join(", ");
  return !named && items.some((item) => item.kind === "assistant") ? t("thoughts") : "";
}

/** What the agent is doing now. `key` changes with the activity, so its own time can be measured. */
export function liveActivity(chat: ChatState, t: Translate): { key: string; text: string } {
  const last = chat.messages.at(-1);
  if (chat.permissions.length > 0 || chat.forms.length > 0) return { key: "input", text: t("needsInput") };
  if (last?.kind !== "assistant") return { key: "thinking", text: t("thinking") };
  const active = last.parts.filter(
    (part): part is ToolPart => part.kind === "tool" && (part.status === "running" || part.status === "streaming"),
  );
  const tool = active.at(-1);
  if (tool) {
    const subject = subjectOf(tool);
    const kind = kindOf(tool);
    const text = !subject
      ? tool.name
      : kind === "edit"
        ? t("liveEditing", subject)
        : kind === "read"
          ? t("liveReading", subject)
          : kind === "search"
            ? t("liveSearching", subject)
            : kind === "command"
              ? t("liveRunning", subject)
              : `${kind === "subagent" ? t("subagent") : tool.name}: ${subject}`;
    return { key: tool.id, text };
  }
  const part = last.parts.at(-1);
  if (part?.kind === "text" && !part.done) return { key: `text:${part.key}`, text: t("liveWriting") };
  return { key: `thinking:${last.id}`, text: t("thinking") };
}

function lastIndex<T>(list: T[], match: (item: T) => boolean): number {
  for (let i = list.length - 1; i >= 0; i--) if (match(list[i])) return i;
  return -1;
}

/** The tool calls of the latest turn, in order. */
function latestTurnTools(chat: Pick<ChatState, "messages" | "turns">): ToolPart[] {
  // A message sent to steer the reply does not open a turn.
  const opened = chat.messages.findIndex((message) => message.id === chat.turns.at(-1)?.id);
  const start = opened >= 0 ? opened : lastIndex(chat.messages, (message) => message.kind === "user");
  return chat.messages
    .slice(start + 1)
    .filter((message): message is UiAssistantMessage => message.kind === "assistant")
    .flatMap((message) => message.parts.filter((part): part is ToolPart => part.kind === "tool"));
}

/** Text that no test covers. */
const PROSE = /(?:^|[\\/])(?:LICENSE|[^\\/]+\.(?:md|mdx|txt|rst|adoc|png|jpe?g|gif|svg|webp|ico))$/i;

/**
 * What is known about the files the latest turn changed: nothing checked them after the last edit, or
 * the check that did failed. Undefined when there is nothing to say, or no way to know: a subagent or a
 * command still running may have done it.
 */
export function uncheckedWork(chat: Pick<ChatState, "messages" | "turns">): { files: number; failed?: string } | undefined {
  const tools = latestTurnTools(chat);
  const isEdit = (part: ToolPart) => kindOf(part) === "edit" && !toolFailed(part) && pathsOf(part).some((path) => !PROSE.test(path));
  const lastEdit = lastIndex(tools, isEdit);
  if (lastEdit < 0) return undefined;
  const after = tools.slice(lastEdit + 1);
  if (after.some((part) => isSubagentTool(part) || stillRunning(part))) return undefined;
  const checks = after.filter((part) => isCheck(shellCommand(part) ?? ""));
  const failed = standingFailures(checks).at(-1);
  if (checks.length > 0 && !failed) return undefined;
  const files = unique(tools.filter(isEdit).flatMap(pathsOf)).filter((path) => !PROSE.test(path)).length;
  return { files, failed: failed && subjectOf(failed) };
}

/** Failures of the same call before the agent looks stuck. */
const STUCK_AFTER = 3;
/** Calls made since the last failure after which the agent has moved on to something else. */
const MOVED_ON_AFTER = 8;

/** The call that keeps failing in the running turn, with no success in between. */
export function stuckCall(chat: Pick<ChatState, "messages" | "turns">): { call: string; times: number } | undefined {
  const done = latestTurnTools(chat).filter(finished);
  const last = lastIndex(done, toolFailed);
  if (last < 0 || done.length - 1 - last >= MOVED_ON_AFTER) return undefined;
  const target = targetOf(done[last]);
  const runs = done.filter((part) => targetOf(part) === target);
  if (!toolFailed(runs.at(-1)!)) return undefined;
  const times = runs.length - 1 - lastIndex(runs, (part) => !toolFailed(part));
  return times >= STUCK_AFTER ? { call: subjectOf(done[last]) || done[last].name, times } : undefined;
}
