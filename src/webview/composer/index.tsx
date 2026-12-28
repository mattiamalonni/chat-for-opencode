import type { VNode } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { AgentInfo, CommandSuggestion, ModelInfo, ModelRef, SkillSuggestion } from "../../shared/api";
import { composerAction, isImeKey } from "../../shared/keys";
import type { Attachment, ContextItem, PromptDefinition } from "../../shared/protocol";
import { isolateKeys } from "../env";
import { caretEdgeLines } from "./caretLine";
import { formatTokens } from "../../shared/format";

import { collectPastedFiles, hasFiles, readFileAsBase64, type DragData } from "../dropFiles";

import { useT } from "../i18n";
import { getDraft, post, setDraft } from "../vscode";

export interface ComposerProps {
  /** Id of the session the composer belongs to; drafts are stored per session. */
  sessionId?: string;
  /** Another chat was picked and has not loaded yet. */
  switching?: boolean;
  /** False until the host says which chat is open, which at startup takes a few seconds. */
  sessionKnown?: boolean;
  /** The text came from a library prompt: its `$variables` are filled on send, so mark them. */
  variablesActive?: boolean;
  /** The user deleted all the text. */
  onEmptied?: () => void;
  /** Bumped when the host restores drafts from workspaceState, so the input reloads them. */
  draftToken?: number;
  /** Prompt returned by a rollback; unlike `draftToken` this replaces even non-empty input. */
  restoredDraft?: { text: string; token: number };
  /** Text to add to whatever is already written: a library prompt, a starter, a queued message. */
  insertion?: { text: string; before?: boolean; token: number };
  busy: boolean;
  /** A background shell is still running after the turn ended; the chat resumes on completion. */
  waitingShell?: boolean;
  /** Nothing can be sent right now; a message can still be written while OpenCode starts. */
  disabled: boolean;
  /** OpenCode cannot run until the error above is fixed. */
  locked?: boolean;
  models: ModelInfo[];
  agents: AgentInfo[];
  /** Subagents offered after `#`. */
  mentionAgents: AgentInfo[];
  skills: SkillSuggestion[];
  commands: CommandSuggestion[];
  selectedModel?: ModelRef;
  selectedAgent?: string;
  /** Per-chat auto-approval of permission requests. */
  autoApprove: boolean;
  onToggleAutoApprove: (enabled: boolean) => void;
  context: ContextItem[];
  prompts: PromptDefinition[];
  selectedContext: Set<string>;
  onToggleContext: (id: string) => void;
  attachments: Attachment[];
  onRemoveAttachment: (uri: string) => void;
  onAddAttachment: (a: Attachment) => void;
  /** Files found for `query`, which is undefined until the first search answers. */
  fileResults: { query?: string; items: Attachment[] };
  onSend: (text: string, delivery?: "steer" | "queue") => void;
  /** Previously sent prompts, oldest first, recalled with Up/Down. */
  promptHistory: string[];
  focusToken: number;
  /** Bumped by Cmd/Ctrl+M to open the model picker. */
  modelPickerToken: number;
  /** A model was picked: move focus back to the composer. */
  onModelSelected: () => void;
  /** Estimated tokens currently in the session context. */
  contextTokens?: number;
  /** True when the estimate includes locally-added inline attachments. */
  contextEstimated?: boolean;
  /** Accumulated cost of the current session, when reported by the server. */
  cost?: number;
  /** Data for the usage panel opened from the context meter. */
  usage?: UsageData;
  /** A session is loaded and idle, so session-level actions (fork, compact) can be requested. */
  canActOnSession: boolean;
}

import { Chips } from "./chips";
import { promptVariableRanges } from "../../shared/promptVariables";
import { AGENT_MENTION_RE, agentTokenRanges } from "../../shared/agentMentions";
import {
  caretInMention,
  commandTokenRanges,
  FILE_MENTION_RE,
  mentionRank,
  SKILL_COMMAND_RE,
  type Mention,
  type MentionItem,
} from "./mention";
import { MentionPopup } from "./mentionPopup";
import { StatusBar } from "./statusBar";
import { Toolbar } from "./toolbar";
import type { UsageData } from "../usagePanel";

