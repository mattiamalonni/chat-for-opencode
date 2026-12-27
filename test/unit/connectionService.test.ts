import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({ workspace: { workspaceFolders: undefined } }));

import { Generation } from "../../src/chat/generation";
import { ChatLifecycle } from "../../src/chat/lifecycle";
import { ChatConnectionService, type ConnectionServiceDeps } from "../../src/chat/services/connectionService";
import { createControllerState } from "../../src/chat/services/controllerState";

const folder = (name: string) => ({ name, uri: { toString: () => `file:///${name}`, fsPath: `/${name}` } }) as never;
const CONN = { key: "embedded:/a", embedded: true, baseUrl: "in-process", api: {} } as never;

function setup() {
  const state = createControllerState();
  state.folder = folder("a");
  state.sessionId = "s1";
  const calls: string[] = [];
  const step = (name: string) => vi.fn(async () => void calls.push(name));
  const deps = {
    state,
    ctx: { workspaceState: { update: vi.fn(async () => undefined) } },
    supervisor: {
      connect: step("connect"),
      detach: step("detach"),
      reconnect: step("reconnect"),
      detachServerOnly: step("detachServerOnly"),
      matches: vi.fn(() => false),
      clearLoaded: step("clearLoaded"),
      openStream: step("openStream"),
      markLoaded: step("markLoaded"),
    },
    lifecycle: new ChatLifecycle(),
    catalog: { resetWarmUp: vi.fn(), publish: vi.fn() },
    subagents: { reset: vi.fn() },
    sessionList: { reset: vi.fn(), cancelSearch: vi.fn() },
    chatViews: { hasPrimary: true },
    deleteGeneration: new Generation(),
    sessionService: { loadAll: step("loadAll"), startLivePoll: step("startLivePoll"), invalidateSessionState: step("invalidate") },
    permissionActions: { post: vi.fn() },
    refreshActions: { publishInbox: vi.fn() },
    getFileIndex: () => undefined,
    setFileIndex: vi.fn(),
    postInit: vi.fn(),
    post: vi.fn(),
    onEvent: vi.fn(),
    postUntrusted: vi.fn(),
    trustBlocked: vi.fn(() => false),
    setStatus: vi.fn(),
    refreshSessions: vi.fn(async () => undefined),
  };
  return { service: new ChatConnectionService(deps as unknown as ConnectionServiceDeps), deps, state, calls };
}

describe("ChatConnectionService", () => {
  it("opens the stream before loading, and marks the connection loaded only afterwards", async () => {
    const t = setup();
    await t.service.useConnection(CONN);
    expect(t.calls).toEqual(["clearLoaded", "openStream", "loadAll", "markLoaded", "startLivePoll"]);
  });

  it("leaves a failed load unmarked, so the next connect tries again", async () => {
    const t = setup();
    t.deps.sessionService.loadAll.mockRejectedValueOnce(new Error("boom"));
    await expect(t.service.useConnection(CONN)).rejects.toThrow("boom");
    expect(t.deps.supervisor.markLoaded).not.toHaveBeenCalled();
  });

  it("ignores a stale, already loaded or untrusted connection", async () => {
    const t = setup();
    await t.service.useConnection(CONN, () => true);
    t.deps.supervisor.matches.mockReturnValueOnce(true);
    await t.service.useConnection(CONN);
    t.deps.trustBlocked.mockReturnValue(true);
    await t.service.useConnection(CONN);
    expect(t.deps.postUntrusted).toHaveBeenCalledTimes(1);
    expect(t.calls).toEqual([]);
  });

  it("aborts the requests of the previous connection", async () => {
    const t = setup();
    const previous = new AbortController();
    t.state.connectionAbort = previous;
    await t.service.useConnection(CONN);
    expect(previous.signal.aborted).toBe(true);
    expect(t.state.connectionAbort?.signal.aborted).toBe(false);
  });

  it("switches folder by detaching the old server first, and ignores the current folder", async () => {
    const t = setup();
    await t.service.switchFolder(folder("a"));
    expect(t.calls).toEqual([]);
    const connect = t.deps.lifecycle.generations.connect.current();
    await t.service.switchFolder(folder("b"));
    expect(t.calls).toEqual(["invalidate", "detachServerOnly", "connect"]);
    expect(t.deps.lifecycle.generations.connect.is(connect)).toBe(false);
    expect(t.state.sessionId).toBeUndefined();
    expect(t.deps.post).toHaveBeenCalledWith({ type: "session", session: null });
  });

  it("clears the open session on New session and focuses the composer", async () => {
    const t = setup();
    await t.service.newSession();
    expect(t.state.sessionId).toBeUndefined();
    expect(t.deps.ctx.workspaceState.update).toHaveBeenCalledWith(expect.any(String), undefined);
    expect(t.deps.post).toHaveBeenLastCalledWith({ type: "focusInput" });
  });

  it("stops without reconnecting, while a reset reconnects", async () => {
    const t = setup();
    await t.service.stopServer();
    expect(t.calls).toEqual(["invalidate", "detach"]);
    expect(t.deps.setStatus).toHaveBeenCalledWith("idle");
    t.calls.length = 0;
    await t.service.resetServers();
    expect(t.calls).toEqual(["invalidate", "detach", "connect"]);
  });

  it("follows workspace trust", async () => {
    const t = setup();
    await t.service.onWorkspaceTrustChanged(true);
    await t.service.onWorkspaceTrustChanged(false);
    expect(t.calls).toEqual(["connect", "invalidate", "detach"]);
    expect(t.deps.postUntrusted).toHaveBeenCalledTimes(1);
    t.deps.trustBlocked.mockReturnValue(true);
    await t.service.reconnect();
    expect(t.deps.supervisor.reconnect).not.toHaveBeenCalled();
  });
});
