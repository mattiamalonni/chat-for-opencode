import { describe, expect, it, vi } from "vitest";
import { Generation } from "../../src/chat/generation";
import { SessionListService } from "../../src/chat/sessionListService";

function service(openSession = "other") {
  const client = {
    messages: vi.fn().mockResolvedValue([{ id: "m1", type: "idle", time: { created: 100 } }]),
    permissions: vi.fn().mockResolvedValue([]),
    forms: vi.fn().mockResolvedValue([]),
    listSessionsPage: vi.fn().mockResolvedValue({ items: [], next: undefined }),
  };
  const s = new SessionListService(
    () => client as never,
    () => "/work",
    () => openSession,
    new Generation(),
    vi.fn(),
    vi.fn(),
    () => 10,
  );
  // `toSummaries` is private; exercise it through `refresh()` with a one-session list, which is the
  // same path the controller uses after every event burst.
  client.listSessionsPage.mockResolvedValue({ items: [busy], next: undefined });
  return { s, client };
}

const busy = { id: "s1", title: "Session", time: { created: 1, updated: 100, busy: 1000, idle: 0 } };

describe("session list summaries", () => {
  it("reuses a deep fetch while the session is unchanged", async () => {
    const { s, client } = service();
    await s.refresh();
    await s.refresh();

    expect(client.messages).toHaveBeenCalledTimes(1);
  });

  it("says that a search failed instead of finding nothing", async () => {
    const { s, client } = service();
    client.listSessionsPage.mockRejectedValue(new Error("boom"));
    await expect(s.search("hello")).rejects.toThrow("boom");
    // Later pages only add to what was found.
    client.listSessionsPage.mockResolvedValueOnce({ items: [busy], next: "2" });
    expect(await s.search("session")).toHaveLength(1);
  });

  it("always refreshes the open session", async () => {
    const { s, client } = service("s1");
    await s.refresh();
    await s.refresh();

    expect(client.messages).toHaveBeenCalledTimes(2);
  });

  it("refetches when the session was updated since the cached fetch", async () => {
    const { s, client } = service();
    await s.refresh();
    client.listSessionsPage.mockResolvedValue({ items: [{ ...busy, time: { ...busy.time, updated: 101 } }], next: undefined });
    await s.refresh();

    expect(client.messages).toHaveBeenCalledTimes(2);
  });

  it("does not invalidate a load-more request when a refresh happens during it", async () => {
    const post = vi.fn();
    const second = { id: "s2", title: "Second", time: { created: 1, updated: 99 } };
    const client = {
      messages: vi.fn().mockResolvedValue([]),
      permissions: vi.fn().mockResolvedValue([]),
      forms: vi.fn().mockResolvedValue([]),
      listSessionsPage: vi
        .fn()
        .mockImplementation((_dir: string, _limit: number, cursor?: string) =>
          Promise.resolve(cursor ? { items: [second], next: undefined } : { items: [busy], next: "cursor-1" }),
        ),
    };
    const s = new SessionListService(
      () => client as never,
      () => "/work",
      () => "other",
      new Generation(),
      post,
      vi.fn(),
      () => 10,
    );
    await s.refresh();
    const loading = s.loadMore();
    // Event bursts call refresh constantly; with a single shared generation this throws
    // away the page the user had just asked for.
    await s.refresh();
    await loading;
    const items = post.mock.calls.at(-1)?.[0] as { items: Array<{ id: string }> };
    expect(items.items.map((i) => i.id)).toEqual(["s1", "s2"]);
  });

  it("caps concurrent deep fetches while a busy page refreshes", async () => {
    let active = 0;
    let peak = 0;
    const client = {
      messages: vi.fn().mockImplementation(async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return [];
      }),
      permissions: vi.fn().mockResolvedValue([]),
      forms: vi.fn().mockResolvedValue([]),
      listSessionsPage: vi.fn().mockResolvedValue({
        items: Array.from({ length: 18 }, (_, i) => ({ id: `s${i}`, title: "S", time: { created: 1, updated: 100, busy: 1000 } })),
        next: undefined,
      }),
    };
    const s = new SessionListService(
      () => client as never,
      () => "/work",
      () => "other",
      new Generation(),
      vi.fn(),
      vi.fn(),
      () => 50,
    );
    await s.refresh();
    expect(client.messages).toHaveBeenCalledTimes(18);
    expect(peak).toBeLessThanOrEqual(6);
  });

  it("posts the summaries to the webview", async () => {
    const post = vi.fn();
    const client = {
      messages: vi.fn().mockResolvedValue([{ id: "m1", type: "idle", time: { created: 100 } }]),
      permissions: vi.fn().mockResolvedValue([]),
      forms: vi.fn().mockResolvedValue([]),
      listSessionsPage: vi.fn().mockResolvedValue({ items: [busy], next: undefined }),
    };
    const s = new SessionListService(
      () => client as never,
      () => "/work",
      () => "other",
      new Generation(),
      post,
      vi.fn(),
      () => 10,
    );
    await s.refresh();
    expect(post).toHaveBeenCalledWith({
      type: "sessions",
      items: [expect.objectContaining({ id: "s1", busy: false })],
      currentId: "other",
      hasMore: false,
    });
  });

  const pendingPermission = { id: "perm_1", sessionID: "s1", action: "shell", resources: [] };
  const pendingForm = { id: "frm_1", sessionID: "s1", title: "Question", fields: [], metadata: {} };

  function withRequests(permissions: unknown[], forms: unknown[], autoApproves?: (sid: string) => boolean) {
    const post = vi.fn();
    const client = {
      messages: vi.fn().mockResolvedValue([]),
      permissions: vi.fn().mockResolvedValue(permissions),
      forms: vi.fn().mockResolvedValue(forms),
      listSessionsPage: vi.fn().mockResolvedValue({ items: [busy], next: undefined }),
    };
    const s = new SessionListService(
      () => client as never,
      () => "/work",
      () => "other",
      new Generation(),
      post,
      vi.fn(),
      () => 10,
      undefined,
      autoApproves,
    );
    return { s, post };
  }

  const needsInputOf = (post: ReturnType<typeof vi.fn>) => {
    const call = post.mock.calls.at(-1);
    if (!call) throw new Error("no post call recorded");
    return (call[0] as { items: Array<{ needsInput: boolean }> }).items[0].needsInput;
  };

  it("marks a pending permission as needing input when auto-approval does not apply", async () => {
    const { s, post } = withRequests([pendingPermission], [], () => false);
    await s.refresh();
    expect(needsInputOf(post)).toBe(true);
  });

  it("does not mark a permission as needing input when it would be auto-approved on open", async () => {
    const { s, post } = withRequests([pendingPermission], [], () => true);
    await s.refresh();
    expect(needsInputOf(post)).toBe(false);
  });

  it("keeps a pending question as needing input even with auto-approval enabled", async () => {
    const { s, post } = withRequests([], [pendingForm], () => true);
    await s.refresh();
    expect(needsInputOf(post)).toBe(true);
  });

  it("still marks pending permissions as needing input when no auto-approval predicate is supplied", async () => {
    const { s, post } = withRequests([pendingPermission], []);
    await s.refresh();
    expect(needsInputOf(post)).toBe(true);
  });

  describe("with the location-wide pending lists", () => {
    const idle = { id: "s1", title: "Session", time: { created: 1, updated: 100, idle: 100 } };

    function withPending(pending: { permissions: string[]; forms: string[] }, autoApproves?: (sid: string) => boolean) {
      const post = vi.fn();
      const client = {
        messages: vi.fn().mockResolvedValue([]),
        permissions: vi.fn().mockResolvedValue([]),
        forms: vi.fn().mockResolvedValue([]),
        pendingInputSessions: vi.fn().mockResolvedValue({ permissions: new Set(pending.permissions), forms: new Set(pending.forms) }),
        listSessionsPage: vi.fn().mockResolvedValue({ items: [idle], next: undefined }),
      };
      const s = new SessionListService(
        () => client as never,
        () => "/work",
        () => "s1",
        new Generation(),
        post,
        vi.fn(),
        () => 10,
        undefined,
        autoApproves,
      );
      return { s, post, client };
    }

    it("marks a session whose timestamps look settled, without per-session probes", async () => {
      const { s, post, client } = withPending({ permissions: ["s1"], forms: [] }, () => false);
      await s.refresh();
      expect(needsInputOf(post)).toBe(true);
      expect(client.pendingInputSessions).toHaveBeenCalledTimes(1);
      expect(client.permissions).not.toHaveBeenCalled();
      expect(client.forms).not.toHaveBeenCalled();
    });

    it("keeps auto-approval and questions semantics", async () => {
      const approved = withPending({ permissions: ["s1"], forms: [] }, () => true);
      await approved.s.refresh();
      expect(needsInputOf(approved.post)).toBe(false);

      const asked = withPending({ permissions: [], forms: ["s1"] }, () => true);
      await asked.s.refresh();
      expect(needsInputOf(asked.post)).toBe(true);
    });

    it("falls back to per-session probes when the lists are unavailable", async () => {
      const { s, post, client } = withPending({ permissions: [], forms: [] });
      client.pendingInputSessions.mockRejectedValue(new Error("404"));
      client.forms.mockResolvedValue([pendingForm]);
      await s.refresh();
      expect(client.forms).toHaveBeenCalledWith("s1", expect.anything());
      expect(needsInputOf(post)).toBe(true);
    });
  });

  const settled = { id: "s1", title: "Session", time: { created: 1, updated: 100, idle: 100 } };

  function withHistory(messages: unknown[], session: unknown = settled) {
    const post = vi.fn();
    const client = {
      messages: vi.fn().mockResolvedValue(messages),
      permissions: vi.fn().mockResolvedValue([]),
      forms: vi.fn().mockResolvedValue([]),
      listSessionsPage: vi.fn().mockResolvedValue({ items: [session], next: undefined }),
    };
    const s = new SessionListService(
      () => client as never,
      () => "/work",
      () => "other",
      new Generation(),
      post,
      vi.fn(),
      () => 10,
    );
    return { s, client, post };
  }

  const summaryOf = (post: ReturnType<typeof vi.fn>) => {
    const call = post.mock.calls.at(-1);
    if (!call) throw new Error("no post call recorded");
    return (call[0] as { items: Array<{ busy: boolean; needsInput: boolean; error?: string }> }).items[0];
  };

  it("reads the history of a settled session to find a failed turn", async () => {
    const { s, client, post } = withHistory([{ id: "m1", type: "idle", outcome: "failed", time: { created: 100 } }]);
    await s.refresh();
    expect(client.messages).toHaveBeenCalledTimes(1);
    expect(summaryOf(post)).toMatchObject({ busy: false, needsInput: false, error: "failed" });
  });

  it("reports an interrupted session whose timestamps still say busy", async () => {
    const staleBusy = { id: "s1", title: "Session", time: { created: 1, updated: 100, busy: 100 } };
    const { s, post } = withHistory(
      [
        { id: "m1", type: "user", text: "Hi", time: { created: 90 } },
        { id: "m2", type: "assistant", time: { created: 95, completed: 100 }, content: [], error: { type: "aborted", message: "Stopped" } },
      ],
      staleBusy,
    );
    await s.refresh();
    expect(summaryOf(post)).toMatchObject({ busy: false, error: "interrupted" });
  });

  it("keeps the cached error across event-burst refreshes", async () => {
    const { s, client, post } = withHistory([{ id: "m1", type: "idle", outcome: "interrupted", time: { created: 100 } }]);
    await s.refresh();
    await s.refresh();
    expect(client.messages).toHaveBeenCalledTimes(1);
    expect(summaryOf(post).error).toBe("interrupted");
  });
});

