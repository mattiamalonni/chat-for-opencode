import { describe, expect, it } from "vitest";
import type { ChatState, ToolPart } from "../../src/shared/chatReducer";
import { STRINGS, type StringKey } from "../../src/shared/strings";
import type { ConversationItem } from "../../src/webview/conversationItem";
import {
  describeWork,
  editedFiles,
  failuresOf,
  liveActivity,
  liveTail,
  mergeRepeats,
  standingErrors,
  thoughtTitle,
  stuckCall,
  uncheckedWork,
} from "../../src/webview/work";

const t = (key: StringKey, ...args: (string | number)[]) => STRINGS[key].replace(/\{(\d)\}/g, (_, i) => String(args[Number(i)]));
let id = 0;
const tool = (name: string, input: Record<string, unknown>, status: ToolPart["status"] = "completed"): ToolPart => ({
  kind: "tool",
  key: `k${++id}`,
  id: `t${id}`,
  name,
  status,
  input,
  inputText: "",
  output: [],
});
const items = (...parts: ToolPart[]): ConversationItem[] => parts.map((part) => ({ kind: "tool", key: part.key, part }));

describe("describeWork", () => {
  it("puts edits first, then commands, and names a single file", () => {
    const work = items(
      tool("read", { filePath: "a/b.ts" }),
      tool("shell", { command: "npm test\nmore" }),
      tool("edit", { filePath: "a/b.ts" }),
    );
    expect(describeWork(work, t)).toBe("Edited b.ts · npm test");
    expect(describeWork(work, t, true)).toBe("Edited b.ts · npm test · Read b.ts");
  });

  it("counts what does not fit in a line, and the same file once", () => {
    const work = items(
      tool("edit", { filePath: "a.ts" }),
      tool("write", { filePath: "b.ts" }),
      tool("read", { filePath: "c.ts" }),
      tool("read", { filePath: "c.ts" }),
      tool("shell", { command: "ls" }),
      tool("bash", { command: "pwd" }),
    );
    expect(describeWork(work, t, true)).toBe("Edited 2 files · 2 commands · Read c.ts");
  });

  it("falls back to the names of tools it does not know, even one called like an object method", () => {
    expect(describeWork(items(tool("constructor", {}), tool("webfetch", { url: "https://x" })), t)).toBe("constructor · webfetch");
  });

  it("names the call that failed apart from the rest", () => {
    const work = items(tool("edit", { filePath: "a.ts" }, "error"), tool("shell", { command: "npm test" }));
    expect(failuresOf(work)).toEqual({ count: 1, call: "a.ts" });
    expect(describeWork(work, t)).toBe("npm test");
    expect(editedFiles(work.flatMap((item) => (item.kind === "tool" ? [item.part] : [])))).toEqual([]);
  });

  it("does not blame a call that went well later in the same step", () => {
    const test = { command: "npm test" };
    const work = items(tool("shell", test, "error"), tool("edit", { filePath: "a.ts" }), tool("shell", test));
    expect(failuresOf(work)).toEqual({ count: 0, call: undefined });
    expect(describeWork(work, t)).toBe("Edited a.ts · npm test");
  });

  it("only counts more than one failure", () => {
    const work = items(tool("shell", { command: "a" }, "error"), tool("shell", { command: "b" }, "error"));
    expect(failuresOf(work)).toEqual({ count: 2, call: undefined });
    expect(describeWork(work, t)).toBe("2 commands");
  });
});

describe("standingErrors", () => {
  const failed = (name: string, input: Record<string, unknown>) => tool(name, input, "error");

  it("forgets a call that went well later, here or further on in the turn", () => {
    const test = { command: "npm test", description: "Run the tests" };
    expect(standingErrors(items(failed("shell", test), tool("shell", { command: "npm test", description: "Again" })))).toBe(0);
    expect(standingErrors(items(failed("shell", test)), items(tool("shell", test)))).toBe(0);
    expect(standingErrors(items(failed("edit", { filePath: "a.ts", oldString: "x" }), tool("write", { filePath: "a.ts" })))).toBe(0);
  });

  it("keeps the ones nothing put right", () => {
    const test = { command: "npm test" };
    // Passed before failing, failed again, or a different call altogether.
    expect(standingErrors(items(tool("shell", test), failed("shell", test)))).toBe(1);
    expect(standingErrors(items(failed("shell", test), failed("shell", test)))).toBe(1);
    expect(standingErrors(items(failed("shell", test), failed("shell", { command: "npm run lint" })))).toBe(2);
    expect(standingErrors(items(failed("shell", test), tool("shell", { command: "npm test -- a" })))).toBe(1);
    expect(standingErrors(items(failed("edit", { filePath: "a/x.ts" }), tool("edit", { filePath: "b/x.ts" })))).toBe(1);
  });
});

