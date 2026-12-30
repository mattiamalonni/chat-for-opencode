import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  l10n: { t: (s: string) => s },
  workspace: { getConfiguration: () => ({ get: (_key: string, fallback?: unknown) => fallback }) },
}));

import { ExecutionStateService } from "../../src/chat/executionState";
import { ChatLifecycle } from "../../src/chat/lifecycle";
import { WebviewMessageQueue } from "../../src/chat/messageQueue";
import { createControllerState } from "../../src/chat/services/controllerState";
import { ChatPromptActions, type PromptActionDeps } from "../../src/chat/services/promptActions";
import type { Attachment, HostMessage, WebviewMessage } from "../../src/shared/protocol";

const FILES = [{ uri: "data:text/plain;base64,eA==", name: "x.txt", mime: "text/plain" }] as unknown as Attachment[];

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function setup(sessionId: string | undefined = "s1") {
  const state = createControllerState();
  state.sessionId = sessionId;
  state.folder = { uri: { toString: () => "file:///w", fsPath: "/w" } } as never;
  const execution = new ExecutionStateService();
  execution.ensureSession(sessionId);
  const posted: HostMessage[] = [];
  const client = {
    askAside: vi.fn(async () => ({ text: "because", cost: 1 })),
    command: vi.fn(async () => undefined),
    compact: vi.fn(async () => undefined),
    createSession: vi.fn(async () => ({ id: "new" })),
    forkSession: vi.fn(async () => ({ id: "fork", title: "Fork" })),
    getSession: vi.fn(async (id: string) => ({ id })),
    interrupt: vi.fn(async () => true),
    messages: vi.fn(async (): Promise<unknown[]> => []),
    promptFiles: vi.fn(async (): Promise<unknown[]> => []),
    inbox: vi.fn(async (): Promise<unknown[]> => []),
    cancelInbox: vi.fn(async () => undefined),
    prompt: vi.fn(async (): Promise<unknown> => ({ id: "msg" })),
    revertClear: vi.fn(async () => undefined),
    revertCommit: vi.fn(async () => undefined),
    revertStage: vi.fn(async () => undefined),
    shell: vi.fn(async () => undefined),
    waitIdle: vi.fn(async () => undefined),
  };
  let current: unknown = client;
  const deps = {
    state,
    execution,
    lifecycle: new ChatLifecycle(),
    catalog: { commands: [{ name: "review" }], mentionAgents: [], selectedAgent: "build" },
    sessionList: { addFork: vi.fn() },
    prompts: { template: (id: string) => (id === "known" ? "Explain $selection" : undefined) },
    fileActions: { noticeTooLarge: vi.fn(), noticeUnreadable: vi.fn(), restoreFiles: vi.fn(async (files: unknown[]) => files) },
    draftActions: { save: vi.fn(async () => undefined) },
    sessionService: {
      loadSession: vi.fn(async (info: { id: string }) => {
        state.sessionId = info.id;
        execution.ensureSession(info.id);
      }),
    },
    output: { info: vi.fn(), warn: vi.fn() },
    turns: { promptSent: vi.fn(), promptFailed: vi.fn() },
    learnSession: vi.fn(),
    getClient: () => current,
    getServer: () => undefined,
    connect: vi.fn(async () => undefined),
    prefillDraft: vi.fn(),
    offerBrowser: vi.fn(async (_text: string, _wait: boolean) => true),
    beforePrompt: vi.fn(async () => undefined),
    unsavedText: vi.fn((_uri: string): string | undefined => undefined),
    post: (message: HostMessage) => posted.push(message),
  };
  return {
    actions: new ChatPromptActions(deps as unknown as PromptActionDeps),
    deps,
    client,
    state,
    execution,
    posted,
    disconnect: () => {
      current = undefined;
    },
    notices: () => posted.flatMap((m) => (m.type === "notice" ? [m.error] : [])),
    asides: () => posted.flatMap((m) => (m.type === "aside" ? [m.aside.state] : [])),
  };
}

