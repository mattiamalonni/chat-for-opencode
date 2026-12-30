import { type ComponentChildren, Fragment } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ModelInfo } from "../shared/api";
import { type ChatState, chatReducer, formsForTool, permissionsForTool, selectPendingShells, type ToolPart } from "../shared/chatReducer";

import type { AsideAnswer, ConnectionStatus, PendingJob, UiError } from "../shared/protocol";

import { useT } from "./i18n";
import {
  IconCheck,
  IconChevron,
  IconClose,
  IconFileDoc,
  IconOpen,
  IconJumpTo,
  IconOpenCode,
  IconStop,
  IconTool,
  IconWarning,
} from "./icons";
import { useOpenSubagent } from "./subagents";
import { jobKey } from "./jobs";
import { onlyFreeModels } from "../shared/freeModels";
import { fileRefToPath } from "../shared/fileRef";

import {
  ActionButton,
  AssistantStatus,
  Markdown,
  formatDuration,
  LiveActivity,
  LiveTurnRow,
  MessageView,
  QuestionTurnCard,
  ToolCard,
  TurnPictures,
  TurnStatsRow,
  useNow,
} from "./messages";
import { getScrollAnchor, getStepFolds, post, setScrollAnchor, setStepFolds } from "./vscode";

export function Conversation({
  chat,
  pendingJobs = [],
  models,
  status,
  error,
  hasActiveFile,
  hasSelection,
  scrollToken,
  searchQuery,
  label,
  revealMessageId,
  onRevealed,
  onSuggestedPrompt,
  onImplementPlan,
  onVerify,
  onStepIn,
  asides = [],
  onDismissAside,
  switching = false,
}: {
  chat: ReturnType<typeof chatReducer>;
  /** Running jobs reported live by the host, already filtered to this session. */
  pendingJobs?: PendingJob[];
  models: ModelInfo[];
  status?: ConnectionStatus;
  error?: UiError;
  hasActiveFile?: boolean;
  hasSelection?: boolean;
  scrollToken: number;
  searchQuery: string;
  label?: string;
  revealMessageId?: string;
  onRevealed?: () => void;
  onSuggestedPrompt?: (text: string, about?: "file" | "selection") => void;
  /** Only the main chat offers the plan hand-off; the subagent modal leaves it out. */
  onImplementPlan?: () => void;
  /** Asks the agent to check what it changed. */
  onVerify?: () => void;
  /** Stops the agent to tell it something. */
  onStepIn?: () => void;
  /** `/btw` side questions of this session; they are never part of the conversation itself. */
  asides?: AsideAnswer[];
  onDismissAside?: (id: string) => void;
  /** Another chat was picked: this one fades while it waits to be replaced. */
  switching?: boolean;
}) {
  const t = useT();
  const openSubagent = useOpenSubagent();
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastId = useRef<string | undefined>(undefined);
  const [atBottom, setAtBottom] = useState(true);
  // Set while the code itself moves the view: the scroll events that follow are not the user's
  // reading position and must not overwrite the saved anchor.
  const programmaticScroll = useRef(false);
  /** Height of the view when the resize observer last saw it. */
  const viewHeight = useRef(0);
  const markProgrammaticScroll = () => {
    programmaticScroll.current = true;
    requestAnimationFrame(() => requestAnimationFrame(() => (programmaticScroll.current = false)));
  };
  const lastItems = useRef<ConversationItem[]>([]);
  const inSight = useRef("");
  const items = useMemo(
    () =>
      (lastItems.current = reuseItems(
        lastItems.current,
        conversationItems(chat.messages, chat.turns, env.collapseFinishedTurns, atBottom ? undefined : inSight.current),
      )),
    [chat.messages, chat.turns, env.collapseFinishedTurns, atBottom],
  );
  // Where the gathered work ends while the end is followed: it does not move once the user scrolls up.
  if (atBottom) inSight.current = firstInSight(items);

  // Only the newest items are laid out; older ones are added a page at a time from the top (see
  // RENDER_WINDOW). The first rendered item is pinned by key so streaming at the tail never drops the
  // item the reader is looking at. Search and jumps to an item outside the window render everything.
  const [windowStart, setWindowStart] = useState<string | undefined>();
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    setWindowStart(undefined);
    setShowAll(false);
  }, [chat.sessionId]);
  const windowed = !searchQuery.trim() && !showAll;
  const pinnedStart = windowed && windowStart ? items.findIndex((item) => itemKey(item) === windowStart) : -1;
  const start = !windowed ? 0 : pinnedStart >= 0 ? pinnedStart : Math.max(0, items.length - RENDER_WINDOW);
  useLayoutEffect(() => {
    if (windowed && start > 0 && items[start] && windowStart !== itemKey(items[start])) setWindowStart(itemKey(items[start]));
  }, [windowed, start, items, windowStart]);
  const earlierAnchor = useRef<number | undefined>(undefined);
  const loadEarlier = () => {
    if (start === 0) return;
    const el = ref.current;
    // Keep the distance from the bottom: the items added above must not move what is on screen.
    earlierAnchor.current = el ? el.scrollHeight - el.scrollTop : undefined;
    const next = Math.max(0, start - RENDER_PAGE);
    if (next === 0) setShowAll(true);
    else if (items[next]) setWindowStart(itemKey(items[next]));
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (earlierAnchor.current === undefined || !el) return;
    markProgrammaticScroll();
    el.scrollTop = el.scrollHeight - earlierAnchor.current;
    earlierAnchor.current = undefined;
  }, [start]);
  const earlierRef = useRef<HTMLButtonElement>(null);
  const loadEarlierRef = useRef(loadEarlier);
  loadEarlierRef.current = loadEarlier;
  useEffect(() => {
    const sentinel = earlierRef.current;
    const root = ref.current;
    if (!sentinel || !root || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && !programmaticScroll.current) loadEarlierRef.current();
      },
      { root, rootMargin: "300px 0px 0px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [start > 0]);
  const pendingShells = useMemo(() => selectPendingShells(chat), [chat.messages]);
  const query = searchQuery.trim().toLowerCase();

  // Fold state is owned here so one control can expand/collapse every step of a turn. They
  // start folded, unless a search is open.
  // The user's choices survive a rebuild of the webview (reload, or a hidden view shown again).
  const [stepOverrides, setStepOverrides] = useState<Map<string, boolean>>(() => getStepFolds(chat.sessionId));
  const foldsSession = useRef(chat.sessionId);
  useEffect(() => {
    if (foldsSession.current === chat.sessionId) return;
    foldsSession.current = chat.sessionId;
    setStepOverrides(getStepFolds(chat.sessionId));
  }, [chat.sessionId]);
  useEffect(() => {
    if (foldsSession.current === chat.sessionId) setStepFolds(chat.sessionId, stepOverrides);
  }, [stepOverrides]);
  // A turn that is no longer the last one while the user reads its steps: do not take them away.
  const steps = useRef<Set<string>>(new Set());
  useLayoutEffect(() => {
    const before = steps.current;
    steps.current = new Set(items.flatMap((item) => (item.kind === "step" ? [item.key] : [])));
    if (stick.current) return;
    const folded = items.filter((item) => item.kind === "work" && item.items.some((it) => before.has(itemKey(it)))).map(itemKey);
    if (folded.length > 0) setStepOverrides((prev) => new Map([...folded.map((key) => [key, true] as const), ...prev]));
  }, [items]);
  const stepGroups = useMemo(() => {
    const groups: StepGroup[] = [];
    let current: StepGroup | undefined;
    for (const item of items) {
      if (item.kind === "step") {
        if (!current) {
          current = { keys: [], defaults: new Map() };
          groups.push(current);
        }
        current.keys.push(item.key);
        current.defaults.set(item.key, !!query);
      } else if (item.kind === "turnStats" || (item.kind === "message" && !isCompaction(item.message))) {
        current = undefined;
      }
    }
    return groups;
  }, [items, query]);
  const groupByKey = useMemo(() => {
    const map = new Map<string, StepGroup>();
    for (const group of stepGroups) for (const key of group.keys) map.set(key, group);
    return map;
  }, [stepGroups]);
  const stepControl = useMemo<StepControl>(
    () => ({
      expanded: (key, fallback) => stepOverrides.get(key) ?? fallback,
      toggle: (key, fallback) =>
        setStepOverrides((prev) => {
          const next = new Map(prev);
          next.set(key, !(prev.get(key) ?? fallback));
          return next;
        }),
      toggleGroup: (group) =>
        setStepOverrides((prev) => {
          const open = group.keys.every((key) => prev.get(key) ?? group.defaults.get(key) ?? false);
          const next = new Map(prev);
          for (const key of group.keys) next.set(key, !open);
          return next;
        }),
    }),
    [stepOverrides],
  );

  const openFolds = (keys: (string | undefined)[]) =>
    setStepOverrides((prev) => {
      const closed = keys.filter((key) => key !== undefined && prev.get(key) !== true) as string[];
      return closed.length > 0 ? new Map([...prev, ...closed.map((key) => [key, true] as const)]) : prev;
    });

  // "Show in chat" on a waiting card: open the step that holds the tool call, then scroll to it once
  // it is rendered. Ids are compared through `dataset` (never a CSS selector) since they come from
  // the server.
  const [jumpToTool, setJumpToTool] = useState<string>();
  const revealTool = (toolId: string) => {
    const stepKey = stepKeyForTool(items, toolId);
    if (stepKey) openFolds([stepKey, workHolding(items, (item) => itemKey(item) === stepKey)]);
    setJumpToTool(toolId);
  };
  useEffect(() => {
    if (!jumpToTool) return;
    const container = ref.current;
    if (!container) return;
    const target = Array.from(container.querySelectorAll<HTMLElement>("[data-tool-id]")).find((c) => c.dataset.toolId === jumpToTool);
    if (!target && windowed && start > 0) return setShowAll(true); // retried once everything is rendered
    setJumpToTool(undefined);
    if (!target) return;
    const delta = target.getBoundingClientRect().top - container.getBoundingClientRect().top;
    markProgrammaticScroll();
    container.scrollTop += delta - container.clientHeight / 2 + target.clientHeight / 2;
    stick.current = false;
    setAtBottom(false);
    target.classList.add("revealed");
    setTimeout(() => target.classList.remove("revealed"), 1600);
  }, [jumpToTool, stepOverrides, showAll]);

  const openTurn = chat.busy ? [...chat.turns].reverse().find((turn) => turn.ended === undefined) : undefined;
  // Scrolled up, the row at the end is out of sight: the "Jump to latest" button says the same.
  const live = liveActivity(chat, t);
  const activity = live.text;
  const callInSight = items.some((item) => item.kind === "step" && item.live && toolsOf(item.details).some((part) => part.id === live.key));
  // The start is known only for what began in front of us, not for what was already going on.
  const watched = useRef<{ session: string | null; key?: string; since?: number }>({ session: null });
  if (watched.current.session !== chat.sessionId || !openTurn) watched.current = { session: chat.sessionId, key: openTurn && live.key };
  else if (watched.current.key !== live.key) {
    watched.current = { session: chat.sessionId, key: live.key, since: watched.current.key === undefined ? undefined : Date.now() };
  }
  const activitySince = watched.current.since;
  const planReady = !!onImplementPlan && !chat.busy && pendingJobs.length === 0 && planAwaitsImplementation(chat);
  const unchecked = useMemo(() => (chat.busy ? undefined : uncheckedWork(chat)), [chat.busy, chat.messages, chat.turns]);
  const settled = pendingJobs.length === 0 && pendingShells.length === 0 && !!endedWell(chat);
  const toVerify = onVerify && settled ? unchecked : undefined;
  const stuck = useMemo(() => (chat.busy ? stuckCall(chat) : undefined), [chat.busy, chat.messages, chat.turns]);
  const now = useNow(pendingShells.length > 0 || pendingJobs.length > 0);

  // True once the saved scroll position (if any) has been applied for this view.
  const restoredScroll = useRef(false);

  // The cards after the last message (side questions, jobs, the plan) are not part of it.
  const cards = [
    ...asides.map((a) => `${a.id}:${a.state}`),
    ...pendingJobs.map((job) => job.id),
    planReady ? "plan" : "",
    toVerify ? "verify" : "",
    stuck ? "stuck" : "",
  ]
    .filter(Boolean)
    .join(" ");
  // The welcome screen is read from its top: a short view must not open on its last lines, nor move
  // while the first prompt is typed.
  const empty = useRef(true);
  empty.current = chat.messages.length === 0 && cards === "";
  const scrollToEnd = () => {
    const el = ref.current;
    if (!el) return;
    markProgrammaticScroll();
    el.scrollTop = empty.current ? 0 : el.scrollHeight;
    stick.current = true;
    setAtBottom(true);
    // Following the latest message again (Jump to latest, a new prompt, a session switch) forgets
    // the saved position; the first load keeps it until the restore below has used it.
    if (restoredScroll.current) setScrollAnchor(undefined);
  };

  // A new prompt always brings the conversation back to the latest message, even if the user had
  // scrolled up. Without this, the reply streams in off-screen and the chat appears frozen.
  useEffect(() => {
    const last = chat.messages.at(-1);
    if (last && last.id !== lastId.current && last.kind === "user") scrollToEnd();
    lastId.current = last?.id;
  }, [chat.messages]);

  useEffect(() => {
    lastId.current = undefined;
    scrollToEnd();
  }, [chat.sessionId]);

  useEffect(() => {
    scrollToEnd();
  }, [scrollToken]);

  // The webview is rebuilt on a window reload and whenever a hidden view is shown again: return to
  // the message the user was reading instead of jumping to the end. Declared after the effects that
  // scroll to the end, so it runs last in the commit that first renders the saved session.
  useEffect(() => {
    if (restoredScroll.current) return;
    const anchor = getScrollAnchor();
    const container = ref.current;
    if (!anchor || !container || anchor.sessionId !== chat.sessionId) {
      if (chat.sessionId) restoredScroll.current = true;
      return;
    }
    if (chat.messages.length === 0) return; // history still loading
    const el = Array.from(container.querySelectorAll<HTMLElement>("[data-message-id]")).find(
      (candidate) => candidate.dataset.messageId === anchor.messageId,
    );
    if (!el && windowed && start > 0) return setShowAll(true); // older than the window: render it, then retry
    // A comment that was in sight then and is gathered now: open its line, then retry.
    const holder = el ? undefined : workHolding(items, (item) => item.kind === "assistant" && item.message.id === anchor.messageId);
    if (holder && stepOverrides.get(holder) !== true) return openFolds([holder]);
    restoredScroll.current = true;
    if (!el) return;
    const top = el.getBoundingClientRect().top - container.getBoundingClientRect().top;
    markProgrammaticScroll();
    container.scrollTop += top - anchor.offset;
    stick.current = false;
    setAtBottom(false);
  }, [chat.sessionId, chat.messages, showAll, stepOverrides]);

  const saveScrollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(saveScrollTimer.current), []);
  const saveScroll = (bottom: boolean) => {
    if (programmaticScroll.current) return;
    clearTimeout(saveScrollTimer.current);
    saveScrollTimer.current = setTimeout(() => {
      const container = ref.current;
      if (!container || !chat.sessionId) return;
      if (bottom) return setScrollAnchor(undefined);
      const top = container.getBoundingClientRect().top;
      const first = Array.from(container.querySelectorAll<HTMLElement>("[data-message-id]")).find(
        (el) => el.getBoundingClientRect().bottom > top,
      );
      if (first?.dataset.messageId)
        setScrollAnchor({ sessionId: chat.sessionId, messageId: first.dataset.messageId, offset: first.getBoundingClientRect().top - top });
    }, 200);
  };

  // A reveal is a one-shot command, not persistent state. Previously the id stayed set, so every
  // streamed token re-ran this effect, scrolled the user back to the old hit and fought auto-scroll.
  const consumedReveal = useRef<string | undefined>(undefined);
  const revealTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      if (revealTimer.current) clearTimeout(revealTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (!revealMessageId) {
      consumedReveal.current = undefined;
      return;
    }
    if (consumedReveal.current === revealMessageId) return;
    const container = ref.current;
    if (!container) return;
    // Compare `dataset` instead of interpolating the id into a CSS selector: message ids come from
    // the server, so quotes/brackets in one would throw a SyntaxError and take down the webview.
    const el = Array.from(container.querySelectorAll<HTMLElement>("[data-message-id]")).find(
      (candidate) => candidate.dataset.messageId === revealMessageId,
    );
    if (!el) {
      // Outside the rendered window: render everything and retry; otherwise wait for the history.
      if (windowed && start > 0) setShowAll(true);
      // It may be a comment folded with the work of its turn.
      else openFolds([workHolding(items, (item) => item.kind === "assistant" && item.message.id === revealMessageId)]);
      return;
    }
    consumedReveal.current = revealMessageId;
    // Scroll only the chat container: `scrollIntoView` would also scroll the surrounding webview
    // (and the editor), which can leave the visible chat apparently stuck somewhere else.
    const delta = el.getBoundingClientRect().top - container.getBoundingClientRect().top;
    container.scrollTop += delta - container.clientHeight / 2 + el.clientHeight / 2;
    stick.current = false;
    setAtBottom(false);
    el.classList.add("revealed");
    if (revealTimer.current) clearTimeout(revealTimer.current);
    revealTimer.current = setTimeout(() => el.classList.remove("revealed"), 1600);
    onRevealed?.();
  }, [revealMessageId, chat.messages, onRevealed, showAll, stepOverrides]);

  // Pin to the bottom only when the conversation actually grows (a streamed token, a new
  // message, a new card). It runs only on identity changes, so an unrelated state change
  // (tooltip direction, context chips, session refresh) yanked the view back
  // down while the user was scrolling up through old history — the chat felt stuck to the
  // bottom. Comparing scroll heights also avoids fighting the user when content is replaced
  // rather than appended (e.g. steps folding into a summary).
  const lastScrollHeight = useRef(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const previous = lastScrollHeight.current;
    lastScrollHeight.current = el.scrollHeight;
    if (el.scrollHeight > previous && stick.current && !empty.current) el.scrollTop = el.scrollHeight;
  }, [chat.messages, chat.permissions, chat.forms, chat.retry, chat.busy, items.length, cards]);

  // The view also gets shorter (a request above the composer, a prompt of many lines) and a diagram
  // grows once it is drawn: whoever was at the end stays there.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const stayAtEnd = () => {
      if (!stick.current || empty.current) return;
      markProgrammaticScroll();
      el.scrollTop = el.scrollHeight;
    };
    const observer = new ResizeObserver(() => {
      viewHeight.current = el.clientHeight;
      stayAtEnd();
    });
    observer.observe(el);
    el.addEventListener("load", stayAtEnd, true);
    return () => {
      observer.disconnect();
      el.removeEventListener("load", stayAtEnd, true);
    };
  }, []);

  const onClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    const apply = target.closest("[data-action='apply-code']");
    if (apply) {
      const block = apply.closest(".code-block");
      const code = block?.querySelector("code")?.textContent ?? "";
      // The nearest file reference in the same reply is the best guess for the target. The host
      // validates it against the workspace and falls back to a picker when it is absent or stale.
      const message = apply.closest(".msg");
      const refs = Array.from(message?.querySelectorAll<HTMLElement>("[data-file]") ?? []);
      const preceding = refs.filter((el) => !!(apply.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING)).at(-1);
      const path = preceding?.dataset.file ? fileRefToPath(preceding.dataset.file) : undefined;
      post({ type: "applyCode", text: code, ...(path ? { path } : {}) });
      apply.textContent = t("applyCodeTitle");
      setTimeout(() => (apply.textContent = t("applyCode")), 1200);
      return;
    }
    const copy = target.closest("[data-action='copy-code']");
    if (copy) {
      const code = copy.closest(".code-block")?.querySelector("code")?.textContent ?? "";
      post({ type: "copy", text: code });
      copy.textContent = t("copied");
      setTimeout(() => (copy.textContent = t("copy")), 1200);
      return;
    }
    // File references linkified in prose carry a data-file attribute; host `openFile`
    // resolves the path against the folder and places the cursor at the right line.
    const fileLink = target.closest<HTMLElement>("[data-file]");
    if (fileLink) {
      e.preventDefault();
      e.stopPropagation();
      post({ type: "openFile", path: fileLink.dataset.file ?? "" });
      return;
    }
    const link = target.closest("a[href]");
    if (link) {
      // VS Code's webview frame opens any clicked `<a href>` itself, from a window listener that
      // ignores preventDefault(): stop the event so the link is not opened twice.
      e.preventDefault();
      e.stopPropagation();
      post({ type: "openLink", href: link.getAttribute("href") ?? "" });
    }
  };
  // Preact skips a subtree when it gets the same element again. Items keep their identity while a
  // reply streams into another one, so their elements are reused until something else they read
  // changes: any chat field but `messages`, the search or the models. `messages` only matters to the
  // retry button of a failed turn, which is never offered while the chat is busy.
  const elements = useRef<{ chat: ChatState; query: string; models: ModelInfo[]; byItem: WeakMap<ConversationItem, RenderedItem> }>(
    undefined,
  );
  const drawn = elements.current;
  if (!drawn || drawn.query !== query || drawn.models !== models || !sameForItems(drawn.chat, chat)) {
    elements.current = { chat, query, models, byItem: new WeakMap() };
  }
  const renderItem = (item: ConversationItem, q: string): ComponentChildren => {
    const group = item.kind === "step" ? groupByKey.get(item.key) : undefined;
    const known = elements.current?.byItem.get(item);
    if (known && sameGroup(known.group, group)) return known.element;
    const element = drawItem(item, q);
    elements.current?.byItem.set(item, { element, group });
    return element;
  };
  const waitsForUser = (part: ToolPart) => permissionsForTool(chat, part.id).length > 0 || formsForTool(chat, part.id).length > 0;
  const drawItem = (item: ConversationItem, q: string) => {
    const filteredOut = !!q && !itemSearchText(item).toLowerCase().includes(q);
    // A call without the text stays closed: open, it would only push the matches away.
    const found = filteredOut ? "" : q;
    switch (item.kind) {
      case "question":
        return <QuestionTurnCard key={item.key} part={item.part} searchQuery={q} filteredOut={filteredOut} />;
      case "tool":
        return (
          <ToolCard key={item.key} part={item.part} earlier={item.earlier} state={chat} filteredOut={filteredOut} searchQuery={found} />
        );
      case "assistant":
        return (
          <MessageView
            key={item.key}
            message={{ ...item.message, parts: item.parts }}
            state={chat}
            grouped={item.grouped}
            showStatus={false}
            filteredOut={filteredOut}
            searchQuery={q}
          />
        );
      case "status":
        return <AssistantStatus key={item.key} message={item.message} typing={item.typing} filteredOut={filteredOut} />;
      case "step":
        return (
          <StepBlock
            key={item.key}
            index={item.index}
            lastIndex={item.lastIndex}
            details={item.details}
            live={item.live}
            waiting={waitsForUser}
            controlKey={item.key}
            group={groupByKey.get(item.key)}
            filteredOut={filteredOut}
            searchQuery={q}
            render={renderItem}
          />
        );
      case "work":
        return <WorkBlock key={item.key} item={item} filteredOut={filteredOut} searchQuery={q} render={renderItem} />;
      case "pictures":
        return <TurnPictures key={item.key} parts={item.parts} filteredOut={filteredOut} />;
      case "turnStats":
        return <TurnStatsRow key={item.key} stats={item.stats} models={models} />;
      case "message":
        return (
          <MessageView
            key={item.message.id}
            message={item.message}
            state={chat}
            grouped={false}
            filteredOut={filteredOut}
            searchQuery={q}
          />
        );
    }
  };
  return (
    <StepControlContext.Provider value={stepControl}>
      <div class={`conversation-wrap${switching ? " switching" : ""}`}>
        <div
          class="conversation"
          ref={ref}
          role="log"
          aria-label={label ?? t("appName")}
          aria-busy={chat.busy || switching}
          tabIndex={0}
          onScroll={(e) => {
            const el = e.currentTarget as HTMLDivElement;
            const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            // The composer grew since the last scroll to the end: nobody left it, and the resize
            // observer, which runs after this event, is about to go back there.
            if (!bottom && stick.current && el.clientHeight !== viewHeight.current) return;
            stick.current = bottom;
            setAtBottom((prev) => (prev === bottom ? prev : bottom));
            saveScroll(bottom);
          }}
          onClick={onClick}
        >
          {chat.messages.length === 0 &&
            (error && SETUP_ERROR_KINDS.has(error.kind) ? (
              <SetupWelcome error={error} />
            ) : (
              <div class="welcome">
                <span class="welcome-mark" aria-hidden="true">
                  <IconOpenCode />
                </span>
                <h2>{t("welcomeTitle")}</h2>
                <p>{t("welcomeBody")}</p>
                {(status === "error" || status === "reconnecting") && <p class="welcome-hint">{t("setupHint")}</p>}
                {onSuggestedPrompt && (
                  <>
                    {onlyFreeModels(models) && (
                      <p class="welcome-hint welcome-free" role="note">
                        {t("freeModelsOnly")} <ActionButton id="login" />
                      </p>
                    )}
                    {/* One translated sentence, "A · B · C": each part is drawn as its own small tag. */}
                    <p class="welcome-hint welcome-keys">
                      {t("welcomeHint")
                        .split(" · ")
                        .map((part, i) => (
                          <Fragment key={part}>
                            {i > 0 && <span class="sr-only"> · </span>}
                            <span class="welcome-key">{part}</span>
                          </Fragment>
                        ))}
                    </p>
                    <div class="welcome-starters" aria-label={t("welcomeStarters")}>
                      <span class="welcome-starters-label">{t("welcomeStarters")}</span>
                      {[
                        { text: t("starterExplain"), enabled: !!hasActiveFile, about: "file" as const, Icon: IconFileDoc },
                        { text: t("starterBugs"), enabled: !!hasSelection, about: "selection" as const, Icon: IconWarning },
                        { text: t("starterTests"), enabled: !!hasActiveFile, about: "file" as const, Icon: IconCheck },
                        { text: t("starterPlan"), enabled: !!hasActiveFile, about: "file" as const, Icon: IconTool },
                        // Nothing open in the editor: ask about the whole project.
                        { text: t("starterProject"), enabled: !hasActiveFile && !hasSelection, Icon: IconFileDoc },
                        { text: t("starterChanges"), enabled: !hasActiveFile && !hasSelection, Icon: IconCheck },
                      ]
                        .filter((starter) => starter.enabled)
                        .map((starter) => (
                          <button
                            type="button"
                            class="welcome-starter"
                            key={starter.text}
                            onClick={() => onSuggestedPrompt(starter.text, starter.about)}
                          >
                            <span class="welcome-starter-icon">
                              <starter.Icon />
                            </span>
                            <span class="welcome-starter-text">{starter.text}</span>
                            <IconChevron class="welcome-starter-chevron" />
                          </button>
                        ))}
                      {!hasActiveFile && !hasSelection && <p class="welcome-hint">{t("starterAvailabilityHint")}</p>}
                    </div>
                  </>
                )}
              </div>
            ))}
          {start > 0 && (
            <button type="button" class="load-earlier" ref={earlierRef} onClick={loadEarlier}>
              {start === 1 ? t("loadEarlierOne") : t("loadEarlier", start)}
            </button>
          )}
          {(start > 0 ? items.slice(start) : items).map((item) => renderItem(item, query))}
          {pendingShells.length > 0 && (
            <div class="waiting-shell" role="status" aria-label={t("waitingForShell")}>
              <span class="waiting-shell-spinner" aria-hidden="true" />
              <div class="waiting-shell-body">
                <strong>{t("waitingForShell")}</strong>
                {pendingShells.map((shell) => (
                  <div key={shell.id} class="waiting-shell-row">
                    <code title={shell.command}>{shell.command ?? shell.id}</code>
                    <span class="waiting-shell-elapsed">{formatDuration(now - shell.started, t)}</span>
                    <button
                      type="button"
                      class="icon-button waiting-shell-open tooltip-host"
                      data-tooltip={t("showInChat")}
                      aria-label={t("showInChat")}
                      onClick={() => revealTool(shell.toolId)}
                    >
                      <IconJumpTo />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
          {pendingJobs.map((job) => (
            <div class="waiting-shell" role="status" aria-label={t(jobKey(job.kind))}>
              <span class="waiting-shell-spinner" aria-hidden="true" />
              <div class="waiting-shell-body">
                <strong>
                  {t(jobKey(job.kind))}
                  {job.started > 0 && <span class="waiting-shell-elapsed"> · {formatDuration(now - job.started, t)}</span>}
                </strong>
                <code title={job.title ?? job.command ?? job.description}>{job.title || job.command || job.description || job.id}</code>
              </div>
              {job.childSessionID && (
                <button
                  type="button"
                  class="icon-button waiting-shell-open tooltip-host"
                  data-tooltip={t("openSubagent")}
                  aria-label={t("openSubagent")}
                  onClick={() => openSubagent(job.childSessionID!, job.title || job.description)}
                >
                  <IconOpen />
                </button>
              )}
              <button
                type="button"
                class="icon-button waiting-shell-cancel tooltip-host"
                data-tooltip={t("cancelJob")}
                aria-label={`${t("cancelJob")}: ${job.title || job.command || job.description || job.id}`}
                onClick={() => post({ type: "cancelJob", id: job.id })}
              >
                <IconStop />
              </button>
            </div>
          ))}
          {toVerify && (
            <div class="turn-hint">
              <span>
                {toVerify.failed
                  ? t("checkFailed", toVerify.failed)
                  : toVerify.files === 1
                    ? t("notCheckedOne")
                    : t("notChecked", toVerify.files)}
              </span>
              {!toVerify.failed && (
                <button type="button" class="link-button" title={t("verifyChangesDetail")} onClick={onVerify}>
                  {t("verifyChanges")}
                </button>
              )}
            </div>
          )}
          {planReady && (
            <div class="plan-ready" role="status">
              <IconCheck class="plan-ready-icon" />
              <div class="plan-ready-body">
                <strong>{t("planReady")}</strong>
                <span>{t("planReadyDetail")}</span>
              </div>
              <button type="button" class="primary compact" onClick={onImplementPlan}>
                {t("implementPlan")}
              </button>
            </div>
          )}
          {asides.map((aside) => (
            <aside key={aside.id} class={`aside-card ${aside.state}`} aria-label={t("asideTitle")}>
              <div class="aside-header">
                <div class="aside-heading">
                  <strong>{t("asideTitle")}</strong>
                  <span class="aside-hint">{t("asideHint")}</span>
                </div>
                {onDismissAside && (
                  <button
                    type="button"
                    class="icon-button tooltip-host"
                    data-tooltip={t("dismiss")}
                    aria-label={t("dismiss")}
                    onClick={() => onDismissAside(aside.id)}
                  >
                    <IconClose />
                  </button>
                )}
              </div>
              <p class="aside-question">{aside.question}</p>
              {aside.state === "loading" ? (
                <div class="typing" aria-label={t("asideLoading")}>
                  <span />
                  <span />
                  <span />
                </div>
              ) : aside.state === "error" ? (
                <p class="aside-error">{t("asideFailed")}</p>
              ) : (
                <>
                  <Markdown text={aside.text ?? ""} />
                  {aside.cost !== undefined && aside.cost > 0 && (
                    <span class="aside-cost">{t("asideCost", `$${aside.cost.toFixed(4)}`)}</span>
                  )}
                </>
              )}
            </aside>
          ))}
          {stuck && onStepIn && (
            <div class="turn-hint" role="status">
              <span>{t("stuckCall", stuck.call, stuck.times)}</span>
              <button type="button" class="link-button" onClick={onStepIn}>
                {t("stepIn")}
              </button>
            </div>
          )}
          {openTurn && <LiveTurnRow stats={openTurn} activity={activity} since={activitySince} inSight={callInSight} />}
          {chat.busy && chat.messages.at(-1)?.kind !== "assistant" && (
            <div class="typing" aria-label={t("thinking")}>
              <span />
              <span />
              <span />
            </div>
          )}
          {chat.retry && (
            <div class="notice warning" role="status">
              <IconWarning />
              {t("retrying", chat.retry.attempt, chat.retry.message)}
            </div>
          )}
        </div>
        {!atBottom && chat.messages.length > 0 && (
          <button type="button" class="jump-latest" aria-label={t("jumpToLatest")} title={t("jumpToLatest")} onClick={scrollToEnd}>
            <IconChevron />
            {openTurn ? <LiveActivity activity={activity} since={activitySince} /> : t("jumpToLatest")}
          </button>
        )}
      </div>
    </StepControlContext.Provider>
  );
}

import { SetupWelcome } from "./banners";
import { conversationItems, firstInSight, isCompaction, itemKey, itemSearchText, reuseItems } from "./conversationModel";
import { SETUP_ERROR_KINDS } from "./setupErrors";
import { env } from "./env";
import { StepBlock, StepControlContext, WorkBlock } from "./stepFold";
import { liveActivity, stuckCall, toolsOf, uncheckedWork } from "./work";

/**
 * The last turn was answered by the plan agent and ended cleanly: no failure or interruption after
 * it, no question or permission still open, and no newer prompt from the user.
 */
export function planAwaitsImplementation(chat: Pick<ReturnType<typeof chatReducer>, "messages" | "permissions" | "forms">): boolean {
  return endedWell(chat)?.agent === "plan";
}

/** The last reply, if it is complete, went well and waits for nothing. */
function endedWell(chat: Pick<ReturnType<typeof chatReducer>, "messages" | "permissions" | "forms">) {
  if (chat.permissions.length > 0 || chat.forms.length > 0) return undefined;
  for (let i = chat.messages.length - 1; i >= 0; i--) {
    const message = chat.messages[i];
    if (message.kind === "notice") {
      if (message.level === "error" || message.code === "interrupted" || message.code === "failed") return undefined;
      continue;
    }
    return message.kind === "assistant" && message.done && !message.error ? message : undefined;
  }
  return undefined;
}

/**
 * Conversation items laid out at first; older ones follow a page at a time when the reader scrolls
 * up. Laying out every card of a long session made opening and streaming into it slow.
 */
export const RENDER_WINDOW = 150;

const RENDER_PAGE = 100;

interface RenderedItem {
  element: ComponentChildren;
  group?: StepGroup;
}

/** Whether items drawn for `a` are still right for `b`; see `renderItem`. */
function sameForItems(a: ChatState, b: ChatState): boolean {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof ChatState>;
  for (const key of keys) if (a[key] !== b[key] && !(key === "messages" && b.busy)) return false;
  return true;
}

/** "Expand all" acts on every step of the turn: a step drawn before a later one joined is stale. */
function sameGroup(a?: StepGroup, b?: StepGroup): boolean {
  if (a === b) return true;
  return (
    !!a &&
    !!b &&
    a.keys.length === b.keys.length &&
    a.keys.every((key, i) => key === b.keys[i] && a.defaults.get(key) === b.defaults.get(key))
  );
}

/** The step that renders a tool call, so it can be unfolded before scrolling to the call. */
function stepKeyForTool(items: ConversationItem[], toolId: string): string | undefined {
  const holds = (item: ConversationItem): boolean => item.kind === "tool" && item.part.id === toolId;
  for (const item of flatItems(items)) if (item.kind === "step" && item.details.some(holds)) return item.key;
  return undefined;
}

/** The items as if no work were folded. */
const flatItems = (items: ConversationItem[]) => items.flatMap((item) => (item.kind === "work" ? item.items : [item]));

/** The line of gathered work that hides a given item. */
function workHolding(items: ConversationItem[], match: (item: ConversationItem) => boolean): string | undefined {
  for (const item of items) if (item.kind === "work" && item.items.some(match)) return item.key;
  return undefined;
}

import type { ConversationItem } from "./conversationModel";
import type { StepControl, StepGroup } from "./stepFold";
