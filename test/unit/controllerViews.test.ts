import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  env: { language: "en" },
  l10n: { t: (s: string) => s },
  Disposable: class {
    constructor(private readonly fn: () => void) {}
    dispose(): void {
      this.fn();
    }
    static from(...all: Array<{ dispose(): void }>): { dispose(): void } {
      return { dispose: () => all.forEach((d) => d.dispose()) };
    }
  },
  Uri: {
    joinPath: (_base: unknown, ...parts: string[]) => ({ toString: () => parts.join("/") }),
  },
}));

import { ExecutionStateService } from "../../src/chat/executionState";
import { ChatSessionService } from "../../src/chat/services/sessionService";
import { ChatViews } from "../../src/chat/views";

function fakeView(kind: "sidebar" | "panel") {
  const listeners = new Map<string, Array<() => void>>();
  const on = (name: string) => (cb: () => void) => {
    listeners.set(name, [...(listeners.get(name) ?? []), cb]);
    return {
      dispose: () =>
        listeners.set(
          name,
          (listeners.get(name) ?? []).filter((f) => f !== cb),
        ),
    };
  };
  return {
    webview: {
      cspSource: "vscode-resource:",
      asWebviewUri: (uri: unknown) => uri,
      onDidReceiveMessage: on("message"),
      postMessage: () => Promise.resolve(true),
      options: {},
      html: "",
    },
    onDidDispose: on("dispose"),
    ...(kind === "sidebar" ? { onDidChangeVisibility: on("shown") } : { onDidChangeViewState: on("shown") }),
    visible: true,
    fire(name: string): void {
      for (const cb of listeners.get(name) ?? []) cb();
    },
  };
}

/** A view whose script can post messages back (for `ready`) and records what it receives. */
function talkingView(kind: "sidebar" | "panel", active = false) {
  const received: unknown[] = [];
  const handlers: Array<(msg: unknown) => void> = [];
  const view = fakeView(kind);
  return Object.assign(view, {
    active,
    received,
    send: (msg: unknown) => handlers.forEach((h) => h(msg)),
    webview: {
      ...view.webview,
      onDidReceiveMessage: (cb: (msg: unknown) => void) => {
        handlers.push(cb);
        return { dispose: () => undefined };
      },
      postMessage: (msg: unknown) => {
        received.push(msg);
        return Promise.resolve(true);
      },
    },
  });
}

function makeViews(onShown: (view: unknown) => void = () => {}) {
  return new ChatViews({} as never, () => {}, onShown as never);
}

describe("the number on the chat's icon", () => {
  it("shows how many requests wait and goes away with them, even with no side bar yet", () => {
    const views = makeViews();
    views.setBadge(1);
    const sidebar = talkingView("sidebar") as ReturnType<typeof talkingView> & { badge?: { value: number } };
    views.attachView(sidebar as never);
    views.setBadge(2);
    expect(sidebar.badge?.value).toBe(2);
    views.setBadge(0);
    expect(sidebar.badge).toBeUndefined();
  });
});

describe("posting to the view an action came from", () => {
  const openTools = { type: "openTools" };

  it("holds the message until the sidebar's script is ready", () => {
    const views = makeViews();
    const sidebar = talkingView("sidebar");
    views.attachView(sidebar as never);
    views.postToActive(openTools as never);
    expect(sidebar.received).toEqual([]);
    sidebar.send({ type: "ready" });
    expect(sidebar.received).toEqual([openTools]);
  });

  it("holds the message again while a hidden sidebar is being rebuilt", () => {
    const views = makeViews();
    const sidebar = talkingView("sidebar");
    views.attachView(sidebar as never);
    sidebar.send({ type: "ready" });
    // VS Code discards the script of a hidden view and loads it again when it is shown.
    sidebar.visible = false;
    sidebar.fire("shown");
    sidebar.visible = true;
    sidebar.fire("shown");
    views.postToActive(openTools as never);
    expect(sidebar.received).toEqual([]);
    sidebar.send({ type: "ready" });
    expect(sidebar.received).toEqual([openTools]);
  });

  it("reaches every view for a search result, waiting for a sidebar still loading", () => {
    const views = makeViews();
    const sidebar = talkingView("sidebar");
    const tab = talkingView("panel");
    views.attachView(sidebar as never);
    views.attachView(tab as never);
    tab.send({ type: "ready" });
    views.postWhenReady({ type: "focusInput" });
    expect([tab.received, sidebar.received]).toEqual([[{ type: "focusInput" }], []]);
    sidebar.send({ type: "ready" });
    expect(sidebar.received).toEqual([{ type: "focusInput" }]);
    expect(tab.received).toHaveLength(1);
  });

  it("targets the active editor tab, not every chat view", () => {
    const views = makeViews();
    const sidebar = talkingView("sidebar");
    const tab = talkingView("panel", true);
    views.attachView(sidebar as never);
    views.attachView(tab as never);
    (views as unknown as { panel: unknown }).panel = tab;
    sidebar.send({ type: "ready" });
    tab.send({ type: "ready" });
    views.postToActive(openTools as never);
    expect(tab.received).toEqual([openTools]);
    expect(sidebar.received).toEqual([]);
  });

  it("gives a message sent before any view exists to the first one that is ready", () => {
    const views = makeViews();
    views.postToActive(openTools as never);
    const sidebar = talkingView("sidebar");
    views.attachView(sidebar as never);
    sidebar.send({ type: "ready" });
    expect(sidebar.received).toEqual([openTools]);
  });
});

