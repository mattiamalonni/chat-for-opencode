import type { ServerEvent, StructuredError, TokenUsage, ToolContent } from "../api";
import { parseSubagentReport } from "../subagentReport";
import type { ChatState, TextPart, ToolPart, UiAssistantMessage, UiMessage, UiPart, UiUserMessage, TurnStats } from "./types";
import { asForm, asModelRef, asPermission, contextTokensOf, eventSessionId, str, usableModel, type Data } from "./helpers";
import { addTokens, closeOpenTurns, endTurn, openTurn, withLiveFileChanges, withOpenTurn } from "./turns";
import { applyPendingSubagentLinks } from "./subagentLinks";
import { withTouchedFiles } from "./selectors";
import { notice, partsFromContent, shellNotice, syntheticCard } from "./history";
import { normalizeAssistantContent, normalizeList } from "../adapter";

function updateAssistant(
  state: ChatState,
  id: string,
  update: (m: UiAssistantMessage) => UiAssistantMessage,
  create?: () => UiAssistantMessage,
): ChatState {
  const idx = state.messages.findIndex((m) => m.id === id);
  if (idx === -1) {
    const fresh = create
      ? create()
      : ({ kind: "assistant", id, created: Date.now(), agent: "", parts: [], done: false } as UiAssistantMessage);
    return { ...state, messages: insertSorted(state.messages, update(fresh)) };
  }
  const existing = state.messages[idx];
  if (existing.kind !== "assistant") return state;
  const messages = state.messages.slice();
  messages[idx] = update(existing);
  return { ...state, messages };
}

function insertSorted(list: UiMessage[], msg: UiMessage): UiMessage[] {
  let i = list.length;
  // Keep arrival order for equal timestamps: the live stream has no replay, and events that land
  // in the same millisecond must stay in the order the server produced them (prompt history etc.).
  while (i > 0 && list[i - 1].created > msg.created) i--;
  const copy = list.slice();
  copy.splice(i, 0, msg);
  return copy;
}

/**
 * Moves a queued prompt into the conversation once the server delivers it. It is placed where it was delivered, not where it
 * was accepted: a prompt queued while the previous turn was still working would otherwise land
 * between that turn's steps and split it in two.
 */
function deliverQueued(state: ChatState, id: string, at?: number): ChatState {
  const pending = state.queuedMessages?.[id];
  if (!pending) return state;
  const queuedMessages = { ...state.queuedMessages };
  delete queuedMessages[id];
  const message = at !== undefined && at > pending.created ? { ...pending, created: at } : pending;
  return { ...state, messages: insertSorted(state.messages, message), queuedMessages };
}

/** The id the server gives to the message an event creates: a resync must find the same card, not add another. */
function messageIdOf(event: ServerEvent, fallback: string): string {
  return event.id?.replace(/^evt_/, "msg_") ?? fallback;
}

/** The turns with what a step spent added to the open one. */
function spend(state: ChatState, d: Data): TurnStats[] {
  return withOpenTurn(state, (t) => ({
    ...t,
    tokens: addTokens(t.tokens, d.tokens as TokenUsage | undefined),
    cost: typeof d.cost === "number" ? (t.cost ?? 0) + d.cost : t.cost,
  }));
}

function updatePart(m: UiAssistantMessage, key: string, update: (p: UiPart | undefined) => UiPart): UiAssistantMessage {
  const idx = m.parts.findIndex((p) => p.key === key);
  const parts = m.parts.slice();
  if (idx === -1) parts.push(update(undefined));
  else parts[idx] = update(parts[idx]);
  return { ...m, parts };
}

function textPart(kind: "text" | "reasoning", key: string, p: UiPart | undefined): TextPart {
  return p && p.kind === kind ? p : { kind, key, text: "", done: false };
}

function toolPart(id: string, p: UiPart | undefined): ToolPart {
  return p && p.kind === "tool" ? p : { kind: "tool", key: `tool:${id}`, id, name: "tool", status: "streaming", inputText: "", output: [] };
}

