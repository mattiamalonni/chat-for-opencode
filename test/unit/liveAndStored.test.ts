/* What the chat builds from live events must be what a reload builds from the stored messages. */
import { describe, expect, it } from "vitest";
import { normalizeSessionMessage } from "../../src/shared/adapter";
import type { ServerEvent, SessionMessage } from "../../src/shared/api";
import { chatReducer, initialChatState, type ChatState, type UiAssistantMessage, type UiNotice } from "../../src/shared/chatReducer";

const SID = "ses_same";
const MODEL = { id: "m", providerID: "p" };
const TOKENS = { input: 10, output: 5, reasoning: 1, cache: { read: 2, write: 0 } };

const stored = (raw: Record<string, unknown>[]): SessionMessage[] => raw.map((m) => normalizeSessionMessage(m)!);
const load = (raw: Record<string, unknown>[], busy = false): ChatState =>
  chatReducer(initialChatState, { type: "load", sessionId: SID, messages: stored(raw), permissions: [], forms: [], busy });
const resync = (state: ChatState, raw: Record<string, unknown>[], busy = false): ChatState =>
  chatReducer(state, { type: "append", delta: { sessionId: SID, messages: stored(raw), busy } });
const event = (id: string, type: string, created: number, data: Record<string, unknown> = {}): ServerEvent => ({
  id: `evt_${id}`,
  type,
  created,
  data: { sessionID: SID, ...data },
});
const play = (state: ChatState, ...events: ServerEvent[]): ChatState => chatReducer(state, { type: "events", events });
const notices = (state: ChatState): UiNotice[] => state.messages.filter((m): m is UiNotice => m.kind === "notice");
const reply = (state: ChatState): UiAssistantMessage => state.messages.find((m): m is UiAssistantMessage => m.kind === "assistant")!;
const step = (extra: Record<string, unknown> = {}) => ({
  id: "msg_a",
  type: "assistant",
  agent: "build",
  model: MODEL,
  content: [],
  time: { created: 100, completed: 200 },
  ...extra,
});
const started = event("s1", "session.step.started", 100, { assistantMessageID: "msg_a", agent: "build", model: MODEL });

describe("notices", () => {
  const job = (n: number) =>
    `<background-result type="shell" shellID="sh${n}" state="completed" command="job ${n}">\nout ${n}\n</background-result>`;

  it("keeps every background result and notice that arrives within two seconds", () => {
    const live = play(load([]), event("1", "session.synthetic", 100, { text: job(1) }));
    const synced = resync(live, [
      { id: "msg_1", type: "synthetic", text: job(1), time: { created: 100 } },
      { id: "msg_2", type: "synthetic", text: job(2), time: { created: 150 } },
      { id: "msg_3", type: "synthetic", text: "first note", time: { created: 160 } },
      { id: "msg_4", type: "synthetic", text: "second note", time: { created: 170 } },
    ]);
    expect(notices(synced).map((n) => n.command ?? n.text)).toEqual(["job 1", "job 2", "first note", "second note"]);
  });

  it("shows a background result as such however it is announced", () => {
    const live = play(load([]), event("1", "session.synthetic", 100, { text: job(1) }));
    expect(notices(live)[0]).toMatchObject({ code: "backgroundResult", command: "job 1" });
  });

  it("remembers after a reload that a message made the agent continue", () => {
    const metadata = { resume: true };
    const live = play(
      load([]),
      event("1", "session.inbox.enqueued", 100, {
        inboxID: "msg_i",
        item: { type: "synthetic", delivery: "steer", payload: { text: "watch: file changed", metadata } },
      }),
    );
    const raw = [{ id: "msg_i", type: "synthetic", text: "watch: file changed", metadata, time: { created: 100 } }];
    expect(notices(live)[0].autoResume).toBe(true);
    expect(notices(load(raw))).toEqual(notices(live));
    expect(notices(resync(live, raw))).toHaveLength(1);
  });

  it("replaces the compaction in progress when its end was missed", () => {
    const live = play(load([]), event("1", "session.compaction.started", 100, { reason: "auto" }));
    expect(notices(live).map((n) => n.code)).toEqual(["compacting"]);
    const raw = { id: "msg_1", type: "compaction", status: "completed", reason: "auto", summary: "s", time: { created: 100 } };
    expect(notices(resync(live, [raw])).map((n) => n.code)).toEqual(["compaction"]);
    const ended = play(live, event("2", "session.compaction.ended", 9000, { reason: "auto", text: "s" }));
    expect(notices(resync(ended, [raw])).map((n) => n.code)).toEqual(["compaction"]);
  });
});

