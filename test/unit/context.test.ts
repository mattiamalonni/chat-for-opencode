import * as vscode from "vscode";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { excludeGlobs, FileIndex } from "../../src/chat/context";
import type { SessionMessage } from "../../src/shared/api";
import { chatReducer, contextTokensOf, initialChatState } from "../../src/shared/chatReducer";
import { formatTokens } from "../../src/shared/format";

// Minimal in-memory VS Code host so `FileIndex` can be exercised in plain Node. `findFiles` is a
// deferred promise, letting a test invalidate while a scan is still in flight.
vi.mock("vscode", () => {
  const callbacks: Record<string, (uri: { fsPath: string }) => void> = {};
  const watcher = {
    onDidCreate: (cb: (uri: { fsPath: string }) => void) => {
      callbacks.create = cb;
    },
    onDidDelete: (cb: (uri: { fsPath: string }) => void) => {
      callbacks.delete = cb;
    },
    dispose: vi.fn(),
  };
  const resolveFindCalls: Array<(files: unknown[]) => void> = [];
  const state = {
    callbacks,
    watcher,
    findFiles: vi.fn(
      () =>
        new Promise<unknown[]>((resolve) => {
          resolveFindCalls.push(resolve);
        }),
    ),
    resolveFind: (files: unknown[]) => {
      for (const resolve of resolveFindCalls.splice(0)) resolve(files);
    },
    config: {} as Record<string, unknown>,
    folders: [] as Array<{ name: string; uri: { fsPath: string; toString: () => string } }>,
  };
  return {
    __state: state,
    workspace: {
      getConfiguration: () => ({ get: (key: string) => state.config[key] }),
      createFileSystemWatcher: () => watcher,
      findFiles: state.findFiles,
      getWorkspaceFolder: (uri: { fsPath?: string }) => state.folders.find((f) => uri.fsPath?.startsWith(f.uri.fsPath)) as never,
      asRelativePath: (uri: { fsPath?: string }) => {
        const owner = state.folders.find((f) => uri.fsPath?.startsWith(f.uri.fsPath));
        return owner ? (uri.fsPath ?? "").slice(owner.uri.fsPath.length + 1) : (uri.fsPath ?? "");
      },
    },
    RelativePattern: class {
      constructor(..._args: unknown[]) {}
    },
    Uri: {
      joinPath: (base: { fsPath: string }, ...parts: string[]) => {
        const fsPath = [base.fsPath, ...parts].join("/");
        return { fsPath, toString: () => `file://${fsPath}` };
      },
      parse: (value: string) => ({
        toString: () => value,
        fsPath: value.replace(/^file:\/\//, ""),
        with: () => ({ toString: () => value }),
      }),
    },
  };
});

interface MockState {
  callbacks: Record<string, (uri: { fsPath: string }) => void>;
  findFiles: Mock<(...args: unknown[]) => Promise<unknown[]>>;
  resolveFind: (files: unknown[]) => void;
  config: Record<string, unknown>;
  watcher: { dispose: object };
  folders: Array<{ name: string; uri: { fsPath: string; toString: () => string } }>;
}
const mock = (vscode as unknown as { __state: MockState }).__state;

describe("excludeGlobs", () => {
  it("includes configured excludes and keeps their glob form", () => {
    expect(excludeGlobs({ "**/node_modules": true, "**/.git": true, "**/dist": false })).toEqual(["**/node_modules", "**/.git"]);
  });

  it("removes duplicates across settings", () => {
    expect(excludeGlobs({ "**/node_modules": true }, ["**/node_modules", "**/build"])).toEqual(["**/node_modules", "**/build"]);
  });

  it("ignores non-string values and malformed settings", () => {
    expect(excludeGlobs(["**/node_modules", 42, null, undefined, true, {}])).toEqual(["**/node_modules"]);
    expect(excludeGlobs(undefined, 7, "**/node_modules")).toEqual([]);
  });

  it("returns nothing when there are no excludes", () => {
    expect(excludeGlobs()).toEqual([]);
    expect(excludeGlobs({}, undefined)).toEqual([]);
  });
});

describe("FileIndex invalidation", () => {
  const folder = {
    uri: { toString: () => "file:///workspace", fsPath: "/workspace" },
  } as unknown as vscode.WorkspaceFolder;
  const file = (name: string) => ({ fsPath: `/workspace/${name}`, toString: () => `file:///workspace/${name}` });

  beforeEach(() => {
    vi.clearAllMocks();
    // Drop any deferred findFiles resolvers left over from a previous test.
    mock.resolveFind([]);
    for (const key of Object.keys(mock.callbacks)) delete mock.callbacks[key];
    for (const key of Object.keys(mock.config)) delete mock.config[key];
    mock.folders = [{ name: "workspace", uri: { fsPath: "/workspace", toString: () => "file:///workspace" } }];
  });

  it("finds the folders on the way to a file, after the files that match as well", async () => {
    const index = new FileIndex([folder]);
    const search = index.search("chat");
    mock.resolveFind([file("src/chat/views.ts"), file("src/chat/ui/a.ts"), file("chat.ts")]);
    const found = await search;
    const chat = found.filter((f) => f.kind === "folder" && f.name === "chat");
    expect(chat).toEqual([{ uri: "file:///workspace/src/chat", name: "chat", kind: "folder", detail: "src/chat/" }]);
    expect(found[0]).toMatchObject({ name: "chat.ts", kind: "file" });
  });

  it("does not keep a scan that finishes after an invalidation", async () => {
    const index = new FileIndex([folder]);

    const stale = index.search("a");
    expect(mock.findFiles.mock.calls.length).toBe(1);

    // A watched file event invalidates the index while the scan is still in flight.
    mock.callbacks.create({ fsPath: "/workspace/deleted.ts" });

    mock.resolveFind([file("a.ts")]);
    await stale;

    // The stale result was not committed: the next search rescans.
    const fresh = index.search("b");
    expect(mock.findFiles.mock.calls.length).toBe(2);
    mock.resolveFind([file("b.ts")]);
    expect(await fresh).toEqual([expect.objectContaining({ name: "b.ts" })]);
  });

  it("does not commit a scan that finishes after dispose", async () => {
    const index = new FileIndex([folder]);

    const pending = index.search("a");
    expect(mock.findFiles.mock.calls.length).toBe(1);

    index.dispose();
    expect(mock.watcher.dispose).toHaveBeenCalledTimes(1);

    mock.resolveFind([file("a.ts")]);
    await pending;

    // The post-dispose result was not cached, so a later search starts a new scan.
    const later = index.search("c");
    expect(mock.findFiles.mock.calls.length).toBe(2);
    mock.resolveFind([file("c.ts")]);
    expect(await later).toEqual([expect.objectContaining({ name: "c.ts" })]);
  });
});

describe("FileIndex events", () => {
  it("ignores files the settings exclude, so an install does not cause a new scan", async () => {
    const folder = { name: "workspace", uri: { toString: () => "file:///workspace", fsPath: "/workspace" } } as never;
    mock.config["search.exclude"] = { "**/node_modules": true };
    const index = new FileIndex([folder]);
    const first = index.search("a");
    mock.resolveFind([{ fsPath: "/workspace/a.ts", toString: () => "file:///workspace/a.ts" }]);
    await first;
    const scans = mock.findFiles.mock.calls.length;
    mock.callbacks.create({ fsPath: "/workspace/node_modules/x/index.js" });
    await index.search("a");
    expect(mock.findFiles.mock.calls.length).toBe(scans);
    mock.callbacks.create({ fsPath: "/workspace/new.ts" });
    const again = index.search("new");
    expect(mock.findFiles.mock.calls.length).toBe(scans + 1);
    mock.resolveFind([{ fsPath: "/workspace/new.ts", toString: () => "file:///workspace/new.ts" }]);
    expect(await again).toHaveLength(1);
  });
});

describe("FileIndex failures", () => {
  it("scans again after a scan that failed", async () => {
    const folder = { name: "workspace", uri: { toString: () => "file:///workspace", fsPath: "/workspace" } } as never;
    const index = new FileIndex([folder]);
    mock.findFiles.mockImplementationOnce(() => Promise.reject(new Error("search unavailable")));
    await expect(index.search("a")).rejects.toThrow("search unavailable");
    const retry = index.search("a");
    mock.resolveFind([{ fsPath: "/workspace/a.ts", toString: () => "file:///workspace/a.ts" }]);
    expect(await retry).toEqual([expect.objectContaining({ name: "a.ts" })]);
  });
});

describe("FileIndex across workspace folders", () => {
  it("scans every folder and qualifies results with the folder name", async () => {
    const first = { name: "web", uri: { fsPath: "/workspace", toString: () => "file:///workspace" } } as never;
    const second = { name: "api", uri: { fsPath: "/other", toString: () => "file:///other" } } as never;
    mock.folders = [
      { name: "web", uri: { fsPath: "/workspace", toString: () => "file:///workspace" } },
      { name: "api", uri: { fsPath: "/other", toString: () => "file:///other" } },
    ];
    const index = new FileIndex([first, second]);
    const pending = index.search("unique-second");
    expect(mock.findFiles.mock.calls.length).toBe(2);
    mock.resolveFind([{ fsPath: "/other/src/unique-second.ts", toString: () => "file:///other/src/unique-second.ts" }]);
    const results = await pending;
    expect(results).toEqual([
      expect.objectContaining({
        name: "unique-second.ts",
        detail: "api/src/unique-second.ts",
        uri: "file:///other/src/unique-second.ts",
      }),
    ]);
    index.dispose();
    expect(mock.watcher.dispose).toHaveBeenCalledTimes(2);
  });
});

const tokens = (input: number, read: number, output: number, reasoning = 0, write = 0) => ({
  input,
  output,
  reasoning,
  cache: { read, write },
});

describe("context usage", () => {
  it("adds cached tokens to input (input excludes cache in opencode 2.2.7)", () => {
    // Real numbers: step 2 prompt (324 + 8192) ≈ step 1 prompt (6943 + 1536) + new message.
    expect(contextTokensOf(tokens(6943, 1536, 3, 14))).toBe(8496);
    expect(contextTokensOf(tokens(324, 8192, 3, 17))).toBe(8536);
    expect(contextTokensOf(tokens(0, 0, 0))).toBeUndefined();
  });

  const assistant = (id: string, created: number, t?: ReturnType<typeof tokens>): SessionMessage => ({
    id,
    type: "assistant",
    agent: "build",
    model: { id: "m", providerID: "p" },
    time: { created, completed: created },
    content: [],
    tokens: t,
  });

  it("uses the last step with tokens from history and resets after a compaction", () => {
    const load = (messages: SessionMessage[]) =>
      chatReducer(initialChatState, { type: "load", sessionId: "s", messages, permissions: [], forms: [] });
    expect(load([assistant("a", 1, tokens(100, 0, 10)), assistant("b", 2, tokens(50, 200, 5)), assistant("c", 3)]).contextTokens).toBe(255);
    const compaction = { id: "x", type: "compaction", status: "completed", time: { created: 4 } } as unknown as SessionMessage;
    expect(load([assistant("a", 1, tokens(100, 0, 10)), compaction]).contextTokens).toBeUndefined();
  });

  it("updates live from step.ended and clears on compaction", () => {
    let state = chatReducer(initialChatState, { type: "load", sessionId: "s", messages: [], permissions: [], forms: [] });
    state = chatReducer(state, {
      type: "event",
      event: {
        type: "session.step.ended",
        data: { sessionID: "s", assistantMessageID: "m1", finish: "stop", tokens: tokens(1000, 4000, 200) },
      },
    });
    expect(state.contextTokens).toBe(5200);
    state = chatReducer(state, {
      type: "event",
      event: { type: "session.compaction.ended", data: { sessionID: "s", reason: "auto", text: "" } },
    });
    expect(state.contextTokens).toBeUndefined();
  });

  it("formats token counts compactly", () => {
    expect([950, 8496, 128000, 200000, 1000000, 1048576, 1500000].map(formatTokens)).toEqual([
      "950",
      "8.5K",
      "128K",
      "200K",
      "1M",
      "1M",
      "1.5M",
    ]);
  });
});