export function Composer(props: ComposerProps) {
  const t = useT();
  const [text, setText] = useState(() => getDraft(props.sessionId));
  const [mention, setMention] = useState<Mention | undefined>();
  const [active, setActive] = useState(0);
  // null = not browsing history; otherwise index into `props.promptHistory`.
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);
  const historyDraft = useRef("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(blurTimer.current), []);
  const cancelBlurClose = () => {
    clearTimeout(blurTimer.current);
    blurTimer.current = undefined;
  };
  const draftRef = useRef(text);
  // The session whose draft `draftRef.current` belongs to; kept in sync in the switch effect.
  const sessionIdRef = useRef(props.sessionId);
  const sessionWasKnown = useRef(!!props.sessionKnown);
  /** The text was written in this view, not restored from an earlier one. */
  const writtenHere = useRef(false);
  // Mirror the fast local state to the host's durable workspaceState.
  const persistDraft = (value: string, sessionId?: string) => {
    setDraft(value, sessionId);
    post({ type: "saveDraft", sessionId, text: value });
  };

  // Layout effect: a requested focus must land before the next paint, otherwise reopening the
  // session list right after closing it can be overruled by this still-pending passive effect.
  useLayoutEffect(() => {
    ref.current?.focus();
  }, [props.focusToken]);

  // The text follows the open chat, a rollback or a starter in layout effects, before the next
  // paint: a key pressed right after it must act on the text the user sees, not on the old one.
  useLayoutEffect(() => {
    draftRef.current = text;
  }, [text]);
  useEffect(() => {
    // Capture the session here so a late debounce never writes into a newly selected session.
    const sessionId = sessionIdRef.current;
    const handle = setTimeout(() => persistDraft(text, sessionId), 300);
    return () => clearTimeout(handle);
  }, [text]);

  // The debounce alone can lose the last keystrokes when the webview is hidden or replaced.
  useEffect(() => {
    const flush = () => persistDraft(draftRef.current, sessionIdRef.current);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, []);

  // Stash the outgoing draft and load the incoming one. Skip the initial mount: the text is
  // already initialised from getDraft above, and a rerun here would overwrite what the user typed.
  useLayoutEffect(() => {
    const previous = sessionIdRef.current;
    if (previous === props.sessionId) return;
    const written = draftRef.current;
    const early = !sessionWasKnown.current && writtenHere.current && written.trim() !== "";
    persistDraft(early ? "" : written, previous);
    const stored = getDraft(props.sessionId);
    // Written while OpenCode was starting: it was meant for the chat that has just opened.
    const next = early ? [stored.trim(), written].filter(Boolean).join("\n\n") : stored;
    sessionIdRef.current = props.sessionId;
    draftRef.current = next;
    setText(next);
    setMention(undefined);
    setHistoryIndex(null);
  }, [props.sessionId]);
  useEffect(() => {
    sessionWasKnown.current = !!props.sessionKnown;
  }, [props.sessionKnown]);

  // The host restored drafts from workspaceState. Never overwrite text the user already typed.
  const hydratedToken = useRef(props.draftToken);
  useLayoutEffect(() => {
    if (hydratedToken.current === props.draftToken) return;
    hydratedToken.current = props.draftToken;
    if (draftRef.current) return;
    const next = getDraft(props.sessionId);
    draftRef.current = next;
    setText(next);
  }, [props.draftToken]);

  // A retry that went through takes back the text it had restored. The token is mandatory here: the
  // workspace-state hydration above never replaces what is already written.
  const restoredToken = useRef(props.restoredDraft?.token);
  useLayoutEffect(() => {
    const next = props.restoredDraft;
    if (!next || restoredToken.current === next.token) return;
    restoredToken.current = next.token;
    draftRef.current = next.text;
    setText(next.text);
    setMention(undefined);
    setHistoryIndex(null);
  }, [props.restoredDraft]);

  const insertedToken = useRef(props.insertion?.token);
  useLayoutEffect(() => {
    const next = props.insertion;
    if (!next || insertedToken.current === next.token) return;
    insertedToken.current = next.token;
    const written = draftRef.current.trim();
    const value =
      !written || written === next.text.trim() ? next.text : (next.before ? [next.text, written] : [written, next.text]).join("\n\n");
    draftRef.current = value;
    writtenHere.current = true;
    setText(value);
    setMention(undefined);
    setHistoryIndex(null);
  }, [props.insertion]);

  const placeholder = props.locked ? t("inputLocked") : t("inputPlaceholder");
  const fitHeight = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  };
  useEffect(fitHeight, [text, placeholder]);
  // A side bar made narrower wraps the same text on more lines.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fitHeight();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!mention) return;
    if (mention.kind !== "file") return;
    const handle = setTimeout(() => post({ type: "searchFiles", query: mention.query }), 100);
    return () => clearTimeout(handle);
  }, [mention?.kind, mention?.query]);

  const searchingFiles = mention?.kind === "file" && props.fileResults.query !== mention.query;
  // Until the new search answers, keep the files already found that still match: emptying the list on
  // every key would make it flicker.
  const fileResults =
    mention?.kind !== "file"
      ? []
      : searchingFiles
        ? props.fileResults.items.filter((f) => `${f.detail ?? ""} ${f.name}`.toLowerCase().includes(mention.query.toLowerCase()))
        : props.fileResults.items;
  const mentionQuery = mention?.kind === "skill" ? mention.query.trim().toLowerCase() : "";
  const skillResults: SkillSuggestion[] = useMemo(
    () =>
      mention?.kind === "skill"
        ? props.skills
            .filter((skill) => `${skill.id} ${skill.name} ${skill.description ?? ""}`.toLowerCase().includes(mentionQuery))
            .slice(0, 30)
        : [],
    [mention?.kind, mentionQuery, props.skills],
  );
  const commandResults: CommandSuggestion[] = useMemo(
    () =>
      mention?.kind === "skill"
        ? props.commands
            .filter((command) => `${command.name} ${command.description ?? ""}`.toLowerCase().includes(mentionQuery))
            .slice(0, 30)
        : [],
    [mention?.kind, mentionQuery, props.commands],
  );
  const promptResults: PromptDefinition[] = useMemo(
    () =>
      mention?.kind === "skill"
        ? props.prompts
            .filter((p) => `${p.id} ${p.title} ${p.description}`.toLowerCase().includes(mention.query.trim().toLowerCase()))
            .slice(0, 12)
        : [],
    [mention?.kind, mention?.query, props.prompts],
  );
  const agentOptions = props.mentionAgents;
  const matchAgents = (query: string) =>
    agentOptions.filter((a) => `${a.id} ${a.name} ${a.description ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  const agentResults: AgentInfo[] = useMemo(
    () => (mention?.kind === "agent" ? matchAgents(mention.query).slice(0, 30) : []),
    [mention?.kind, mention?.query, agentOptions],
  );
  // `/new` must offer the command first, not a prompt whose description happens to say "new".
  const ranked: MentionItem[] = [
    ...agentResults.map((item): MentionItem => ({ kind: "agent", item })),
    ...promptResults.map((item): MentionItem => ({ kind: "prompt", item })),
    ...commandResults.map((item): MentionItem => ({ kind: "command", item })),
    ...skillResults.map((item): MentionItem => ({ kind: "skill", item })),
  ];
  const rank = (r: MentionItem) =>
    mentionRank(
      mention?.query ?? "",
      r.kind === "prompt"
        ? [r.item.id, r.item.title]
        : r.kind === "command"
          ? [r.item.name]
          : r.kind === "file"
            ? []
            : [r.item.id, r.item.name],
    );
  const results: MentionItem[] = [
    ...ranked.sort((a, b) => rank(a) - rank(b)),
    ...fileResults.map((item): MentionItem => ({ kind: "file", item })),
  ];
  useEffect(() => setActive(0), [results.length, mention?.query]);
  // `active` is reset in an effect, so it can briefly point past a freshly shortened `results`.
  const activeIndex = results.length > 0 ? Math.min(active, results.length - 1) : 0;

  // Only known tokens get the link-like highlight; a typo such as `/nope` stays plain text.
  const commandNames = useMemo(
    () => new Set([...props.commands.map((c) => c.name), ...props.skills.map((s) => s.id)]),
    [props.commands, props.skills],
  );
  const agentNames = useMemo(() => new Set(agentOptions.map((a) => a.id)), [agentOptions]);
  const tokenRanges = useMemo(() => {
    const commands = [...commandTokenRanges(text, commandNames), ...agentTokenRanges(text, agentNames)]
      .sort((a, b) => a.start - b.start)
      .map((r) => ({ ...r, kind: "command" as const }));
    if (!props.variablesActive) return commands;
    const variables = promptVariableRanges(text).map((r) => ({ ...r, kind: "variable" as const }));
    return [...commands, ...variables].sort((a, b) => a.start - b.start);
  }, [text, commandNames, agentNames, props.variablesActive]);

  // Keep the highlighted row inside the scrollable popup when walking a long list with the keys.
  useLayoutEffect(() => {
    const list = document.getElementById("mention-list");
    if (!list || results.length === 0) return;
    const item = list.children[activeIndex] as HTMLElement | undefined;
    if (!item) return;
    const top = item.offsetTop;
    const bottom = top + item.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [activeIndex, results.length, mention?.kind]);

  const updateMention = (value: string, caret: number) => {
    const beforeCaret = value.slice(0, caret);
    // `#` opens suggestions only while some agent matches, so `#123` or `#include` never shows an
    // empty popup (which would also hold on to Esc and the Up/Down prompt history).
    const agentMatch = AGENT_MENTION_RE.exec(beforeCaret);
    if (agentMatch) {
      const found = matchAgents(agentMatch[2]).length > 0;
      setMention(found ? { query: agentMatch[2], start: caret - agentMatch[2].length - 1, kind: "agent" } : undefined);
      return;
    }
    const skillMatch = SKILL_COMMAND_RE.exec(beforeCaret);
    const fileMatch = FILE_MENTION_RE.exec(beforeCaret);
    const match = skillMatch ?? fileMatch;
    setMention(
      match
        ? {
            query: match[2],
            start: caret - match[2].length - 1,
            kind: skillMatch ? "skill" : "file",
          }
        : undefined,
    );
  };

  const pick = (item: MentionItem) => {
    if (!mention) return;
    const el = ref.current;
    const caret = el?.selectionStart ?? text.length;
    // Skills and slash commands stay in the text as `/skill` / `/command` (a skill is rewritten to
    // `@skill` when the prompt is sent). Files are attached as chips and sent separately as `files`,
    // so drop the `@query` instead of leaving it in the input.
    // Agents stay as `#agent` (rewritten to OpenCode's `@agent` when the prompt is sent).
    const label =
      item.kind === "command"
        ? `/${item.item.name} `
        : item.kind === "skill"
          ? `/${item.item.id} `
          : item.kind === "agent"
            ? `#${item.item.id} `
            : "";
    const next = text.slice(0, mention.start) + label + text.slice(caret);
    setText(next);
    setMention(undefined);
    if (item.kind === "file") props.onAddAttachment(item.item);
    if (item.kind === "prompt") post({ type: "usePrompt", id: item.item.id });
    requestAnimationFrame(() => {
      const pos = mention.start + label.length;
      el?.focus();
      el?.setSelectionRange(pos, pos);
    });
  };

  /** Replace the input with a remembered prompt and leave the caret at the end. */
  const recall = (index: number | null, value: string) => {
    setHistoryIndex(index);
    setText(value);
    requestAnimationFrame(() => {
      const end = value.length;
      ref.current?.setSelectionRange(end, end);
    });
  };

  const send = (explicit?: "steer") => {
    const value = text.trim();
    // While another chat is loading the message would still go to the previous one.
    if (!value || props.disabled || props.switching) return;
    // While the agent is working, plain Enter queues the message; Ctrl/Cmd+Enter steers it.
    const delivery = explicit ?? (props.busy ? "queue" : undefined);
    props.onSend(value, delivery);
    setText("");
    // Clear immediately so a pending pagehide cannot restore the just-sent draft.
    persistDraft("", sessionIdRef.current);
    draftRef.current = "";
    setMention(undefined);
    setHistoryIndex(null);
    historyDraft.current = "";
  };

  const onKeyDown = (e: KeyboardEvent) => {
    isolateKeys(e);
    // Moved with the mouse, an undo or Cmd+arrow (no keyup on macOS), the caret can be elsewhere: the
    // suggestion would replace the text between the two.
    const el = e.currentTarget as HTMLTextAreaElement;
    const suggesting = !!mention && caretInMention(mention, el.value, el.selectionStart);
    if (mention && !suggesting && !composing.current && !e.isComposing) setMention(undefined);
    if (suggesting && results.length > 0 && !composing.current && !e.isComposing) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActive((a) => (a + 1) % results.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActive((a) => (a - 1 + results.length) % results.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        const chosen = results[activeIndex];
        if (chosen) pick(chosen);
        return;
      }
    }
    // Escape first cancels the word an input method is composing: it must not stop the reply too.
    if (e.key === "Escape" && (composing.current || isImeKey(e))) return;
    if (suggesting && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setMention(undefined);
      return;
    }
    if (e.key === "Escape" && props.busy) {
      e.preventDefault();
      e.stopPropagation();
      post({ type: "abort" });
      return;
    }
    // Shell-style prompt history: Up recalls the last prompt and older ones, Down walks forward
    // and finally restores whatever the user was typing. Mention suggestions keep their own keys.
    // Only bare Up/Down recall prompts: Cmd/Ctrl/Alt+Up are standard caret-movement shortcuts.
    // In a multi-line prompt Up/Down first move the caret between lines: history only kicks in
    // from the first line (Up) or the last line (Down), with no text selected. Lines are visual
    // lines, so a long paragraph that soft-wraps behaves like one with hard line breaks.
    const historyKey =
      (e.key === "ArrowUp" || e.key === "ArrowDown") &&
      !suggesting &&
      !e.shiftKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !composing.current &&
      !e.isComposing;
    if (historyKey) {
      const edge = caretEdgeLines(e.currentTarget as HTMLTextAreaElement);
      if (e.key === "ArrowUp" && edge.first && props.promptHistory.length > 0) {
        e.preventDefault();
        if (historyIndex === null) {
          historyDraft.current = text;
          const last = props.promptHistory.length - 1;
          recall(last, props.promptHistory[last]);
        } else if (historyIndex > 0) {
          recall(historyIndex - 1, props.promptHistory[historyIndex - 1]);
        }
        return;
      }
      if (e.key === "ArrowDown" && edge.last && historyIndex !== null) {
        e.preventDefault();
        const next = historyIndex + 1;
        if (next < props.promptHistory.length) recall(next, props.promptHistory[next]);
        else recall(null, historyDraft.current);
        return;
      }
    }
    const action = composerAction(e, composing.current);
    if (action === "send" || action === "steer") {
      e.preventDefault();
      send(action === "steer" ? "steer" : undefined);
    }
  };

  const modelItems = useMemo(
    () =>
      [...props.models]
        .sort((a, b) => a.providerID.localeCompare(b.providerID))
        .map((m) => ({
          value: `${m.providerID}/${m.id}`,
          label: m.name,
          group: m.providerID,
          description: m.id,
          meta: m.limit?.context ? formatTokens(m.limit.context) : undefined,
          metaLabel: m.limit?.context ? t("contextWindow", formatTokens(m.limit.context)) : undefined,
        })),
    // `t` is a new function each render; depend on the translated template instead.
    [props.models, t("contextWindow", "")],
  );
  const modelKey = props.selectedModel ? `${props.selectedModel.providerID}/${props.selectedModel.id}` : "";
  const currentModel = props.models.find((m) => `${m.providerID}/${m.id}` === modelKey);
  // build/plan are already offered by the mode picker; show the agent dropdown only for extras.
  const hasExtraAgents = props.agents.some((a) => a.id !== "build" && a.id !== "plan");
  const listId = "mention-list";

  // The overlay mirrors the textarea's wrapping but paints only the command tokens, so the caret,
  // text selection and IME composition of the real input are never touched.
  const highlightNodes = (): VNode[] => {
    const nodes: VNode[] = [];
    let cursor = 0;
    tokenRanges.forEach((r, i) => {
      nodes.push(<span key={`before-${i}`}>{text.slice(cursor, r.start)}</span>);
      nodes.push(
        <span class={r.kind === "variable" ? "variable-token" : "command-token"} key={`token-${i}`}>
          {text.slice(r.start, r.end)}
        </span>,
      );
      cursor = r.end;
    });
    nodes.push(<span key="rest">{text.slice(cursor)}</span>);
    // A trailing newline keeps the last visual line wrapped exactly like the textarea does.
    nodes.push(<span key="eol">{"\n"}</span>);
    return nodes;
  };

  return (
    <div class="composer">
      <div class="composer-box">
        <Chips
          context={props.context}
          attachments={props.attachments}
          selectedContext={props.selectedContext}
          onToggleContext={props.onToggleContext}
          onRemoveAttachment={props.onRemoveAttachment}
        />
        <div class="input-wrap">
          <div class="input-highlight" ref={highlightRef} aria-hidden="true">
            {highlightNodes()}
          </div>
          {mention && <MentionPopup results={results} searching={searchingFiles} active={active} onPick={pick} listId={listId} />}
          <textarea
            ref={ref}
            class="input"
            rows={2}
            value={text}
            placeholder={placeholder}
            aria-label={t("inputLabel")}
            aria-autocomplete="list"
            aria-expanded={!!mention}
            aria-controls={mention ? listId : undefined}
            aria-activedescendant={mention && results.length > 0 ? `mention-${activeIndex}` : undefined}
            disabled={props.locked}
            onFocus={cancelBlurClose}
            onScroll={() => {
              const hl = highlightRef.current;
              if (hl && ref.current) hl.scrollTop = ref.current.scrollTop;
            }}
            onInput={(e) => {
              cancelBlurClose();
              const el = e.currentTarget as HTMLTextAreaElement;
              setText(el.value);
              writtenHere.current = true;
              if (!el.value) props.onEmptied?.();
              // Editing a recalled prompt starts a fresh draft; a new Up begins from the latest one.
              if (historyIndex !== null) setHistoryIndex(null);
              if (!composing.current) updateMention(el.value, el.selectionStart);
            }}
            onKeyDown={onKeyDown}
            onKeyUp={(e) => {
              isolateKeys(e);
              const el = e.currentTarget as HTMLTextAreaElement;
              if ((e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") && !composing.current) {
                updateMention(el.value, el.selectionStart);
              }
            }}
            onClick={(e) => {
              const el = e.currentTarget as HTMLTextAreaElement;
              if (mention && !caretInMention(mention, el.value, el.selectionStart)) setMention(undefined);
            }}
            onPaste={(e) => {
              const clipboard = e.clipboardData as DragData | null;
              if (!clipboard || !hasFiles(clipboard)) return; // Plain text keeps the browser's default paste.
              e.preventDefault();
              void collectPastedFiles(clipboard, readFileAsBase64).then((files) => {
                if (files.length > 0) post({ type: "dropFiles", files });
              });
            }}
            onCompositionStart={() => (composing.current = true)}
            onCompositionEnd={(e) => {
              // WebKit fires compositionend before the Enter keydown that confirms the IME candidate.
              setTimeout(() => (composing.current = false), 0);
              const el = e.currentTarget as HTMLTextAreaElement;
              updateMention(el.value, el.selectionStart);
            }}
            onBlur={() => {
              cancelBlurClose();
              blurTimer.current = setTimeout(() => {
                blurTimer.current = undefined;
                // A mention opened after a quick focus round-trip must not be closed by this timer.
                if (document.activeElement !== ref.current) setMention(undefined);
              }, 150);
            }}
          />
        </div>
        <Toolbar
          selectedAgent={props.selectedAgent}
          selectedModel={props.selectedModel}
          agents={props.agents}
          models={props.models}
          busy={props.busy}
          disabled={props.disabled}
          hasExtraAgents={hasExtraAgents}
          modelItems={modelItems}
          modelKey={modelKey}
          currentModel={currentModel}
          text={text}
          modelPickerToken={props.modelPickerToken}
          onModelSelected={props.onModelSelected}
          onSend={send}
        />
      </div>
      <StatusBar
        busy={props.busy}
        waitingShell={props.waitingShell}
        disabled={props.disabled}
        text={text}
        autoApprove={props.autoApprove}
        onToggleAutoApprove={props.onToggleAutoApprove}
        canActOnSession={props.canActOnSession}
        contextTokens={props.contextTokens}
        contextEstimated={props.contextEstimated}
        cost={props.cost}
        usage={props.usage}
        currentModel={currentModel}
      />
    </div>
  );
}