describe("steps", () => {
  it("knows after a reload which files a step changed, those of a shell command included", () => {
    const live = play(
      load([]),
      started,
      event("2", "session.step.ended", 200, { assistantMessageID: "msg_a", finish: "stop", files: ["b.ts"] }),
    );
    expect(live.touchedFiles).toEqual(["b.ts"]);
    const raw = [step({ finish: "stop", snapshot: { files: ["b.ts"] } })];
    expect(load(raw).touchedFiles).toEqual(["b.ts"]);
    expect(resync(load([]), raw).touchedFiles).toEqual(["b.ts"]);
  });

  it("shows a retry in progress after a reload", () => {
    const retry = { attempt: 2, at: 500, error: { type: "api", message: "Overloaded" } };
    expect(reply(load([step({ time: { created: 100 }, retry })], true)).retry).toEqual({ attempt: 2, message: "Overloaded" });
  });

  it("clears the retry when the step starts again or the turn ends, and counts the step once", () => {
    const waiting = play(
      load([]),
      event("0", "session.execution.started", 50),
      started,
      event("2", "session.retry.scheduled", 120, {
        assistantMessageID: "msg_a",
        attempt: 1,
        error: { type: "api", message: "Overloaded" },
      }),
    );
    expect(reply(waiting).retry).toBeDefined();
    const again = play(waiting, { ...started, id: "evt_3", created: 300 });
    expect(reply(again).retry).toBeUndefined();
    expect(again.turns.at(-1)?.steps).toBe(1);
    expect(reply(play(waiting, event("4", "session.execution.interrupted", 300))).retry).toBeUndefined();
  });

  it("counts what a failed step spent", () => {
    const failed = play(
      load([]),
      event("0", "session.execution.started", 50),
      started,
      event("2", "session.step.failed", 200, {
        assistantMessageID: "msg_a",
        error: { type: "api", message: "x" },
        cost: 0.25,
        tokens: TOKENS,
      }),
    );
    expect(failed.turns.at(-1)).toMatchObject({ cost: 0.25, tokens: TOKENS });
    expect(failed.contextTokens).toBe(18);
  });

  it("says once that a turn was interrupted", () => {
    const aborted = step({ error: { type: "aborted", message: "Step interrupted" } });
    const state = load([aborted, { id: "msg_i", type: "idle", outcome: "interrupted", time: { created: 210 } }]);
    expect(reply(state).error).toBeUndefined();
    expect(notices(state).map((n) => n.code)).toEqual(["interrupted"]);
    // Without that line the error of the step is the only sign left.
    expect(reply(load([aborted])).error?.type).toBe("aborted");
  });

  it("follows a reply the server rewrote", () => {
    const state = play(
      load([step({ content: [{ type: "text", text: "old" }] })]),
      event("2", "session.message.content.updated", 300, { messageID: "msg_a", content: [{ type: "text", text: "new" }] }),
    );
    expect(reply(state).parts).toMatchObject([{ kind: "text", text: "new" }]);
  });
});

it("drops the messages rolled back from another client", () => {
  const user = (id: string, created: number) => ({ id, type: "user", text: id, time: { created } });
  const state = load([user("msg_u1", 10), step(), user("msg_u2", 300), step({ id: "msg_b", time: { created: 310, completed: 320 } })]);
  const after = play(state, event("9", "session.revert.committed", 400, { to: "msg_u2" }));
  expect(after.messages.map((m) => m.id)).toEqual(["msg_u1", "msg_a"]);
  expect(after.turns.every((t) => t.started < 300)).toBe(true);
  expect(play(state, event("9", "session.revert.committed", 400, { to: "msg_gone" })).messages).toHaveLength(4);
});
