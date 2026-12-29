import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { test } from "./fixtures";
import type { SessionMessage } from "../../src/shared/api";
import type { HostMessage, WebviewMessage } from "../../src/shared/protocol";
import { STRINGS } from "../../src/shared/strings";

/** What must not happen to the user along the way: lost text, stolen focus, misleading states. */

const HARNESS = "file://" + join(__dirname, "harness.html");
const A = "ses_a";
const B = "ses_b";
const FILE = { id: "file", kind: "file" as const, label: "app.ts", uri: "file:///work/app.ts" };

const host = (page: Page, msg: HostMessage) => page.evaluate((m) => window.postMessage(m, "*"), msg as unknown as Record<string, unknown>);
const posted = async <T extends WebviewMessage["type"]>(page: Page, type: T) =>
  (await page.evaluate(() => (window as unknown as { __posted: WebviewMessage[] }).__posted)).filter(
    (m): m is Extract<WebviewMessage, { type: T }> => m.type === type,
  );
const input = (page: Page) => page.getByRole("textbox", { name: STRINGS.inputLabel });
const user = (id: string, text: string, created: number): SessionMessage => ({ id, type: "user", text, time: { created } });
const load = (page: Page, id: string, messages: SessionMessage[] = [], extra: Partial<{ busy: boolean }> = {}) =>
  host(page, { type: "session", session: { id, busy: false, messages, permissions: [], forms: [], ...extra } });

test.beforeEach(async ({ page }) => {
  await page.goto(HARNESS);
  await expect.poll(async () => (await posted(page, "ready")).length).toBeGreaterThan(0);
  await host(page, { type: "init", strings: { ...STRINGS }, platform: "windows", folders: [] });
  await host(page, { type: "connection", status: "connected" });
  await host(page, { type: "context", items: [FILE] });
  await load(page, A);
  await expect(page.getByRole("button", { name: STRINGS.pickFiles })).toBeEnabled();
});

test("a permission that arrives while typing leaves the focus and the text alone", async ({ page }) => {
  await input(page).click();
  await page.keyboard.type("update the first ");
  await host(page, {
    type: "session",
    session: {
      id: A,
      busy: true,
      messages: [],
      permissions: [{ id: "per_1", sessionID: A, action: "shell", resources: ["rm -rf build"], save: ["*"] }],
      forms: [],
    },
  });
  await expect(page.locator(".card.permission")).toBeVisible();
  await page.waitForTimeout(450);
  await page.keyboard.type("1 of 3 files");
  await expect(input(page)).toHaveValue("update the first 1 of 3 files");
  expect(await posted(page, "permissionReply")).toEqual([]);

  // Answered from the card, the focus comes back to the composer.
  await page.getByRole("button", { name: STRINGS.permissionAllowOnce }).click();
  await host(page, { type: "event", event: { type: "permission.replied", data: { sessionID: A, requestID: "per_1" } } });
  await expect(input(page)).toBeFocused();
});

test("closing the search from its button also clears it", async ({ page }) => {
  await load(page, A, [user("u1", "first", 1), user("u2", "second", 2)]);
  await expect(page.locator(".msg.user")).toHaveCount(2);
  const toggle = page.getByRole("button", { name: STRINGS.searchMessages });
  await toggle.click();
  await expect(page.getByRole("searchbox", { name: STRINGS.searchMessages })).toBeFocused();
  const count = page.locator(".search-count");
  await expect(count).toHaveText("");
  await expect(page.getByRole("button", { name: STRINGS.nextMatch })).toBeDisabled();
  await page.keyboard.type("nowhere");
  await expect(count).toHaveText(STRINGS.searchNoResults);
  await page.getByRole("searchbox", { name: STRINGS.searchMessages }).fill("second");
  await expect(count).toHaveText("1 of 1");
  await expect(page.locator(".filtered-out")).toHaveCount(1);
  await toggle.click();
  await expect(page.locator(".filtered-out")).toHaveCount(0);
});

