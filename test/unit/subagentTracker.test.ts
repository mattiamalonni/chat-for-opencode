import { describe, expect, it, vi } from "vitest";
import { Generation } from "../../src/chat/generation";
import { SubagentTracker } from "../../src/chat/subagentTracker";

function tracker(sessionId = "parent") {
  const post = vi.fn();
  const client = {
    getSession: vi.fn().mockResolvedValue(undefined),
    messages: vi.fn().mockResolvedValue([]),
    permissions: vi.fn().mockResolvedValue([]),
    forms: vi.fn().mockResolvedValue([]),
    listChildSessions: vi.fn().mockResolvedValue([]),
  };
  const t = new SubagentTracker(
    () => client as never,
    () => sessionId,
    () => "/work",
    new Generation(),
    post,
    vi.fn(),
    async () => [],
    () => false,
  );
  return { t, post, client };
}

describe("SubagentTracker", () => {
  it("follows nested children by their parent chain", () => {
    const { t } = tracker();
    t.setParent("child", "parent");
    t.setParent("grandchild", "child");
    expect(t.isTracked("child")).toBe(true);
    expect(t.isTracked("grandchild")).toBe(true);
    expect(t.isTracked("unrelated")).toBe(false);
  });

  it("routes live events of unknown sessions nowhere", () => {
    const { t, post } = tracker();
    const event = { type: "session.status", data: { sessionID: "unrelated" } };
    t.postEvent("unrelated", event as never);
    expect(post).not.toHaveBeenCalled();
  });

  it("routes the open session's events to the chat", () => {
    const { t, post } = tracker();
    const event = { type: "session.status", data: { sessionID: "parent" } };
    t.postEvent("parent", event as never);
    expect(post).toHaveBeenCalledWith({ type: "event", event });
  });

  it("forgets a deleted child", () => {
    const { t } = tracker();
    t.setParent("child", "parent");
    t.track("child");
    expect(t.hasChild("child")).toBe(true);
    t.forget("child");
    expect(t.hasChild("child")).toBe(false);
  });

  describe("after the event stream was down", () => {
    const session = (busy: boolean) => ({ id: "child", parentID: "parent", time: { created: 1, updated: 1, busy: 5, idle: busy ? 1 : 9 } });
    const snapshots = (post: ReturnType<typeof vi.fn>) =>
      post.mock.calls.map(([m]) => m).filter((m) => m.type === "subagent") as Array<{ snapshot: { busy: boolean } }>;
    async function running() {
      const all = tracker();
      all.client.getSession.mockResolvedValue(session(true));
      all.t.track("child");
      await vi.waitFor(() => expect(snapshots(all.post)).toHaveLength(1));
      return all;
    }

    it("reads a running child again, and leaves a finished one alone", async () => {
      const { t, post, client } = await running();
      client.getSession.mockResolvedValue(session(false));
      await t.refresh();
      expect(snapshots(post).map((m) => m.snapshot.busy)).toEqual([true, false]);
      await t.refresh();
      expect(snapshots(post)).toHaveLength(2);
    });

    it("notices a finished child that was resumed", async () => {
      const { t, post, client } = await running();
      t.postEvent("child", { type: "session.execution.succeeded", data: { sessionID: "child" } } as never);
      client.listChildSessions.mockResolvedValue([session(true)]);
      await t.refresh();
      await vi.waitFor(() => expect(snapshots(post)).toHaveLength(2));
    });

    it("keeps the events that arrive during the read, after its result", async () => {
      const { t, post, client } = await running();
      const event = { type: "session.text.delta", data: { sessionID: "child" } };
      client.messages.mockImplementationOnce(async () => {
        t.postEvent("child", event as never);
        return [];
      });
      await t.refresh();
      expect(post.mock.calls.slice(-2).map(([m]) => m.type)).toEqual(["subagent", "subagentEvent"]);
    });

    it.each(["permissions", "forms", "getSession"] as const)("keeps what the child is asking when %s cannot be read", async (call) => {
      const { t, post, client } = await running();
      client[call].mockRejectedValueOnce(new Error("boom"));
      await t.refresh();
      expect(snapshots(post)).toHaveLength(1);
    });

    it("keeps the conversation on screen when its history cannot be read", async () => {
      const { t, post, client } = await running();
      client.messages.mockRejectedValueOnce(new Error("boom"));
      await t.refresh();
      expect(snapshots(post)).toHaveLength(1);
    });
  });
});