describe("ChatPromptActions: sending", () => {
  it("sets the rules of the browser before the prompt goes", async () => {
    const t = setup();
    expect(await t.actions.send("hello", [], [])).toBe(true);
    expect(t.deps.beforePrompt).toHaveBeenCalledTimes(1);
    expect(t.deps.beforePrompt.mock.invocationCallOrder[0]).toBeLessThan(t.client.prompt.mock.invocationCallOrder[0]);
  });

  it("gives the prompt back when the user thinks again about the browser", async () => {
    const t = setup();
    t.deps.offerBrowser.mockResolvedValueOnce(false);
    expect(await t.actions.send("open example.com in the browser", FILES, [])).toBe(false);
    expect(t.client.prompt).not.toHaveBeenCalled();
    expect(t.deps.prefillDraft).toHaveBeenCalledWith("open example.com in the browser", FILES);
    expect(t.execution.state.status).toBe("idle");
  });

  it("does not hold the chat for a queued message, and asks nothing for a subagent", async () => {
    const t = setup();
    await t.actions.send("open example.com in the browser", [], [], "queue");
    expect(t.deps.offerBrowser).toHaveBeenLastCalledWith("open example.com in the browser", false);
    await t.actions.send("open example.com in the browser", [], [], undefined, "ses_child");
    expect(t.deps.offerBrowser).toHaveBeenCalledTimes(1);
  });

  it("sends a prompt with its files to the open session", async () => {
    const t = setup();
    expect(await t.actions.send("hi", FILES, [])).toBe(true);
    expect(t.client.prompt).toHaveBeenCalledWith("s1", "hi", [expect.objectContaining({ name: "x.txt" })], undefined, expect.anything());
    expect(t.execution.state.status).toBe("running");
  });

  it("creates a session for the first prompt and keeps its turn running", async () => {
    const t = setup(undefined);
    t.state.sessionId = undefined;
    expect(await t.actions.send("hi", [], [])).toBe(true);
    expect(t.deps.learnSession).toHaveBeenCalledWith({ id: "new" });
    expect(t.client.prompt.mock.calls[0]).toEqual(expect.arrayContaining(["new", "hi"]));
    expect(t.execution.state).toEqual({ status: "running", sessionId: "new" });
  });

  it("still sends the first prompt when another chat is opened while its session is created", async () => {
    const t = setup(undefined);
    t.state.sessionId = undefined;
    t.deps.sessionService.loadSession.mockImplementationOnce(async () => {
      // The "New session" button of the title bar does not wait for the prompt.
      t.deps.lifecycle.generations.load.bump();
      t.execution.reset();
    });
    expect(await t.actions.send("hi", [], [])).toBe(true);
    expect(t.client.prompt.mock.calls[0]).toEqual(expect.arrayContaining(["new", "hi"]));
    expect(t.execution.state.status).toBe("idle");
  });

  it("sends the selected lines as the editor shows them, not as they were last saved", async () => {
    const t = setup();
    t.deps.unsavedText.mockImplementation((uri: string) => (uri.includes("/a.ts") ? "one\ntwo\nthree" : undefined));
    const selection = { id: "s", kind: "selection" as const, uri: "file:///w/a.ts?start=2&end=2", label: "a.ts:2" };
    const saved = { ...selection, uri: "file:///w/b.ts?start=2&end=2", label: "b.ts:2" };
    const whole = { id: "f", kind: "file" as const, uri: "file:///w/a.ts", label: "a.ts" };
    await t.actions.send("hi", [], [selection, saved, whole]);
    const files = (t.client.prompt.mock.calls[0] as unknown[])[2] as Array<{ uri: string }>;
    expect(files.map((f) => f.uri)).toEqual([`data:text/plain;base64,${Buffer.from("two").toString("base64")}`, saved.uri, whole.uri]);
  });

  it("interrupts first when steering, and routes server commands", async () => {
    const t = setup();
    await t.actions.send("/review src", [], [], "steer");
    expect(t.client.interrupt).toHaveBeenCalledWith("s1");
    expect(t.client.command).toHaveBeenCalledWith("s1", "review", "src", [], "steer");
    expect(t.client.prompt).not.toHaveBeenCalled();
  });

  it("gives a failed prompt back and offers a retry", async () => {
    const t = setup();
    t.client.prompt.mockRejectedValueOnce(new Error("boom"));
    expect(await t.actions.send("hi", FILES, [])).toBe(false);
    expect(t.deps.draftActions.save).toHaveBeenCalledWith("s1", "hi");
    expect(t.state.failedPrompt).toMatchObject({ text: "hi", sessionId: "s1" });
    expect(t.notices()[0]).toMatchObject({ kind: "promptFailed", detail: "boom", actions: ["retry", "reconnect", "showLogs"] });
    expect(t.execution.state.status).toBe("failed");
  });

  it("keeps a failed prompt in its own session after the user opened another one", async () => {
    const t = setup();
    const request = deferred<unknown>();
    t.client.prompt.mockReturnValueOnce(request.promise);
    const sending = t.actions.send("for s1", FILES, []);
    await flush();
    t.state.sessionId = "s2";
    t.execution.ensureSession("s2");
    request.reject(new Error("boom"));
    expect(await sending).toBe(false);
    expect(t.deps.draftActions.save).toHaveBeenCalledWith("s1", "for s1");
    expect(t.posted).toContainEqual(expect.objectContaining({ type: "draftRestored", sessionId: "s1", text: "for s1" }));
    // Retry would send to the session now open.
    expect(t.state.failedPrompt).toBeUndefined();
    expect(t.notices()[0].actions).toEqual(["showLogs"]);
    expect(t.execution.state).toEqual({ status: "idle", sessionId: "s2" });
  });

  it("restores the prompt when there is no connection", async () => {
    const t = setup();
    t.disconnect();
    expect(await t.actions.send("hi", [], [])).toBe(false);
    expect(t.deps.connect).toHaveBeenCalledTimes(1);
    expect(t.state.failedPrompt?.text).toBe("hi");
  });

  it("reports a failed subagent prompt without touching the main composer", async () => {
    const t = setup();
    t.client.prompt.mockRejectedValueOnce(new Error("boom"));
    expect(await t.actions.send("hi", [], [], undefined, "child")).toBe(false);
    expect(t.notices()[0]).toMatchObject({ kind: "requestFailed", detail: "boom" });
    expect(t.deps.draftActions.save).not.toHaveBeenCalled();
    expect(t.execution.state.status).toBe("idle");
  });

  it("fills the composer from the prompt library", async () => {
    const t = setup();
    await t.actions.usePrompt("known");
    expect(t.deps.prefillDraft).toHaveBeenCalledWith("Explain $selection", [], true);
    await t.actions.usePrompt("missing");
    expect(t.deps.output.warn).toHaveBeenCalled();
  });
});

