import { describe, expect, it, vi } from "vitest";
import { Generation } from "../../src/chat/generation";
import { SessionListService, type SessionSearchResult } from "../../src/chat/sessionListService";

function service(withClient = true) {
  const client = withClient
    ? {
        listSessionsPage: vi.fn().mockResolvedValue({
          items: [
            { id: "s1", title: "Auth bug", time: { created: 1, updated: 100 } },
            { id: "s2", title: "Refactor", time: { created: 1, updated: 200 } },
          ],
          next: undefined,
        }),
        messages: vi.fn((id: string) =>
          Promise.resolve(id === "s2" ? [{ id: "m2", type: "user", text: "please fix the auth flow", time: { created: 2 } }] : []),
        ),
      }
    : undefined;
  return new SessionListService(
    () => client as never,
    () => "/work",
    () => "other",
    new Generation(),
    vi.fn(),
    vi.fn(),
    () => 10,
  );
}

describe("cross-session search", () => {
  it("finds title hits and message hits and orders them by recency", async () => {
    const hits: SessionSearchResult[] = await service().search("auth");

    expect(hits.map((h) => h.sessionId)).toEqual(["s2", "s1"]);
    expect(hits[0]).toMatchObject({ messageId: "m2" });
    expect(hits[0].snippet).toContain("auth flow");
    // Nothing to quote when the title itself matches.
    expect(hits[1].snippet).toBe("");
  });

  it("aborts an obsolete search instead of leaving history fetches running", async () => {
    const client = {
      listSessionsPage: vi
        .fn()
        .mockImplementation(
          (_dir: string, _limit: number, _cursor?: string, signal?: AbortSignal) =>
            new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted")))),
        ),
      messages: vi.fn(),
    };
    const s = new SessionListService(
      () => client as never,
      () => "/work",
      () => "other",
      new Generation(),
      vi.fn(),
      vi.fn(),
      () => 10,
    );
    const pending = s.search("old query");
    s.cancelSearch();
    expect(await pending).toEqual([]);
    expect(client.messages).not.toHaveBeenCalled();
  });

  it("does nothing without a connected client or a query", async () => {
    expect(await service().search("   ")).toEqual([]);
    expect(await service(false).search("auth")).toEqual([]);
  });

  it("searches what the user can read, not the names and bytes around it", async () => {
    const messages = [
      { id: "m1", type: "user", text: "hello", files: [{ name: "shot.png", uri: "data:image/png;base64,QWJjZGVm" }], time: { created: 1 } },
      {
        id: "m2",
        type: "assistant",
        agent: "build",
        model: { id: "scripted", providerID: "local" },
        time: { created: 2 },
        content: [{ type: "tool", id: "t1", name: "shell", state: { status: "completed", input: { command: "ls docs" }, content: [] } }],
      },
    ];
    const client = {
      listSessionsPage: vi.fn().mockResolvedValue({ items: [{ id: "s1", title: "Chat", time: { created: 1, updated: 1 } }] }),
      messages: vi.fn().mockResolvedValue(messages),
    };
    const s = new SessionListService(
      () => client as never,
      () => "/work",
      () => undefined,
      new Generation(),
      vi.fn(),
      vi.fn(),
      () => 10,
    );
    for (const noise of ["assistant", "build", "scripted", "completed", "shell", "QWJj"]) expect(await s.search(noise), noise).toEqual([]);
    for (const text of ["hello", "shot.png", "ls docs"]) expect(await s.search(text), text).toHaveLength(1);
  });
});
