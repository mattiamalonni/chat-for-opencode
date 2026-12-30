import { describe, expect, it, vi } from "vitest";

import type { WebviewMessage } from "../../src/shared/protocol";
import { ChatCommandHandler, IMPLEMENT_PLAN_PROMPT, VERIFY_CHANGES_PROMPT, type CommandHandlerHooks } from "../../src/chat/commandHandler";
import { ExecutionStateService } from "../../src/chat/executionState";
import { COMPAT_DISMISSED_KEY, CONTRACT_DISMISSED_KEY } from "../../src/chat/storageKeys";

function setup(overrides: Partial<CommandHandlerHooks> = {}) {
  const update = vi.fn(async () => undefined);
  const client = {
    interrupt: vi.fn(async () => ({ interrupted: true })),
    renameSession: vi.fn(async () => undefined),
    messages: vi.fn(async (): Promise<unknown[]> => []),
    switchModel: vi.fn(async () => undefined),
    getSession: vi.fn(async () => ({ id: "s1", time: {} })),
    deleteSession: vi.fn(async () => undefined),
    setInboxDelivery: vi.fn(async () => undefined),
    archiveSession: vi.fn(async () => undefined),
    switchAgent: vi.fn(async () => undefined),
    mcpServers: vi.fn(async () => [{ name: "github", status: "connected" }]),
    projectId: vi.fn(async () => "prj"),
    savedPermissions: vi.fn(async () => [{ id: "per_1", action: "shell", resource: "npm test", created: 1 }]),
    removeSavedPermission: vi.fn(async () => undefined),
    setMcpConnected: vi.fn(async () => undefined),
    cancelJob: vi.fn(async () => undefined),
    sessionStats: vi.fn(async () => null),
    pendingInputSessions: vi.fn(async () => ({ permissions: new Set<string>(), forms: new Set<string>() })),
    reloadConfig: vi.fn(async () => undefined),
    plugins: vi.fn(async () => [{ name: "opencode-wakatime", kind: "package", status: "active", outdated: true }]),
    checkPlugins: vi.fn(async () => []),
    updatePlugins: vi.fn(async () => undefined),
  };
  const hooks: CommandHandlerHooks = {
    getClient: () => client as never,
    getSessionId: () => "s1",
    getFolder: () => undefined,
    getStatus: () => "connected",
    clearFailedPrompt: vi.fn(),
    post: vi.fn(),
    postInit: vi.fn(),
    postConnection: vi.fn(),
    postDrafts: vi.fn(),
    postLocalIdle: vi.fn(),
    connect: vi.fn(async () => undefined),
    loadAll: vi.fn(async () => undefined),
    refreshCatalog: vi.fn(async () => undefined),
    loadSession: vi.fn(async () => undefined),
    send: vi.fn(async () => true),
    fillPromptVariables: vi.fn(async (text: string) => text.replace("$diff", "DIFF@SEND")),
    newSession: vi.fn(async () => undefined),
    saveDraft: vi.fn(async () => undefined),
    refreshSessions: vi.fn(async () => undefined),
    loadMoreSessions: vi.fn(async () => undefined),
    setSessionLayout: vi.fn(async () => undefined),
    setAutoApprove: vi.fn(async () => undefined),
    dropFiles: vi.fn(async () => undefined),
    cancelInbox: vi.fn(async () => undefined),
    pickFiles: vi.fn(async () => undefined),
    openFile: vi.fn(async () => undefined),
    openToolFile: vi.fn(async () => undefined),
    openAttachment: vi.fn(async () => undefined),
    openImage: vi.fn(async () => undefined),
    openLink: vi.fn(async () => undefined),
    runAction: vi.fn(async () => undefined),
    switchFolder: vi.fn(async () => undefined),
    refreshChanges: vi.fn(async () => []),
    syncNow: vi.fn(async () => undefined),
    compact: vi.fn(async () => undefined),
    revertToTurn: vi.fn(async () => undefined),
    forkConversation: vi.fn(async () => true),
    regenerateTurn: vi.fn(async () => undefined),
    refreshInbox: vi.fn(async () => undefined),
    deleteAllSessions: vi.fn(async () => undefined),
    catalog: { selectedModel: { id: "old", providerID: "p" }, selectModel: vi.fn(), selectAgent: vi.fn() },
    sessionList: { forget: vi.fn(), rename: vi.fn(() => true), archived: vi.fn(async () => [{ id: "old", title: "Old", updated: 1 }]) },
    subagents: { snapshot: vi.fn(async () => undefined) },
    execution: new ExecutionStateService(),
    generation: { bump: vi.fn(() => 2), current: vi.fn(() => 2), is: vi.fn(() => true) } as never,
    getFileIndex: () => undefined,
    applyCode: vi.fn(async () => undefined),
    browser: {
      info: vi.fn(() => null),
      detail: vi.fn(() => "detail"),
      apply: vi.fn(async () => undefined),
      setEnabled: vi.fn(async () => undefined),
    },
    undoFile: vi.fn(async () => true),
    usePrompt: vi.fn(async () => undefined),
    fileIcons: { resolve: vi.fn(async () => ({ icons: {}, fonts: {}, reset: false })) },
    diffs: { open: vi.fn(async () => undefined), openCombined: vi.fn(async () => undefined) },
    workspaceState: { get: vi.fn(() => ({})), update } as never,
    globalState: { get: vi.fn(), update } as never,
    t: (message: string) => message,
    confirmDanger: vi.fn(async () => undefined),
    copyToClipboard: vi.fn(async () => undefined),
    supportPrompt: vi.fn(async () => undefined),
    getWorkspaces: () => [],
    log: vi.fn(),
    prefillDraft: vi.fn(),
    ...overrides,
  };
  return { handler: new ChatCommandHandler(hooks), hooks, client, update };
}

