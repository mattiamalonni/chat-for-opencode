import { describe, expect, it } from "vitest";
import { normalizeForm, normalizeSessionMessage } from "../../src/shared/adapter";
import type { ServerEvent, SessionMessage } from "../../src/shared/api";
import { chatReducer, initialChatState, type ChatState } from "../../src/shared/chatReducer";

const messages = (raw: unknown[]) => raw.map((m) => normalizeSessionMessage(m)).filter((m): m is SessionMessage => !!m);
const load = (raw: unknown[], busy = false) =>
  chatReducer(initialChatState, { type: "load", sessionId: "s", messages: messages(raw), permissions: [], forms: [], busy });
const live = (state: ChatState, ...events: Array<[string, number, Record<string, unknown>]>) =>
  chatReducer(state, {
    type: "events",
    events: events.map(([type, created, data], i) => ({ id: `e${i}`, type, created, data: { sessionID: "s", ...data } }) as ServerEvent),
  });

const SHELL = {
  id: "m1",
  type: "shell",
  shellID: "sh1",
  command: "ls",
  status: "exited",
  exit: 0,
  output: { output: "a.txt", cursor: 5, size: 5, truncated: false },
  time: { created: 1, completed: 2 },
};

describe("history as the server sends it", () => {
  it("shows how a finished `!command` ended, with its output", () => {
    expect(load([SHELL]).messages[0]).toMatchObject({ code: "shell", command: "ls", detail: "a.txt", shellId: "sh1" });
    expect(load([{ ...SHELL, status: "running", exit: undefined, output: undefined }]).messages[0]).toMatchObject({ code: "userShell" });
  });

  it("tells a failed or running compaction from a completed one", () => {
    const compaction = { id: "m1", type: "compaction", reason: "manual", time: { created: 1 } };
    const failed = load([{ ...compaction, status: "failed", error: { type: "x", message: "boom" } }]);
    expect(failed.messages[0]).toMatchObject({ code: "compactionFailed", text: "boom" });
    expect(load([{ ...compaction, status: "running" }]).messages[0]).toMatchObject({ code: "compacting" });
    expect(load([{ ...compaction, status: "completed" }]).messages[0]).toMatchObject({ code: "compaction" });
  });

  it("keeps the rules that make a question conditional", () => {
    const when = [{ key: "a", op: "eq", value: "x" }];
    const form = normalizeForm({
      id: "f",
      sessionID: "s",
      title: "",
      fields: [{ key: "b", type: "string", when: [...when, { key: "a" }] }],
    });
    expect(form?.fields[0].when).toEqual(when);
  });

  it("replaces the card of a command that ended while the connection was down", () => {
    const running = live(load([]), ["session.shell.started", 1, { shell: { id: "sh1", command: "ls" } }]);
    const delta = { sessionId: "s", messages: messages([SHELL]), busy: false };
    const after = chatReducer(running, { type: "append", delta });
    expect(after.messages.map((m) => m.kind === "notice" && m.code)).toEqual(["shell"]);
  });

  it("counts the tokens of a turn opened before its first step ended", () => {
    const tokens = { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } };
    const opened = load(
      [
        { id: "u1", type: "user", text: "hi", time: { created: 1 } },
        { id: "a1", type: "assistant", agent: "build", content: [], time: { created: 2 } },
      ],
      true,
    );
    const done = live(
      opened,
      ["session.step.ended", 3, { assistantMessageID: "a1", finish: "stop", tokens, cost: 0.5 }],
      ["session.execution.succeeded", 4, {}],
    );
    expect(done.turns).toEqual([expect.objectContaining({ id: "u1", tokens, cost: 0.5, ended: 4 })]);
  });
});
