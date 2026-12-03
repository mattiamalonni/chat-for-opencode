import { describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";
import { SupportPromptService } from "../../src/chat/supportPrompt";
import { projectLinks } from "../../src/shared/projectLinks";
import {
  applyAction,
  dayKey,
  initialSupportPromptState,
  markAsked,
  recordReply,
  shouldAsk,
  SUPPORT_PROMPT,
  type SupportPromptState,
} from "../../src/shared/supportPrompt";

// Local noon, so adding a day never lands on the same calendar day whatever the timezone.
const T0 = new Date(2026, 11, 1, 12).getTime();
const DAY = 24 * 60 * 60 * 1000;

function state(patch: Partial<SupportPromptState> = {}): SupportPromptState {
  return { ...initialSupportPromptState(), ...patch };
}

describe("shouldAsk", () => {
  const [first, second, third] = SUPPORT_PROMPT.thresholds;
  const today = (patch: Partial<SupportPromptState> = {}) => state({ day: dayKey(T0), ...patch });

  it("first asks as soon as enough replies are completed today", () => {
    expect(shouldAsk(today({ replies: first - 1 }), T0)).toBe(false);
    expect(shouldAsk(today({ replies: first }), T0)).toBe(true);
  });

  it("asks again at each further threshold, with no time limit, and stops after the third", () => {
    const once = markAsked(today({ replies: first }), T0);
    expect(shouldAsk({ ...once, replies: second - 1 }, T0)).toBe(false);
    expect(shouldAsk({ ...once, replies: second }, T0)).toBe(true);
    const twice = markAsked({ ...once, replies: second }, T0);
    expect(shouldAsk({ ...twice, replies: third - 1 }, T0)).toBe(false);
    expect(shouldAsk({ ...twice, replies: third }, T0)).toBe(true);
    const thrice = markAsked({ ...twice, replies: third }, T0);
    expect(shouldAsk({ ...thrice, replies: 100_000 }, T0)).toBe(false);
  });

  it("starts again from zero the next day", () => {
    const spent = markAsked(today({ replies: third, asks: 2 }), T0);
    expect(shouldAsk(spent, T0)).toBe(false);
    const tomorrow = T0 + DAY;
    expect(shouldAsk(spent, tomorrow)).toBe(false);
    let next = spent;
    for (let i = 0; i < first; i++) next = recordReply(next, tomorrow);
    expect(next.replies).toBe(first);
    expect(shouldAsk(next, tomorrow)).toBe(true);
  });

  it("uses up every threshold already passed, so one ask covers them", () => {
    const late = markAsked(today({ replies: second + 10 }), T0);
    expect(late.asks).toBe(2);
    expect(shouldAsk({ ...late, replies: second + 11 }, T0)).toBe(false);
    expect(shouldAsk({ ...late, replies: third }, T0)).toBe(true);
  });

  it("only Don't ask again ends it, on any day; the actions and Later keep the schedule", () => {
    const ready = today({ replies: 999 });
    expect(shouldAsk(applyAction(ready, "never"), T0)).toBe(false);
    expect(shouldAsk(applyAction(ready, "never"), T0 + 30 * DAY)).toBe(false);
    expect(shouldAsk(applyAction(ready, "later", true), T0)).toBe(false);
    expect(shouldAsk(applyAction(ready, "star", true), T0)).toBe(false);
    for (const action of ["star", "sponsor", "review", "later"] as const) {
      expect(shouldAsk(applyAction(ready, action), T0)).toBe(true);
    }
  });
});

describe("SupportPromptService", () => {
  function setup(visible: () => boolean = () => true) {
    const store = new Map<string, unknown>();
    const globalState = {
      get: (key: string) => store.get(key),
      update: async (key: string, value: unknown) => void store.set(key, value),
    } as unknown as vscode.Memento;
    let now = T0;
    const post = vi.fn();
    const openExternal = vi.fn(async () => undefined);
    const service = new SupportPromptService({
      globalState,
      links: { repository: "https://github.com/o/r", sponsor: "https://github.com/sponsors/o", review: "https://m.test/review" },
      post,
      isVisible: visible,
      openExternal,
      now: () => now,
    });
    const reply = (status: "succeeded" | "failed" = "succeeded") => {
      service.onExecution({ status: "running" });
      service.onExecution({ status });
    };
    return { service, store, post, openExternal, reply, advance: (ms: number) => (now += ms) };
  }

  it("counts only completed replies and asks at each threshold, three times a day", () => {
    const [first, second, third] = SUPPORT_PROMPT.thresholds;
    const s = setup();
    s.service.onExecution({ status: "succeeded" }); // not after a running turn: ignored
    for (let i = 0; i < first - 1; i++) s.reply();
    s.reply("failed");
    expect(s.post).not.toHaveBeenCalled();
    s.reply();
    expect(s.post).toHaveBeenCalledTimes(1);
    expect(s.post).toHaveBeenCalledWith({ type: "supportPrompt" });
    for (let i = first; i < second - 1; i++) s.reply();
    expect(s.post).toHaveBeenCalledTimes(1);
    s.reply();
    expect(s.post).toHaveBeenCalledTimes(2);
    for (let i = second; i < third; i++) s.reply();
    expect(s.post).toHaveBeenCalledTimes(3);
    for (let i = 0; i < 1000; i++) s.reply();
    expect(s.post).toHaveBeenCalledTimes(3);
    s.advance(DAY);
    for (let i = 0; i < first; i++) s.reply();
    expect(s.post).toHaveBeenCalledTimes(4);
  });

  it("stays silent on later days after Don't ask again", async () => {
    const s = setup();
    await s.service.act("never");
    for (let day = 0; day < 3; day++) {
      s.advance(DAY);
      for (let i = 0; i < 400; i++) s.reply();
    }
    expect(s.post).not.toHaveBeenCalled();
  });

  it("asks on the next reply in a visible chat when the threshold passed while it was hidden", () => {
    let visible = false;
    const s = setup(() => visible);
    for (let i = 0; i < SUPPORT_PROMPT.thresholds[0] + 5; i++) s.reply();
    expect(s.post).not.toHaveBeenCalled();
    visible = true;
    s.reply();
    expect(s.post).toHaveBeenCalledTimes(1);
  });

  it("does not spend an ask while the chat is hidden", () => {
    const s = setup(() => false);
    for (let i = 0; i < 100; i++) s.reply();
    expect(s.post).not.toHaveBeenCalled();
    expect((s.store.get("opencode.supportPrompt") as SupportPromptState).asks).toBe(0);
  });

  it("opens the chosen link without changing the schedule", async () => {
    const s = setup();
    await s.service.act("sponsor");
    expect(s.openExternal).toHaveBeenCalledWith("https://github.com/sponsors/o");
    await s.service.act("later");
    expect(s.openExternal).toHaveBeenCalledTimes(1);
    expect((s.store.get("opencode.supportPrompt") as SupportPromptState | undefined)?.done ?? false).toBe(false);
    for (let i = 0; i < SUPPORT_PROMPT.thresholds[0]; i++) s.reply();
    expect(s.post).toHaveBeenCalledTimes(1);
  });

  it("opens the link and stops for good when Don't ask again was ticked", async () => {
    const s = setup();
    await s.service.act("star", true);
    expect(s.openExternal).toHaveBeenCalledWith("https://github.com/o/r");
    expect((s.store.get("opencode.supportPrompt") as SupportPromptState).done).toBe(true);
  });
});

describe("projectLinks", () => {
  it("derives every public link from package.json", () => {
    expect(
      projectLinks({
        name: "ext",
        publisher: "me",
        repository: { url: "git+https://github.com/me/ext.git" },
        sponsor: { url: "https://github.com/sponsors/me" },
      }),
    ).toEqual({
      marketplace: "https://marketplace.visualstudio.com/items?itemName=me.ext",
      review: "https://marketplace.visualstudio.com/items?itemName=me.ext&ssr=false#review-details",
      repository: "https://github.com/me/ext",
      issues: "https://github.com/me/ext/issues",
      sponsor: "https://github.com/sponsors/me",
    });
  });
});