const msg = <T extends WebviewMessage["type"]>(value: Extract<WebviewMessage, { type: T }>) => value;

describe("ChatCommandHandler", () => {
  it("posts the initial state and loads an already connected session on ready", async () => {
    const { handler, hooks } = setup();
    await handler.handle(msg({ type: "ready" }));
    expect(hooks.postInit).toHaveBeenCalledTimes(1);
    expect(hooks.postConnection).toHaveBeenCalledTimes(1);
    expect(hooks.postDrafts).toHaveBeenCalledTimes(1);
    expect(hooks.loadAll).toHaveBeenCalledTimes(1);
  });

  it("forwards the session list layout to the settings", async () => {
    const { handler, hooks } = setup();
    await handler.handle(msg({ type: "setSessionLayout", layout: "side" }));
    expect(hooks.setSessionLayout).toHaveBeenCalledWith("side");
  });

  it("archives the open session, replaces it and refreshes the archive view", async () => {
    const { handler, hooks, client } = setup();
    await handler.handle(msg({ type: "archiveSession", id: "s1", archived: true }));
    expect(client.archiveSession).toHaveBeenCalledWith("s1", true);
    expect(hooks.sessionList.forget).toHaveBeenCalledWith(["s1"]);
    expect(hooks.newSession).toHaveBeenCalledTimes(1);
    expect(hooks.post).toHaveBeenCalledWith({ type: "archivedSessions", items: [{ id: "old", title: "Old", updated: 1 }] });
  });

  it("/new opens a new session and sends the rest of the prompt there", async () => {
    const { handler, hooks } = setup();
    await handler.handle(msg({ type: "send", text: "/new  write the tests", attachments: [], context: [] }));
    expect(hooks.newSession).toHaveBeenCalledTimes(1);
    expect(hooks.send).toHaveBeenCalledWith("write the tests", [], [], undefined);
  });

  it("/sponsor opens the support prompt without sending a prompt", async () => {
    const { handler, hooks } = setup();
    await handler.handle(msg({ type: "send", text: "/sponsor", attachments: [], context: [] }));
    expect(hooks.post).toHaveBeenCalledWith({ type: "supportPrompt" });
    expect(hooks.send).not.toHaveBeenCalled();
  });

  it("/rename renames the open session, and gives the text back without a title", async () => {
    const { handler, hooks, client } = setup();
    await handler.handle(msg({ type: "send", text: "/rename Cache bug", attachments: [], context: [] }));
    expect(client.renameSession).toHaveBeenCalledWith("s1", "Cache bug");
    expect(hooks.sessionList.rename).toHaveBeenCalledWith("s1", "Cache bug");

    await handler.handle(msg({ type: "send", text: "/rename", attachments: [], context: [] }));
    expect(client.renameSession).toHaveBeenCalledTimes(1);
    expect(hooks.prefillDraft).toHaveBeenCalledWith("/rename", []);
    expect(hooks.send).not.toHaveBeenCalled();
  });

  it("/undo rolls back the last prompt through the usual confirmation", async () => {
    const confirmDanger = vi.fn(async () => "Roll back");
    const { handler, hooks, client } = setup({ confirmDanger });
    client.messages.mockResolvedValue([
      { id: "u1", type: "user", text: "first", time: { created: 1 } },
      { id: "u2", type: "user", text: "second", time: { created: 2 } },
      { id: "a2", type: "assistant", time: { created: 3 } },
    ]);
    await handler.handle(msg({ type: "send", text: "/undo", attachments: [], context: [] }));
    expect(confirmDanger).toHaveBeenCalledTimes(1);
    expect(hooks.revertToTurn).toHaveBeenCalledWith("s1", "u2", "second", true);
    expect(hooks.send).not.toHaveBeenCalled();
  });

  it("/undo finds the prompt of a turn longer than the latest messages", async () => {
    const { handler, hooks, client } = setup({ confirmDanger: vi.fn(async () => "Roll back") });
    const steps = Array.from({ length: 200 }, (_, i) => ({ id: `a${i}`, type: "assistant", time: { created: i + 2 } }));
    const all = [{ id: "u1", type: "user", text: "long job", time: { created: 1 } }, ...steps];
    client.messages.mockImplementation((async (_id: string, max = 2000) => all.slice(-max)) as never);
    await handler.handle(msg({ type: "send", text: "/undo", attachments: [], context: [] }));
    expect(hooks.revertToTurn).toHaveBeenCalledWith("s1", "u1", "long job", true);
  });

  it("/undo is refused while the agent is working", async () => {
    const { handler, hooks, client } = setup();
    hooks.execution.start("s1");
    await handler.handle(msg({ type: "send", text: "/undo", attachments: [], context: [] }));
    expect(client.messages).not.toHaveBeenCalled();
    expect(hooks.revertToTurn).not.toHaveBeenCalled();
    expect(hooks.prefillDraft).toHaveBeenCalledWith("/undo", []);
  });

  it("leaves local commands alone in a subagent's composer and for look-alike prompts", async () => {
    const { handler, hooks } = setup();
    await handler.handle(msg({ type: "send", text: "/new idea", attachments: [], context: [], sessionId: "child" }));
    await handler.handle(msg({ type: "send", text: "/newer things", attachments: [], context: [] }));
    expect(hooks.newSession).not.toHaveBeenCalled();
    expect(hooks.send).toHaveBeenCalledTimes(2);
  });

  it("hands a plan over to the build agent and asks it to implement it", async () => {
    const { handler, hooks, client } = setup();
    await handler.handle(msg({ type: "implementPlan" }));
    expect(client.switchAgent).toHaveBeenCalledWith("s1", "build");
    expect(hooks.catalog.selectAgent).toHaveBeenCalledWith("build");
    expect(hooks.send).toHaveBeenCalledWith(IMPLEMENT_PLAN_PROMPT, [], []);
  });

  it("asks the agent to check its changes, keeping the agent and model in use", async () => {
    const { handler, hooks, client } = setup();
    await handler.handle(msg({ type: "verifyChanges" }));
    expect(client.switchAgent).not.toHaveBeenCalled();
    expect(hooks.send).toHaveBeenCalledWith(VERIFY_CHANGES_PROMPT, [], []);
  });

  it("lists MCP servers and the project's saved permissions, and refreshes after a change", async () => {
    const { handler, hooks, client } = setup();
    await handler.handle(msg({ type: "toolsPanel" }));
    expect(client.savedPermissions).toHaveBeenCalledWith("prj");
    const panel = {
      type: "toolsPanel",
      mcp: [{ name: "github", status: "connected" }],
      permissions: [{ id: "per_1", action: "shell", resource: "npm test", created: 1 }],
      browser: null,
      plugins: [{ name: "opencode-wakatime", kind: "package", status: "active", outdated: true }],
    };
    expect(hooks.post).toHaveBeenLastCalledWith(panel);

    await handler.handle(msg({ type: "removeSavedPermission", id: "per_1" }));
    expect(client.removeSavedPermission).toHaveBeenCalledWith("per_1");
    await handler.handle(msg({ type: "setMcpConnected", server: "github", connected: false }));
    expect(client.setMcpConnected).toHaveBeenCalledWith("github", false);
    expect(hooks.post).toHaveBeenCalledTimes(3);
  });

  it("reports a list the server cannot give as null instead of failing the panel", async () => {
    const { handler, hooks, client } = setup();
    client.mcpServers.mockRejectedValueOnce(new Error("404"));
    await handler.handle(msg({ type: "toolsPanel" }));
    expect(hooks.post).toHaveBeenLastCalledWith(expect.objectContaining({ type: "toolsPanel", mcp: null }));
  });

  it("cancels a background job and asks for stats over the requested days", async () => {
    const { handler, hooks, client } = setup();
    await handler.handle(msg({ type: "cancelJob", id: "job_1" }));
    expect(client.cancelJob).toHaveBeenCalledWith("job_1");
    await handler.handle(msg({ type: "usageStats", days: 7 }));
    const [from, to] = client.sessionStats.mock.calls[0] as unknown as [number, number];
    expect(to - from).toBe(7 * 86_400_000);
    expect(hooks.post).toHaveBeenLastCalledWith({ type: "usageStats", days: 7, data: null });
  });

  it("reloads the configuration, then refreshes the catalog and the tools panel", async () => {
    const { handler, hooks, client } = setup();
    await handler.handle(msg({ type: "reloadConfig" }));
    expect(hooks.confirmDanger).not.toHaveBeenCalled();
    expect(client.reloadConfig).toHaveBeenCalledTimes(1);
    expect(hooks.post).toHaveBeenCalledWith({ type: "configChanged", changed: false });
    expect(hooks.refreshCatalog).toHaveBeenCalledTimes(1);
    expect(hooks.post).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "toolsPanel",
        plugins: [{ name: "opencode-wakatime", kind: "package", status: "active", outdated: true }],
      }),
    );
  });

  it("turns the browser on only after a yes, and off at once", async () => {
    const { handler, hooks } = setup();
    vi.mocked(hooks.confirmDanger).mockResolvedValueOnce(undefined).mockResolvedValueOnce("Turn On");
    await handler.handle(msg({ type: "setBrowser", enabled: true }));
    expect(hooks.browser.setEnabled).not.toHaveBeenCalled();
    await handler.handle(msg({ type: "setBrowser", enabled: true }));
    expect(hooks.browser.setEnabled).toHaveBeenLastCalledWith(true);
    await handler.handle(msg({ type: "setBrowser", enabled: false }));
    expect(hooks.browser.setEnabled).toHaveBeenLastCalledWith(false);
    expect(hooks.confirmDanger).toHaveBeenCalledTimes(2);
  });

  it("adds the browser again after a reload, and refreshes only a panel that was opened", async () => {
    const { handler, hooks } = setup();
    await handler.refreshToolsPanel();
    expect(hooks.post).not.toHaveBeenCalled();
    await handler.handle(msg({ type: "reloadConfig" }));
    expect(hooks.browser.apply).toHaveBeenCalledWith(true);
    await handler.handle(msg({ type: "toolsPanel" }));
    vi.mocked(hooks.post).mockClear();
    await handler.refreshToolsPanel();
    expect(hooks.post).toHaveBeenCalledWith(expect.objectContaining({ type: "toolsPanel" }));
  });

  it("asks before a reload that would cancel pending requests, and stops on Cancel", async () => {
    const { handler, hooks, client } = setup();
    client.pendingInputSessions.mockResolvedValueOnce({ permissions: new Set(["s1"]), forms: new Set<string>() });
    await handler.handle(msg({ type: "reloadConfig" }));
    expect(hooks.confirmDanger).toHaveBeenCalledTimes(1);
    expect(client.reloadConfig).not.toHaveBeenCalled();
  });

  it("checks and updates plugins, refreshing the panel even when an update fails", async () => {
    const { handler, hooks, client } = setup();
    await handler.handle(msg({ type: "checkPlugins" }));
    expect(client.checkPlugins).toHaveBeenCalledTimes(1);
    client.updatePlugins.mockRejectedValueOnce(new Error("503"));
    await expect(handler.handle(msg({ type: "updatePlugins", targets: ["opencode-wakatime"] }))).rejects.toThrow("503");
    expect(client.updatePlugins).toHaveBeenCalledWith(["opencode-wakatime"]);
    expect(hooks.post).toHaveBeenCalledTimes(2);
  });

  it("refreshes the panel when a plugin check fails, so its buttons work again", async () => {
    const { handler, hooks, client } = setup();
    client.checkPlugins.mockRejectedValueOnce(new Error("offline"));
    await expect(handler.handle(msg({ type: "checkPlugins" }))).rejects.toThrow("offline");
    expect(hooks.post).toHaveBeenCalledWith(expect.objectContaining({ type: "toolsPanel" }));
  });

  it("fills the variables of a library prompt sent with /new", async () => {
    const { handler, hooks } = setup();
    await handler.handle(msg({ type: "send", text: "/new Review $diff", attachments: [], context: [], resolveVariables: true }));
    expect(hooks.send).toHaveBeenCalledWith("Review DIFF@SEND", [], [], undefined);
  });

  it("restores an archived session into the main list", async () => {
    const { handler, hooks, client } = setup();
    await handler.handle(msg({ type: "archiveSession", id: "old", archived: false }));
    expect(client.archiveSession).toHaveBeenCalledWith("old", false);
    expect(hooks.sessionList.forget).not.toHaveBeenCalled();
    expect(hooks.newSession).not.toHaveBeenCalled();
    expect(hooks.refreshSessions).toHaveBeenCalledTimes(1);
  });

  it("releases the composer even when the interrupt request fails", async () => {
    const { handler, hooks } = setup();
    const client = hooks.getClient() as unknown as { interrupt: ReturnType<typeof vi.fn> };
    client.interrupt.mockRejectedValueOnce(new Error("500"));
    await expect(handler.handle(msg({ type: "abort" }))).rejects.toThrow("500");
    // The error is still reported by receive(), but the composer must not stay locked.
    expect(hooks.postLocalIdle).toHaveBeenCalledWith("s1", expect.any(Number));
  });

  it("addresses send and abort to an explicit session, without touching the main composer", async () => {
    const { handler, hooks, client } = setup();
    await handler.handle(msg({ type: "send", text: "continue", attachments: [], context: [], delivery: "steer", sessionId: "child" }));
    expect(hooks.send).toHaveBeenCalledWith("continue", [], [], "steer", "child");

    await handler.handle(msg({ type: "abort", sessionId: "child" }));
    expect(client.interrupt).toHaveBeenCalledWith("child");
    expect(hooks.postLocalIdle).not.toHaveBeenCalled();
    expect(hooks.post).toHaveBeenCalledWith({
      type: "subagentEvent",
      sessionId: "child",
      event: { type: "session.status", data: { sessionID: "child", status: { type: "idle", local: true } } },
    });
  });

  it("fills a library prompt's variables at send time, and only when asked to", async () => {
    const { handler, hooks } = setup();
    await handler.handle({ type: "send", text: "Review $diff", attachments: [], context: [], resolveVariables: true });
    expect(hooks.send).toHaveBeenLastCalledWith("Review DIFF@SEND", [], [], undefined, undefined);
    // Typed by hand (e.g. a shell snippet): `$diff` is left alone.
    await handler.handle({ type: "send", text: "echo $diff", attachments: [], context: [] });
    expect(hooks.send).toHaveBeenLastCalledWith("echo $diff", [], [], undefined, undefined);
    expect(hooks.fillPromptVariables).toHaveBeenCalledTimes(1);
  });

  it("forks the current session without a message id", async () => {
    const { handler, hooks } = setup();
    await handler.handle(msg({ type: "fork" }));
    expect(hooks.forkConversation).toHaveBeenCalledWith();
  });

  it("commits a model only after the server accepts it and restores it on failure", async () => {
    const accepted = setup();
    await accepted.handler.handle(msg({ type: "setModel", model: { id: "new", providerID: "p" } }));
    expect(accepted.client.switchModel).toHaveBeenCalledWith("s1", { id: "new", providerID: "p" });
    expect(accepted.hooks.catalog.selectModel).toHaveBeenCalledWith({ id: "new", providerID: "p" });

    const rejected = setup();
    rejected.client.switchModel.mockRejectedValueOnce(new Error("unsupported"));
    await expect(rejected.handler.handle(msg({ type: "setModel", model: { id: "bad", providerID: "p" } }))).rejects.toThrow("unsupported");
    expect(rejected.hooks.catalog.selectModel).toHaveBeenCalledWith({ id: "old", providerID: "p" });
  });

  it("persists dismissal keys without rebuilding session state", async () => {
    const { handler, hooks, update } = setup();
    await handler.handle(msg({ type: "dismissCompatibility", version: "2.9.0" }));
    await handler.handle(msg({ type: "dismissContract", signature: "sig" }));
    expect(update).toHaveBeenCalledWith(COMPAT_DISMISSED_KEY, "2.9");
    expect(update).toHaveBeenCalledWith(CONTRACT_DISMISSED_KEY, "sig");
    expect(hooks.postConnection).toHaveBeenCalledTimes(1);
  });

  it("delegates privileged actions through hooks instead of touching the controller", async () => {
    const { handler, hooks } = setup();
    await handler.handle(msg({ type: "action", id: "retry" }));
    await handler.handle(msg({ type: "openFile", path: "a.txt" }));
    await handler.handle(msg({ type: "sync" }));
    expect(hooks.runAction).toHaveBeenCalledWith("retry");
    expect(hooks.openFile).toHaveBeenCalledWith("a.txt");
    expect(hooks.syncNow).toHaveBeenCalledTimes(1);
  });

  it("runs the host boundary through hooks (confirmation, clipboard, workspaces)", async () => {
    const confirmed = setup({ confirmDanger: vi.fn(async () => "Delete all") });
    await confirmed.handler.handle(msg({ type: "deleteAllSessions" }));
    expect(confirmed.hooks.deleteAllSessions).toHaveBeenCalledTimes(1);

    const cancelled = setup();
    await cancelled.handler.handle(msg({ type: "deleteAllSessions" }));
    expect(cancelled.hooks.deleteAllSessions).not.toHaveBeenCalled();

    const { handler, hooks } = setup();
    await handler.handle(msg({ type: "copy", text: "hello" }));
    expect(hooks.copyToClipboard).toHaveBeenCalledWith("hello");

    const folder = { uri: { toString: () => "file:///ws" } } as never;
    const selected = setup({ getWorkspaces: () => [folder] });
    await selected.handler.handle(msg({ type: "selectFolder", uri: "file:///ws" }));
    expect(selected.hooks.switchFolder).toHaveBeenCalledWith(folder);
  });

  it("/undo waits for a turn that is asking for permission", async () => {
    const { handler, hooks } = setup();
    hooks.execution.start("s1");
    hooks.execution.observe("permission.asked", "s1", "s1", "p1");
    await handler.handle(msg({ type: "send", text: "/undo", attachments: [], context: [] }));
    expect(hooks.prefillDraft).toHaveBeenCalledWith("/undo", []);
    expect(hooks.confirmDanger).not.toHaveBeenCalled();
  });

  it("/rename and /undo leave attached files in the composer", async () => {
    const files = [{ uri: "file:///a.png", name: "a.png" }] as never;
    const { handler, hooks, client } = setup();
    client.messages.mockResolvedValue([{ id: "m1", type: "user", text: "hi" }]);
    await handler.handle(msg({ type: "send", text: "/rename New title", attachments: files, context: [] }));
    await handler.handle(msg({ type: "send", text: "/undo", attachments: files, context: [] }));
    expect(hooks.prefillDraft).toHaveBeenCalledTimes(2);
    expect(hooks.prefillDraft).toHaveBeenCalledWith("", files);
  });
});
