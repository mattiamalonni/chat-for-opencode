import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  l10n: { t: (s: string) => s },
  env: { openExternal: vi.fn(async () => true) },
  workspace: {
    isTrusted: true,
    getConfiguration: () => ({ get: (_key: string, fallback?: unknown) => fallback }),
    openTextDocument: vi.fn(async (uri: unknown) => ({ uri })),
  },
  window: {
    showInformationMessage: vi.fn(async () => undefined),
    showTextDocument: vi.fn(async () => ({ revealRange: vi.fn() })),
  },
  commands: { executeCommand: vi.fn(async () => undefined) },
  Uri: {
    parse: (value: string) => ({ fsPath: value, toString: () => value, with: () => ({ fsPath: value }) }),
    file: (value: string) => ({ fsPath: value, toString: () => value, with: () => ({ fsPath: value }) }),
    joinPath: (_base: unknown, ...parts: string[]) => ({ fsPath: parts.join("/"), toString: () => parts.join("/") }),
  },
  Position: class {
    constructor(
      readonly line: number,
      readonly character: number,
    ) {}
  },
  Selection: class {
    constructor(
      readonly start: unknown,
      readonly end: unknown,
    ) {}
  },
  Range: class {
    constructor(
      readonly start: unknown,
      readonly end: unknown,
    ) {}
  },
  TextEditorRevealType: { InCenter: 1 },
}));

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createControllerState } from "../../src/chat/services/controllerState";
import { ChatDraftActions } from "../../src/chat/services/draftActions";
import { ChatFileActions } from "../../src/chat/services/fileActions";
import { ChatPermissionActions } from "../../src/chat/services/permissionActions";
import { ChatRefreshActions } from "../../src/chat/services/refreshActions";
import { ChatServerActions } from "../../src/chat/services/serverActions";