describe("ChatPromptActions: local commands", () => {
  it("answers /btw without holding back a later Stop", async () => {
    const t = setup();
    const answer = deferred<{ text: string; cost: number }>();
    t.client.askAside.mockReturnValueOnce(answer.promise);
    const queue = new WebviewMessageQueue();
    void queue.run({ type: "send" } as WebviewMessage, async () => void (await t.actions.send("/btw why?", [], [])));
    await queue.run({ type: "abort" } as WebviewMessage, async () => void (await t.client.interrupt()));
    expect(t.client.interrupt).toHaveBeenCalledTimes(1);
    expect(t.asides()).toEqual(["loading"]);
    answer.resolve({ text: "because", cost: 1 });
    await flush();
    expect(t.asides()).toEqual(["loading", "done"]);
  });

  it("shows a failed or disconnected side question on its card", async () => {
    const t = setup();
    t.client.askAside.mockRejectedValueOnce(new Error("boom"));
    expect(await t.actions.askAside("s1", "why?")).toBe(false);
    t.disconnect();
    expect(await t.actions.askAside("s1", "why?")).toBe(false);
    expect(t.asides()).toEqual(["loading", "error", "loading", "error"]);
  });

  it("gives /btw back when there is nothing to ask", async () => {
    const t = setup();
    expect(await t.actions.send("/btw", FILES, [])).toBe(false);
    expect(t.deps.prefillDraft).toHaveBeenCalledWith("/btw", FILES);
  });

  it.each(["/compact", "/fork", "/btw why?"])("%s leaves attached files in the composer", async (command) => {
    const t = setup();
    expect(await t.actions.send(command, FILES, [])).toBe(true);
    expect(t.deps.prefillDraft).toHaveBeenCalledExactlyOnceWith("", FILES);
  });

  it.each(["/compact", "/fork"])("%s sends the rest of the prompt with its files", async (command) => {
    const t = setup();
    expect(await t.actions.send(`${command} go on`, FILES, [])).toBe(true);
    const target = command === "/fork" ? "fork" : "s1";
    expect(t.client.prompt).toHaveBeenCalledWith(target, "go on", [expect.anything()], undefined, expect.anything());
    expect(t.deps.prefillDraft).not.toHaveBeenCalled();
  });

  it.each(["/compact", "/fork"])("%s is refused while a turn runs or waits for permission", async (command) => {
    const t = setup();
    t.execution.start("s1");
    expect(await t.actions.send(command, [], [])).toBe(false);
    t.execution.observe("permission.asked", "s1", "s1", "p1");
    expect(await t.actions.send(command, [], [])).toBe(false);
    expect(t.client.compact).not.toHaveBeenCalled();
    expect(t.client.forkSession).not.toHaveBeenCalled();
    expect(t.deps.prefillDraft).toHaveBeenCalledTimes(2);
  });

  it("reports a compaction or fork the server rejected", async () => {
    const t = setup();
    t.client.compact.mockRejectedValueOnce(new Error("no"));
    t.client.forkSession.mockRejectedValueOnce(new Error("no"));
    expect(await t.actions.compact()).toBe(false);
    expect(await t.actions.forkConversation()).toBe(false);
    expect(t.notices().map((n) => n.detail)).toEqual(["no", "no"]);
  });

  it("runs !commands in the session, and gives a failed one back", async () => {
    const t = setup();
    expect(await t.actions.send("! ls -la", [], [])).toBe(true);
    expect(t.client.shell).toHaveBeenCalledWith("s1", "ls -la");
    t.client.shell.mockRejectedValueOnce(new Error("archived"));
    await t.actions.send("!ls", FILES, []);
    await vi.waitFor(() => expect(t.deps.prefillDraft).toHaveBeenCalledWith("!ls", FILES));
    expect(t.notices()).toHaveLength(1);
  });

  it("does not wait for a !command that keeps running", async () => {
    const t = setup();
    t.client.shell.mockReturnValueOnce(new Promise(() => {}));
    const sent = t.actions.send("!npm run dev", [], []);
    expect(await Promise.race([sent, new Promise((r) => setTimeout(() => r("still waiting"), 50))])).toBe(true);
  });

  it("does not offer a !command again when only its connection dropped", async () => {
    const t = setup();
    const ran = { id: "m1", type: "shell", command: "make" };
    t.client.messages.mockResolvedValueOnce([]).mockResolvedValue([ran]);
    t.client.shell.mockRejectedValueOnce(new Error("socket closed"));
    await t.actions.send("!make", [], []);
    await vi.waitFor(() => expect(t.deps.output.warn).toHaveBeenCalled());
    expect(t.deps.prefillDraft).not.toHaveBeenCalled();
    expect(t.notices()).toEqual([]);
  });

  it("returns a refused !command to its own chat after another one was opened", async () => {
    const t = setup();
    const shell = deferred<undefined>();
    t.client.shell.mockReturnValueOnce(shell.promise);
    await t.actions.send("!ls", [], []);
    t.state.sessionId = "s2";
    shell.reject(new Error("archived"));
    await vi.waitFor(() => expect(t.notices()).toHaveLength(1));
    expect(t.deps.prefillDraft).not.toHaveBeenCalled();
    expect(t.deps.draftActions.save).toHaveBeenCalledWith("s1", "!ls");
  });
});

