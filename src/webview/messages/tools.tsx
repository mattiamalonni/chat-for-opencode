import { shellCommand, toolFailed } from "../../shared/toolOutcome";
import { toolImage, toolImageFile, toolOutputLabel } from "../../shared/toolOutput";
import type { ComponentChildren } from "preact";
import { useMemo, useState } from "preact/hooks";
import {
  formsForTool,
  permissionsForTool,
  selectToolFiles,
  type ChangedFile,
  type ChatState,
  type ToolPart,
} from "../../shared/chatReducer";
import { fileRefToOpenPath, isFileRef } from "../../shared/fileRef";

import { isSubagentTool, subagentChildId, subagentView, toolInputSummary, toolObject, type SubagentActivity } from "../../shared/subagents";
import { env } from "../env";

import { FileTypeIcon } from "../fileIcons";
import { useT } from "../i18n";
import { IconCheck, IconChevron, IconError, IconOpen, IconSearch, IconSubagent, IconTerminal, IconTool, IconWarning } from "../icons";
import { kindOf } from "../work";

import { useOpenSubagent, useSubagent } from "../subagents";
import { formatDuration, useNow } from "./turnStats";
import { post } from "../vscode";

/**
 * File tools collapse the tool header and the file row into one line:
 * status · action · file icon/name/path · diff counts. The details stay one click away.
 */
const COMPACT_TOOL_NAMES = new Set(["edit", "read", "write"]);

function isCompactTool(part: ToolPart): boolean {
  return COMPACT_TOOL_NAMES.has(part.name);
}

/** The file a step worked on, read straight from its input. */
function toolStepPath(part: ToolPart): string | undefined {
  const input = toolObject(part);
  for (const key of ["filePath", "path", "file"]) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value.trim().split("\n")[0];
  }
  return undefined;
}

export function toolSummary(part: ToolPart): string {
  if (isCompactTool(part)) {
    const path = toolStepPath(part);
    if (path) return path;
  }
  return toolInputSummary(part);
}

/** The file a tool was called on, when the input carries one. */
function toolFilePath(part: ToolPart): string | undefined {
  const input = part.input;
  if (!input) return undefined;
  for (const key of ["filePath", "path", "file"]) {
    const value = input[key];
    if (typeof value === "string" && isFileRef(value)) return fileRefToOpenPath(value);
  }
  return undefined;
}

/** Ticks once a second only while a subagent is running, for the elapsed-time label. */
type T = ReturnType<typeof useT>;

function activityText(activity: SubagentActivity, t: T): string {
  switch (activity.kind) {
    case "thinking":
      return `${t("thinking")}…`;
    case "tool":
      return activity.tool.summary ? `${activity.tool.name}: ${activity.tool.summary}` : activity.tool.name;
    case "text":
      return activity.text.split("\n")[0].slice(0, 100);
    case "done":
      return t("completed");
    case "idle":
      return t("pending");
  }
}

function subagentDot(status: string): "running" | "error" | "completed" {
  return status === "error" ? "error" : status === "completed" || status === "cancelled" ? "completed" : "running";
}

export function toolSearchText(part: ToolPart): string {
  return [part.name, part.inputText, ...part.output.map((c) => toolOutputLabel(c)), part.error?.message ?? ""].join(" ");
}

/**
 * What opens a row: the kind of work, which is what tells rows apart. Going well is the norm and has
 * no mark of its own; a failure or a wait takes the place of the kind. The chevron does too, but only
 * under the pointer, on keyboard focus and while the row is open (a failure stays in sight then too).
 */
function RowIcon({ part, status, label, path }: { part: ToolPart; status: string; label: string; path?: string }) {
  const kind = kindOf(part);
  return (
    <span class="row-icon">
      <span class={`status-dot ${status} tooltip-host`} role="img" aria-label={label} data-tooltip={label}>
        {status === "error" ? (
          <IconError />
        ) : status === "waiting" ? (
          <IconWarning />
        ) : path ? (
          <FileTypeIcon path={path} />
        ) : kind === "command" ? (
          <IconTerminal />
        ) : kind === "search" ? (
          <IconSearch />
        ) : kind === "subagent" ? (
          <IconSubagent />
        ) : (
          <IconTool />
        )}
      </span>
      <IconChevron class="chevron" />
    </span>
  );
}

