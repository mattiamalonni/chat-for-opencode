import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  l10n: { t: (s: string) => s },
  workspace: { getConfiguration: () => ({ get: (_key: string, fallback?: unknown) => fallback }) },
}));

import { ApiError } from "../../src/client/http";
import type { ConnectionStatus, HostMessage, UiError } from "../../src/shared/protocol";
import { BoundedSet } from "../../src/shared/boundedSet";
import { CatalogService } from "../../src/chat/catalogService";
import { ExecutionStateService } from "../../src/chat/executionState";
import { ChatLifecycle } from "../../src/chat/lifecycle";
import { createControllerState } from "../../src/chat/services/controllerState";
import { ChatSessionService, type SessionServiceDeps } from "../../src/chat/services/sessionService";

/** Let the async `loadAll()` started by a scheduled retry finish. */
const flush = async () => {
  await new Promise<void>((resolve) => setImmediate(resolve));
};

function setup(initialModels: unknown[], autoApprove = false) {
  const execution = new ExecutionStateService();
  let models = initialModels;
  const scheduled: Array<() => void> = [];
  const statuses: Array<{ status: ConnectionStatus; error?: UiError }> = [];
  const posted: HostMessage[] = [];
  const state = createControllerState();
  state.folder = { uri: { toString: () => "file:///w", fsPath: "/w" } } as never;
  const ctx = {
    globalState: { get: vi.fn(() => undefined), update: vi.fn(async () => undefined) },
    workspaceState: { get: vi.fn(() => undefined), update: vi.fn(async () => undefined) },
  } as never;
  const catalog = new CatalogService(
    ctx,
    (msg) => posted.push(msg),
    () => {},
    () => true,
  );
  const client = {
    models: vi.fn(async () => models as never),
    defaultModel: vi.fn(async () => null),
    agents: vi.fn(async () => []),
    createSession: vi.fn(async () => ({ id: "tmp" })),
    deleteSession: vi.fn(async () => undefined),
    skills: vi.fn(async () => []),
    commands: vi.fn(async () => []),
    messages: vi.fn(async (): Promise<unknown[]> => []),
    messagesNewerThan: vi.fn(async (): Promise<unknown[] | undefined> => []),
    getSession: vi.fn(async (id: string) => ({ id, title: "Chat", time: { created: 1, updated: 1 } })),
    permissions: vi.fn(async (): Promise<unknown[]> => []),
    forms: vi.fn(async (): Promise<unknown[]> => []),
    inbox: vi.fn(async () => []),
  };
  let current: unknown = client;
  const lifecycle = new ChatLifecycle();
  vi.spyOn(lifecycle, "schedule").mockImplementation((_name, fn) => {
    scheduled.push(fn);
  });
  const deps: SessionServiceDeps = {
    state,
    ctx,
    output: { warn: vi.fn(), info: vi.fn() } as never,
    lifecycle,
    execution,
    turns: { stopped: vi.fn() },
    catalog,
    context: { current: () => [] } as never,
    subagents: { reset: vi.fn(), track: vi.fn(), discover: vi.fn(async () => undefined) } as never,
    permissions: { enabled: () => autoApprove, filterPending: async (_c: unknown, _sid: string, pending: unknown[]) => pending } as never,
    attention: new BoundedSet<string>(10),
    permissionActions: { post: vi.fn() } as never,
    refreshActions: {
      publishInbox: vi.fn(),
      refreshChanges: vi.fn(async () => []),
      refreshInbox: vi.fn(async () => undefined),
    } as never,
    getClient: () => current as never,
    isVisible: () => true,
    abortConnectionRequests: vi.fn(),
    clearTimers: vi.fn(),
    post: (msg) => posted.push(msg),
    setStatus: (status, error) => statuses.push({ status, error }),
    observeContract: vi.fn(),
    bestEffort: (async (_label: string, promise: Promise<unknown>) => await promise) as SessionServiceDeps["bestEffort"],
    refreshSessions: vi.fn(async () => undefined),
  };
  return {
    service: new ChatSessionService(deps),
    output: deps.output as unknown as { warn: ReturnType<typeof vi.fn> },
    client,
    execution,
    turns: deps.turns,
    publishInbox: deps.refreshActions.publishInbox,
    catalog,
    state,
    statuses,
    scheduled,
    posted,
    replaceClient: () => {
      current = { ...client };
    },
    setModels: (value: unknown[]) => {
      models = value;
    },
  };
}

const MODEL = { id: "m1", providerID: "p1", name: "Model 1" };

