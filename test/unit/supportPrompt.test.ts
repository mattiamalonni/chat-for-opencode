import { describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";
import { SupportPromptService } from "../../src/chat/supportPrompt";
import { projectLinks } from "../../src/shared/projectLinks";
import {
  applyAction,
  initialSupportPromptState,
  markAsked,
  shouldAsk,
  SUPPORT_PROMPT,
  type SupportPromptState,
} from "../../src/shared/supportPrompt";

const HOUR = 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 1);

function state(patch: Partial<SupportPromptState> = {}): SupportPromptState {
  return { ...initialSupportPromptState(), ...patch };
}

describe("shouldAsk", () => {
  it("first asks as soon as enough replies are completed, with no wait since install", () => {
    expect(shouldAsk(state({ replies: SUPPORT_PROMPT.replies - 1 }), T0)).toBe(false);
    expect(shouldAsk(state({ replies: SUPPORT_PROMPT.replies }), T0)).toBe(true);
  });

  it("then needs both further replies and the cooldown, with no cap on the number of asks", () => {
    const asked = markAsked(state({ replies: 40 }), T0);
    expect(shouldAsk({ ...asked, replies: 200 }, T0 + 1 * HOUR)).toBe(false);
    expect(shouldAsk({ ...asked, replies: 79 }, T0 + 99 * HOUR)).toBe(false);
    expect(shouldAsk({ ...asked, replies: 80 }, T0 + SUPPORT_PROMPT.cooldownHours * HOUR)).toBe(true);
    expect(shouldAsk({ ...asked, asks: 50, replies: 80 }, T0 + 99 * HOUR)).toBe(true);
  });

  it("never asks again after an action or Don't ask again; Later keeps the schedule", () => {
    const ready = state({ replies: 999 });
    expect(shouldAsk(applyAction(ready, "never"), T0)).toBe(false);
    expect(shouldAsk(applyAction(ready, "sponsor"), T0)).toBe(false);
    expect(shouldAsk(applyAction(ready, "later"), T0)).toBe(true);
  });
});

describe("SupportPromptService", () => {
  function setup(visible = true) {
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
      isVisible: () => visible,
      openExternal,
      now: () => now,
    });
    const reply = (status: "succeeded" | "failed" = "succeeded") => {
      service.onExecution({ status: "running" });
      service.onExecution({ status });
    };
    return { service, store, post, openExternal, reply, advance: (ms: number) => (now += ms) };
  }

  it("counts only completed replies, asks at the threshold, then waits for the cooldown", () => {
    const s = setup();
    s.service.onExecution({ status: "succeeded" }); // not after a running turn: ignored
    for (let i = 0; i < SUPPORT_PROMPT.replies - 1; i++) s.reply();
    s.reply("failed");
    expect(s.post).not.toHaveBeenCalled();
    s.reply();
    expect(s.post).toHaveBeenCalledTimes(1);
    expect(s.post).toHaveBeenCalledWith({ type: "supportPrompt" });
    for (let i = 0; i < SUPPORT_PROMPT.replies; i++) s.reply();
    expect(s.post).toHaveBeenCalledTimes(1);
    s.advance(SUPPORT_PROMPT.cooldownHours * HOUR);
    s.reply();
    expect(s.post).toHaveBeenCalledTimes(2);
  });

  it("does not spend an ask while the chat is hidden", () => {
    const s = setup(false);
    for (let i = 0; i < 100; i++) s.reply();
    expect(s.post).not.toHaveBeenCalled();
    expect((s.store.get("opencode.supportPrompt") as SupportPromptState).asks).toBe(0);
  });

  it("opens the chosen link and stops asking", async () => {
    const s = setup();
    await s.service.act("sponsor");
    expect(s.openExternal).toHaveBeenCalledWith("https://github.com/sponsors/o");
    await s.service.act("later");
    expect(s.openExternal).toHaveBeenCalledTimes(1);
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
