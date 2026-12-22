import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TurnLog } from "../../src/log/turnLog";
import type { ServerEvent } from "../../src/shared/api";
import { fakeLog } from "./fakeLog";

const S = "ses_1";
let lines: string[];
let turns: TurnLog;
const emit = (type: string, data: Record<string, unknown> = {}, child = false) =>
  turns.observe({ type, data: { sessionID: S, ...data } } as ServerEvent, S, child);
const step = () => emit("session.step.started", { model: { providerID: "p", id: "m" } });

beforeEach(() => {
  vi.useFakeTimers();
  lines = [];
  turns = new TurnLog(fakeLog(lines, "info"), () => "Try this.");
});
afterEach(() => vi.useRealTimers());

describe("TurnLog", () => {
  it("tells a whole turn in three lines, without a word of its content", () => {
    turns.promptSent(S, { model: "p/m", agent: "build", files: 2 });
    emit("session.execution.started");
    step();
    emit("session.text.delta", { delta: "PRIVATE" });
    emit("session.tool.input.started", { id: "t", name: "edit" });
    emit("session.tool.called", { id: "t", input: { path: "PRIVATE" } });
    vi.advanceTimersByTime(2000);
    emit("session.tool.failed", { id: "t", error: { type: "x", message: "no such file" } });
    emit("session.step.ended", { tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 300 } }, cost: 0.01 });
    emit("session.execution.succeeded");
    expect(lines).toEqual([
      "info [turn] ses_1 prompt sent (p/m, agent build, 2 attachments)",
      "info [turn] ses_1 started",
      "info [turn] ses_1 finished after 2.0 s (p/m, 1 step, 1 tool (1 failed), tokens 100 (+300 cached) in, 25 out, $0.0100)",
    ]);
  });

  it("reports a model that never answers, with the hint once, and stops when it does", () => {
    emit("session.execution.started");
    step();
    vi.advanceTimersByTime(20_000);
    expect(lines.at(-1)).toBe("warn [turn] ses_1 nothing received for 20.0 s, waiting for p/m. Try this.");
    vi.advanceTimersByTime(40_000);
    expect(lines.at(-1)).toBe("warn [turn] ses_1 nothing received for 1 min 0 s, waiting for p/m");
    emit("session.text.delta");
    emit("session.execution.succeeded");
    const before = lines.length;
    vi.advanceTimersByTime(3_600_000);
    expect(lines).toHaveLength(before);
  });

  it("also watches the steps after the first, and the time before any step is announced", () => {
    turns.promptSent(S, { model: "p/m", files: 0 });
    emit("session.execution.started");
    vi.advanceTimersByTime(20_000);
    expect(lines.at(-1)).toContain("nothing received for 20.0 s, waiting for p/m");
    step();
    emit("session.tool.called", { id: "t" });
    vi.advanceTimersByTime(600_000);
    emit("session.tool.success", { id: "t" });
    emit("session.step.ended");
    const before = lines.length;
    vi.advanceTimersByTime(20_000);
    expect(lines).toHaveLength(before + 1);
  });

  it("measures silence from the last data received, not from the start", () => {
    emit("session.execution.started");
    step();
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(10_000);
      emit("session.text.delta");
    }
    expect(lines.filter((l) => l.startsWith("warn"))).toEqual([]);
    vi.advanceTimersByTime(20_000);
    expect(lines.filter((l) => l.startsWith("warn"))).toHaveLength(1);
  });

  it("reports a prompt that starts no turn, but not a queued, failed or stopped one", () => {
    turns.promptSent(S, { files: 0, delivery: "queue" });
    vi.advanceTimersByTime(60_000);
    turns.promptSent(S, { files: 0 });
    turns.promptFailed(S);
    vi.advanceTimersByTime(60_000);
    emit("session.execution.started");
    turns.stopped(S);
    vi.advanceTimersByTime(60_000);
    expect(lines.filter((l) => l.startsWith("warn"))).toEqual([]);
    emit("session.execution.interrupted");
    turns.promptSent(S, { files: 0 });
    vi.advanceTimersByTime(20_000);
    expect(lines.at(-1)).toContain("waiting for OpenCode to start the turn");
  });

  it("does not call it silence while a tool runs or the user is asked", () => {
    emit("session.execution.started");
    step();
    emit("permission.asked", { id: "r", action: "bash", resources: ["rm PRIVATE"] });
    vi.advanceTimersByTime(600_000);
    emit("permission.replied", { requestID: "r", reply: "once" });
    expect(lines.slice(-2)).toEqual(["info [turn] ses_1 asks permission: bash", "info [turn] ses_1 permission answered: once"]);
  });

  it("explains retries and failures, counting a retried step once", () => {
    emit("session.execution.started", {}, true);
    step();
    emit("session.retry.scheduled", {
      attempt: 2,
      at: Date.now() + 2000,
      error: { type: "provider.transport", message: "connect ECONNREFUSED" },
    });
    step();
    emit("session.execution.failed", { error: { type: "provider.auth", message: "bad key" } });
    expect(lines.slice(1)).toEqual([
      "warn [turn] subagent ses_1 p/m failed, attempt 2 in 2.0 s: provider.transport: connect ECONNREFUSED",
      "error [turn] subagent ses_1 failed after 0 ms (p/m, 1 step): provider.auth: bad key",
    ]);
  });

  it("forgets its turns when the stream closes", () => {
    emit("session.execution.started");
    step();
    turns.reset();
    vi.advanceTimersByTime(600_000);
    expect(lines).toEqual(["info [turn] ses_1 started"]);
  });
});
