import { describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";
import { SupportPromptService } from "../../src/chat/supportPrompt";
import { projectLinks } from "../../src/shared/projectLinks";
import {
  applyAction,
  initialSupportPromptState,
  markAsked,
  readSupportPromptState,
  shouldAsk,
  SUPPORT_PROMPT,
  type SupportPromptState,
} from "../../src/shared/supportPrompt";

const T0 = new Date(2026, 11, 1, 12).getTime();
const DAY = 24 * 60 * 60 * 1000;

function state(patch: Partial<SupportPromptState> = {}): SupportPromptState {
  return { ...initialSupportPromptState(), ...patch };
}

const { replies: ENOUGH, interval: INTERVAL } = SUPPORT_PROMPT;

describe("shouldAsk", () => {
  it("first asks as soon as enough replies are completed", () => {
    expect(shouldAsk(state({ replies: ENOUGH - 1 }), T0)).toBe(false);
    expect(shouldAsk(state({ replies: ENOUGH }), T0)).toBe(true);
  });

  it("asks again only after the interval and as many replies", () => {
    const asked = markAsked(state({ replies: ENOUGH }), T0);
    expect(shouldAsk({ ...asked, replies: 100_000 }, T0 + INTERVAL - 1)).toBe(false);
    expect(shouldAsk({ ...asked, replies: ENOUGH - 1 }, T0 + INTERVAL)).toBe(false);
    expect(shouldAsk({ ...asked, replies: ENOUGH }, T0 + INTERVAL)).toBe(true);
  });

  it("only Don't ask again ends it; the actions and Later keep the schedule", () => {
    const ready = state({ replies: 999 });
    expect(shouldAsk(applyAction(ready, "never"), T0 + 10 * INTERVAL)).toBe(false);
    expect(shouldAsk(applyAction(ready, "later", true), T0)).toBe(false);
    expect(shouldAsk(applyAction(ready, "star", true), T0)).toBe(false);
    for (const action of ["star", "sponsor", "review", "later"] as const) {
      expect(shouldAsk(applyAction(ready, action), T0)).toBe(true);
    }
  });

  it("keeps the choice and the last ask saved by earlier versions", () => {
    expect(readSupportPromptState({ day: "2026-12-01", replies: 400, asks: 3, done: true }).done).toBe(true);
    const asked = readSupportPromptState({ day: "2026-12-01", replies: 400, asks: 3, done: false });
    expect(shouldAsk(asked, T0 + DAY)).toBe(false);
    expect(shouldAsk(asked, T0 + INTERVAL + DAY)).toBe(true);
    expect(readSupportPromptState({ day: "2026-12-01", replies: 12, asks: 0, done: false })).toEqual({ replies: 12, done: false });
    for (const broken of [undefined, null, "x", { replies: "9", askedAt: "now" }]) {
      expect(readSupportPromptState(broken)).toEqual(initialSupportPromptState());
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

  it("counts only completed replies and asks once in the interval, however many follow", () => {
    const s = setup();
    s.service.onExecution({ status: "succeeded" }); // not after a running turn: ignored
    for (let i = 0; i < ENOUGH - 1; i++) s.reply();
    s.reply("failed");
    expect(s.post).not.toHaveBeenCalled();
    s.reply();
    expect(s.post).toHaveBeenCalledTimes(1);
    expect(s.post).toHaveBeenCalledWith({ type: "supportPrompt" });
    for (let day = 0; day < 29; day++) {
      for (let i = 0; i < 100; i++) s.reply();
      s.advance(DAY);
    }
    expect(s.post).toHaveBeenCalledTimes(1);
    s.advance(2 * DAY);
    s.reply();
    expect(s.post).toHaveBeenCalledTimes(2);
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
    for (let i = 0; i < ENOUGH + 5; i++) s.reply();
    expect(s.post).not.toHaveBeenCalled();
    visible = true;
    s.reply();
    expect(s.post).toHaveBeenCalledTimes(1);
  });

  it("does not spend an ask while the chat is hidden", () => {
    const s = setup(() => false);
    for (let i = 0; i < 100; i++) s.reply();
    expect(s.post).not.toHaveBeenCalled();
    expect((s.store.get("opencode.supportPrompt") as SupportPromptState).askedAt).toBeUndefined();
  });

  it("opens the chosen link without changing the schedule", async () => {
    const s = setup();
    await s.service.act("sponsor");
    expect(s.openExternal).toHaveBeenCalledWith("https://github.com/sponsors/o");
    await s.service.act("later");
    expect(s.openExternal).toHaveBeenCalledTimes(1);
    expect((s.store.get("opencode.supportPrompt") as SupportPromptState | undefined)?.done ?? false).toBe(false);
    for (let i = 0; i < ENOUGH; i++) s.reply();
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
