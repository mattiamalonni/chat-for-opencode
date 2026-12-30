import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import type { AgentInfo, CommandSuggestion, FileDiff, InboxItem, ModelInfo, ModelRef, ServerEvent, SkillSuggestion } from "../shared/api";
import {
  chatReducer,
  initialChatState,
  mergeChangedFiles,
  selectPendingShells,
  selectTodos,
  sessionTimeline,
  type UiUserMessage,
} from "../shared/chatReducer";
import { type Compatibility } from "../shared/compatibility";
import { estimateDataUrlTokens, formatTokens } from "../shared/format";
import { isFindKey, isImeKey, isNewSessionKey, isOpenModelsKey, isOpenSessionsKey, isSyncKey, isTimelineKey } from "../shared/keys";
import { contractSignature, emptyContract, type ContractReport } from "../shared/contract";
import type {
  Attachment,
  ConnectionStatus,
  ContextItem,
  ExternalAttentionItem,
  FolderInfo,
  HostMessage,
  PendingJob,
  PromptDefinition,
  SessionLayout,
  SessionSummary,
  UiError,
  ArchivedSession,
  AsideAnswer,
} from "../shared/protocol";
import { initialSubagentState, pushSubagentSession, subagentReducer, truncateSubagentStack, type SubagentEvent } from "../shared/subagents";
import { STRINGS, type Strings } from "../shared/strings";
import { hasPromptVariables } from "../shared/promptVariables";
import { AttentionOverlay } from "./attentionOverlay";
import { Composer } from "./composer";
import { collectDroppedFiles, hasFiles, readFileAsBase64, type DragData } from "./dropFiles";
import { env } from "./env";
import { StringsContext, useT } from "./i18n";

import { setApplyLabel, setCopyLabel } from "./markdown";

import { clearReplyFailures, markReplyFailed } from "./replyFeedback";
import { OpenModelsContext, SubagentNavContext, SubagentsContext, type SubagentEntry } from "./subagents";
import { messageSearchText } from "./messages";
import {
  getAsides,
  getSessionSide,
  hydrateDrafts,
  onHostMessage,
  post,
  setAsides as persistAsides,
  getDraft,
  setDraft,
  setSessionSide,
  getAttachments,
  setSavedAttachments,
  getTemplates,
  setSavedTemplates,
} from "./vscode";
import { placeTooltips } from "./tooltips";

/** Shared: `toLocaleString` builds a new formatter on every call, which is slow over a long timeline. */
const turnDate = new Intl.DateTimeFormat([], { dateStyle: "short", timeStyle: "short" });

/** Bounded queue: a hidden webview gets no requestAnimationFrame, so SSE events cannot drain. */
const MAX_QUEUED_EVENTS = 500;
import { StatusBanner, CompatibilityBanner, ContractBanner, NoticeBanner, ConfigChangedBanner } from "./banners";
import { Conversation } from "./conversation";
import { WebviewErrorBoundary } from "./errorBoundary";
import { downloadFile } from "./downloadFile";
import { conversationMarkdown } from "./exportConversation";
import { Header } from "./header";
import { InboxPanel, ChangesPanel, TodoPanel } from "./panels";
import { Picker } from "./picker";
import { SessionList, type SessionListVariant } from "./sessionList";
import { SessionSide, useWideView } from "./sessionSide";
import { SubagentModal } from "./subagentModal";
import { SupportPrompt } from "./supportPrompt";
import type { UsageData } from "./usagePanel";
import { ToolsPanel, type ToolsData } from "./toolsPanel";
interface Catalog {
  models: ModelInfo[];
  agents: AgentInfo[];
  mentionAgents: AgentInfo[];
  skills: SkillSuggestion[];
  commands: CommandSuggestion[];
  selectedModel?: ModelRef;
  selectedAgent?: string;
}

const undoneKey = (sessionId: string | null | undefined, file: string) => `${sessionId ?? ""}\n${file}`;