describe("liveActivity", () => {
  const chat = (parts: unknown[], extra: Partial<ChatState> = {}) =>
    ({ messages: [{ kind: "assistant", id: "m", parts }], permissions: [], forms: [], ...extra }) as unknown as ChatState;

  it("says what is running, being written or waited for", () => {
    const running = tool("shell", { command: "npm test" }, "running");
    expect(liveActivity(chat([running]), t).text).toBe("Running npm test");
    expect(liveActivity(chat([tool("shell", {}, "streaming")]), t).text).toBe("shell");
    expect(liveActivity(chat([{ kind: "text", key: "a", text: "Hi", done: false }]), t).text).toBe(STRINGS.liveWriting);
    expect(liveActivity(chat([tool("read", { filePath: "a.ts" })]), t).text).toBe(STRINGS.thinking);
    expect(liveActivity(chat([running], { permissions: [{ id: "p" }] as never }), t).text).toBe(STRINGS.needsInput);
  });
});

/** A running or finished turn made of these calls, one step each. */
const turnOf = (...parts: ToolPart[]) =>
  ({
    turns: [{ id: "u2", started: 1 }],
    messages: [
      { kind: "user", id: "u1" },
      { kind: "assistant", id: "m0", parts: [tool("edit", { filePath: "old.ts" })] },
      { kind: "user", id: "u2" },
      ...parts.map((part, i) => ({ kind: "assistant", id: `m${i + 1}`, parts: [part] })),
    ],
  }) as unknown as ChatState;
const run = (command: string, exit = 0): ToolPart => ({ ...tool("shell", { command }), metadata: { status: "completed", exit } });
const edit = (filePath: string) => tool("edit", { filePath });

describe("uncheckedWork", () => {
  it("counts a look at the page in the browser, unless it failed or a test did", () => {
    const look = (status?: "error") => tool("headless_browser_snapshot", {}, status);
    expect(uncheckedWork(turnOf(edit("a.html"), look()))).toBeUndefined();
    expect(uncheckedWork(turnOf(look(), edit("a.html")))).toEqual({ files: 1, failed: undefined });
    expect(uncheckedWork(turnOf(edit("a.html"), look("error")))).toEqual({ files: 1, failed: undefined });
    expect(uncheckedWork(turnOf(edit("a.html"), tool("headless_browser_navigate", {})))).toEqual({ files: 1, failed: undefined });
    expect(uncheckedWork(turnOf(edit("a.html"), run("npm test", 1), look()))).toEqual({ files: 1, failed: "npm test" });
  });

  it("speaks up when nothing checked the last edit of this turn", () => {
    expect(uncheckedWork(turnOf(edit("a.ts"), edit("b.ts"), edit("a.ts")))).toEqual({ files: 2, failed: undefined });
    expect(uncheckedWork(turnOf(edit("a.ts"), run("npm test"), edit("b.ts")))).toEqual({ files: 2, failed: undefined });
    expect(uncheckedWork(turnOf(edit("a.ts"), run("git status")))).toEqual({ files: 1, failed: undefined });
  });

  it("names the check that failed, unless it passed later", () => {
    expect(uncheckedWork(turnOf(edit("a.ts"), run("npm test", 1)))).toEqual({ files: 1, failed: "npm test" });
    expect(uncheckedWork(turnOf(edit("a.ts"), run("npm test", 1), run("npm test")))).toBeUndefined();
    expect(uncheckedWork(turnOf(edit("a.ts"), run("npm test", 1), run("npm run lint")))).toEqual({ files: 1, failed: "npm test" });
  });

  it("says nothing without code changes, or when it cannot know", () => {
    expect(uncheckedWork(turnOf(run("ls")))).toBeUndefined();
    expect(uncheckedWork(turnOf(edit("docs/README.md")))).toBeUndefined();
    expect(uncheckedWork(turnOf(tool("edit", { filePath: "a.ts" }, "error")))).toBeUndefined();
    expect(uncheckedWork(turnOf(edit("a.ts"), tool("task", { description: "Run the tests" })))).toBeUndefined();
    expect(
      uncheckedWork(turnOf(edit("a.ts"), { ...tool("shell", { command: "npm test" }), metadata: { status: "running" } })),
    ).toBeUndefined();
    // Text edited after the tests does not make them stale.
    expect(uncheckedWork(turnOf(edit("a.ts"), run("npm test"), edit("CHANGELOG.md")))).toBeUndefined();
  });

  it("keeps the whole turn when a message steered it", () => {
    const chat = turnOf(edit("a.ts"));
    chat.messages.push({ kind: "user", id: "steer" } as never, { kind: "assistant", id: "m9", parts: [run("ls")] } as never);
    expect(uncheckedWork(chat)).toEqual({ files: 1, failed: undefined });
  });
});