test("a prompt, a starter or a queued message is added to what is already written", async ({ page }) => {
  await input(page).fill("my note");
  await page.getByRole("button", { name: STRINGS.starterExplain }).click();
  await expect(input(page)).toHaveValue(`my note\n\n${STRINGS.starterExplain}`);

  await input(page).fill("hello");
  await host(page, { type: "prefillDraft", sessionId: A, text: "Review $diff", attachments: [], template: true });
  await expect(input(page)).toHaveValue("hello\n\nReview $diff");

  await input(page).fill("my draft");
  await host(page, {
    type: "inbox",
    items: [{ id: "q1", sessionID: A, time: { created: 1 }, type: "user", delivery: "queue", payload: { text: "queued" } }],
  });
  await page.getByRole("button", { name: STRINGS.inboxEdit }).click();
  await expect(input(page)).toHaveValue("queued\n\nmy draft");
});

test("a starter about the active file sends that file along", async ({ page }) => {
  await page.getByRole("button", { name: STRINGS.starterExplain }).click();
  await expect(input(page)).toBeFocused();
  await input(page).press("Enter");
  expect((await posted(page, "send")).at(-1)).toMatchObject({ text: STRINGS.starterExplain, context: [FILE] });
});

test("the whole current-file chip adds it, its cross removes it", async ({ page }) => {
  const chip = page.locator(".composer .chip", { hasText: "app.ts" });
  await chip.locator("span").first().click();
  await expect(chip).not.toHaveClass(/off/);
  await chip.getByRole("button").click();
  await expect(chip).toHaveClass(/off/);
});

test("files attached to a message wait in their chat, and come back when it could not be sent", async ({ page }) => {
  const notes = { uri: "file:///work/notes.md", name: "notes.md", kind: "file" as const };
  const chip = page.locator(".composer .chip", { hasText: "notes.md" });
  await host(page, { type: "addAttachment", item: notes });
  await expect(chip).toBeVisible();
  await load(page, B);
  await expect(chip).toHaveCount(0);
  await load(page, A);
  await expect(chip).toBeVisible();

  await input(page).fill("read the notes");
  await input(page).press("Enter");
  await expect(chip).toHaveCount(0);
  await host(page, { type: "draftRestored", sessionId: A, text: "read the notes", attachments: [notes] });
  await expect(chip).toBeVisible();
  await expect(input(page)).toHaveValue("read the notes");

  // The retry went through, but something else was written meanwhile: only the sent files go away.
  await input(page).fill("another thing");
  await expect.poll(async () => (await posted(page, "saveDraft")).at(-1)?.text).toBe("another thing");
  await host(page, { type: "draftRestored", sessionId: A, text: "", force: true, attachments: [notes], sent: "read the notes" });
  await expect(chip).toHaveCount(0);
  await expect(input(page)).toHaveValue("another thing");
});

test("a message can be written while OpenCode is starting, and is sent only once it is ready", async ({ page }) => {
  await host(page, { type: "connection", status: "starting" });
  await input(page).fill("early bird");
  await input(page).press("Enter");
  expect(await posted(page, "send")).toEqual([]);
  await expect(input(page)).toHaveValue("early bird");
  await expect(page.locator(".drop-hint")).toContainText(STRINGS.notReadyHint);
  await host(page, { type: "connection", status: "connected" });
  await expect(page.getByRole("button", { name: STRINGS.send, exact: true })).toBeEnabled();
  await input(page).press("Enter");
  expect(await posted(page, "send")).toHaveLength(1);
});

test("what is written before the last chat opens goes into that chat", async ({ page }) => {
  await page.reload();
  await expect.poll(async () => (await posted(page, "ready")).length).toBeGreaterThan(0);
  await host(page, { type: "connection", status: "starting" });
  await input(page).fill("early bird");
  await load(page, B, [user("u1", "hello", 1)]);
  await expect(page.locator(".msg.user")).toHaveCount(1);
  await expect(input(page)).toHaveValue("early bird");
  // From then on each chat keeps its own text.
  await load(page, A);
  await expect(page.locator(".msg.user")).toHaveCount(0);
  await expect(input(page)).toHaveValue("");
  await load(page, B);
  await expect(input(page)).toHaveValue("early bird");
});

test("suggestions put the matching name first and say when files are still being searched", async ({ page }) => {
  await host(page, {
    type: "catalog",
    models: [],
    agents: [],
    skills: [],
    commands: [{ name: "new", description: "Start a session" }],
  });
  await host(page, {
    type: "promptCatalog",
    items: [{ id: "tests", title: "Write tests", description: "Add new tests", text: "x" }],
  });
  await input(page).click();
  await page.keyboard.type("/new");
  await expect(page.locator(".mention-popup li .mention-name")).toHaveText(["new", "Write tests"]);
  await input(page).fill("");
  await page.keyboard.type("@app");
  await expect(page.locator(".mention-popup")).toHaveText(STRINGS.searchingFiles);
  await host(page, { type: "fileResults", query: "app", items: [] });
  await expect(page.locator(".mention-popup")).toHaveText(STRINGS.noFilesOrSkillsFound);
});