describe("ChatSessionService catalog readiness", () => {
  it("retries an empty model snapshot before reporting a missing provider", async () => {
    const t = setup([]);
    await t.service.loadAll();
    expect(t.scheduled).toHaveLength(1);
    expect(t.statuses.some((s) => s.error?.kind === "noProvider")).toBe(false);

    t.setModels([MODEL]);
    t.scheduled.shift()!();
    await flush();
    expect(t.client.models).toHaveBeenCalledTimes(2);
    expect(t.statuses.at(-1)?.status).toBe("connected");
    expect(t.catalog.models.map((m) => m.id)).toEqual(["m1"]);
  });

  it("reports noProvider only after the retries are exhausted", async () => {
    const t = setup([]);
    await t.service.loadAll();
    for (let i = 0; i < 3; i++) {
      expect(t.scheduled).toHaveLength(1);
      t.scheduled.shift()!();
      await flush();
    }
    expect(t.scheduled).toHaveLength(0);
    expect(t.client.models).toHaveBeenCalledTimes(4);
    expect(t.statuses.at(-1)?.error?.kind).toBe("noProvider");
    expect(t.state.catalogRetries).toBe(3);
  });

  it("shows a failed catalog request immediately and still schedules a retry", async () => {
    const t = setup([]);
    t.client.models.mockRejectedValueOnce(new Error("boom"));
    await t.service.loadAll();
    expect(t.statuses.at(-1)?.error?.kind).toBe("requestFailed");
    expect(t.scheduled).toHaveLength(1);
  });
});

describe("ChatSessionService history failures", () => {
  const MESSAGE = { id: "msg_2", sessionID: "s1", type: "user", text: "hi", time: { created: 2 } };
  const sessions = (posted: HostMessage[]) => posted.filter((m) => m.type === "session");

  it("keeps the open conversation when its history cannot be read", async () => {
    const t = setup([MODEL]);
    t.state.sessionId = "s1";
    t.state.lastKnownMessage = { sessionId: "s1", id: "msg_1" };
    t.client.messages.mockRejectedValueOnce(new Error("timeout"));
    await t.service.loadSession({ id: "s1", title: "Chat", time: { created: 1, updated: 1 } } as never);
    expect(sessions(t.posted)).toHaveLength(0);
    // The live poll can still find the overlap from the same mark.
    expect(t.state.lastKnownMessage).toEqual({ sessionId: "s1", id: "msg_1" });
    t.service.stopLivePoll();
  });

  it("still opens a session that is not shown yet, even with an empty history", async () => {
    const t = setup([MODEL]);
    t.client.messages.mockRejectedValueOnce(new Error("timeout"));
    await t.service.loadSession({ id: "s2", title: "New", time: { created: 1, updated: 1 } } as never, undefined, undefined, true);
    expect(sessions(t.posted)).toHaveLength(1);
    expect(t.state.sessionId).toBe("s2");
    t.service.stopLivePoll();
  });

  it("does not rebuild the session when the live poll request fails", async () => {
    const t = setup([MODEL]);
    t.state.sessionId = "s1";
    t.state.status = "connected";
    t.state.lastKnownMessage = { sessionId: "s1", id: "msg_1" };
    t.client.messagesNewerThan.mockRejectedValueOnce(new Error("ECONNRESET"));
    await t.service.pollNow();
    expect(t.client.messages).not.toHaveBeenCalled();
    expect(sessions(t.posted)).toHaveLength(0);
    expect(t.output.warn).toHaveBeenCalledWith(expect.stringContaining("live poll failed"));
  });

  it("falls back to a full load when the poll finds no overlap", async () => {
    const t = setup([MODEL]);
    t.state.sessionId = "s1";
    t.state.status = "connected";
    t.state.lastKnownMessage = { sessionId: "s1", id: "msg_1" };
    t.client.messagesNewerThan.mockResolvedValueOnce(undefined);
    t.client.messages.mockResolvedValueOnce([MESSAGE]);
    await t.service.pollNow();
    expect(t.client.messages).toHaveBeenCalledTimes(1);
    expect(sessions(t.posted)).toHaveLength(1);
    expect(t.state.lastKnownMessage).toEqual({ sessionId: "s1", id: "msg_2" });
    t.service.stopLivePoll();
  });
});