describe("chat view handle lifecycle", () => {
  it("drops a disposed sidebar view so the recreated one can become the focus target", () => {
    const views = makeViews();
    const old = fakeView("sidebar");
    views.attachView(old as never);
    expect(views.size).toBe(1);

    old.fire("dispose");
    expect(views.size).toBe(0);

    const fresh = fakeView("sidebar");
    views.attachView(fresh as never);
    expect(views.size).toBe(1);
    expect(views.hasPrimary).toBe(true);
    expect(views.has(fresh as never)).toBe(true);
  });

  it("clears the panel handle when a restored editor tab is disposed", () => {
    const views = makeViews();
    const panel = fakeView("panel");
    views.attachPanel(panel as never);
    expect(views.hasPanel).toBe(true);

    panel.fire("dispose");
    expect(views.hasPanel).toBe(false);

    // A second attach must not find a stale panel to reveal; it simply registers the fresh one.
    const fresh = fakeView("panel");
    views.attachPanel(fresh as never);
    expect(views.has(fresh as never)).toBe(true);
    expect(views.hasPanel).toBe(true);
  });

  it("only calls the shown callback while the view is still attached and visible", () => {
    let calls = 0;
    const views = makeViews(() => {
      calls++;
    });
    const view = fakeView("sidebar");
    views.attachView(view as never);
    view.fire("shown");
    expect(calls).toBe(1);
    view.visible = false;
    view.fire("shown");
    expect(calls).toBe(1);
  });
});

describe("loadSession staleness", () => {
  it("does not persist or post a session that went stale during auto-approve", async () => {
    let stale = false;
    const c = {
      client: {
        messages: vi.fn().mockResolvedValue([]),
        permissions: vi.fn().mockResolvedValue([]),
        forms: vi.fn().mockResolvedValue([]),
        inbox: vi.fn().mockResolvedValue([]),
      },
      state: {
        folder: { uri: { toString: () => "file:///w" } },
        sessionId: "old",
      },
      output: { warn: vi.fn(), info: vi.fn() },
      observeContract: vi.fn(),
      execution: new ExecutionStateService(),
      subagents: { reset: vi.fn(), track: vi.fn(), discover: vi.fn() },
      permissions: {
        enabled: () => true,
        filterPending: vi.fn(async () => {
          stale = true;
          return [];
        }),
      },
      ctx: { workspaceState: { update: vi.fn() } },
      catalog: { models: [], agents: [], publish: vi.fn() },
      post: vi.fn(),
      postAutoApprove: vi.fn(),
      publishInbox: vi.fn(),
      refreshSessions: vi.fn().mockResolvedValue(undefined),
      refreshChanges: vi.fn().mockResolvedValue([]),
      startLivePoll: vi.fn(),
    };
    const deps = {
      state: c.state,
      getClient: () => c.client,
      output: c.output,
      observeContract: c.observeContract,
      execution: c.execution,
      subagents: c.subagents,
      permissions: c.permissions,
      ctx: c.ctx,
      catalog: c.catalog,
      post: c.post,
      permissionActions: { post: c.postAutoApprove },
      refreshActions: { publishInbox: c.publishInbox, refreshChanges: c.refreshChanges },
      refreshSessions: c.refreshSessions,
      lifecycle: { startInterval: vi.fn(), generations: {} },
    };
    const service = new ChatSessionService(deps as never);
    await service.loadSession({ id: "new", time: {} } as never, () => stale);

    expect(c.ctx.workspaceState.update).not.toHaveBeenCalled();
    expect(c.post).not.toHaveBeenCalled();
  });
});

describe("ChatViews.show", () => {
  const msg = { type: "focusInput" } as const;
  const sidebarOf = (views: ChatViews) => {
    const view = talkingView("sidebar");
    views.attachView(view as never);
    return view;
  };

  it("opens the side bar and holds the message until its script is ready", async () => {
    const views = makeViews();
    let sidebar: ReturnType<typeof sidebarOf> | undefined;
    const post = await views.show(async () => (sidebar = sidebarOf(views)));
    post(msg);
    expect(sidebar!.received).toEqual([]);
    sidebar!.send({ type: "ready" });
    expect(sidebar!.received).toEqual([msg]);
  });

  it("keeps the message when the side bar takes longer than the command that opens it", async () => {
    const views = makeViews();
    const post = await views.show(async () => undefined);
    post(msg);
    const sidebar = sidebarOf(views);
    sidebar.send({ type: "ready" });
    expect(sidebar.received).toEqual([msg]);
  });

  it("uses the editor tab when that is the chat on screen, and only it", async () => {
    const views = makeViews();
    const sidebar = sidebarOf(views);
    sidebar.send({ type: "ready" });
    const reveal = vi.fn();
    const panel = Object.assign(talkingView("panel"), { reveal });
    views.attachPanel(panel as never);
    panel.send({ type: "ready" });
    const focus = vi.fn(async () => undefined);
    (await views.show(focus))(msg);
    expect(reveal).toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    expect(panel.received).toEqual([msg]);
    expect(sidebar.received).toEqual([]);
  });
});