test("a shell command says what Enter will do", async ({ page }) => {
  await input(page).fill("!npm test");
  await expect(page.locator(".drop-hint")).toContainText(STRINGS.shellHint);
});

test("the session menu says when nothing matches and stays open through a resync", async ({ page }) => {
  await host(page, { type: "sessions", items: [{ id: A, title: "Cart", updated: Date.now(), busy: false, needsInput: false }] });
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  const menu = page.getByRole("dialog", { name: STRINGS.sessions });
  await page.keyboard.type("zzz");
  await expect(menu.locator(".empty")).toHaveText(STRINGS.noSessionMatch.replace("{0}", "zzz"));
  await load(page, A);
  await expect(menu).toBeVisible();
});

test("a failed reply can be retried from its notice, but only while it is the last one", async ({ page }) => {
  const failed = (created: number) => ({
    type: "session.execution.failed",
    created,
    data: { sessionID: A, error: { message: "Overloaded" } },
  });
  await load(page, A, [user("u1", "explain this", 1000)], { busy: true });
  await host(page, { type: "event", event: failed(2000) });
  const retry = page.locator(".notice").getByRole("button", { name: STRINGS["action.retry"] });
  await retry.click();
  expect(await posted(page, "regenerate")).toEqual([
    { type: "regenerate", sessionId: A, messageID: "u1", text: "explain this", attachments: [] },
  ]);
  await host(page, {
    type: "event",
    event: {
      type: "session.inbox.enqueued",
      created: 3000,
      data: { sessionID: A, inboxID: "u2", item: { type: "user", payload: { text: "never mind" } } },
    },
  });
  await host(page, { type: "event", event: { type: "session.execution.started", created: 3001, data: { sessionID: A } } });
  await expect(page.locator(".msg.user")).toHaveCount(2);
  await expect(retry).toHaveCount(0);
});

test("a picked chat shows it is loading and nothing is sent to the previous one meanwhile", async ({ page }) => {
  const row = (id: string, title: string) => ({ id, title, updated: Date.now(), busy: false, needsInput: false });
  await host(page, { type: "sessions", items: [row(A, "Cart"), row(B, "Login")] });
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  await page.getByRole("button", { name: /^Login/ }).click();
  const log = page.getByRole("log");
  await expect(log).toHaveAttribute("aria-busy", "true");
  await input(page).fill("for the other chat");
  await input(page).press("Enter");
  expect(await posted(page, "send")).toEqual([]);
  await load(page, B);
  await expect(log).toHaveAttribute("aria-busy", "false");
});

test("a sent prompt can be copied", async ({ page }) => {
  await load(page, A, [user("u1", "first\nsecond", 1)]);
  await page.getByRole("button", { name: STRINGS.copyPrompt }).click();
  expect(await posted(page, "copy")).toEqual([{ type: "copy", text: "first\nsecond" }]);
});

test("in a narrow view the search bar keeps its arrows and its close button", async ({ page }) => {
  await page.setViewportSize({ width: 240, height: 640 });
  await load(page, A, [user("u1", "first", 1)]);
  await page.getByRole("button", { name: STRINGS.searchMessages }).click();
  await page.getByRole("searchbox", { name: STRINGS.searchMessages }).fill("first");
  const bar = await page.locator(".header-search").boundingBox();
  expect(bar!.x + bar!.width).toBeLessThanOrEqual(240);
  for (const name of [STRINGS.nextMatch, STRINGS.dismiss]) {
    const box = await page.locator(".header-search").getByRole("button", { name }).boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(240);
  }
});

test("an unexpected error in the chat reaches the log, and a harmless one does not", async ({ page }) => {
  await page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent("error", { message: "ResizeObserver loop completed with undelivered notifications." }));
    window.dispatchEvent(new ErrorEvent("error", { message: "boom", error: new TypeError("boom") }));
  });
  await expect.poll(async () => (await posted(page, "clientError")).map((m) => m.message)).toEqual(["uncaught error: TypeError: boom"]);
  expect((await posted(page, "clientError"))[0].stack).toContain("TypeError: boom");
});