describe("session list traffic", () => {
  const row = (id: string, time: object = {}) => ({ id, title: id, time: { created: 1, updated: 100, busy: 90, idle: 100, ...time } });

  function live(open = "other") {
    let history: unknown[] = [{ id: "m1", type: "idle", outcome: "succeeded", time: { created: 100 } }];
    let page: { items: unknown[]; next?: string } = { items: [row("s1")] };
    let next: { items: unknown[]; next?: string } = { items: [] };
    const forms = new Set<string>();
    const post = vi.fn();
    const client = {
      messages: vi.fn(async () => history),
      pendingInputSessions: vi.fn(async () => ({ permissions: new Set<string>(), forms })),
      listSessionsPage: vi.fn(async (_dir: string, _limit: number, cursor?: string) => (cursor ? next : page)),
    };
    const s = new SessionListService(
      () => client as never,
      () => "/work",
      () => open,
      new Generation(),
      post,
      vi.fn(),
      () => 10,
    );
    return {
      s,
      client,
      forms,
      set: (change: { history?: unknown[]; page?: typeof page; next?: typeof next }) => {
        history = change.history ?? history;
        page = change.page ?? page;
        next = change.next ?? next;
      },
      rows: () => (post.mock.calls.at(-1)![0] as { items: Array<{ id: string; busy: boolean; needsInput: boolean }> }).items,
    };
  }

  it("reads the history of a settled chat once, however long the list stays open", async () => {
    vi.useFakeTimers();
    try {
      for (const open of ["other", "s1"]) {
        const t = live(open);
        await t.s.refresh();
        vi.advanceTimersByTime(60_000);
        await t.s.refresh();
        expect(t.client.messages).toHaveBeenCalledTimes(1);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a turn that ended, although only its idle time moved", async () => {
    const t = live();
    t.set({ history: [{ id: "m1", type: "user", text: "go", time: { created: 90 } }], page: { items: [row("s1", { idle: undefined })] } });
    await t.s.refresh();
    expect(t.rows()[0].busy).toBe(true);
    t.set({
      history: [{ id: "m2", type: "idle", outcome: "succeeded", time: { created: 105 } }],
      page: { items: [row("s1", { idle: 105 })] },
    });
    await t.s.refresh();
    expect(t.rows()[0].busy).toBe(false);
  });

  it("shows a question asked in a chat whose history is already known", async () => {
    const t = live();
    await t.s.refresh();
    t.forms.add("s1");
    await t.s.refresh();
    expect(t.rows()[0].needsInput).toBe(true);
  });

  it("does not trust a history it could not read", async () => {
    vi.useFakeTimers();
    try {
      const t = live();
      t.client.messages.mockRejectedValueOnce(new Error("timeout"));
      await t.s.refresh();
      vi.advanceTimersByTime(5000);
      await t.s.refresh();
      expect(t.client.messages).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks the server to leave archived chats out of the page", async () => {
    const t = live();
    await t.s.refresh();
    expect(t.client.listSessionsPage).toHaveBeenCalledWith("/work", 10, undefined, expect.anything(), false);
  });

  it("does not list a chat twice when it moves to the first page during a load-more", async () => {
    const t = live();
    t.set({ page: { items: [row("s1")], next: "c1" }, next: { items: [row("s2")] } });
    await t.s.refresh();
    const more = t.s.loadMore();
    t.set({ page: { items: [row("s2", { updated: 200 }), row("s1")], next: "c1" } });
    // Resolve the refresh while the older page is still being summarised.
    const known = t.client.pendingInputSessions.getMockImplementation()!;
    let release = () => {};
    t.client.pendingInputSessions.mockImplementationOnce(async () => {
      await new Promise<void>((r) => (release = r));
      return known();
    });
    await t.s.refresh();
    release();
    await more;
    expect(
      t
        .rows()
        .map((r) => r.id)
        .sort(),
    ).toEqual(["s1", "s2"]);
  });
});

describe("session list job badge", () => {
  const run = async (jobs: { kind: string }[]) => {
    const post = vi.fn();
    const client = {
      messages: vi.fn().mockResolvedValue([]),
      permissions: vi.fn().mockResolvedValue([]),
      forms: vi.fn().mockResolvedValue([]),
      listSessionsPage: vi.fn().mockResolvedValue({ items: [busy], next: undefined }),
    };
    const s = new SessionListService(
      () => client as never,
      () => "/work",
      () => "other",
      new Generation(),
      post,
      vi.fn(),
      () => 10,
      undefined,
      undefined,
      () => jobs.map((job, i) => ({ id: `job${i}`, sessionID: "s1", status: "running", started: 1, ...job })),
    );
    await s.refresh();
    const message = [...post.mock.calls.map(([m]) => m)].reverse().find((m: { type: string }) => m.type === "sessions");
    return message.items[0];
  };

  it("names the kind of a running background job", async () => {
    expect(await run([{ kind: "subagent" }, { kind: "subagent" }])).toMatchObject({ waiting: true, waitingJob: "subagent" });
  });

  it("falls back to a generic job when the kinds differ", async () => {
    expect(await run([{ kind: "subagent" }, { kind: "shell" }])).toMatchObject({ waiting: true, waitingJob: "other" });
  });

  it("adds nothing without a running job", async () => {
    const row = await run([]);
    expect(row.waitingJob).toBeUndefined();
  });
});