/** Events that mutate an assistant part. Without a message id they would create a phantom card. */
const ASSISTANT_PART_EVENTS = new Set([
  "session.step.started",
  "session.text.started",
  "session.reasoning.started",
  "session.text.delta",
  "session.reasoning.delta",
  "session.text.ended",
  "session.reasoning.ended",
  "session.tool.input.started",
  "session.tool.input.delta",
  "session.tool.input.ended",
  "session.tool.called",
  "session.tool.progress",
  "session.tool.success",
  "session.tool.failed",
  "session.step.ended",
  "session.step.failed",
  "session.retry.scheduled",
]);

/** Puts how a compaction ended in place of its progress line, as the server does with its message. */
function settleCompaction(
  state: ChatState,
  event: ServerEvent,
  created: number,
  code: "compaction" | "compactionFailed",
  text: string,
): ChatState {
  const running = state.messages.find((m) => m.kind === "notice" && m.code === "compacting");
  const ended = notice(
    running?.id ?? messageIdOf(event, `cmp-${created}`),
    running?.created ?? created,
    code === "compaction" ? "info" : "error",
    code,
    text,
  );
  return {
    ...state,
    messages: insertSorted(
      state.messages.filter((m) => m !== running),
      ended,
    ),
  };
}

export function applyEvent(state: ChatState, event: ServerEvent): ChatState {
  const d = (event.data ?? {}) as Data;
  const sid = eventSessionId(event);
  if (state.sessionId === null || sid !== state.sessionId) return state;
  const created = event.created ?? Date.now();
  const msgId = str(d, "assistantMessageID");
  if (!msgId && ASSISTANT_PART_EVENTS.has(event.type)) return state;

  switch (event.type) {
    case "session.inbox.enqueued": {
      const item = d.item as {
        type?: string;
        delivery?: string;
        payload?: {
          text?: string;
          description?: string;
          metadata?: Data;
          files?: { uri?: string; name?: string; source?: { uri?: string } }[];
        };
      };
      if (item?.type === "synthetic") {
        const parsed = parseSubagentReport(item.payload?.text);
        if (parsed) {
          return { ...state, subagentReports: { ...(state.subagentReports ?? {}), [parsed.sessionId]: parsed.report } };
        }
        // Such a message wakes the session after its turn ended: show what the notification was about.
        const metadata = { ...item.payload, ...item.payload?.metadata };
        const card = syntheticCard(str(d, "inboxID") || messageIdOf(event, `syn-${created}`), created, { ...item.payload, metadata });
        return { ...state, messages: insertSorted(state.messages, card) };
      }
      if (item?.type !== "user") return state;
      const id = str(d, "inboxID");
      if (state.messages.some((m) => m.id === id) || state.queuedMessages?.[id]) return state;
      const msg: UiUserMessage = {
        kind: "user",
        id,
        created,
        text: item.payload?.text ?? "",
        // Attachments delivered by the live stream carry their location in `source`, like history.
        files: (item.payload?.files ?? []).map((f) => ({ uri: f.uri ?? f.source?.uri ?? "", name: f.name })).filter((f) => f.uri || f.name),
      };
      // A queued prompt is only accepted now, not sent: keep it in the inbox panel until the server
      // delivers it. Opening a turn here would also close the running one early, showing its summary
      // (cost + duration) while the reply is still streaming. Its turn starts at `execution.started`.
      const messages = insertSorted(state.messages, msg);
      return item.delivery === "queue"
        ? {
            ...state,
            queuedMessages: { ...state.queuedMessages, [id]: msg },
            // Queued prompts start in order; each `execution.started` consumes the next id.
            queuedTurnIds: [...(state.queuedTurnIds ?? []), id],
          }
        : { ...state, messages, turns: openTurn(state, id, created) };
    }
    case "session.inbox.delivered": {
      // The inbox item has now been handed to the agent: the prompt belongs in the conversation.
      const id = str(d, "inboxID");
      const delivered = deliverQueued(state, id, created);
      if (!(state.queuedTurnIds ?? []).includes(id)) return delivered;
      // A queued prompt only runs once the previous turn is done, so its delivery settles that turn
      // and opens the new one. The server can move on to the queued prompt without a terminal event
      // for the previous turn; waiting for `execution.started` left that turn open, without its
      // closing summary, and counted the new turn's steps into it.
      return {
        ...delivered,
        queuedTurnIds: (state.queuedTurnIds ?? []).filter((queued) => queued !== id),
        turns: [...closeOpenTurns(delivered.turns, created), { id, started: created }],
      };
    }
    case "session.inbox.cancelled": {
      const id = str(d, "inboxID");
      const queuedMessages = { ...state.queuedMessages };
      delete queuedMessages[id];
      return {
        ...state,
        messages: state.messages.filter((m) => m.id !== id),
        turns: state.turns.filter((t) => t.id !== id),
        queuedMessages,
        queuedTurnIds: (state.queuedTurnIds ?? []).filter((queued) => queued !== id),
      };
    }
    case "session.synthetic": {
      const message = { text: str(d, "text"), description: str(d, "description"), metadata: d.metadata as Data | undefined };
      const parsed = parseSubagentReport(message.description || message.text);
      if (parsed) return { ...state, subagentReports: { ...(state.subagentReports ?? {}), [parsed.sessionId]: parsed.report } };
      return { ...state, messages: insertSorted(state.messages, syntheticCard(messageIdOf(event, `syn-${created}`), created, message)) };
    }
    case "session.execution.started": {
      const [nextId, ...remaining] = state.queuedTurnIds ?? [];
      if (nextId) {
        // The queued prompt finally starts. Settle the previous turn (normally already closed by
        // its terminal event) and open the new one under the queued message's id. Deliver the prompt
        // here too, in case its `inbox.delivered` event was missed on a reconnect. Consume one id per
        // start: with a single id, the second prompt of a batch got a synthetic turn id and created
        // a duplicate turn on the next resync.
        const started = deliverQueued(state, nextId, created);
        const turns = [...closeOpenTurns(started.turns, created), { id: nextId, started: created }];
        return { ...started, busy: true, lastError: undefined, retry: undefined, queuedTurnIds: remaining, turns };
      }
      // Events can be missed when connecting mid-turn, so always have a turn to attach usage to.
      const turns = state.turns.some((t) => t.ended === undefined)
        ? state.turns
        : [...state.turns, { id: `turn-${created}`, started: created }];
      return { ...state, busy: true, lastError: undefined, retry: undefined, turns };
    }
    case "session.status": {
      const status = d.status as { type?: string; local?: boolean; attempt?: number; message?: string; next?: number } | undefined;
      if (status?.type === "retry") {
        return {
          ...state,
          busy: true,
          retry: { attempt: status.attempt ?? 0, message: status.message ?? "", next: status.next },
        };
      }
      if (status?.type === "idle") {
        // The turn is over: a server idle unlocks the composer (busy = false below), so leaving its
        // partial assistant messages streaming is inconsistent — their three dots keep pulsing and
        // the copy button stays disabled forever when no `session.execution.*` terminal event follows
        // (e.g. a dropped SSE event after a reconnect). Locally-posted idles (interrupt/cancel/
        // dismissed question) carry `local: true` for the host's bookkeeping; both kinds settle here.
        const finished = finishAll(state);
        return { ...finished, busy: false, retry: undefined, turns: endTurn(state, created) };
      }
      const busy = status?.type === "busy";
      // Reattaching mid-turn can deliver `busy` without `execution.started`. Open a turn here too,
      // otherwise `step.ended` has nowhere to put tokens/cost and silently drops them.
      const turns =
        busy && !state.turns.some((t) => t.ended === undefined)
          ? [...state.turns, { id: `turn-${created}`, started: created }]
          : state.turns;
      return { ...state, busy, retry: undefined, turns };
    }
    case "session.step.started": {
      // A step can be the first event seen when reattaching mid-turn; make sure it has a turn.
      const base: ChatState = state.turns.some((t) => t.ended === undefined)
        ? state
        : { ...state, turns: [...state.turns, { id: `turn-${created}`, started: created }] };
      const stepModel = asModelRef(d.model);
      const counted: ChatState = {
        ...base,
        turns: withOpenTurn(base, (t) => ({
          ...t,
          // The server starts a step again under the same message when it retries it.
          steps: (t.steps ?? 0) + (state.messages.some((m) => m.id === msgId) ? 0 : 1),
          // First step wins, even if this turn was opened before the first event arrived.
          model: usableModel(t.model) ? t.model : usableModel(stepModel) ? stepModel : t.model,
        })),
      };
      return updateAssistant(
        counted,
        msgId,
        (m) => ({
          ...m,
          agent: str(d, "agent") || m.agent,
          model: asModelRef(d.model) ?? m.model,
          done: false,
          finish: undefined,
          error: undefined,
          retry: undefined,
        }),
        () => ({ kind: "assistant", id: msgId, created, agent: str(d, "agent"), parts: [], done: false }),
      );
    }
    case "session.text.started":
    case "session.reasoning.started": {
      const kind = event.type === "session.text.started" ? "text" : "reasoning";
      const key = `${kind}:${String(d.ordinal ?? 0)}`;
      return updateAssistant(state, msgId, (m) => updatePart(m, key, (p) => textPart(kind, key, p)));
    }
    case "session.text.delta":
    case "session.reasoning.delta": {
      const kind = event.type === "session.text.delta" ? "text" : "reasoning";
      const key = `${kind}:${String(d.ordinal ?? 0)}`;
      const delta = str(d, "delta");
      return updateAssistant(state, msgId, (m) =>
        updatePart(m, key, (p) => {
          const t = textPart(kind, key, p);
          return { ...t, text: t.text + delta };
        }),
      );
    }
    case "session.text.ended":
    case "session.reasoning.ended": {
      const kind = event.type === "session.text.ended" ? "text" : "reasoning";
      const key = `${kind}:${String(d.ordinal ?? 0)}`;
      const text = str(d, "text");
      return updateAssistant(state, msgId, (m) => updatePart(m, key, (p) => ({ ...textPart(kind, key, p), text, done: true })));
    }
    case "session.tool.input.started": {
      const id = str(d, "id");
      return updateAssistant(state, msgId, (m) =>
        updatePart(m, `tool:${id}`, (p) => ({ ...toolPart(id, p), name: str(d, "name") || "tool" })),
      );
    }
    case "session.tool.input.delta": {
      const id = str(d, "id");
      const delta = str(d, "delta");
      return updateAssistant(state, msgId, (m) =>
        updatePart(m, `tool:${id}`, (p) => {
          const t = toolPart(id, p);
          return { ...t, inputText: t.inputText + delta };
        }),
      );
    }
    case "session.tool.input.ended": {
      const id = str(d, "id");
      return updateAssistant(state, msgId, (m) => updatePart(m, `tool:${id}`, (p) => ({ ...toolPart(id, p), inputText: str(d, "text") })));
    }
    case "session.tool.called": {
      const id = str(d, "id");
      const input = (d.input as Record<string, unknown>) ?? {};
      return applyPendingSubagentLinks(
        updateAssistant(state, msgId, (m) =>
          updatePart(m, `tool:${id}`, (p) => ({
            ...toolPart(id, p),
            input,
            inputText: JSON.stringify(input, null, 2),
            status: "running",
          })),
        ),
      );
    }
    case "session.tool.progress": {
      const id = str(d, "id");
      return applyPendingSubagentLinks(
        updateAssistant(state, msgId, (m) =>
          updatePart(m, `tool:${id}`, (p) => {
            const t = toolPart(id, p);
            return { ...t, metadata: { ...(t.metadata ?? {}), ...((d.metadata as Data) ?? {}) } };
          }),
        ),
      );
    }
    case "session.tool.success":
    case "session.tool.failed": {
      const id = str(d, "id");
      const failed = event.type === "session.tool.failed";
      const updated = updateAssistant(state, msgId, (m) =>
        updatePart(m, `tool:${id}`, (p) => {
          const t = toolPart(id, p);
          return {
            ...t,
            status: failed ? "error" : "completed",
            output: (d.content as ToolContent[]) ?? [],
            metadata: { ...(t.metadata ?? {}), ...((d.metadata as Data) ?? {}) },
            error: failed ? (d.error as StructuredError) : undefined,
          };
        }),
      );
      return withLiveFileChanges(applyPendingSubagentLinks(updated));
    }
    case "session.step.ended": {
      const tokens = d.tokens as TokenUsage | undefined;
      const withMessage = updateAssistant({ ...state, contextTokens: contextTokensOf(tokens) ?? state.contextTokens }, msgId, (m) => ({
        ...m,
        done: true,
        finish: str(d, "finish") || m.finish,
        retry: undefined,
        parts: m.parts.map((p) => (p.kind === "tool" || p.done ? p : { ...p, done: true })),
      }));
      const withTurns: ChatState = {
        ...withMessage,
        turns: spend(state, d),
      };
      return withTouchedFiles(withTurns, d.files);
    }
    case "session.step.failed": {
      const spent = contextTokensOf(d.tokens as TokenUsage | undefined);
      const error = d.error as StructuredError | undefined;
      return withTouchedFiles(
        updateAssistant({ ...state, contextTokens: spent ?? state.contextTokens, turns: spend(state, d) }, msgId, (m) => ({
          ...m,
          done: true,
          retry: undefined,
          error: error && error.type !== "aborted" ? error : m.error,
          parts: m.parts.map((p) =>
            p.kind === "tool"
              ? p.status === "streaming" || p.status === "running"
                ? { ...p, status: "error", error: error ?? { type: "aborted", message: "" } }
                : p
              : { ...p, done: true },
          ),
        })),
        d.files,
      );
    }
    case "session.message.content.updated": {
      // The server rewrote what a reply contains.
      const id = str(d, "messageID");
      if (!state.messages.some((m) => m.id === id)) return state;
      return updateAssistant(state, id, (m) => ({ ...m, parts: partsFromContent(normalizeList(d.content, normalizeAssistantContent)) }));
    }
    case "session.revert.committed": {
      // Rolled back, possibly from another client: this message and all that follow are gone.
      const at = state.messages.findIndex((m) => m.id === str(d, "to"));
      if (at === -1) return state;
      const removed = state.messages[at].created;
      return {
        ...state,
        contextTokens: undefined,
        messages: state.messages.slice(0, at),
        turns: state.turns.filter((t) => t.started < removed),
      };
    }
    case "session.retry.scheduled": {
      const error = d.error as StructuredError | undefined;
      return updateAssistant(state, msgId, (m) => ({
        ...m,
        retry: { attempt: Number(d.attempt ?? 0), message: error?.message ?? "" },
      }));
    }
    case "session.execution.succeeded":
      return { ...finishAll(state), busy: false, retry: undefined, turns: endTurn(state, created) };
    case "session.execution.failed": {
      const error = (d.error as StructuredError) ?? { type: "unknown", message: "" };
      const s = finishAll(state);
      return {
        ...s,
        busy: false,
        retry: undefined,
        lastError: error,
        turns: endTurn(state, created),
        messages: insertSorted(s.messages, notice(messageIdOf(event, `err-${created}`), created, "error", "failed", error.message)),
      };
    }
    case "session.execution.interrupted": {
      const s = finishAll(state);
      return {
        ...s,
        busy: false,
        retry: undefined,
        turns: endTurn(state, created),
        messages: insertSorted(
          s.messages,
          notice(messageIdOf(event, `int-${created}`), created, "warning", "interrupted", str(d, "reason")),
        ),
      };
    }
    case "session.usage.updated": {
      // A malformed/truncated event must not erase valid token counts or write `undefined` into
      // state (the composer treats a present `usage` as authoritative). Keep the previous value.
      const tokens = d.tokens as TokenUsage | undefined;
      if (!tokens || typeof tokens.input !== "number" || typeof tokens.output !== "number") return state;
      return { ...state, usage: { cost: Number(d.cost ?? 0), tokens } };
    }
    case "session.renamed":
      return { ...state, title: str(d, "title") };
    case "session.agent.selected":
      return { ...state, agent: str(d, "agent") };
    case "session.model.selected": {
      // Ignore shape drift instead of overwriting a valid selection with `undefined`.
      const model = asModelRef(d.model);
      if (!model) return state;
      return { ...state, model };
    }
    case "session.compaction.started": {
      if (state.messages.some((m) => m.kind === "notice" && m.code === "compacting")) return state;
      return {
        ...state,
        messages: insertSorted(
          state.messages,
          notice(str(d, "inputID") || messageIdOf(event, `cmp-${created}`), created, "info", "compacting", str(d, "reason")),
        ),
      };
    }
    case "session.compaction.delta":
      // Progress details do not change the one-line marker; the ended/failed event settles it.
      return state;
    case "session.compaction.failed":
      return settleCompaction(state, event, created, "compactionFailed", (d.error as StructuredError | undefined)?.message ?? "");
    case "session.compaction.ended":
      return settleCompaction({ ...state, contextTokens: undefined }, event, created, "compaction", "");
    case "session.shell.started": {
      const shell = (d.shell as { id?: unknown; command?: unknown } | undefined) ?? {};
      const note = notice(
        messageIdOf(event, `shell-${created}`),
        created,
        "info",
        "userShell",
        typeof shell.command === "string" ? shell.command : "",
      );
      if (typeof shell.id === "string") note.shellId = shell.id;
      return { ...state, messages: insertSorted(state.messages, note) };
    }
    case "session.shell.ended": {
      const shell = (d.shell as { id?: unknown; command?: unknown; status?: unknown; exit?: unknown } | undefined) ?? {};
      if (typeof shell.id !== "string") return state;
      const id = shell.id;
      const running = state.messages.find((m) => m.kind === "notice" && m.code === "userShell" && m.shellId === id);
      const rest = state.messages.filter((m) => m !== running);
      const command = typeof shell.command === "string" ? shell.command : running?.kind === "notice" ? running.text : "";
      // Keep the card where the command started, now with how it ended and its output.
      const finished = shellNotice(messageIdOf(event, `shell-${created}`), running?.created ?? created, {
        id,
        command,
        status: typeof shell.status === "string" ? shell.status : undefined,
        exit: shell.exit,
        output: (d.output as { output?: unknown } | undefined)?.output,
      });
      return {
        ...state,
        messages: insertSorted(
          rest.filter((m) => m.id !== finished.id),
          finished,
        ),
      };
    }
    case "session.inbox.delivery.changed": {
      // The host refreshes the inbox panel from the server; drop the local queue entry so a prompt
      // switched to "steer" is not shown twice once the authoritative list arrives.
      const id = str(d, "inboxID");
      if (!id) return state;
      const queuedMessages = { ...(state.queuedMessages ?? {}) };
      delete queuedMessages[id];
      return { ...state, queuedMessages, queuedTurnIds: (state.queuedTurnIds ?? []).filter((q) => q !== id) };
    }
    case "permission.asked": {
      const req = asPermission(d);
      if (!req || state.permissions.some((p) => p.id === req.id)) return state;
      return { ...state, permissions: [...state.permissions, req] };
    }
    case "permission.replied": {
      const id = str(d, "requestID");
      return { ...state, permissions: state.permissions.filter((p) => p.id !== id) };
    }
    case "form.created": {
      const form = asForm(d.form);
      if (!form || state.forms.some((f) => f.id === form.id)) return state;
      return { ...state, forms: [...state.forms, form] };
    }
    case "form.replied": {
      const id = str(d, "id");
      return { ...state, forms: state.forms.filter((f) => f.id !== id) };
    }
    case "form.cancelled": {
      const id = str(d, "id");
      // Dismissing a question ends the assistant's step. The server may not follow with a
      // terminal execution event, so settle the turn and unlock the composer here as well
      // (defence in depth with the controller's local idle status).
      const s = finishAll(state);
      return { ...s, forms: s.forms.filter((f) => f.id !== id), busy: false, retry: undefined, turns: endTurn(state, created) };
    }
    default:
      return state;
  }
}

function finishAll(state: ChatState): ChatState {
  let changed = false;
  const messages = state.messages.map((m) => {
    if (m.kind !== "assistant" || (m.done && !m.retry)) return m;
    changed = true;
    return { ...m, done: true, retry: undefined };
  });
  return changed ? { ...state, messages } : state;
}