test("files attached to a prompt are still there after the view was hidden, each in its chat", async ({ page }) => {
  const notes = { uri: "file:///work/notes.md", name: "notes.md", kind: "file" as const };
  const plan = { uri: "file:///work/plan.md", name: "plan.md", kind: "file" as const };
  await host(page, { type: "addAttachment", item: notes });
  await expect(page.locator(".composer .chip", { hasText: "notes.md" })).toBeVisible();
  await load(page, B);
  await host(page, { type: "addAttachment", item: plan });
  await expect(page.locator(".composer .chip", { hasText: "plan.md" })).toBeVisible();
  await expect(page.locator(".composer .chip", { hasText: "notes.md" })).toHaveCount(0);

  // VS Code discards a hidden chat and builds it again with the state it had saved.
  const saved = await page.evaluate(() => (window as unknown as { __lastState: unknown }).__lastState);
  await page.addInitScript((s) => ((window as unknown as { __initialState: unknown }).__initialState = s), saved);
  await page.reload();
  await expect.poll(async () => (await posted(page, "ready")).length).toBeGreaterThan(0);
  await host(page, { type: "connection", status: "connected" });
  await load(page, B);
  await expect(page.locator(".composer .chip", { hasText: "plan.md" })).toBeVisible();
  await expect(page.locator(".composer .chip", { hasText: "notes.md" })).toHaveCount(0);
  await load(page, A);
  await expect(page.locator(".composer .chip", { hasText: "notes.md" })).toBeVisible();

  // Sent with the prompt: they must not come back.
  await input(page).fill("read them");
  await input(page).press("Enter");
  expect((await posted(page, "send")).at(-1)?.attachments).toEqual([notes]);
  await expect(page.locator(".composer .chip", { hasText: "notes.md" })).toHaveCount(0);
  const after = await page.evaluate(() => (window as unknown as { __lastState: { attachments?: Record<string, unknown> } }).__lastState);
  expect(Object.keys(after.attachments ?? {})).toEqual([B]);
});

test("moving the caret away from an @ query keeps what is written", async ({ page }) => {
  const results = {
    type: "fileResults" as const,
    query: "ap",
    items: [{ uri: "file:///work/app.ts", name: "app.ts", kind: "file" as const, detail: "app.ts" }],
  };
  await input(page).click();
  await page.keyboard.type("first line @ap");
  await host(page, results);
  await expect(page.locator(".mention-popup")).toContainText("app.ts");
  // As Cmd+Left does on macOS, which sends no keyup for the arrow.
  await input(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
  await input(page).press("Tab");
  await expect(input(page)).toHaveValue("first line @ap");

  await input(page).fill("first line @ap");
  await expect(page.locator(".mention-popup")).toHaveCount(1);
  await input(page).click({ position: { x: 14, y: 14 } });
  await expect(page.locator(".mention-popup")).toHaveCount(0);
});

test("a library prompt still fills its variables after the view was rebuilt or another chat was open", async ({ page }) => {
  await host(page, { type: "prefillDraft", sessionId: A, text: "Fix $selection", attachments: [], template: true });
  await expect(page.locator(".input-highlight .variable-token")).toHaveText("$selection");
  await load(page, B);
  await expect(input(page)).toHaveValue("");
  await input(page).fill("echo $diff");
  await expect(page.locator(".input-highlight .variable-token")).toHaveCount(0);
  await load(page, A);
  await expect(page.locator(".input-highlight .variable-token")).toHaveText("$selection");

  // VS Code discards the chat view each time another view of the side bar is shown.
  await page.waitForTimeout(400);
  const saved = await page.evaluate(() => (window as unknown as { __lastState: unknown }).__lastState);
  await page.addInitScript((s) => ((window as unknown as { __initialState: unknown }).__initialState = s), saved);
  await page.reload();
  await expect.poll(async () => (await posted(page, "ready")).length).toBeGreaterThan(0);
  await host(page, { type: "init", strings: { ...STRINGS }, platform: "windows", folders: [] });
  await host(page, { type: "connection", status: "connected" });
  await load(page, A);
  await expect(input(page)).toHaveValue("Fix $selection");
  await input(page).press("Enter");
  expect((await posted(page, "send")).at(-1)).toMatchObject({ text: "Fix $selection", resolveVariables: true });

  // Emptied by hand, the prompt is gone and its variables with it.
  await host(page, { type: "prefillDraft", sessionId: A, text: "Fix $selection", attachments: [], template: true });
  await expect(input(page)).toHaveValue("Fix $selection");
  await input(page).fill("");
  await input(page).fill("echo $diff");
  await input(page).press("Enter");
  expect((await posted(page, "send")).at(-1)).not.toHaveProperty("resolveVariables");
});

const reply = (id: string, text: string, created: number): SessionMessage =>
  ({
    id,
    type: "assistant",
    agent: "build",
    model: { id: "m", providerID: "p" },
    content: [{ type: "text", text }],
    time: { created, completed: created + 1 },
  }) as unknown as SessionMessage;
const distanceFromEnd = (page: Page) =>
  page.locator(".conversation").evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));