describe("ChatSessionService request failures", () => {
  const info = { id: "s1", title: "Chat", time: { created: 1, updated: 1 } } as never;
  const shown = (posted: HostMessage[]) => posted.filter((m) => m.type === "session" || m.type === "sessionDelta");

  function open() {
    const t = setup([MODEL]);
    t.state.sessionId = "s1";
    t.state.status = "connected";
    t.state.lastKnownMessage = { sessionId: "s1", id: "msg_1" };
    return t;
  }

  it.each(["permissions", "forms"] as const)("keeps the open cards when the %s cannot be read", async (endpoint) => {
    const t = open();
    t.client[endpoint].mockRejectedValue(new Error("timeout"));
    await t.service.loadSession(info);
    await t.service.resyncNow();
    // An empty list here removed the card of a request the turn was still waiting for.
    expect(shown(t.posted)).toEqual([]);
    t.service.stopLivePoll();
  });

  it("reads again the requests that could not be read when a chat opened", async () => {
    const t = open();
    t.state.sessionId = undefined;
    t.client.permissions.mockRejectedValueOnce(new Error("timeout"));
    await t.service.loadSession(info);
    expect(t.scheduled).toHaveLength(1);
    t.client.permissions.mockResolvedValue([]);
    await t.service.loadSession(info);
    expect(t.scheduled).toHaveLength(1);
    t.service.stopLivePoll();
  });

  it("goes on without the lists a server does not have", async () => {
    const t = open();
    t.client.permissions.mockRejectedValue(new ApiError("Not found", 404));
    await t.service.loadSession(info);
    expect(shown(t.posted)).toHaveLength(1);
    t.service.stopLivePoll();
  });

  it("does not count messages as shown when their load is dropped", async () => {
    const t = open();
    t.client.messages.mockResolvedValue([{ id: "msg_2", type: "user", text: "from the tui", time: { created: 2 } }] as never);
    // A prompt is sent while the chat is being read again.
    let checks = 0;
    await t.service.loadSession(info, () => ++checks > 1);
    expect(shown(t.posted)).toEqual([]);
    expect(t.state.lastKnownMessage?.id).toBe("msg_1");
    await t.service.loadSession(info);
    expect(t.state.lastKnownMessage?.id).toBe("msg_2");
    t.service.stopLivePoll();
  });

  it("keeps the queued prompts when they cannot be read", async () => {
    const t = open();
    t.client.inbox.mockRejectedValue(new Error("timeout"));
    await t.service.loadSession(info);
    expect(t.publishInbox).not.toHaveBeenCalled();
    t.service.stopLivePoll();
  });
});

describe("ChatSessionService connection changes", () => {
  const paths: Array<[string, (service: ChatSessionService) => Promise<void>]> = [
    ["live poll", (service) => service.pollNow()],
    ["reconcile", (service) => service.reconcileSession("s1", 0)],
    ["manual sync", (service) => service.syncNow()],
    ["resync", (service) => service.resyncNow()],
  ];

  it.each(paths)("drops a %s answered by a replaced connection", async (_name, run) => {
    const t = setup([MODEL]);
    t.state.sessionId = "s1";
    t.state.status = "connected";
    t.state.lastKnownMessage = { sessionId: "s1", id: "msg_1" };
    t.client.messagesNewerThan.mockResolvedValue([{ id: "msg_2", type: "user", text: "hi", time: { created: 2 } }]);
    t.client.getSession.mockImplementationOnce(async (id: string) => {
      t.replaceClient();
      return { id, title: "Chat", time: { created: 1, updated: 1 } };
    });
    await run(t.service);
    expect(t.client.getSession).toHaveBeenCalledTimes(1);
    expect(t.client.messages).not.toHaveBeenCalled();
    expect(t.posted.filter((m) => m.type === "session" || m.type === "sessionDelta")).toHaveLength(0);
    t.service.stopLivePoll();
  });

  it("does not report connected when the server fails during the initial load", async () => {
    const t = setup([MODEL]);
    t.state.sessionId = "s1";
    t.client.getSession.mockImplementationOnce(async () => {
      t.replaceClient();
      throw new Error("server gone");
    });
    await t.service.loadAll().catch(() => undefined);
    expect(t.statuses).toEqual([]);
  });
});