export function App() {
  const t = useT();
  const [strings, setStrings] = useState<Strings>({ ...STRINGS });
  const [chat, dispatch] = useReducer(chatReducer, initialChatState);
  const [subagents, subagentDispatch] = useReducer(subagentReducer, initialSubagentState);
  /** Requests from other clients on the same server; the open session's own cards live in `chat`. */
  const [externalRequests, setExternalRequests] = useState<ExternalAttentionItem[]>([]);
  /** Live background jobs; they are not history messages and never unlock the composer. */
  const [pendingJobs, setPendingJobs] = useState<PendingJob[]>([]);
  // Chats whose composer holds a library prompt: the host fills its `$variables` on send. Kept with the
  // draft, or a look at another chat or side bar view would send them to the model as written.
  const [templates, setTemplates] = useState(getTemplates);
  useLayoutEffect(() => setSavedTemplates(templates), [templates]);
  const markTemplate = (sid: string | null | undefined, pending: boolean) =>
    setTemplates((prev) => {
      const key = sid ?? "";
      if (prev.has(key) === pending) return prev;
      const next = new Set(prev);
      if (pending) next.add(key);
      else next.delete(key);
      return next;
    });
  const templatePending = templates.has(chat.sessionId ?? "");
  const [status, setStatus] = useState<{ status: ConnectionStatus; error?: UiError }>({ status: "idle" });
  const [compatibility, setCompatibility] = useState<{ status: Compatibility; version?: string; dismissed: boolean }>({
    status: "unknown",
    dismissed: false,
  });
  const [contract, setContract] = useState<{ report: ContractReport; dismissed: boolean }>({ report: emptyContract, dismissed: false });
  const [issuesUrl, setIssuesUrl] = useState<string | undefined>();
  const [catalog, setCatalog] = useState<Catalog>({ models: [], agents: [], mentionAgents: [], skills: [], commands: [] });
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionsHasMore, setSessionsHasMore] = useState(false);
  const [archivedSessions, setArchivedSessions] = useState<ArchivedSession[] | undefined>();
  const [usageLimits, setUsageLimits] = useState<UsageData["limits"]>({ state: "idle", data: null });
  const [usageStats, setUsageStats] = useState<UsageData["stats"]>();
  const listedCost = useMemo(() => ({ cost: sessions.reduce((sum, s) => sum + (s.cost ?? 0), 0), count: sessions.length }), [sessions]);
  const [folders, setFolders] = useState<{ list: FolderInfo[]; active?: string }>({ list: [] });
  const [editorContext, setContext] = useState<ContextItem[]>([]);
  const [prompts, setPrompts] = useState<PromptDefinition[]>([]);
  // Explicit user choices per context chip: the active file is opt-in, selections are opt-out.
  const [contextChoice, setContextChoice] = useState<Map<string, boolean>>(new Map());
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  // What was added to the message on purpose has its own chip: the editor's one would be a copy of it.
  const context = useMemo(() => editorContext.filter((c) => !attachments.some((a) => a.uri === c.uri)), [editorContext, attachments]);
  const [fileResults, setFileResults] = useState<{ query?: string; items: Attachment[] }>({ items: [] });
  const [changes, setChanges] = useState<FileDiff[]>([]);
  const [dismissedChanges, setDismissedChanges] = useState<string | null>(null);
  /** Changes undone from the panel (session and file → patch), left out until the file changes again. */
  const [undoneFiles, setUndoneFiles] = useState<ReadonlyMap<string, string>>(new Map());
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [autoApprove, setAutoApprove] = useState(false);
  const [notice, setNotice] = useState<UiError | undefined>();
  const [focusToken, setFocusToken] = useState(0);
  const [modelPickerToken, setModelPickerToken] = useState(0);
  /** Bumped by Cmd/Ctrl+Alt+G to open the session timeline picker. */
  const [timelineToken, setTimelineToken] = useState(0);
  const [draftToken, setDraftToken] = useState(0);
  /** Prompt returned by a rollback; a new token forces the composer to adopt it even if it has text. */
  const [restoredDraft, setRestoredDraft] = useState<{ text: string; token: number } | undefined>();
  /** Text added to the composer next to what is already there; a new token adds it once. */
  const [insertion, setInsertion] = useState<{ text: string; before?: boolean; token: number } | undefined>();
  const insert = (text: string, before = false) => setInsertion((prev) => ({ text, before, token: (prev?.token ?? 0) + 1 }));
  const [scrollToken, setScrollToken] = useState(0);
  const [revealMessageId, setRevealMessageId] = useState<string | undefined>(undefined);
  const [sessionKnown, setSessionKnown] = useState(false);
  /** A chat was picked from the list and the host is still loading it. */
  const [switching, setSwitching] = useState(false);
  const [showSessions, setShowSessions] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const [showSupport, setShowSupport] = useState(false);
  const [toolsData, setToolsData] = useState<ToolsData>({});
  const [configChanged, setConfigChanged] = useState(false);
  const [asides, setAsides] = useState<AsideAnswer[]>(getAsides);
  useEffect(() => persistAsides(asides), [asides]);
  // The capture-phase shortcut listener is installed once; reach the latest toggle through a ref.
  const [sessionLayout, setSessionLayout] = useState<SessionLayout>("menu");
  const [sideHidden, setSideHidden] = useState(() => !!getSessionSide().hidden);
  /** Bumped to move focus to the column's filter; the column never takes it by itself. */
  const [sideFocusToken, setSideFocusToken] = useState(0);
  const wide = useWideView();
  // Without room for a column the same list opens as a drawer over the chat.
  const docked = sessionLayout === "side" && wide;
  const sessionsOpen = docked ? !sideHidden : showSessions;
  const sessionsOpenRef = useRef(sessionsOpen);
  sessionsOpenRef.current = sessionsOpen;
  const openModels = useCallback(() => setModelPickerToken((n) => n + 1), []);
  const focusComposer = () => setFocusToken((n) => n + 1);
  const hideSide = (hidden: boolean) => {
    setSideHidden(hidden);
    setSessionSide({ hidden });
  };
  const closeSessions = () => {
    if (docked) hideSide(true);
    else setShowSessions(false);
    focusComposer();
  };
  const toggleSessions = () => {
    if (sessionsOpenRef.current) closeSessions();
    else {
      post({ type: "refreshSessions" });
      if (docked) {
        hideSide(false);
        setSideFocusToken((n) => n + 1);
      } else setShowSessions(true);
    }
  };
  /** Cmd/Ctrl+L: a column stays on screen, so the shortcut moves focus in and out of it. */
  const sessionsShortcut = () => {
    if (!docked || !sessionsOpenRef.current) toggleSessions();
    else if (document.activeElement?.closest(".session-side")) focusComposer();
    else setSideFocusToken((n) => n + 1);
  };
  const sessionsShortcutRef = useRef(sessionsShortcut);
  sessionsShortcutRef.current = sessionsShortcut;
  const changeSessionLayout = (layout: SessionLayout) => {
    // Apply it at once and leave the list open in its new place; the host echoes the saved setting.
    setSessionLayout(layout);
    post({ type: "setSessionLayout", layout });
    if (layout === "side" && wide) {
      hideSide(false);
      setSideFocusToken((n) => n + 1);
    } else setShowSessions(true);
  };
  useLayoutEffect(() => {
    if (sideFocusToken > 0) document.querySelector<HTMLInputElement>(".session-side .session-filter")?.focus();
  }, [sideFocusToken]);
  // The menu or drawer must not come back by itself when the view is made narrow again.
  useEffect(() => {
    if (docked) setShowSessions(false);
  }, [docked]);
  // Read-only drill-down into a child session. Nested children push a crumb; ancestors are kept so
  // the report stays reachable without leaving the parent conversation.
  const [subagentStack, setSubagentStack] = useState<string[]>([]);
  // Human labels captured from the card that opened each child (the child state alone may not know
  // its agent name when only live events were received).
  const [subagentLabels, setSubagentLabels] = useState<Record<string, string>>({});
  const [syncing, setSyncing] = useState(false);
  /** Bumped when the host replaces the conversation: lets a crashed render boundary recover. */
  const [errorResetToken, setErrorResetToken] = useState(0);
  // The capture-phase key listener is installed once; keep the latest `syncNow` reachable so its
  // `syncing` guard still sees current state instead of the first render's value.
  const syncNowRef = useRef<() => void>(() => {});
  const [searchOpen, setSearchOpen] = useState(false);
  const searchOpenRef = useRef(searchOpen);
  searchOpenRef.current = searchOpen;
  const [searchQuery, setSearchQuery] = useState("");
  const searchQueryRef = useRef(searchQuery);
  searchQueryRef.current = searchQuery;
  // Bumped by Cmd/Ctrl+F so re-focusing the search works even when it is already open.
  const [searchFocusToken, setSearchFocusToken] = useState(0);
  const [activeMatch, setActiveMatch] = useState(0);
  const [matchCount, setMatchCount] = useState(0);
  // The capture-phase key listener is installed once; reach the latest navigation through a ref.
  const navigateMatchRef = useRef<(direction: number) => void>(() => {});
  const [announcement, setAnnouncement] = useState({ text: "", seq: 0 });
  // A live region only announces when its text changes: repeating the same string is silent.
  const announce = (text: string) => setAnnouncement((prev) => ({ text, seq: prev.seq + 1 }));
  // The host-message listener below is installed once; read current strings through a ref so a
  // later `init` with translations is not shadowed by the first render's defaults.
  const stringsRef = useRef(strings);
  stringsRef.current = strings;
  const [dropping, setDropping] = useState(false);
  const [dropzoneEnabled, setDropzoneEnabled] = useState(true);
  const dragDepth = useRef(0);
  const queue = useRef<ServerEvent[]>([]);
  const childQueue = useRef<SubagentEvent[]>([]);
  // A hidden webview gets no animation frames, so the SSE queues cannot drain. Cap them and ask the
  // host for a fresh snapshot instead of accumulating events forever.
  const resyncPending = useRef(false);
  const childResyncPending = useRef(new Set<string>());
  const frame = useRef<number | undefined>(undefined);
  const tooltipFrame = useRef<number | undefined>(undefined);
  // Bumped on resize so the tooltip-direction effect below runs again at the new width.
  const [, setTooltipEpoch] = useState(0);
  // Conversation-scoped state must be dropped when the loaded session changes (new session,
  // folder switch, switching/deleting a session) but not on a same-session resync.
  const lastSessionId = useRef<string | null | undefined>(undefined);
  // The message filter is kept per session: switching between chats preserves it.
  const searchQueries = useRef(new Map<string, string>());
  // So are the files attached to a message not sent yet, like its text. The new chat has the "" key.
  const attachmentDrafts = useRef(getAttachments());
  const isOpen = (sid: string | undefined) => (sid ?? null) === (lastSessionId.current ?? null);
  /** Adds files to the chat they belong to: the open one, or another where they wait to be seen. */
  const attachTo = (sid: string | undefined, files: Attachment[]) => {
    if (files.length === 0) return;
    const merge = (prev: Attachment[]) => [...prev, ...files.filter((f) => !prev.some((a) => a.uri === f.uri))];
    if (isOpen(sid)) return setAttachments(merge);
    attachmentDrafts.current.set(sid ?? "", merge(attachmentDrafts.current.get(sid ?? "") ?? []));
    setSavedAttachments(attachmentDrafts.current);
  };
  // With the redraw, not after it: the view can be discarded at any moment.
  useLayoutEffect(() => {
    // Before a chat is loaded there is nothing to save, only what was saved to restore.
    if (lastSessionId.current === undefined) return;
    attachmentDrafts.current.set(lastSessionId.current ?? "", attachments);
    setSavedAttachments(attachmentDrafts.current);
  }, [attachments]);
  /** Puts text above the draft of a chat that is not open, without losing what is written there. */
  const addToDraft = (sid: string | undefined, text: string) => {
    if (!text) return;
    const written = getDraft(sid);
    const next = written.trim() && written.trim() !== text.trim() ? `${text}\n\n${written}` : text;
    setDraft(next, sid);
    post({ type: "saveDraft", sessionId: sid, text: next });
  };

  useEffect(() => {
    const requestResync = () => {
      if (resyncPending.current) return;
      resyncPending.current = true;
      // The `session` message replaces the truncated history and clears both queues.
      post({ type: "sync" });
    };
    const requestChildResync = (sid: string) => {
      if (childResyncPending.current.has(sid)) return;
      childResyncPending.current.add(sid);
      post({ type: "refreshSubagent", sessionId: sid });
    };
    const flush = () => {
      frame.current = undefined;
      const events = queue.current;
      const childEvents = childQueue.current;
      queue.current = [];
      childQueue.current = [];
      if (events.length > 0) dispatch({ type: "events", events });
      if (childEvents.length > 0) subagentDispatch({ type: "events", events: childEvents });
    };
    const off = onHostMessage((msg: HostMessage) => {
      switch (msg.type) {
        case "init":
          setStrings({ ...STRINGS, ...msg.strings });
          setCopyLabel(msg.strings.copy);
          setApplyLabel(msg.strings.applyCode);
          env.platform = msg.platform;
          env.toolOutputLimit = msg.toolOutputLimit ?? 4000;
          env.collapseFinishedTurns = msg.collapseFinishedTurns ?? true;
          setFolders({ list: msg.folders, active: msg.activeFolder });
          setIssuesUrl(msg.issuesUrl);
          setDropzoneEnabled(msg.dropzone ?? true);
          setSessionLayout(msg.sessionLayout ?? "menu");
          break;
        case "connection":
          setStatus({ status: msg.status, error: msg.error });
          setCompatibility({ status: msg.compatibility ?? "unknown", version: msg.version, dismissed: !!msg.compatibilityDismissed });
          setContract({ report: msg.contract ?? emptyContract, dismissed: !!msg.contractDismissed });
          break;
        case "catalog":
          setCatalog({
            models: msg.models,
            agents: msg.agents,
            mentionAgents: msg.mentionAgents ?? [],
            skills: msg.skills,
            commands: msg.commands ?? [],
            selectedModel: msg.selectedModel,
            selectedAgent: msg.selectedAgent,
          });
          break;
        case "sessions":
          setSessions(msg.items);
          setSessionsHasMore(!!msg.hasMore);
          break;
        case "archivedSessions":
          setArchivedSessions(msg.items);
          break;
        case "toolsPanel":
          setToolsData({ mcp: msg.mcp, permissions: msg.permissions, plugins: msg.plugins, browser: msg.browser });
          break;
        case "openTools":
          setShowTools(true);
          break;
        case "configChanged":
          setConfigChanged(msg.changed);
          break;
        case "aside":
          // Updates replace the card with the same id; at most five recent ones are kept.
          setAsides((prev) => [...prev.filter((a) => a.id !== msg.aside.id), msg.aside].slice(-5));
          break;
        case "usageStats":
          setUsageStats({ days: msg.days, data: msg.data });
          break;
        case "usageLimits":
          setUsageLimits({ state: msg.error ? "error" : "ready", data: msg.data });
          break;
        case "session": {
          setSwitching(false);
          setErrorResetToken((n) => n + 1);
          queue.current = [];
          childQueue.current = [];
          resyncPending.current = false;
          childResyncPending.current.clear();
          const id = msg.session?.id ?? null;
          if (lastSessionId.current !== id) {
            const previous = lastSessionId.current;
            if (previous) searchQueries.current.set(previous, searchQueryRef.current);
            lastSessionId.current = id;
            setSessionKnown(true);
            setSearchQuery(id ? (searchQueries.current.get(id) ?? "") : "");
            setActiveMatch(0);
            subagentDispatch({ type: "clear" });
            setSubagentStack([]);
            setSubagentLabels({});
            setAttachments((prev) => {
              const waiting = attachmentDrafts.current.get(id ?? "") ?? [];
              // Attached while OpenCode was starting: they belong to the chat that has just opened.
              if (previous === undefined) return [...waiting, ...prev.filter((f) => !waiting.some((a) => a.uri === f.uri))];
              attachmentDrafts.current.set(previous ?? "", prev);
              return waiting;
            });
            setChanges([]);
            setInbox([]);
            setDismissedChanges(null);
            setNotice(undefined);
            clearReplyFailures();
            // Context chips belong to the editor, not the chat: keep the user's explicit
            // opt-in/opt-out across session switches (stale ids are pruned on the next `context`).
            // A resync of the same chat leaves the session menu as it is: the user may be using it.
            setShowSessions(false);
          }
          dispatch({
            type: "load",
            sessionId: msg.session?.id ?? null,
            title: msg.session?.title,
            agent: msg.session?.agent,
            model: msg.session?.model,
            busy: msg.session?.busy,
            messages: msg.session?.messages ?? [],
            permissions: msg.session?.permissions ?? [],
            forms: msg.session?.forms ?? [],
            usage: msg.session?.usage,
          });
          break;
        }
        case "sessionDelta":
          // A delta is a snapshot taken after the queued events: apply the live events first so the
          // history entries in the tail can replace their streaming cards rather than duplicate them.
          if (frame.current !== undefined) {
            cancelAnimationFrame(frame.current);
            frame.current = undefined;
          }
          if (queue.current.length > 0) dispatch({ type: "events", events: queue.current });
          if (childQueue.current.length > 0) subagentDispatch({ type: "events", events: childQueue.current });
          queue.current = [];
          childQueue.current = [];
          dispatch({ type: "append", delta: msg.delta });
          break;
        case "event":
          queue.current.push(msg.event);
          if (queue.current.length > MAX_QUEUED_EVENTS) {
            queue.current = queue.current.slice(-MAX_QUEUED_EVENTS);
            requestResync();
          }
          frame.current ??= requestAnimationFrame(flush);
          break;
        case "jobs":
          setPendingJobs(msg.jobs);
          break;
        case "subagent":
          // A snapshot is authoritative for its child; drop any live events queued before it.
          childResyncPending.current.delete(msg.snapshot.sessionId);
          childQueue.current = childQueue.current.filter((e) => e.sessionId !== msg.snapshot.sessionId);
          subagentDispatch({ type: "snapshot", snapshot: msg.snapshot });
          // A running child has no id in the tool's persisted metadata, so link it now: without
          // this the card offers neither the open action nor the on-demand history refresh.
          dispatch({ type: "linkSubagent", sessionId: msg.snapshot.sessionId, title: msg.snapshot.title });
          break;
        case "subagentEvent":
          childQueue.current.push({ sessionId: msg.sessionId, event: msg.event });
          if (childQueue.current.length > MAX_QUEUED_EVENTS) {
            childQueue.current = childQueue.current.slice(-MAX_QUEUED_EVENTS);
            requestChildResync(msg.sessionId);
          }
          frame.current ??= requestAnimationFrame(flush);
          break;
        case "externalAttention":
          setExternalRequests(msg.items);
          break;
        case "linkSubagent":
          // Explicit host link: reliable even when two children share a description or the tool
          // card is rendered after the tool event that announced the child session.
          dispatch({ type: "linkSubagent", toolId: msg.toolId, sessionId: msg.sessionId });
          break;
        case "context":
          setContext(msg.items);
          setContextChoice((prev) => {
            if (prev.size === 0) return prev;
            const ids = new Set(msg.items.map((c) => c.id));
            const next = new Map([...prev].filter(([id]) => ids.has(id)));
            return next.size === prev.size ? prev : next;
          });
          break;
        case "promptCatalog":
          setPrompts(msg.items);
          break;
        case "fileResults":
          setFileResults({ query: msg.query, items: msg.items });
          break;
        case "addAttachment":
          setAttachments((prev) => (prev.some((a) => a.uri === msg.item.uri) ? prev : [...prev, msg.item]));
          setFocusToken((n) => n + 1);
          break;
        case "changedFiles":
          setChanges(msg.files);
          break;
        case "fileUndone":
          setUndoneFiles((prev) => new Map(prev).set(undoneKey(msg.sessionId, msg.file), msg.patch));
          break;
        case "inbox":
          // A snapshot is authoritative over the events queued before it. Apply those first,
          // otherwise an `inbox.enqueued` still in the rAF queue would recreate a prompt that this
          // very snapshot just removed, and the next `execution.started` would deliver it twice.
          if (frame.current !== undefined) {
            cancelAnimationFrame(frame.current);
            frame.current = undefined;
          }
          if (queue.current.length > 0) dispatch({ type: "events", events: queue.current });
          queue.current = [];
          setInbox(msg.items);
          dispatch({ type: "inbox", items: msg.items });
          break;
        case "forked":
          announce(stringsRef.current.forkDone);
          break;
        case "autoApprove":
          setAutoApprove(msg.enabled);
          break;
        case "dropzone":
          setDropzoneEnabled(msg.enabled);
          break;
        case "sessionLayout":
          setSessionLayout(msg.layout);
          break;
        case "drafts":
          hydrateDrafts(msg.drafts, msg.globalDraft);
          setDraftToken((n) => n + 1);
          break;
        case "reverted":
          // The prompt comes back above anything written meanwhile, which is not lost.
          if (msg.sessionId === lastSessionId.current) insert(msg.text, true);
          else addToDraft(msg.sessionId, msg.text);
          attachTo(msg.sessionId, msg.attachments ?? []);
          announce(stringsRef.current.revertDone);
          break;
        case "draftRestored":
          if (msg.attachments) {
            const files = msg.attachments;
            if (!msg.force) attachTo(msg.sessionId, files);
            else if (isOpen(msg.sessionId)) setAttachments((prev) => prev.filter((a) => !files.some((f) => f.uri === a.uri)));
          }
          // Something else was written after the failure: the retry did not send it, so it stays.
          if (msg.force && msg.sent !== undefined && getDraft(msg.sessionId).trim() !== msg.sent.trim()) break;
          if (!msg.force && !isOpen(msg.sessionId)) {
            // Whatever is already waiting in that chat was written after the prompt that failed.
            addToDraft(msg.sessionId, msg.text);
            break;
          }
          setDraft(msg.text, msg.sessionId);
          // Normal restore only fills an empty composer; a successful retry force-clears the text
          // it put back, without clobbering anything the user typed in the meantime.
          if (msg.force) setRestoredDraft((prev) => ({ text: msg.text, token: (prev?.token ?? 0) + 1 }));
          else setDraftToken((n) => n + 1);
          break;
        case "supportPrompt":
          setShowSupport(true);
          break;
        case "focusInput":
          setFocusToken((n) => n + 1);
          break;
        case "revealMessage":
          setRevealMessageId(msg.messageId);
          break;
        case "prefillDraft":
          // Files alone, or text added below a library prompt, leave its variables to be filled.
          if (msg.template) markTemplate(msg.sessionId, true);
          if (!isOpen(msg.sessionId)) addToDraft(msg.sessionId, msg.text);
          else if (msg.text) insert(msg.text);
          attachTo(msg.sessionId, msg.attachments);
          setFocusToken((n) => n + 1);
          break;
        case "synced":
          setSyncing(false);
          setErrorResetToken((n) => n + 1);
          // A no-op sync (e.g. no client/session yet) posts no `session` message. Without clearing
          // here, the next queue overflow would short-circuit and the hidden chat stays stale.
          resyncPending.current = false;
          break;
        case "notice":
          if (msg.error.target) markReplyFailed(msg.error.target);
          setSwitching(false);
          setNotice(msg.error);
          break;
      }
    });
    post({ type: "ready" });
    return () => {
      off();
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    };
  }, []);

  // The menu and the drawer are overlays, so a click anywhere else dismisses it. The header trigger is
  // excluded: its own handler toggles the list, and closing it here first would swallow that click.
  useEffect(() => {
    if (!showSessions) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest(".session-list") || target?.closest(".session-toggle")) return;
      setShowSessions(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [showSessions]);

  // Tooltips are absolutely positioned pseudo-elements: even hidden, a long one anchored on the
  // wrong side extends past the viewport and creates a horizontal scrollbar with empty space on
  // the right. Grow each one towards whichever side has room for its (wrapped) width.
  useEffect(() => {
    // This effect runs after every render (including every streamed token). Keep at most one frame
    // pending instead of cancelling and rescheduling it each time: new cards get measured on the
    // next frame, while continuous streaming avoids churning the scheduler.
    if (tooltipFrame.current !== undefined) return;
    tooltipFrame.current = requestAnimationFrame(() => {
      tooltipFrame.current = undefined;
      // Direction is decided once: re-measuring every element on every frame while the chat streams
      // is pure forced-layout cost.
      placeTooltips(document.querySelectorAll<HTMLElement>(".tooltip-host:not([data-tip-dir])"));
    });
  });
  // Measure every tooltip again on the next frame instead of keeping the direction picked earlier.
  const remeasureTooltips = () => {
    for (const el of document.querySelectorAll<HTMLElement>(".tooltip-host[data-tip-dir]")) delete el.dataset.tipDir;
    setTooltipEpoch((n) => n + 1);
  };
  // A button may have moved since (the context percentage next to it appeared): the tooltip about to
  // show is placed again.
  useEffect(() => {
    const onReach = (e: Event) => {
      const host = (e.target as Element | null)?.closest?.<HTMLElement>(".tooltip-host");
      const from = (e as PointerEvent).relatedTarget as Node | null;
      if (host && !(from && host.contains(from))) placeTooltips([host]);
    };
    document.addEventListener("pointerover", onReach);
    document.addEventListener("focusin", onReach);
    return () => {
      document.removeEventListener("pointerover", onReach);
      document.removeEventListener("focusin", onReach);
    };
  }, []);
  // Showing or hiding the column moves the whole chat sideways, like a resize.
  useEffect(remeasureTooltips, [docked && sessionsOpen]);
  useEffect(() => {
    // A side bar dragged narrower (or wider) changes which side has room.
    const onResize = remeasureTooltips;
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (tooltipFrame.current !== undefined) cancelAnimationFrame(tooltipFrame.current);
    };
  }, []);

  // Cmd/Ctrl+N creates a new session, Cmd/Ctrl+F opens the message search, Cmd/Ctrl+R re-syncs,
  // Cmd/Ctrl+L toggles the session list and Cmd/Ctrl+M opens the model picker while the chat has
  // focus. The VS Code preload forwards every keydown that reaches `window` to the workbench (see D7),
  // where these chords mean "new file" / "find" / "open recent" / "expand line selection" /
  // "toggle tab focus mode". Capture them before that bubble-phase listener.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (isNewSessionKey(e, env.platform)) {
        e.preventDefault();
        e.stopPropagation();
        post({ type: "newSession" });
      } else if (isFindKey(e, env.platform)) {
        e.preventDefault();
        e.stopPropagation();
        setSearchOpen(true);
        setSearchFocusToken((token) => token + 1);
      } else if (isSyncKey(e, env.platform)) {
        e.preventDefault();
        e.stopPropagation();
        syncNowRef.current();
      } else if (isOpenSessionsKey(e, env.platform)) {
        e.preventDefault();
        e.stopPropagation();
        sessionsShortcutRef.current();
      } else if (isOpenModelsKey(e, env.platform)) {
        e.preventDefault();
        e.stopPropagation();
        setModelPickerToken((n) => n + 1);
      } else if (isTimelineKey(e, env.platform)) {
        e.preventDefault();
        e.stopPropagation();
        setTimelineToken((n) => n + 1);
      } else if (e.key === "F3") {
        e.preventDefault();
        e.stopPropagation();
        navigateMatchRef.current(e.shiftKey ? -1 : 1);
      } else if (e.key === "Escape" && !isImeKey(e) && searchOpenRef.current) {
        // Escape closes the search *and* clears it: leaving the query would keep every non-match
        // dimmed after the search bar disappeared.
        e.preventDefault();
        e.stopPropagation();
        closeSearchRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  // Announce completion / attention for screen readers.
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !chat.busy) announce(strings.responseComplete);
    wasBusy.current = chat.busy;
  }, [chat.busy]);
  useEffect(() => {
    if (chat.permissions.length > 0) announce(strings.permissionTitle);
  }, [chat.permissions.length]);
  useEffect(() => {
    if (chat.forms.length > 0) announce(strings.questionTitle);
  }, [chat.forms.length]);

  const todos = useMemo(() => selectTodos(chat), [chat.messages]);
  const pendingShells = useMemo(() => selectPendingShells(chat), [chat.messages]);
  // GET /session/{id}/diff is empty outside git repos, so fall back to patches in tool metadata.
  // `chat.messages` is a new array on every streamed token, but file diffs only change when a tool
  // completes. Keep the previous array when its content is identical so the expensive patch
  // signature below is not rebuilt on every frame.
  const lastChangedFiles = useRef<FileDiff[]>([]);
  const changedFiles = useMemo(() => {
    const next = mergeChangedFiles(changes, chat).filter((f) => !f.patch || undoneFiles.get(undoneKey(chat.sessionId, f.file)) !== f.patch);
    const prev = lastChangedFiles.current;
    if (
      prev.length === next.length &&
      prev.every((p, i) => {
        const n = next[i];
        return (
          p.file === n.file && p.status === n.status && p.additions === n.additions && p.deletions === n.deletions && p.patch === n.patch
        );
      })
    )
      return prev;
    lastChangedFiles.current = next;
    return next;
  }, [changes, chat.messages, chat.touchedFiles, undoneFiles, chat.sessionId]);
  // "Mark as reviewed" hides the panel until the set of changed files actually changes again.
  const changesSignature = useMemo(
    () => JSON.stringify(changedFiles.map((f) => [f.file, f.status, f.additions, f.deletions, f.patch])),
    [changedFiles],
  );
  const changesDismissed = dismissedChanges !== null && dismissedChanges === changesSignature;
  // The user's messages only change with a new prompt, not with every streamed token: keep the same
  // array until then, so the history and the timeline below are not rebuilt on every frame.
  const lastPrompts = useRef<UiUserMessage[]>([]);
  const userPrompts = useMemo(() => {
    const next = chat.messages.filter((m): m is UiUserMessage => m.kind === "user");
    const prev = lastPrompts.current;
    if (prev.length === next.length && prev.every((m, i) => m === next[i])) return prev;
    return (lastPrompts.current = next);
  }, [chat.messages]);
  // Prompts already sent in this session, oldest first, for the composer's Up/Down history.
  const promptHistory = useMemo(() => userPrompts.map((m) => m.text), [userPrompts]);
  const timelineItems = useMemo(
    () =>
      sessionTimeline(chat).map((entry) => {
        // One line under the title: beside it, the figures would leave the prompt no room in a narrow view.
        const details = [
          turnDate.format(entry.started),
          entry.steps === undefined ? "" : entry.steps === 1 ? t("stepCountOne") : t("stepCount", entry.steps),
          entry.tokens !== undefined ? t("tokens", formatTokens(entry.tokens)) : "",
          entry.changes ? (entry.changes === 1 ? t("timelineChangesOne") : t("timelineChanges", entry.changes)) : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return {
          value: entry.id,
          label: entry.text.replace(/\s+/g, " ").trim().slice(0, 90) || t("untitled"),
          description: details,
        };
      }),
    [chat.turns, userPrompts, t("stepCount", ""), t("tokens", ""), t("timelineChanges", ""), t("untitled")],
  );
  /** Jump to the turn's prompt and give the composer back the focus. */
  const revealTurn = (id: string) => {
    // Clear first: the conversation consumes a reveal only once per id, so re-selecting the same
    // turn must reset that marker before setting it again.
    setRevealMessageId(undefined);
    requestAnimationFrame(() => setRevealMessageId(id));
    focusComposer();
  };
  // The active file is opt-in; selections stay attached until the user removes them.
  const selectedContext = useMemo(
    () => new Set(context.filter((c) => contextChoice.get(c.id) ?? c.kind === "selection").map((c) => c.id)),
    [context, contextChoice],
  );
  const send = (text: string, delivery?: "steer" | "queue") => {
    const ctx = context.filter((c) => selectedContext.has(c.id));
    // A skill picked as `/skill` is mentioned as `@skill`, wherever it is; a command keeps its text.
    const isCommand = catalog.commands.some((item) => item.name === /^\s*\/(\S+)/.exec(text)?.[1]);
    const prompt = isCommand
      ? text
      : text.replace(/(^|\s)\/(\S+)(?=\s|$)/g, (token, space: string, name: string) =>
          catalog.skills.some((item) => item.id === name) && !catalog.commands.some((item) => item.name === name)
            ? `${space}@${name}`
            : token,
        );
    // Only a library prompt's variables are filled: `$diff` typed by hand (say, in a shell snippet)
    // is sent as written.
    const resolveVariables = templatePending && hasPromptVariables(prompt);
    post({ type: "send", text: prompt, attachments, context: ctx, delivery, ...(resolveVariables ? { resolveVariables } : {}) });
    markTemplate(chat.sessionId, false);
    setAttachments([]);
    setNotice(undefined);
    // Follow the new prompt even if the user had scrolled up to read older messages.
    setScrollToken((n) => n + 1);
  };

  // VS Code delivers file drops to a webview only while Shift is held (otherwise it opens the file
  // in an editor). Listen on window, not just the app element, so events targeting any child are
  // still seen. Dropped files become attachments, exactly like @-mentions.
  useEffect(() => {
    if (!dropzoneEnabled) {
      dragDepth.current = 0;
      setDropping(false);
      return;
    }
    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer as DragData | null)) return;
      e.preventDefault();
      dragDepth.current++;
      setDropping(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer as DragData | null)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const onDragLeave = () => {
      if (dragDepth.current === 0) return;
      dragDepth.current--;
      if (dragDepth.current === 0) setDropping(false);
    };
    const onDrop = async (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer as DragData | null)) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepth.current = 0;
      setDropping(false);
      const files = await collectDroppedFiles(e.dataTransfer as DragData, readFileAsBase64);
      if (files.length > 0) post({ type: "dropFiles", files });
    };
    const onDragEnd = () => {
      dragDepth.current = 0;
      setDropping(false);
    };
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragend", onDragEnd);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragend", onDragEnd);
    };
  }, [dropzoneEnabled]);

  // Once a session is open, its own history carries these cards: showing the external copy too
  // would let the same request be answered twice.
  const visibleExternal = useMemo(
    () => externalRequests.filter((item) => item.sessionId !== chat.sessionId),
    [externalRequests, chat.sessionId],
  );
  const subagentEntries = useMemo(() => {
    const entries: Record<string, SubagentEntry> = {};
    for (const id of subagents.order) {
      const state = subagents.byId[id];
      if (state) entries[id] = { state, meta: subagents.meta[id] ?? {} };
    }
    return entries;
  }, [subagents]);
  // Every tool card reads this from a context: a new function on each render would redraw them all.
  const currentSubagents = useRef(subagentEntries);
  currentSubagents.current = subagentEntries;
  const openSubagent = useCallback((sessionId: string, label?: string) => {
    setSubagentStack((prev) => pushSubagentSession(prev, sessionId));
    if (label) setSubagentLabels((prev) => (prev[sessionId] === label ? prev : { ...prev, [sessionId]: label }));
    // A past child has no live stream; reuse the same on-demand fetch the inline card uses.
    const entry = currentSubagents.current[sessionId];
    if (!entry || entry.state.messages.length === 0) post({ type: "refreshSubagent", sessionId });
  }, []);
  const connected = status.status === "connected" || status.status === "reconnecting";
  const title = chat.title || sessions.find((s) => s.id === chat.sessionId)?.title || strings.untitled;
  // Inline attachments are sent as data URLs; their decoded content costs tokens too.
  const attachmentTokens = [...context, ...attachments].reduce((n, a) => n + estimateDataUrlTokens(a.uri), 0);
  const usage: UsageData = { session: chat.usage, listed: listedCost, limits: usageLimits, stats: usageStats };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const searchCount = useMemo(
    () =>
      normalizedQuery
        ? chat.messages.filter((m) => messageSearchText(m).toLowerCase().includes(normalizedQuery)).length
        : chat.messages.length,
    [chat.messages, normalizedQuery],
  );
  // Count the marks that are actually rendered (a collapsed tool can hide text) and keep the
  // highlighted one in sync across re-renders while a turn streams in.
  // Jump to the first hit as soon as it exists, not only on Enter/F3. The query guard keeps the
  // view still while a turn streams new matching text.
  const autoScrolledQuery = useRef("");
  useLayoutEffect(() => {
    const marks = Array.from(document.querySelectorAll<HTMLElement>(".conversation mark[data-search-match]"));
    if (marks.length !== matchCount) setMatchCount(marks.length);
    if (marks.length > 0 && activeMatch >= marks.length) setActiveMatch(0);
    marks.forEach((mark, i) => mark.classList.toggle("match-current", i === activeMatch));
    if (!normalizedQuery) autoScrolledQuery.current = "";
    else if (marks.length > 0 && autoScrolledQuery.current !== normalizedQuery) {
      autoScrolledQuery.current = normalizedQuery;
      marks[0].scrollIntoView({ block: "center", behavior: "instant" });
    }
  }, [normalizedQuery, chat.messages, activeMatch, matchCount]);

  const navigateMatch = (direction: number) => {
    const marks = Array.from(document.querySelectorAll<HTMLElement>(".conversation mark[data-search-match]"));
    if (marks.length === 0) return;
    const next = (activeMatch + direction + marks.length) % marks.length;
    setActiveMatch(next);
    marks[next]?.scrollIntoView({ block: "center", behavior: "instant" });
  };
  navigateMatchRef.current = navigateMatch;

  const closeSearch = () => {
    setSearchOpen(false);
    setSearchQuery("");
    if (chat.sessionId) searchQueries.current.set(chat.sessionId, "");
    setActiveMatch(0);
  };
  const closeSearchRef = useRef(closeSearch);
  closeSearchRef.current = closeSearch;

  // Everything stays in the webview: no host message, no network request.
  const exportConversation = () => {
    const markdown = conversationMarkdown(chat.messages, title, strings);
    const date = new Date().toISOString().slice(0, 10);
    downloadFile(markdown, `opencode-${chat.sessionId ?? "session"}-${date}.md`);
  };
  // The host always answers with `synced`, even when there is no session to reload.
  const syncNow = () => {
    if (syncing) return;
    setSyncing(true);
    post({ type: "sync" });
  };
  syncNowRef.current = syncNow;

  /** Pull a queued prompt back into the composer (the API cannot patch its text in place). */
  const editQueued = (item: InboxItem) => {
    const sid = chat.sessionId;
    if (!sid || item.type !== "user" || typeof item.payload.text !== "string") return;
    post({ type: "cancelInbox", sessionId: sid, inboxId: item.id, edit: true });
    insert(item.payload.text, true);
    setNotice(undefined);
    setFocusToken((n) => n + 1);
  };
  const removeQueued = (item: InboxItem) => {
    if (!chat.sessionId) return;
    post({ type: "cancelInbox", sessionId: chat.sessionId, inboxId: item.id });
    announce(stringsRef.current.inboxCancelled);
  };
  const sendQueuedNow = (item: InboxItem) => {
    if (!chat.sessionId) return;
    post({ type: "setInboxDelivery", sessionId: chat.sessionId, inboxId: item.id, delivery: "steer" });
  };

  const sessionList = (variant: SessionListVariant) => (
    <SessionList
      variant={variant}
      onLayoutChange={changeSessionLayout}
      sessions={sessions}
      archived={archivedSessions}
      currentId={chat.sessionId}
      hasMore={sessionsHasMore}
      onLoadMore={() => post({ type: "loadMoreSessions" })}
      // Escape leaves the column where it is and only gives the focus back.
      onClose={variant === "side" ? focusComposer : closeSessions}
      onSelect={(picked) => {
        if (picked && picked !== chat.sessionId) setSwitching(true);
        if (variant === "side") focusComposer();
        else closeSessions();
      }}
    />
  );

  return (
    <StringsContext.Provider value={strings}>
      <SubagentsContext.Provider value={subagentEntries}>
        <SubagentNavContext.Provider value={openSubagent}>
          <OpenModelsContext.Provider value={openModels}>
            <WebviewErrorBoundary resetToken={errorResetToken}>
              <div class="shell">
                {docked && sessionsOpen && <SessionSide>{sessionList("side")}</SessionSide>}
                {!docked && sessionLayout === "side" && showSessions && <div class="session-backdrop">{sessionList("drawer")}</div>}
                <div class="app">
                  <Header
                    title={chat.sessionId ? title : strings.untitled}
                    folders={folders}
                    showSessions={sessionsOpen}
                    sideSessions={sessionLayout === "side"}
                    onToggleSessions={toggleSessions}
                    onExport={exportConversation}
                    onSync={syncNow}
                    onCompact={() => post({ type: "compact" })}
                    canCompact={!!chat.sessionId && !chat.busy && connected}
                    busy={chat.busy}
                    onNewSession={() => {
                      setShowSessions(false);
                      post({ type: "newSession" });
                    }}
                    syncing={syncing}
                    searchOpen={searchOpen}
                    // Closing it from the button clears it too, or the chat would stay dimmed with no search in sight.
                    onToggleSearch={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
                    onTimeline={() => setTimelineToken((n) => n + 1)}
                    empty={chat.messages.length === 0}
                    onCloseSearch={closeSearch}
                    searchFocusToken={searchFocusToken}
                    searchQuery={searchQuery}
                    onSearchChange={(value) => {
                      setSearchQuery(value);
                      if (chat.sessionId) searchQueries.current.set(chat.sessionId, value);
                      setActiveMatch(0);
                    }}
                    searchCount={searchCount}
                    activeMatch={activeMatch}
                    matchCount={matchCount}
                    onNavigateMatch={navigateMatch}
                  />
                  {showTools && <ToolsPanel data={toolsData} onClose={() => setShowTools(false)} />}
                  {sessionLayout === "menu" && showSessions && sessionList("menu")}
                  <div class="timeline-picker">
                    <Picker
                      label={t("sessionTimeline")}
                      items={timelineItems}
                      value=""
                      onChange={revealTurn}
                      onSelected={focusComposer}
                      openToken={timelineToken}
                      hideTrigger
                      searchable
                      searchPlaceholder={t("timelineSearchPlaceholder")}
                      emptyText={t("timelineEmpty")}
                      placement="bottom"
                    />
                  </div>
                  <StatusBanner status={status.status} error={status.error} />
                  {(compatibility.status === "untested" || compatibility.status === "unsupported") && !compatibility.dismissed && (
                    <CompatibilityBanner
                      key={`${compatibility.status}:${compatibility.version ?? "?"}`}
                      status={compatibility.status}
                      version={compatibility.version}
                      issuesUrl={issuesUrl}
                    />
                  )}
                  {contract.report.failures.length > 0 && !contract.dismissed && (
                    <ContractBanner key={contractSignature(contract.report)} failures={contract.report.failures} issuesUrl={issuesUrl} />
                  )}
                  {notice && <NoticeBanner error={notice} onDismiss={() => setNotice(undefined)} />}
                  {configChanged && <ConfigChangedBanner onDismiss={() => setConfigChanged(false)} />}
                  <Conversation
                    chat={chat}
                    switching={switching && connected}
                    pendingJobs={pendingJobs.filter((job) => job.sessionID === chat.sessionId)}
                    models={catalog.models}
                    status={status.status}
                    error={status.error}
                    hasActiveFile={editorContext.some((c) => c.kind === "file")}
                    hasSelection={editorContext.some((c) => c.kind === "selection")}
                    scrollToken={scrollToken}
                    searchQuery={searchQuery}
                    revealMessageId={revealMessageId}
                    onRevealed={() => setRevealMessageId(undefined)}
                    onImplementPlan={() => post({ type: "implementPlan" })}
                    onVerify={() => post({ type: "verifyChanges" })}
                    onStepIn={() => {
                      post({ type: "abort" });
                      focusComposer();
                    }}
                    asides={asides.filter((a) => a.sessionId === chat.sessionId)}
                    onDismissAside={(id) => setAsides((prev) => prev.filter((a) => a.id !== id))}
                    onSuggestedPrompt={(text, kind) => {
                      // The prompt talks about "the active file" or "the selection": send it along.
                      setContextChoice(
                        (prev) => new Map([...prev, ...context.filter((c) => c.kind === kind).map((c) => [c.id, true] as const)]),
                      );
                      insert(text);
                      focusComposer();
                    }}
                  />
                  <div class="sr-only" role="status" aria-live="polite">
                    {announcement.text + "\u200b".repeat(announcement.seq % 2)}
                  </div>
                  {todos && todos.length > 0 && <TodoPanel todos={todos} />}
                  {changedFiles.length > 0 && !changesDismissed && (
                    <ChangesPanel
                      files={changedFiles}
                      onDismiss={() => setDismissedChanges(changesSignature)}
                      // Only the server knows what a file was before the session: outside git there is
                      // the last edit alone. While the agent works, it may be writing the same file.
                      canUndo={(f) => !chat.busy && !!f.patch && changes.some((c) => c.file === f.file && c.patch === f.patch)}
                      onUndo={(f) =>
                        chat.sessionId &&
                        post({ type: "undoFile", sessionId: chat.sessionId, file: f.file, patch: f.patch, status: f.status })
                      }
                    />
                  )}
                  {/* When the subagent modal is open it renders its own overlay; passing the child requests
            here too would duplicate the same cards (and the same DOM ids) behind the backdrop. */}
                  <AttentionOverlay
                    key={chat.sessionId ?? "new"}
                    state={chat}
                    subagents={subagentStack.length === 0 ? subagents : undefined}
                    external={subagentStack.length === 0 ? visibleExternal : undefined}
                    onAnswered={focusComposer}
                  />
                  {inbox.length > 0 && <InboxPanel items={inbox} onSendNow={sendQueuedNow} onEdit={editQueued} onRemove={removeQueued} />}
                  <Composer
                    sessionId={chat.sessionId ?? undefined}
                    sessionKnown={sessionKnown}
                    switching={switching && connected}
                    variablesActive={templatePending}
                    onEmptied={() => markTemplate(chat.sessionId, false)}
                    draftToken={draftToken}
                    restoredDraft={restoredDraft}
                    insertion={insertion}
                    busy={chat.busy}
                    waitingShell={pendingShells.length > 0 || pendingJobs.some((job) => job.sessionID === chat.sessionId)}
                    contextTokens={chat.contextTokens === undefined ? undefined : chat.contextTokens + attachmentTokens}
                    contextEstimated={attachmentTokens > 0}
                    disabled={!connected}
                    locked={status.status === "error"}
                    models={catalog.models}
                    agents={catalog.agents}
                    mentionAgents={catalog.mentionAgents}
                    skills={catalog.skills}
                    commands={catalog.commands}
                    selectedModel={catalog.selectedModel}
                    selectedAgent={catalog.selectedAgent}
                    autoApprove={autoApprove}
                    cost={chat.usage?.cost}
                    usage={usage}
                    onToggleAutoApprove={(enabled) => post({ type: "setAutoApprove", enabled })}
                    context={context}
                    prompts={prompts}
                    selectedContext={selectedContext}
                    onToggleContext={(id) =>
                      setContextChoice((prev) => {
                        const next = new Map(prev);
                        const item = context.find((c) => c.id === id);
                        next.set(id, !(prev.get(id) ?? item?.kind === "selection"));
                        return next;
                      })
                    }
                    attachments={attachments}
                    onRemoveAttachment={(uri) => {
                      setAttachments((prev) => prev.filter((a) => a.uri !== uri));
                      // Removed means not sent: the editor's chip for the same lines comes back switched off.
                      const same = editorContext.find((c) => c.uri === uri);
                      if (same) setContextChoice((prev) => new Map(prev).set(same.id, false));
                    }}
                    onAddAttachment={(a) => setAttachments((prev) => (prev.some((x) => x.uri === a.uri) ? prev : [...prev, a]))}
                    fileResults={fileResults}
                    onSend={send}
                    promptHistory={promptHistory}
                    focusToken={focusToken}
                    modelPickerToken={modelPickerToken}
                    onModelSelected={focusComposer}
                    canActOnSession={!!chat.sessionId && !chat.busy && connected}
                  />
                  {dropping && (
                    <div class="drop-overlay" aria-hidden="true">
                      <div class="drop-overlay-inner">{strings.dropFilesOverlay}</div>
                    </div>
                  )}
                  {subagentStack.length > 0 && (
                    <SubagentModal
                      stack={subagentStack}
                      entries={subagentEntries}
                      labels={subagentLabels}
                      subagents={subagents}
                      parentTitle={title}
                      models={catalog.models}
                      onNavigate={(depth) => setSubagentStack((prev) => truncateSubagentStack(prev, depth))}
                      onClose={() => setSubagentStack([])}
                    />
                  )}
                  {showSupport && <SupportPrompt onClose={() => setShowSupport(false)} />}
                </div>
              </div>
            </WebviewErrorBoundary>
          </OpenModelsContext.Provider>
        </SubagentNavContext.Provider>
      </SubagentsContext.Provider>
    </StringsContext.Provider>
  );
}