test("the end of a reply stays in view when a request or a long prompt takes its place", async ({ page }) => {
  const text = Array.from({ length: 60 }, (_, i) => `Line ${i}`).join("\n\n");
  await load(page, A, [user("msg_1", "go", 1), reply("msg_2", text, 2)]);
  await expect(page.getByText("Line 59")).toBeVisible();
  await expect.poll(() => distanceFromEnd(page)).toBeLessThan(5);
  await host(page, {
    type: "event",
    event: {
      type: "permission.asked",
      data: { id: "per_1", sessionID: A, action: "shell", resources: ["npm test"], save: ["*"] },
    },
  } as HostMessage);
  await expect(page.locator(".card.permission")).toBeVisible();
  await page.waitForTimeout(200);
  expect(await distanceFromEnd(page)).toBeLessThan(5);
  await host(page, { type: "event", event: { type: "permission.replied", data: { sessionID: A, requestID: "per_1" } } } as HostMessage);
  await expect(page.locator(".card.permission")).toHaveCount(0);
  await input(page).fill("a\nb\nc\nd\ne\nf");
  await page.waitForTimeout(200);
  expect(await distanceFromEnd(page)).toBeLessThan(5);

  // Whoever is reading further up is not moved.
  await page.locator(".conversation").evaluate((el) => (el.scrollTop = 100));
  await page.waitForTimeout(100);
  await input(page).fill("a");
  await page.waitForTimeout(200);
  expect(await page.locator(".conversation").evaluate((el) => el.scrollTop)).toBe(100);
});

test("filtering the sessions keeps loading pages until one matches", async ({ page }) => {
  const row = (i: number, title: string) => ({ id: `ses_${i}`, title, updated: 1000 - i, busy: false, needsInput: false });
  const list = (n: number, hasMore: boolean, last = "Chat") =>
    host(page, {
      type: "sessions",
      items: Array.from({ length: n }, (_, i) => row(i, i === n - 1 ? last : `Chat ${i}`)),
      currentId: A,
      hasMore,
    } as unknown as HostMessage);
  await list(2, true);
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  await page.getByRole("searchbox", { name: STRINGS.filterSessions }).fill("needle");
  await expect.poll(async () => (await posted(page, "loadMoreSessions")).length).toBe(1);
  await list(4, true);
  await expect.poll(async () => (await posted(page, "loadMoreSessions")).length, { timeout: 2000 }).toBe(2);
  await list(6, true, "the needle");
  await expect(page.getByText("the needle")).toBeVisible();
  await page.waitForTimeout(400);
  expect((await posted(page, "loadMoreSessions")).length).toBe(2);
});

test("a turn that was compacted halfway shows its summary once, at the end", async ({ page }) => {
  const compaction = {
    id: "msg_3",
    type: "compaction",
    status: "completed",
    reason: "auto",
    summary: "So far",
    recent: "",
    time: { created: 5 },
  };
  const step = (id: string, text: string, created: number) => ({
    ...reply(id, text, created),
    cost: 0.01,
    tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } },
  });
  await load(page, A, [
    user("msg_1", "go", 1),
    step("msg_2", "first half", 2),
    compaction as unknown as SessionMessage,
    step("msg_4", "second half", 8),
    { id: "msg_5", type: "idle", time: { created: 20 } } as unknown as SessionMessage,
  ]);
  await expect(page.getByText("second half")).toBeVisible();
  await expect(page.locator(".turn-stats")).toHaveCount(1);
  const below = await page.locator(".turn-stats").evaluate((el) => el.getBoundingClientRect().top);
  expect(below).toBeGreaterThan(await page.getByText("second half").evaluate((el) => el.getBoundingClientRect().top));
});

