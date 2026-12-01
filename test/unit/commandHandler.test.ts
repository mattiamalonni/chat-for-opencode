import { describe, expect, it, vi } from "vitest";

import type { WebviewMessage } from "../../src/shared/protocol";
import { ChatCommandHandler, IMPLEMENT_PLAN_PROMPT, type CommandHandlerHooks } from "../../src/chat/commandHandler";
import { ExecutionStateService } from "../../src/chat/executionState";
import { COMPAT_DISMISSED_KEY, CONTRACT_DISMISSED_KEY, WHATS_NEW_SEEN_KEY } from "../../src/chat/storageKeys";

function setup(overrides: Partial<CommandHandlerHooks> = {}) {
  const update = vi.fn(async () => undefined);
  const client = {
    interrupt: vi.fn(async () => ({ interrupted: true })),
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
    setAutoApprove: vi.fn(async () => undefined),
    dropFiles: vi.fn(async () => undefined),
    pickFiles: vi.fn(async () => undefined),
    openFile: vi.fn(async () => undefined),
    openToolFile: vi.fn(async () => undefined),
    openAttachment: vi.fn(async () => undefined),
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
    usePrompt: vi.fn(async () => undefined),
    fileIcons: { resolve: vi.fn(async () => ({ icons: {}, fonts: {}, reset: false })) },
    diffs: { open: vi.fn(async () => undefined), openCombined: vi.fn(async () => undefined) },
    workspaceState: { get: vi.fn(() => ({})), update } as never,
    globalState: { get: vi.fn(), update } as never,
    extensionVersion: "0.5.4",
    t: (message: string) => message,
    confirmDanger: vi.fn(async () => undefined),
    copyToClipboard: vi.fn(async () => undefined),
    getWorkspaces: () => [],
    log: vi.fn(),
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

  it("archives the open session, replaces it and refreshes the archive view", async () => {
    const { handler, hooks, client } = setup();
    await handler.handle(msg({ type: "archiveSession", id: "s1", archived: true }));
    expect(client.archiveSession).toHaveBeenCalledWith("s1", true);
    expect(hooks.sessionList.forget).toHaveBeenCalledWith(["s1"]);
    expect(hooks.newSession).toHaveBeenCalledTimes(1);
    expect(hooks.post).toHaveBeenCalledWith({ type: "archivedSessions", items: [{ id: "old", title: "Old", updated: 1 }] });
  });

  it("hands a plan over to the build agent and asks it to implement it", async () => {
    const { handler, hooks, client } = setup();
    await handler.handle(msg({ type: "implementPlan" }));
    expect(client.switchAgent).toHaveBeenCalledWith("s1", "build");
    expect(hooks.catalog.selectAgent).toHaveBeenCalledWith("build");
    expect(hooks.send).toHaveBeenCalledWith(IMPLEMENT_PLAN_PROMPT, [], []);
  });

  it("lists MCP servers and the project's saved permissions, and refreshes after a change", async () => {
    const { handler, hooks, client } = setup();
    await handler.handle(msg({ type: "toolsPanel" }));
    expect(client.savedPermissions).toHaveBeenCalledWith("prj");
    const panel = {
      type: "toolsPanel",
      mcp: [{ name: "github", status: "connected" }],
      permissions: [{ id: "per_1", action: "shell", resource: "npm test", created: 1 }],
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

  it("restores an archived session into the main list", async () => {
    const { handler, hooks, client } = setup();
    await handler.handle(msg({ type: "archiveSession", id: "old", archived: false }));
    expect(client.archiveSession).toHaveBeenCalledWith("old", false);
    expect(hooks.sessionList.forget).not.toHaveBeenCalled();
    expect(hooks.newSession).not.toHaveBeenCalled();
    expect(hooks.refreshSessions).toHaveBeenCalledTimes(1);
  });

  it("shows what's new once after an update, and remembers the dismissal", async () => {
    const seen = new Map<string, string>([[WHATS_NEW_SEEN_KEY, "0.5.4"]]);
    const globalState = { get: vi.fn((key: string) => seen.get(key)), update: vi.fn(async (k: string, v: string) => void seen.set(k, v)) };
    const { handler, hooks } = setup({
      extensionVersion: "0.6.0",
      changelogUrl: "https://example.test/CHANGELOG.md",
      globalState: globalState as never,
    });
    await handler.handle(msg({ type: "ready" }));
    expect(hooks.post).toHaveBeenCalledWith(
      expect.objectContaining({ type: "whatsNew", version: "0.6.0", changelogUrl: "https://example.test/CHANGELOG.md" }),
    );
    await handler.handle(msg({ type: "dismissWhatsNew" }));
    expect(seen.get(WHATS_NEW_SEEN_KEY)).toBe("0.6.0");
    (hooks.post as ReturnType<typeof vi.fn>).mockClear();
    await handler.handle(msg({ type: "ready" }));
    expect(hooks.post).not.toHaveBeenCalledWith(expect.objectContaining({ type: "whatsNew" }));
  });

  it("announces everything shipped to an install that never recorded a version", async () => {
    const globalState = { get: vi.fn(() => undefined), update: vi.fn() };
    const { handler, hooks } = setup({ extensionVersion: "0.6.0", globalState: globalState as never });
    await handler.handle(msg({ type: "ready" }));
    const sent = (hooks.post as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]).find((m) => m.type === "whatsNew");
    expect(sent.items.map((i: { id: string }) => i.id)).toEqual(["tools", "usage", "btw", "sessions"]);
  });

  it("stays quiet while the running version ships no highlight", async () => {
    const { handler, hooks } = setup();
    await handler.handle(msg({ type: "ready" }));
    expect(hooks.post).not.toHaveBeenCalledWith(expect.objectContaining({ type: "whatsNew" }));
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
});