describe("ChatPromptActions: rollback", () => {
  it("stages, commits and reloads, then returns the prompt", async () => {
    const t = setup();
    await t.actions.revertToTurn("s1", "m1", "again", true);
    expect(t.client.revertStage).toHaveBeenCalledWith("s1", "m1", true);
    expect(t.client.revertCommit).toHaveBeenCalledWith("s1");
    expect(t.posted).toContainEqual({ type: "reverted", sessionId: "s1", text: "again" });
  });

  it("restores the staged files when the commit fails", async () => {
    const t = setup();
    t.client.revertCommit.mockRejectedValueOnce(new Error("busy"));
    await expect(t.actions.revertToTurn("s1", "m1", "again", true)).rejects.toThrow("busy");
    expect(t.client.revertClear).toHaveBeenCalledWith("s1");
    expect(t.posted.some((m) => m.type === "reverted")).toBe(false);
  });

  it("sends a regenerated prompt with the files the server kept, and gives them back after a rollback", async () => {
    const t = setup();
    t.client.promptFiles.mockResolvedValue(FILES);
    await t.actions.regenerateTurn("s1", "m1", "again", []);
    expect(t.client.prompt).toHaveBeenCalledWith("s1", "again", [expect.objectContaining({ name: "x.txt" })], undefined, expect.anything());
    await t.actions.revertToTurn("s1", "m1", "again", true);
    expect(t.posted).toContainEqual({ type: "reverted", sessionId: "s1", text: "again", attachments: FILES });
  });

  it("falls back to the files the chat knows when the server's cannot be read", async () => {
    const t = setup();
    t.client.promptFiles.mockRejectedValue(new Error("gone"));
    await t.actions.regenerateTurn("s1", "m1", "again", FILES);
    expect(t.client.prompt).toHaveBeenCalledWith("s1", "again", [expect.objectContaining({ name: "x.txt" })], undefined, expect.anything());
  });

  it("gives back the files of a queued prompt only when it is edited", async () => {
    const t = setup();
    t.client.inbox.mockResolvedValue([{ id: "q1", type: "user", payload: { text: "later", files: FILES } }]);
    await t.actions.cancelInbox("s1", "q1", false);
    expect(t.posted).toEqual([]);
    await t.actions.cancelInbox("s1", "q1", true);
    expect(t.client.cancelInbox).toHaveBeenCalledTimes(2);
    expect(t.posted).toEqual([{ type: "prefillDraft", sessionId: "s1", text: "", attachments: FILES }]);
  });

  it("does not lose the prompt when another chat is opened during the rollback", async () => {
    const t = setup();
    const open = () => {
      t.deps.lifecycle.generations.load.bump();
      t.state.sessionId = "s2";
      return Promise.resolve(undefined);
    };
    t.client.revertCommit.mockImplementationOnce(open);
    await t.actions.revertToTurn("s1", "m1", "again", false);
    expect(t.posted).toContainEqual({ type: "reverted", sessionId: "s1", text: "again" });

    t.state.sessionId = "s1";
    t.client.revertCommit.mockImplementationOnce(open);
    await t.actions.regenerateTurn("s1", "m1", "retry", []);
    expect(t.client.prompt).toHaveBeenCalledWith("s1", "retry", [], undefined, expect.anything());
  });

  it("gives a regenerated prompt back when it cannot be sent to the chat left behind", async () => {
    const t = setup();
    t.client.revertCommit.mockImplementationOnce(async () => void (t.state.sessionId = "s2"));
    t.client.prompt.mockRejectedValueOnce(new Error("boom"));
    await t.actions.regenerateTurn("s1", "m1", "retry", []);
    expect(t.posted).toContainEqual({ type: "draftRestored", sessionId: "s1", text: "retry" });
  });

  it("returns the prompt when the chat cannot be read again after the rollback", async () => {
    const t = setup();
    t.client.getSession.mockRejectedValueOnce(new Error("offline"));
    await t.actions.revertToTurn("s1", "m1", "again", false);
    expect(t.posted).toContainEqual({ type: "reverted", sessionId: "s1", text: "again" });
  });

  it("regenerates by dropping the reply and sending the prompt again", async () => {
    const t = setup();
    await t.actions.regenerateTurn("s1", "m1", "again", []);
    expect(t.client.revertStage).toHaveBeenCalledWith("s1", "m1", false);
    expect(t.client.prompt).toHaveBeenCalledWith("s1", "again", [], undefined, expect.anything());
  });
});