/** Dispatch on the tool name so hook order stays stable for each card. */
export function ToolCard(props: { part: ToolPart; earlier?: ToolPart[]; state: ChatState; filteredOut?: boolean; searchQuery?: string }) {
  return isSubagentTool(props.part) ? <SubagentToolCard {...props} /> : <GenericToolCard {...props} />;
}

/** The tool result wraps the child report in a `<subagent>` tag; the child's own text is plain. */
function stripSubagentWrapper(text: string): string {
  return text.replace(/^\s*<subagent\b[^>]*>\s*/i, "").replace(/\s*<\/subagent>\s*$/i, "");
}

/** A subagent call stays one line until expanded; its child's progress is shown on demand. */
function SubagentToolCard({
  part,
  state,
  filteredOut = false,
  searchQuery = "",
}: {
  part: ToolPart;
  state: ChatState;
  filteredOut?: boolean;
  searchQuery?: string;
}) {
  const t = useT();
  const openSubagent = useOpenSubagent();
  const sessionId = subagentChildId(part);
  const entry = useSubagent(sessionId);
  const view = useMemo(() => subagentView(part, entry?.state, entry?.meta, state.subagentReports), [part, entry, state.subagentReports]);
  const [open, setOpen] = useState(false);
  const running = view.status === "running" || view.status === "pending";
  const now = useNow(running);
  // A child blocked on a permission/question must not keep showing the generic "running" spinner:
  // that is exactly the "si è fermato" impression. Mark it as waiting for the user instead.
  const waiting = view.needsInput;
  const dot = waiting ? "waiting" : subagentDot(view.status);
  const elapsed = view.started === undefined ? undefined : formatDuration((view.ended ?? now) - view.started, t);
  const statusLabel = waiting
    ? t("needsInput")
    : view.status === "error"
      ? t("failed")
      : view.status === "cancelled"
        ? t("cancelled")
        : view.status === "completed"
          ? t("completed")
          : t("running");
  const activity = waiting ? t("subagentWaitingForInput") : activityText(view.activity, t);
  const header = [view.agent || t("subagent"), view.title, activity, elapsed].filter(Boolean).join(" · ");
  const id = `subagent-${part.id}`;
  return (
    <section
      class={`tool subagent ${dot}${waiting ? " attention" : ""}${filteredOut ? " filtered-out" : ""}`}
      aria-label={`${t("subagent")}: ${header}`}
      data-tool-id={part.id}
    >
      <div class="tool-header-row">
        <button
          type="button"
          class="tool-header"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => {
            const next = !open;
            setOpen(next);
            // A background child can finish long after its tool call; if no live state arrived,
            // ask the host for its history so the report and steps are shown on demand.
            if (next && sessionId && (!entry || entry.state.messages.length === 0)) post({ type: "refreshSubagent", sessionId });
          }}
        >
          <RowIcon part={part} status={dot} label={statusLabel} />
          <span class="subagent-badge">{t("subagent")}</span>
          {waiting && <span class="subagent-waiting">{t("needsInput")}</span>}
          <span class="tool-summary" title={header}>
            {header}
          </span>
        </button>
        {sessionId && (
          <button
            type="button"
            class="icon-button tool-open tooltip-host"
            data-tooltip={t("openSubagent")}
            aria-label={t("openSubagent")}
            onClick={() => openSubagent(sessionId, view.agent || view.title)}
          >
            <IconOpen />
          </button>
        )}
      </div>
      {open && (
        <div class="tool-body subagent-body" id={id}>
          <div class="subagent-activity">
            <span class="tool-label">{t("activity")}</span>
            <span>
              {activity}
              {elapsed ? ` · ${elapsed}` : ""}
            </span>
          </div>
          {view.task && (
            <details class="tool-section">
              <summary class="tool-label">{t("task")}</summary>
              <pre class="tool-pre">
                <Highlight text={view.task} query={searchQuery} />
              </pre>
            </details>
          )}
          {view.tools.length > 0 && (
            <div class="tool-section">
              <div class="tool-label">
                {t("steps")} ({view.tools.length})
              </div>
              <ul class="subagent-steps">
                {view.tools.map((tool, i) => {
                  const label = tool.status === "error" ? t("failed") : tool.status === "completed" ? t("completed") : t("running");
                  return (
                    <li class={`subagent-step ${tool.status}`} key={`${tool.name}-${i}`}>
                      <span
                        class={`status-dot ${subagentDot(tool.status)} tooltip-host`}
                        role="img"
                        aria-label={label}
                        data-tooltip={label}
                      >
                        {tool.status === "error" ? <IconError /> : tool.status === "completed" ? <IconCheck /> : <IconTool />}
                      </span>
                      <span class="step-name">{tool.name}</span>
                      {tool.summary && (
                        <span class="step-summary" title={tool.summary}>
                          {tool.summary}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {view.report && (
            <div class="tool-section">
              <div class="tool-label">{t("report")}</div>
              <TruncatedPre text={stripSubagentWrapper(view.report)} query={searchQuery} />
            </div>
          )}
          <details class="tool-section">
            <summary class="tool-label">{t("input")}</summary>
            <pre class="tool-pre">
              <Highlight text={part.inputText} query={searchQuery} />
            </pre>
          </details>
        </div>
      )}
    </section>
  );
}

/**
 * The single line used by file tools: fold chevron + status + action, then a file button (icon, name,
 * path) that opens the diff when the tool carries a patch, then the diff counts. All three are
 * siblings — nested buttons are invalid HTML, and the file click must not toggle the fold.
 */
function FileStepHeader({
  part,
  path,
  file,
  expanded,
  onToggle,
  searchQuery,
  statusLabel,
  times,
}: {
  part: ToolPart;
  path: string;
  file: ChangedFile | undefined;
  expanded: boolean;
  onToggle: () => void;
  searchQuery: string;
  statusLabel: string;
  times: ComponentChildren;
}) {
  const t = useT();
  const { name, dir } = splitFilePath(path);
  const counts = !!file && (file.additions > 0 || file.deletions > 0);
  // The file name leads to the same native diff as the + / - counts when a patch is available;
  // tools without one (e.g. a read) still open the plain file.
  const target = file?.patch ? file.file : path;
  const targetLabel = file?.patch ? t("openDiff") : t("openFile");
  return (
    <div class="tool-header-row compact-step-row">
      <button type="button" class="tool-header" aria-expanded={expanded} aria-controls={`tool-${part.id}`} onClick={onToggle}>
        <RowIcon part={part} status={part.status} label={statusLabel} path={path} />
        <span class="tool-name">{part.name}</span>
        {times}
      </button>
      <button
        type="button"
        class="file-name file-open"
        title={`${targetLabel}: ${target}`}
        aria-label={`${targetLabel}: ${target}`}
        onClick={() =>
          file?.patch
            ? post({ type: "openDiff", file: file.file, patch: file.patch, applied: part.status === "completed" })
            : post({ type: "openToolFile", path })
        }
      >
        <span class="file-base">
          <Highlight text={name} query={searchQuery} />
        </span>
        {dir && (
          <span class="file-path">
            <Highlight text={dir} query={searchQuery} />
          </span>
        )}
      </button>
      {counts && (
        <button
          type="button"
          class="file-row compact-diff"
          title={`${t("openDiff")}: ${file.file}`}
          onClick={() => post({ type: "openDiff", file: file.file, patch: file.patch, applied: part.status === "completed" })}
        >
          {file.additions > 0 && <span class="adds">+{file.additions}</span>}
          {file.deletions > 0 && <span class="dels">-{file.deletions}</span>}
        </button>
      )}
    </div>
  );
}

function GenericToolCard({
  part,
  earlier = [],
  state,
  filteredOut = false,
  searchQuery = "",
}: {
  part: ToolPart;
  /** The same call, made just before this one. */
  earlier?: ToolPart[];
  state: ChatState;
  filteredOut?: boolean;
  searchQuery?: string;
}) {
  const t = useT();
  const permissions = permissionsForTool(state, part.id);
  const forms = formsForTool(state, part.id);
  const needsUser = permissions.length > 0 || forms.length > 0;
  const [open, setOpen] = useState(false);
  const files = useMemo(() => selectToolFiles(part), [part.metadata]);
  // The request docked above the composer already shows the proposed diff: do not unfold it here too.
  const proposed = permissions.flatMap((p) => p.metadata?.files ?? []).filter((f) => f.patch);
  const expanded = open || (needsUser && proposed.length === 0) || !!searchQuery;
  // When a question is pending, the FormCard already renders the same
  // information in a friendly way — showing the raw JSON input too is noise.
  // A command and what it printed read as in a terminal; its raw input is worth a look only when it
  // says more than that.
  const command = shellCommand(part);
  const plainCommand = !!command && Object.keys(part.input ?? {}).every((key) => key === "command" || key === "description");
  const compact = isCompactTool(part);
  const summary = toolSummary(part);
  // The first changed file becomes part of the step's own line; any others stay in the body.
  const inlineFile = compact ? files[0] : undefined;
  const inlinePath = inlineFile?.file ?? (compact ? toolStepPath(part) : undefined);
  const listedFiles = compact ? files.slice(1) : files;
  // An edit reads as a diff; its raw JSON input says the same thing and stays one click away.
  const diffs = compact ? (inlineFile?.patch ? [inlineFile] : files.length === 0 ? proposed : []) : [];
  const inputFile = compact ? undefined : toolFilePath(part);
  // A command that ran but returned an error is no success, whatever the server calls it.
  const status = toolFailed(part) ? "error" : part.status;
  const statusLabel = status === "completed" ? t("completed") : status === "error" ? t("failed") : needsUser ? t("pending") : t("running");
  // A completed tool's output can be large, and the card is usually collapsed. Only rebuild the
  // string when this part's output actually changes (the reducer keeps part identity stable).
  const output = useMemo(
    () =>
      part.output
        .filter((c) => !toolImage(c))
        .map((c) => toolOutputLabel(c))
        .join("\n"),
    [part.output],
  );
  const images = useMemo(() => part.output.map(toolImage).filter((src): src is string => !!src), [part.output]);
  // A file step that went well is its diff, or the text it read or wrote: the path is in the row above
  // and "Edited a.txt (1 replacement)" adds nothing. A longer answer may (what a linter found, say).
  // The search opens the call to show where the text is, so nothing is left out then.
  const { content } = toolObject(part);
  const written = part.name === "write" && diffs.length === 0 && typeof content === "string" ? content : undefined;
  const settled = compact && part.status === "completed" && !searchQuery;
  const shown = diffs.length > 0 || written !== undefined;
  const showInput = part.inputText && forms.length === 0 && !plainCommand && !(settled && (shown || part.name === "read"));
  const showOutput = output && !(settled && shown && !output.trim().includes("\n"));
  const id = `tool-${part.id}`;
  // Said also when the last attempt went well: the icon tells only about that one.
  const failures = earlier.length > 0 ? [...earlier, part].filter(toolFailed).length : 0;
  const times =
    earlier.length > 0 ? (
      <span class="tool-times">
        ×{earlier.length + 1}
        {failures > 0 && ` · ${failures === 1 ? t("workErrorsOne") : t("workErrors", failures)}`}
      </span>
    ) : null;
  return (
    <section
      class={`tool ${status}${compact ? " compact" : ""}${needsUser ? " attention" : ""}${filteredOut ? " filtered-out" : ""}`}
      aria-label={`${t("tool")}: ${part.name}${compact && summary ? `: ${summary}` : ""}`}
      data-tool-id={part.id}
    >
      {compact && inlinePath ? (
        <FileStepHeader
          part={part}
          path={inlinePath}
          file={inlineFile}
          expanded={expanded}
          onToggle={() => setOpen(!open)}
          searchQuery={searchQuery}
          statusLabel={statusLabel}
          times={times}
        />
      ) : (
        <button type="button" class="tool-header" aria-expanded={expanded} aria-controls={id} onClick={() => setOpen(!open)}>
          <RowIcon part={part} status={status} label={statusLabel} />
          {/* On every other row "shell" would only push the command away. */}
          <span class={`tool-name${summary && shellCommand(part) ? " sr-only" : ""}`}>{part.name}</span>
          <span class={`tool-summary${times ? " repeated" : ""}`} title={summary}>
            <Highlight text={summary} query={searchQuery} />
          </span>
          {times}
        </button>
      )}
      {expanded && (
        <div class="tool-body" id={id}>
          {earlier.length > 0 && (
            <div class="tool-earlier">
              {earlier.map((p) => (
                <ToolCard key={p.key} part={p} state={state} />
              ))}
            </div>
          )}
          {diffs.map((f) => (
            <InlineDiff key={f.file} file={f.file} patch={f.patch} />
          ))}
          {settled && written !== undefined && <TruncatedPre text={written} />}
          {command && (
            <pre class="tool-pre tool-command">
              <span aria-hidden="true">$ </span>
              <Highlight text={command} query={searchQuery} />
            </pre>
          )}
          {showInput &&
            (diffs.length > 0 || command ? (
              <details class="tool-section" open={!!searchQuery}>
                <summary class="tool-label">{t("input")}</summary>
                <pre class="tool-pre">
                  <Highlight text={part.inputText} query={searchQuery} />
                </pre>
              </details>
            ) : (
              <div class="tool-section">
                <div class="tool-label">{t("input")}</div>
                <pre class="tool-pre">
                  <Highlight text={part.inputText} query={searchQuery} />
                </pre>
              </div>
            ))}
          {showOutput && (
            <div class="tool-section">
              <div class={command || (settled && part.name === "read") ? "sr-only" : "tool-label"}>{t("output")}</div>
              <TruncatedPre text={output} query={searchQuery} />
            </div>
          )}
          {part.error && part.error.message && (
            <div class="tool-section">
              <div class="tool-label">{t("error")}</div>
              <pre class="tool-pre error-text">
                <Highlight text={part.error.message} query={searchQuery} />
              </pre>
            </div>
          )}
          {inputFile && (
            <button
              type="button"
              class="link-button tool-open-file"
              title={`${t("openFile")}: ${inputFile}`}
              onClick={() => post({ type: "openFile", path: inputFile })}
            >
              {t("openFile")}: {inputFile}
            </button>
          )}
        </div>
      )}
      {images.map((src, i) => (
        <ToolImage key={i} src={src} file={toolImageFile(part.output)} tool={part.name} />
      ))}
      {listedFiles.length > 0 && <FileList files={listedFiles} applied={part.status === "completed"} preview={expanded} />}
      {/* Requests are rendered once in the attention overlay above the composer. The tool keeps
          its "attention" marker so it is easy to spot which call is waiting, but the actionable
          card must not be duplicated here (or hidden inside a folded step). */}
    </section>
  );
}

/** What a finished turn made to be looked at, right before its answer. */
export function TurnPictures({ parts, filteredOut = false }: { parts: ToolPart[]; filteredOut?: boolean }) {
  return (
    <div class={`turn-pictures${filteredOut ? " filtered-out" : ""}`}>
      {parts.flatMap((part) =>
        part.output.map((content, i) => {
          const src = toolImage(content);
          return src && <ToolImage key={`${part.key}:${i}`} src={src} file={toolImageFile(part.output)} tool={part.name} />;
        }),
      )}
    </div>
  );
}

/** A picture a tool returned (a screenshot, an image it read): in sight without opening the call. */
function ToolImage({ src, file, tool }: { src: string; file?: string; tool: string }) {
  const t = useT();
  const [broken, setBroken] = useState(false);
  if (broken) return null;
  return (
    <button type="button" class="tool-image" title={t("toolImageOpen")} onClick={() => post({ type: "openImage", src, file })}>
      <img src={src} alt={t("toolImage", tool)} draggable={false} onError={() => setBroken(true)} />
    </button>
  );
}

function TruncatedPre({ text, query = "" }: { text: string; query?: string }) {
  const [full, setFull] = useState(false);
  const limit = env.toolOutputLimit;
  const t = useT();
  if (text.length <= limit || full)
    return (
      <pre class="tool-pre">
        <Highlight text={text} query={query} />
      </pre>
    );
  return (
    <div>
      <pre class="tool-pre">
        <Highlight text={text.slice(0, limit)} query={query} />…
      </pre>
      <button type="button" class="link-button" onClick={() => setFull(true)}>
        {t("outputShowAll", text.length.toLocaleString(document.documentElement.lang || undefined))}
      </button>
    </div>
  );
}

import { Highlight, splitFilePath } from "./text";

import { InlineDiff } from "./diff";
import { FileList } from "./files";