describe("extracted controller services", () => {
  it("createControllerState starts from an idle, empty snapshot", () => {
    const state = createControllerState();
    expect(state).toMatchObject({
      status: "idle",
      sessionId: undefined,
      folder: undefined,
      catalogRetries: 0,
      lastSessionEventAt: 0,
    });
    expect(state.contract.failures).toEqual([]);
  });

  it("ChatDraftActions posts and persists drafts by session", async () => {
    const posted: unknown[] = [];
    const updates: unknown[] = [];
    let saved: { drafts?: Record<string, string>; globalDraft?: string } = { drafts: { s1: "old" }, globalDraft: "g" };
    const folder = { uri: { toString: () => "file:///w" } };
    const actions = new ChatDraftActions({
      state: { ...createControllerState(), folder: folder as never },
      workspaceState: {
        get: vi.fn(() => saved),
        update: vi.fn(async (_key: string, value: unknown) => {
          saved = value as typeof saved;
          updates.push(value);
        }),
        keys: vi.fn(),
      } as never,
      post: (msg) => posted.push(msg),
    });
    actions.post();
    expect(posted).toEqual([{ type: "drafts", drafts: { s1: "old" }, globalDraft: "g" }]);
    await actions.save("s1", "new");
    expect(updates).toEqual([{ drafts: { s1: "new" }, globalDraft: "g" }]);
    await actions.save(undefined, "global");
    expect(updates.at(-1)).toEqual({ drafts: { s1: "new" }, globalDraft: "global" });
    // Sending clears the draft: nothing is left behind for that chat.
    await actions.save("s1", "");
    expect(updates.at(-1)).toEqual({ drafts: {}, globalDraft: "global" });
  });

  it("ChatFileActions posts attachments and notices and opens external links", async () => {
    const posted: unknown[] = [];
    const warnings: string[] = [];
    const actions = new ChatFileActions({
      state: createControllerState(),
      attachments: { dropFiles: vi.fn(async () => {}), pickFiles: vi.fn(async () => {}), open: vi.fn(async () => {}) } as never,
      post: (msg) => posted.push(msg),
      logWarn: (line) => warnings.push(line),
      isWithinWorkspace: vi.fn(async () => true),
    });
    const item = { uri: "file:///a", name: "a" };
    actions.addAttachment(item as never);
    actions.noticeTooLarge("big");
    actions.noticeUnreadable("bad", "oops");
    expect(posted).toHaveLength(3);
    expect(warnings[0]).toContain("skipped unreadable attachment bad");
    await actions.dropFiles([]);
    await actions.pickFiles();
    await actions.openAttachment("file:///a");
    await actions.openLink("https://example.com");
    const openExternal = vi.mocked((await import("vscode")).env.openExternal);
    expect(openExternal).toHaveBeenCalledWith("https://example.com/");
    // A `Uri` would reach the browser decoded: "a&b" and "c++" would search for something else.
    await actions.openLink("https://example.com/s?q=a%26b+c%2B%2B#x%23y");
    expect(openExternal).toHaveBeenLastCalledWith("https://example.com/s?q=a%26b+c%2B%2B#x%23y");
    await actions.openLink("https://example.com/caffè latte");
    expect(openExternal).toHaveBeenLastCalledWith("https://example.com/caff%C3%A8%20latte");
  });

  it("ChatFileActions opens the file a link in a reply points to", async () => {
    const opened: string[] = [];
    const actions = new ChatFileActions({
      state: createControllerState(),
      attachments: {} as never,
      post: () => {},
      logWarn: () => {},
      isWithinWorkspace: vi.fn(async () => true),
    });
    vi.spyOn(actions, "openFile").mockImplementation(async (file) => void opened.push(file));
    // As the renderer writes them: a link is a URL, so its spaces and accents are encoded.
    for (const href of ["src/perch%C3%A9.ts", "./my%20file.md#L12-L20", "README.md#usage", "#usage", "100%.md", "file:///w/a%20b.ts"]) {
      await actions.openLink(href);
    }
    expect(opened).toEqual(["src/perché.ts", "my file.md:12", "README.md", "100%.md", "file:///w/a%20b.ts"]);
  });

  it("ChatFileActions opens a site named without its scheme, unless the project has that file", async () => {
    const vscode = await import("vscode");
    const dir = mkdtempSync(join(tmpdir(), "oc-site-"));
    writeFileSync(join(dir, "example.com"), "a file");
    const joinPath = vi.spyOn(vscode.Uri, "joinPath").mockImplementation((_base, ...parts) => vscode.Uri.file(join(dir, ...parts)));
    const actions = new ChatFileActions({
      state: { ...createControllerState(), folder: { uri: { fsPath: dir } } as never },
      attachments: {} as never,
      post: () => {},
      logWarn: () => {},
      isWithinWorkspace: vi.fn(async () => true),
    });
    const openExternal = vi.mocked(vscode.env.openExternal);
    openExternal.mockClear();
    const openText = vi.mocked(vscode.workspace.openTextDocument);
    openText.mockClear();
    await actions.openFile("www.ikea.com");
    expect(openExternal).toHaveBeenCalledWith("https://www.ikea.com/");
    expect(openText).not.toHaveBeenCalled();
    await actions.openFile("example.com");
    await actions.openFile("missing.md");
    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(openText).toHaveBeenCalledTimes(2);
    joinPath.mockRestore();
  });

  it("ChatFileActions opens a clicked tool file even outside the workspace", async () => {
    const warnings: string[] = [];
    const actions = new ChatFileActions({
      state: { ...createControllerState(), folder: { uri: { fsPath: "/w" } } as never },
      attachments: { dropFiles: vi.fn(async () => {}), pickFiles: vi.fn(async () => {}), open: vi.fn(async () => {}) } as never,
      post: () => {},
      logWarn: (line) => warnings.push(line),
      isWithinWorkspace: vi.fn(async () => false),
    });
    await actions.openToolFile("/outside/a.txt");
    const vscode = await import("vscode");
    expect(vi.mocked(vscode.workspace.openTextDocument)).toHaveBeenCalledWith(expect.objectContaining({ fsPath: "/outside/a.txt" }));
    expect(vi.mocked(vscode.window.showTextDocument)).toHaveBeenCalled();
    expect(warnings).toEqual([]);
  });

  it("ChatFileActions opens a binary file with the editor VS Code has for it", async () => {
    const vscode = await import("vscode");
    const actions = new ChatFileActions({
      state: { ...createControllerState(), folder: { uri: { fsPath: "/w" } } as never },
      attachments: {} as never,
      post: () => {},
      logWarn: () => {},
      isWithinWorkspace: vi.fn(async () => true),
    });
    vi.mocked(vscode.workspace.openTextDocument).mockRejectedValueOnce(new Error("binary"));
    await actions.openToolFile(__filename);
    expect(vi.mocked(vscode.commands.executeCommand)).toHaveBeenCalledWith("vscode.open", expect.objectContaining({ fsPath: __filename }));
    vi.mocked(vscode.workspace.openTextDocument).mockRejectedValueOnce(new Error("missing"));
    await expect(actions.openToolFile("/not/there.png")).rejects.toThrow("missing");
  });

  it("ChatPermissionActions reads, posts and grants permissions", async () => {
    const posted: unknown[] = [];
    const events: Array<{ sid: string; event: unknown }> = [];
    const permissions = {
      enabled: vi.fn(() => true),
      write: vi.fn(async () => {}),
      setPending: vi.fn(),
      approveOnce: vi.fn(async () => false),
    };
    const actions = new ChatPermissionActions({
      state: createControllerState(),
      permissions: permissions as never,
      subagents: { ids: () => [] } as never,
      getClient: () => undefined,
      getDirectory: () => undefined,
      post: (msg) => posted.push(msg),
      postSessionEvent: (sid, event) => events.push({ sid, event }),
      postExternal: (event, sid) => events.push({ sid, event }),
      forgetExternalRequest: () => {},
      log: () => {},
    });
    expect(actions.enabled()).toBe(true);
    actions.post();
    expect(posted).toEqual([{ type: "autoApprove", enabled: true }]);
    await actions.set(false);
    expect(permissions.write).toHaveBeenCalledWith(false);
    await actions.autoApprove({ type: "permission.asked", data: { id: "p1" } } as never, "s1");
    expect(events).toHaveLength(1);
    await actions.approvePending();
    expect(events).toHaveLength(1);
  });

  it("ChatRefreshActions hides the fork notice that OpenCode leaves in the fork's inbox", () => {
    const posted: unknown[] = [];
    const actions = new ChatRefreshActions({
      state: createControllerState(),
      lifecycle: { schedule: () => {} } as never,
      getClient: () => undefined,
      post: (msg) => posted.push(msg),
      refreshSessions: vi.fn(async () => {}),
    });
    actions.publishInbox([
      {
        id: "msg_fork_notice_s1",
        sessionID: "s1",
        time: { created: 1 },
        type: "synthetic",
        delivery: "steer",
        payload: { description: "Fork notice", text: "<fork-notice>copied history</fork-notice>" },
      },
      { id: "u1", sessionID: "s1", time: { created: 2 }, type: "user", delivery: "queue", payload: { text: "queued" } },
    ]);
    expect(posted).toEqual([
      {
        type: "inbox",
        items: [{ id: "u1", sessionID: "s1", time: { created: 2 }, type: "user", delivery: "queue", payload: { text: "queued" } }],
      },
    ]);
  });

  it("ChatRefreshActions keeps the queue and the changed files when they cannot be read", async () => {
    const posted: unknown[] = [];
    const failing = { inbox: vi.fn().mockRejectedValue(new Error("timeout")), diff: vi.fn().mockRejectedValue(new Error("timeout")) };
    const actions = new ChatRefreshActions({
      state: { ...createControllerState(), sessionId: "s1" },
      lifecycle: { schedule: () => {} } as never,
      getClient: () => failing as never,
      post: (msg) => posted.push(msg),
      refreshSessions: vi.fn(async () => {}),
    });
    await actions.refreshInbox();
    await actions.refreshChanges();
    expect(failing.inbox).toHaveBeenCalled();
    expect(failing.diff).toHaveBeenCalled();
    expect(posted).toEqual([]);
  });

  it("ChatPermissionActions reads the pending requests of the folder with one call", async () => {
    const request = (id: string, sessionID: string) => ({ id, sessionID, action: "shell", resources: [] });
    const approveOnce = vi.fn(async () => true);
    const client = {
      pendingRequests: vi.fn(async () => ({ permissions: [request("p1", "s1"), request("p2", "old")], forms: [] })),
      listSessions: vi.fn(async () => [{ id: "s1" }, { id: "s2" }]),
      permissions: vi.fn(async (id: string) => (id === "s2" ? [request("p3", "s2")] : [])),
    };
    const actions = new ChatPermissionActions({
      state: { ...createControllerState(), sessionId: "s1" },
      permissions: { enabled: () => true, approveOnce } as never,
      subagents: { ids: () => [], isTracked: () => false } as never,
      getClient: () => client as never,
      getDirectory: () => "/w",
      post: () => {},
      postSessionEvent: () => {},
      postExternal: () => {},
      forgetExternalRequest: () => {},
      log: () => {},
    });
    await actions.approvePending();
    expect(approveOnce.mock.calls.map((call: unknown[]) => call.slice(1))).toEqual([
      ["s1", "p1"],
      ["old", "p2"],
    ]);
    expect(client.permissions).not.toHaveBeenCalled();

    // A server without the list is still asked chat by chat.
    client.pendingRequests.mockRejectedValue(new Error("404"));
    await actions.approvePending();
    expect(approveOnce.mock.calls.at(-1)?.slice(1)).toEqual(["s2", "p3"]);
  });

  it("ChatRefreshActions schedules refreshes and publishes inert results", async () => {
    const posted: unknown[] = [];
    const scheduled: string[] = [];
    const actions = new ChatRefreshActions({
      state: createControllerState(),
      lifecycle: { schedule: (key: string) => scheduled.push(key) } as never,
      getClient: () => undefined,
      post: (msg) => posted.push(msg),
      refreshSessions: vi.fn(async () => {}),
    });
    actions.scheduleSessions();
    actions.scheduleChanges();
    actions.scheduleInbox();
    expect(scheduled).toEqual(["sessions", "changes", "inbox"]);
    actions.publishInbox([]);
    await actions.refreshInbox();
    expect(await actions.refreshChanges()).toEqual([]);
    expect(posted).toEqual([
      { type: "inbox", items: [] },
      { type: "changedFiles", files: [] },
    ]);
  });

  it("ChatServerActions dispatches simple actions and refuses a password without an endpoint", async () => {
    const actions = new ChatServerActions({
      state: createControllerState(),
      secrets: { store: vi.fn(async () => {}), delete: vi.fn(async () => {}) } as never,
      output: { show: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
      reconnect: vi.fn(async () => {}),
      openConnect: vi.fn(),
      resetServers: vi.fn(async () => {}),
      newSession: vi.fn(async () => {}),
      send: vi.fn(async () => true),
      saveDraft: vi.fn(async () => {}),
      post: () => {},
    });
    await actions.run("showLogs");
    await actions.run("openFolder");
    await actions.run("retry");
    await actions.setPassword();
    expect(vi.mocked((await import("vscode")).commands.executeCommand)).toHaveBeenCalledWith("vscode.openFolder");
  });
});