test("a request that arrives while an answer is being written leaves the question and its keys alone", async ({ page }) => {
  const field = { key: "why", type: "string", title: "Why?", required: true };
  await host(page, {
    type: "event",
    event: { type: "form.created", data: { form: { id: "frm_1", sessionID: A, title: "Question", mode: "form", fields: [field] } } },
  } as unknown as HostMessage);
  const answer = page.locator(".attention-overlay input.text-input");
  await answer.click();
  await page.keyboard.type("see chapter ");
  await host(page, {
    type: "event",
    event: { type: "permission.asked", data: { id: "per_1", sessionID: A, action: "shell", resources: ["rm -rf build"], save: ["*"] } },
  } as HostMessage);
  await expect(page.locator(".attention-count")).toHaveText(STRINGS.attentionCount.replace("{0}", "2").replace("{1}", "2"));
  await page.waitForTimeout(500);
  await page.keyboard.type("1 and 3");
  expect(await posted(page, "permissionReply")).toEqual([]);
  await expect(answer).toHaveValue("see chapter 1 and 3");

  // Once the question is answered the request takes its place.
  await host(page, { type: "event", event: { type: "form.replied", data: { sessionID: A, id: "frm_1" } } } as HostMessage);
  await expect(page.locator(".attention-overlay .card.permission")).toBeVisible();
});

const FREE = { id: "free", modelID: "free", providerID: "opencode", name: "Free", enabled: true, variants: [], free: true };
const PAID = { ...FREE, id: "paid", modelID: "paid", providerID: "acme", name: "Paid", free: false };

test("without a provider the welcome screen says that only limited free models are there", async ({ page }) => {
  const note = page.getByRole("note");
  const catalog = (models: (typeof FREE)[]) => host(page, { type: "catalog", models, agents: [], skills: [] });
  await catalog([FREE]);
  await expect(note).toContainText(STRINGS.freeModelsOnly);
  await note.getByRole("button", { name: STRINGS["action.login"] }).click();
  expect(await posted(page, "action")).toEqual([{ type: "action", id: "login" }]);
  await catalog([FREE, PAID]);
  await expect(note).toHaveCount(0);
});

test("a reply refused for a usage limit offers another model", async ({ page }) => {
  await host(page, { type: "catalog", models: [FREE, PAID], agents: [], skills: [] });
  await load(page, A, [user("u1", "hi", 1)], { busy: true });
  const fail = (id: string, message: string) =>
    host(page, {
      type: "event",
      event: { type: "session.execution.failed", id, created: 2, data: { sessionID: A, error: { type: "x", message } } },
    } as HostMessage);
  await fail("e1", "socket hang up");
  const change = page.getByRole("button", { name: STRINGS["action.changeModel"] });
  await expect(page.getByText("socket hang up")).toBeVisible();
  await expect(change).toHaveCount(0);
  await fail("e2", "Free usage limit reached");
  await change.click();
  await expect(page.getByRole("listbox", { name: STRINGS.model })).toBeVisible();
});

test("lines added from the editor show once, are sent once and stay out when removed", async ({ page }) => {
  const uri = "file:///work/app.ts?start=3&end=9";
  await host(page, { type: "context", items: [FILE, { id: uri, kind: "selection", uri, label: "app.ts:3-9" }] });
  const chip = page.locator(".composer .chip", { hasText: "app.ts:3-9" });
  const item = { uri, name: "app.ts", kind: "selection" as const, detail: "app.ts:3-9" };
  await host(page, { type: "addAttachment", item });
  await expect(chip).toHaveCount(1);
  await expect(chip.locator(".chip-open")).toBeVisible();
  await expect(input(page)).toBeFocused();
  await expect(page.getByRole("button", { name: STRINGS.starterBugs })).toBeVisible();
  await input(page).fill("explain");
  await input(page).press("Enter");
  expect((await posted(page, "send")).at(-1)).toMatchObject({ attachments: [item], context: [] });

  await host(page, { type: "addAttachment", item });
  await chip.getByRole("button", { name: new RegExp(STRINGS.removeContext) }).click();
  await expect(chip).toHaveClass(/off/);
  await input(page).fill("again");
  await input(page).press("Enter");
  expect((await posted(page, "send")).at(-1)).toMatchObject({ attachments: [], context: [] });
});