describe("stuckCall", () => {
  it("notices the same call failing three times, whatever was tried in between", () => {
    const failing = [run("npm test", 1), edit("a.ts"), run("npm test", 1), edit("a.ts")];
    expect(stuckCall(turnOf(...failing))).toBeUndefined();
    expect(stuckCall(turnOf(...failing, run("npm test", 1)))).toEqual({ call: "npm test", times: 3 });
    // The next attempt is under way: nothing changed yet.
    expect(stuckCall(turnOf(...failing, run("npm test", 1), tool("shell", { command: "npm test" }, "running")))).toEqual({
      call: "npm test",
      times: 3,
    });
  });

  it("starts over after a success and gives up when the agent moved on", () => {
    const fail = () => run("npm test", 1);
    expect(stuckCall(turnOf(fail(), fail(), run("npm test"), fail()))).toBeUndefined();
    expect(stuckCall(turnOf(fail(), fail(), fail(), run("npm test")))).toBeUndefined();
    expect(stuckCall(turnOf(fail(), fail(), fail(), ...Array.from({ length: 8 }, () => run("ls"))))).toBeUndefined();
  });
});

describe("mergeRepeats", () => {
  const merged = (...parts: ToolPart[]) =>
    mergeRepeats(items(...parts)).map((item) => (item.kind === "tool" ? (item.earlier?.length ?? 0) + 1 : 0));
  const run = (command: string, status?: ToolPart["status"]) => tool("shell", { command }, status);

  it("joins only equal calls right after each other", () => {
    expect(merged(run("a"), run("a"), run("b"), run("a"))).toEqual([2, 1, 1]);
    expect(merged(tool("read", { filePath: "a" }), tool("read", { filePath: "a", offset: 9 }))).toEqual([1, 1]);
  });

  it("keeps apart calls that run side by side, and subagents", () => {
    expect(merged(run("a", "running"), run("a"))).toEqual([1, 1]);
    expect(merged(tool("task", { prompt: "x" }), tool("task", { prompt: "x" }))).toEqual([1, 1]);
  });

  it("shows the outcome of the last one under the key of the first", () => {
    const calls = items(run("a", "error"), run("a", "running"));
    const [row] = mergeRepeats(calls);
    expect(row).toMatchObject({ key: (calls[0] as { key: string }).key, part: { status: "running" } });
    expect(liveTail(calls, () => false)).toHaveLength(1);
  });
});

describe("liveTail", () => {
  it("keeps the latest calls, with older ones that run, wait or are being read", () => {
    const calls = items(
      tool("shell", { command: "0" }, "running"),
      ...["1", "2", "3", "4", "5", "6"].map((command) => tool("shell", { command })),
    );
    const shown = (keep: number, held: number) =>
      liveTail(calls, (part) => part.input?.command === String(keep), [(calls[held] as { key: string }).key]).map((item) =>
        calls.indexOf(item),
      );
    expect(shown(1, 2)).toEqual([0, 1, 2, 4, 5, 6]);
    expect(shown(-1, 6)).toEqual([0, 4, 5, 6]);
  });
});

describe("thoughtTitle", () => {
  it.each([
    ["**Checking the reducer**\n\nIt could be stale.", "Checking the reducer"],
    ["## 2. Look at src/work.ts, e.g. the folds. Then run it.", "Look at src/work.ts, e.g. the folds"],
    ["Hmm. Let me see. The test reads `a.txt` twice: why?", "The test reads a.txt twice: why?"],
    ["Ok.", undefined],
    ["", undefined],
  ])("%j", (text, title) => expect(thoughtTitle(text)).toBe(title));
});