describe("the turn's state follows the session read from the server", () => {
  const info = (busy: boolean, idle = busy ? 1 : 9) => ({ id: "s1", title: "Chat", time: { created: 1, updated: 5, busy: 5, idle } });
  const PROMPT = { id: "m1", type: "user", text: "go", time: { created: 2 } };
  const RUNNING = [PROMPT, { id: "m2", type: "assistant", content: [], time: { created: 3 } }];
  const FINISHED = [
    PROMPT,
    { id: "m2", type: "assistant", content: [], time: { created: 3, completed: 4 } },
    { id: "m3", type: "idle", time: { created: 9 } },
  ];
  const PERMISSION = { id: "p1", sessionID: "s1", action: "edit", resources: ["a.txt"], save: [], metadata: {} };
  const chatBusy = (posted: HostMessage[]) =>
    posted.flatMap((m) => (m.type === "session" ? [m.session?.busy] : m.type === "sessionDelta" ? [m.delta.busy] : []));

  function serve(t: ReturnType<typeof setup>, busy: boolean, idle?: number) {
    const messages = busy ? RUNNING : FINISHED;
    t.client.getSession.mockResolvedValue(info(busy, idle));
    t.client.messages.mockResolvedValue(messages);
    t.client.messagesNewerThan.mockResolvedValue(messages.slice(1));
  }
  function open(t: ReturnType<typeof setup>) {
    t.state.sessionId = "s1";
    t.state.lastKnownMessage = { sessionId: "s1", id: "m1" };
    t.execution.ensureSession("s1");
  }

  it("opens a session whose turn is already running", async () => {
    const t = setup([MODEL]);
    serve(t, true);
    await t.service.loadSession(info(true) as never);
    expect(t.execution.state).toEqual({ status: "running", sessionId: "s1" });
    expect(chatBusy(t.posted)).toEqual([true]);
    t.execution.observe("permission.asked", "s1", "s1", "p1");
    expect(t.execution.state.status).toBe("needsInput");
    t.service.stopLivePoll();
  });

  it("waits for the requests that were already open, until the last one is answered", async () => {
    const t = setup([MODEL]);
    serve(t, true);
    t.client.permissions.mockResolvedValue([PERMISSION, { ...PERMISSION, id: "p2" }]);
    await t.service.loadSession(info(true) as never);
    expect(t.execution.state.status).toBe("needsInput");
    t.execution.observe("permission.replied", "s1", "s1", "p1");
    expect(t.execution.state.status).toBe("needsInput");
    t.execution.observe("permission.replied", "s1", "s1", "p2");
    expect(t.execution.state.status).toBe("running");
    t.service.stopLivePoll();
  });

  it("waits only for the permissions auto-approval could not grant", async () => {
    const t = setup([MODEL], true);
    serve(t, true);
    await t.service.loadSession(info(true) as never);
    expect(t.execution.state.status).toBe("running");
    t.client.permissions.mockResolvedValue([PERMISSION]);
    await t.service.loadSession(info(true) as never);
    expect(t.execution.state.status).toBe("needsInput");
    t.service.stopLivePoll();
  });

  it("follows the open session again after a reconnect", async () => {
    const t = setup([MODEL]);
    open(t);
    t.service.invalidateSessionState();
    serve(t, true);
    await t.service.loadSession(info(true) as never);
    expect(t.execution.state).toEqual({ status: "running", sessionId: "s1" });
    t.service.stopLivePoll();
  });

  it("notices a turn that started while the stream was down", async () => {
    const t = setup([MODEL]);
    open(t);
    serve(t, true);
    await t.service.resync();
    expect(t.execution.turnOpen).toBe(true);
    expect(chatBusy(t.posted)).toEqual([true]);
  });

  it("closes a turn that ended while the stream was down", async () => {
    const t = setup([MODEL]);
    open(t);
    t.execution.observe("session.execution.started", "s1", "s1");
    serve(t, false);
    await t.service.resync();
    expect(t.execution.state.status).toBe("idle");
    expect(t.turns.stopped).toHaveBeenCalledWith("s1");
    expect(chatBusy(t.posted)).toEqual([false]);
  });

  it("does not close a prompt the server has not received yet", async () => {
    const t = setup([MODEL]);
    open(t);
    t.execution.start("s1");
    serve(t, false);
    await t.service.resync();
    expect(t.execution.state.status).toBe("running");
    expect(chatBusy(t.posted)).toEqual([true]);
    // The same prompt, sent and finished while the stream was down.
    serve(t, false, Date.now() + 1000);
    await t.service.resync();
    expect(t.execution.state.status).toBe("idle");
  });

  it("lets the events received during the read win over it", async () => {
    const t = setup([MODEL]);
    open(t);
    t.execution.observe("session.execution.started", "s1", "s1");
    serve(t, true);
    t.client.permissions.mockImplementationOnce(async () => {
      t.execution.observe("session.execution.succeeded", "s1", "s1");
      return [];
    });
    await t.service.resync();
    expect(t.execution.state.status).toBe("succeeded");
    expect(chatBusy(t.posted)).toEqual([false]);
  });
});
