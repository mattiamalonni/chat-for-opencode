import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixtures";
import type { ServerEvent, SessionMessage } from "../../src/shared/api";
import type { HostMessage, WebviewMessage } from "../../src/shared/protocol";
import { STRINGS } from "../../src/shared/strings";

const HARNESS = "file://" + join(__dirname, "harness.html");
const SHOTS = join(__dirname, "screenshots");
const ISSUES_URL = "https://github.com/mattiamalonni/chat-for-opencode/issues";

function fixture(name: string): ServerEvent[] {
  return readFileSync(join(__dirname, "../fixtures", name), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as ServerEvent);
}

const S1 = "ses_e1a6de108ffeUoLnIxsC0Iz3qR";
const S2 = "ses_e1a6c6a18ffeykSYEWYa5gpP3I";
const S3 = "ses_e1a69c3cbffe81j4RaR5lg6YJH";

const MODELS = [
  {
    id: "hy4-flash-free",
    modelID: "hy4-flash-free",
    providerID: "opencode",
    name: "Hy4 flash Free",
    enabled: true,
    variants: [{ id: "none" }, { id: "high" }],
    capabilities: { tools: true, input: ["text", "image", "hologram"], output: ["text"] },
    limit: { context: 1048576, output: 65536 },
  },
  {
    id: "claude-sonnet-5.5",
    modelID: "claude-sonnet-5.5",
    providerID: "github-copilot",
    name: "Claude Sonnet 5.5",
    enabled: true,
    variants: [],
    limit: { context: 200000, output: 64000 },
  },
];
const PROMPTS = [
  {
    id: "review",
    title: "Review uncommitted changes",
    description: "Review the working-tree diff for bugs and risks",
    text: "Review these changes:\n\n$diff",
  },
  {
    id: "explain",
    title: "Explain this file",
    description: "Summarise what the active file does",
    text: "Explain $file",
  },
] as const;

const AGENTS = [
  { id: "build", name: "Build", description: "The default agent.", mode: "primary", hidden: false },
  { id: "plan", name: "Plan", description: "Read-only planning agent.", mode: "primary", hidden: false },
  { id: "reviewer", name: "Reviewer", description: "Reviews code.", mode: "primary", hidden: false },
];

type SendMessage = Extract<WebviewMessage, { type: "send" }>;
type AbortMessage = Extract<WebviewMessage, { type: "abort" }>;

async function host(page: Page, msg: HostMessage): Promise<void> {
  await page.evaluate((m) => window.postMessage(m, "*"), msg as unknown as Record<string, unknown>);
}

async function posted(page: Page): Promise<WebviewMessage[]> {
  return page.evaluate(() => (window as unknown as { __posted: WebviewMessage[] }).__posted);
}

async function lastPosted(page: Page, type: WebviewMessage["type"]): Promise<WebviewMessage | undefined> {
  return (await posted(page)).filter((m) => m.type === type).at(-1);
}

async function boot(page: Page, theme: "dark" | "light" = "dark"): Promise<string[]> {
  const cspErrors: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) cspErrors.push(m.text());
  });
  page.on("pageerror", (e) => cspErrors.push(String(e)));
  await page.goto(HARNESS);
  if (theme === "light") await page.evaluate(() => document.getElementById("theme")!.setAttribute("href", "theme-light.css"));
  await expect.poll(async () => (await posted(page)).some((m) => m.type === "ready")).toBe(true);
  await host(page, {
    type: "init",
    strings: { ...STRINGS },
    platform: "windows",
    folders: [{ uri: "file:///work", name: "work" }],
    activeFolder: "file:///work",
    issuesUrl: ISSUES_URL,
  });
  await host(page, { type: "connection", status: "connected" });
  await host(page, {
    type: "catalog",
    models: MODELS as never,
    agents: AGENTS as never,
    skills: [],
    selectedModel: { id: "hy4-flash-free", providerID: "opencode" },
    selectedAgent: "build",
  });
  await host(page, {
    type: "sessions",
    items: [{ id: S1, title: "Hello world reply", updated: Date.now() - 120_000, busy: false, needsInput: false }],
  });
  await host(page, { type: "session", session: null });
  await host(page, { type: "promptCatalog", items: [...PROMPTS] });
  await host(page, {
    type: "context",
    items: [
      { id: "file:///work/src/app.ts", kind: "file", uri: "file:///work/src/app.ts", label: "app.ts", detail: "src/app.ts" },
      {
        id: "file:///work/src/app.ts?start=3&end=9",
        kind: "selection",
        uri: "file:///work/src/app.ts?start=3&end=9",
        label: "app.ts:3-9",
        detail: "src/app.ts",
      },
    ],
  });
  return cspErrors;
}

/** A step telling the webview which paths this session touched, as the host emits on `session.step.ended`. */
async function ownFiles(page: Page, files: string[], created = 1): Promise<void> {
  await host(page, {
    type: "event",
    event: {
      type: "session.step.ended",
      created,
      data: { sessionID: S1, assistantMessageID: "msg_changes", finish: "stop", files },
    },
  });
}

/** Loads a session that actually owns `files`, as the host does before posting a real diff. */
async function bootWithOwnedChanges(page: Page, files: string[]): Promise<void> {
  await boot(page);
  await host(page, { type: "session", session: { id: S1, busy: false, messages: [], permissions: [], forms: [] } });
  await ownFiles(page, files);
}

test("file chips use the icon resolved by the host from the user's file icon theme", async ({ page }) => {
  const csp = await boot(page);
  // The webview asks for the paths it renders, in one batch.
  await expect
    .poll(async () => (await posted(page)).filter((m) => m.type === "fileIcons").at(-1))
    .toEqual({
      type: "fileIcons",
      paths: ["app.ts"],
    });

  const svg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#f00"/></svg>').toString("base64")}`;
  await host(page, {
    type: "fileIcons",
    icons: {
      "app.ts": { kind: "svg", src: svg },
      "notes.md": { kind: "font", fontFamily: "oc-file-icon-test", glyph: "", color: "#0f0", size: "150%" },
    },
    fonts: {},
  });
  await host(page, { type: "addAttachment", item: { uri: "file:///work/notes.md", name: "notes.md", kind: "file" } });

  const themed = page.locator(".chip .file-icon.themed");
  await expect(themed).toHaveCount(2);
  await expect(page.locator(".chip img.file-icon.code")).toHaveAttribute("src", svg);
  const font = page.locator(".chip span.file-icon.markdown");
  await expect(font).toHaveText("");
  expect(await font.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(0, 255, 0)");

  // A theme change invalidates the cache and the chips fall back to the built-in icons.
  await host(page, { type: "fileIcons", icons: {}, fonts: {}, reset: true });
  await expect(page.locator(".chip .file-icon.themed")).toHaveCount(0);
  await expect(page.locator(".chip .file-icon.code")).toHaveCount(1);
  expect(csp).toEqual([]);
});

test("changed-files rows use the themed file icon instead of the diff glyph", async ({ page }) => {
  await bootWithOwnedChanges(page, ["src/app.ts"]);
  await host(page, { type: "changedFiles", files: [{ file: "src/app.ts", patch: "@@", additions: 1, deletions: 1, status: "modified" }] });
  // The panel starts folded; the user decides when to reveal the changed files.
  const panel = page.locator(".panel.changes");
  await expect(panel).not.toHaveAttribute("open", "");
  await expect(panel.locator(".file-row")).toBeAttached();
  await panel.locator("summary").click();
  await expect(panel).toHaveAttribute("open", "");
  await expect.poll(async () => (await posted(page)).some((m) => m.type === "fileIcons" && m.paths.includes("src/app.ts"))).toBe(true);

  const svg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>').toString("base64")}`;
  await host(page, { type: "fileIcons", icons: { "src/app.ts": { kind: "svg", src: svg } }, fonts: {} });
  const icon = page.locator(".panel.changes .file-row img.file-icon");
  await expect(icon).toHaveCount(1);
  await expect(icon).toHaveAttribute("src", svg);
});

async function openSession(page: Page, id: string, events: ServerEvent[]): Promise<void> {
  await host(page, { type: "session", session: { id, busy: false, messages: [], permissions: [], forms: [] } });
  for (const event of events) await host(page, { type: "event", event });
}

/** Finished turns start folded; open whatever the test needs to inspect. */
async function expandSteps(page: Page): Promise<void> {
  // History and live events can still be folding into step groups on the next animation frame.
  // Click whatever is collapsed and retry until every header is actually expanded.
  await expect
    .poll(async () => {
      for (const work of await page.locator(".work-fold button[aria-expanded=false]").all()) await work.click();
      for (const header of await page.locator(".step-block .step-fold-header").all()) {
        if ((await header.getAttribute("aria-expanded")) !== "true") await header.click();
      }
      const state = await page.locator(".step-fold-header").evaluateAll((els) => els.map((el) => el.getAttribute("aria-expanded")));
      return state.length > 0 && state.every((value) => value === "true");
    })
    .toBe(true);
}

test("welcome screen, active file is opt-in and selections are attached", async ({ page }) => {
  const csp = await boot(page);
  await expect(page.getByRole("heading", { name: STRINGS.welcomeTitle })).toBeVisible();
  await expect(page.locator(".chip")).toHaveCount(2);
  // File-type icons: app.ts is code, the range is a selection.
  await expect(page.locator(".chip .file-icon.code")).toHaveCount(1);
  // The active file is shown but not attached until the user adds it.
  const addFile = page.getByRole("button", { name: `${STRINGS.addContext}: app.ts`, exact: true });
  await expect(addFile).toBeVisible();
  await expect(page.getByRole("button", { name: `${STRINGS.removeContext}: app.ts:3-9`, exact: true })).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "01-welcome-dark.png") });

  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("Explain this code");
  await input.press("Enter");
  const send = await lastPosted(page, "send");
  expect(send).toMatchObject({ type: "send", text: "Explain this code" });
  expect(send && "context" in send && send.context.map((c) => c.kind)).toEqual(["selection"]);
  await expect(input).toHaveValue("");
  expect(csp).toEqual([]);
});

test("adding the active file and removing a selection toggles the context chips", async ({ page }) => {
  await boot(page);
  const chip = page.locator(".chip").first();

  // Adding the file keeps the chip visible but marks it as attached.
  await page.getByRole("button", { name: `${STRINGS.addContext}: app.ts`, exact: true }).click();
  await expect(chip).not.toHaveClass(/off/);
  await expect(page.getByRole("button", { name: `${STRINGS.removeContext}: app.ts`, exact: true })).toBeVisible();

  // Removing the selection keeps its chip too.
  await page.getByRole("button", { name: `${STRINGS.removeContext}: app.ts:3-9`, exact: true }).click();
  await expect(page.getByRole("button", { name: `${STRINGS.addContext}: app.ts:3-9`, exact: true })).toBeVisible();
  await expect(page.locator(".chip")).toHaveCount(2);

  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("Only the file");
  await input.press("Enter");
  const send = await lastPosted(page, "send");
  expect(send && "context" in send && send.context.map((c) => c.kind)).toEqual(["file"]);
});

test("@ mentions search only workspace files", async ({ page }) => {
  await boot(page);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });

  await input.fill("@app");
  await expect.poll(async () => (await lastPosted(page, "searchFiles")) as unknown).toEqual({ type: "searchFiles", query: "app" });
  await host(page, {
    type: "fileResults",
    query: "app",
    items: [{ uri: "file:///work/src/app.ts", name: "app.ts", kind: "file", detail: "src/app.ts" }],
  });
  await expect(page.locator(".mention-popup")).toContainText("src/app.ts");
  await expect(page.locator(".mention-popup li")).toHaveCount(1);

  // `#` is not a trigger: typing it leaves plain text and posts no search.
  await input.fill("#git");
  await expect(page.locator(".mention-popup")).toHaveCount(0);
  expect((await posted(page)).filter((m) => m.type === "searchFiles" && m.query === "git")).toEqual([]);
});

test("dropping a file from outside shows an overlay and attaches it", async ({ page }) => {
  await boot(page);

  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData("text/uri-list", "file:///Users/me/notes.txt");
    window.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: dt }));
    window.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await expect(page.locator(".drop-overlay")).toContainText(STRINGS.dropFilesOverlay);

  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData("text/uri-list", "file:///Users/me/notes.txt");
    window.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await expect(page.locator(".drop-overlay")).toHaveCount(0);
  // The drop handler is async (it reads file content), so wait for the post instead of reading once.
  await expect
    .poll(async () => (await lastPosted(page, "dropFiles")) as unknown)
    .toMatchObject({
      files: [{ name: "notes.txt", uri: "file:///Users/me/notes.txt" }],
    });
  await expect(page.locator(".chip").filter({ hasText: "notes.txt" })).toHaveCount(1);

  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("Summarize this");
  await input.press("Enter");
  const send = await lastPosted(page, "send");
  expect(send && "attachments" in send && send.attachments.map((a) => a.name)).toContain("notes.txt");
});

test("a dropped file without a path is sent to the host as content", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["hello"], "clip.txt", { type: "text/plain" }));
    window.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  // Reading a File's bytes is async, so the dropFiles post can land after this evaluate.
  await expect
    .poll(async () => (await lastPosted(page, "dropFiles")) as unknown)
    .toMatchObject({ files: [{ name: "clip.txt", base64: "aGVsbG8=" }] });
  await expect(page.locator(".chip").filter({ hasText: "clip.txt" })).toHaveCount(1);
});

test("pasting an image into the prompt attaches it", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "shot.png", { type: "image/png" }));
    document
      .querySelector("textarea.input")!
      .dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
  });
  // Reading the File's bytes is async, so the dropFiles post can land after this evaluate.
  await expect
    .poll(async () => (await lastPosted(page, "dropFiles")) as unknown)
    .toMatchObject({
      files: [{ name: "shot.png", base64: "iVBORw0KGgo=", mime: "image/png" }],
    });
  await expect(page.locator(".chip").filter({ hasText: "shot.png" })).toHaveCount(1);

  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("Describe this screenshot");
  await input.press("Enter");
  const send = await lastPosted(page, "send");
  expect(send && "attachments" in send && send.attachments.map((a) => a.name)).toContain("shot.png");
});

test("clicking an attachment chip opens its file", async ({ page }) => {
  await boot(page);
  await host(page, { type: "addAttachment", item: { uri: "file:///work/shot.png", name: "shot.png", kind: "file", detail: "shot.png" } });

  const open = page.locator(".chip .chip-open[data-openable='true']");
  await expect(open).toHaveCount(1);
  await expect(open).toHaveAttribute("aria-label", `${STRINGS.openFile}: shot.png`);

  await open.click();
  expect(await lastPosted(page, "openAttachment")).toEqual({ type: "openAttachment", uri: "file:///work/shot.png" });
  await expect(open).toHaveCSS("user-select", "none");

  // The remove button is a sibling: clicking it must not open the file too.
  const before = (await posted(page)).filter((m) => m.type === "openAttachment").length;
  await page.locator(".chip").filter({ hasText: "shot.png" }).locator(".chip-remove").click();
  expect((await posted(page)).filter((m) => m.type === "openAttachment")).toHaveLength(before);
  await expect(page.locator(".chip").filter({ hasText: "shot.png" })).toHaveCount(0);
});

test("clicking an attachment chip in a sent prompt opens the project file", async ({ page }) => {
  await boot(page);
  const uri = "file:///work/src/app.ts?start=2&end=2";
  await host(page, {
    type: "session",
    session: {
      id: S1,
      busy: false,
      permissions: [],
      forms: [],
      messages: [
        {
          id: "msg_attached",
          type: "user",
          text: "check this file",
          time: { created: 1000 },
          // History carries URI attachments under `source`, plus inline ones with no path.
          files: [
            { source: { type: "uri", uri }, name: "app.ts" },
            { source: { type: "inline" }, name: "clip.txt" },
          ],
        },
      ],
    },
  });
  const chips = page.locator(".msg.user .chip");
  await expect(chips).toHaveCount(2);

  const open = chips.first().locator(".chip-open[data-openable='true']");
  await expect(open).toHaveAttribute("aria-label", `${STRINGS.openFile}: app.ts`);
  await open.click();
  expect(await lastPosted(page, "openAttachment")).toEqual({ type: "openAttachment", uri });

  // An inline attachment from history has no on-disk copy: its chip stays plain text.
  await expect(chips.nth(1).locator(".chip-open[data-openable='false']")).toHaveCount(1);
  const before = (await posted(page)).filter((m) => m.type === "openAttachment").length;
  await chips.nth(1).locator(".chip-open").click();
  expect((await posted(page)).filter((m) => m.type === "openAttachment")).toHaveLength(before);
});

test("an inline attachment without a file on disk is not openable", async ({ page }) => {
  await boot(page);
  await host(page, { type: "addAttachment", item: { uri: "data:image/png;base64,iVBORw0KGgo=", name: "old.png", kind: "file" } });
  await expect(page.locator(".chip .chip-open[data-openable='true']")).toHaveCount(0);
  await expect(page.locator(".chip .chip-open[data-openable='false']")).toHaveCount(1);
});

test("pasting plain text is not treated as a file", async ({ page }) => {
  await boot(page);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.click();
  // A synthetic paste cannot insert text, but dispatchEvent reports whether we cancelled it:
  // plain text must keep the browser's default paste (only file pastes are intercepted).
  const notCancelled = await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData("text/plain", "hello world");
    return document
      .querySelector("textarea.input")!
      .dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
  });
  expect(notCancelled).toBe(true);
  expect(await lastPosted(page, "dropFiles")).toBeUndefined();
});

test("the folder button asks the host to open the native file picker", async ({ page }) => {
  await boot(page);
  await page.getByRole("button", { name: STRINGS.pickFiles }).click();
  expect(await lastPosted(page, "pickFiles")).toMatchObject({ type: "pickFiles" });
});

test("Shift+Enter inserts a newline instead of sending", async ({ page }) => {
  await boot(page);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.click();
  await page.keyboard.type("line one");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("line two");
  await expect(input).toHaveValue("line one\nline two");
  expect(await lastPosted(page, "send")).toBeUndefined();
});

test("Up/Down in the composer recall previously sent prompts", async ({ page }) => {
  await boot(page);
  await openSession(page, S1, [
    {
      type: "session.inbox.enqueued",
      data: { sessionID: S1, inboxID: "msg_old", item: { type: "user", payload: { text: "first prompt" } } },
    },
    {
      type: "session.inbox.enqueued",
      data: { sessionID: S1, inboxID: "msg_last", item: { type: "user", payload: { text: "second prompt" } } },
    },
  ]);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await expect(page.locator(".msg.user .user-text")).toHaveText(["first prompt", "second prompt"]);

  await input.press("ArrowUp");
  await expect(input).toHaveValue("second prompt");
  await input.press("ArrowUp");
  await expect(input).toHaveValue("first prompt");
  // Oldest prompt: another Up stays put instead of clearing the field.
  await input.press("ArrowUp");
  await expect(input).toHaveValue("first prompt");
  await input.press("ArrowDown");
  await expect(input).toHaveValue("second prompt");
  await input.press("ArrowDown");
  await expect(input).toHaveValue("");

  // Starting from a draft, Down after the newest prompt restores that draft.
  await input.fill("unfinished draft");
  await input.press("ArrowUp");
  await expect(input).toHaveValue("second prompt");
  await input.press("ArrowDown");
  await expect(input).toHaveValue("unfinished draft");
});

test("Up/Down recall prompts only from the first/last line of a multi-line draft", async ({ page }) => {
  await boot(page);
  const mark = (await posted(page)).length;
  await openSession(page, S1, [
    {
      type: "session.inbox.enqueued",
      data: { sessionID: S1, inboxID: "msg_old", item: { type: "user", payload: { text: "old prompt" } } },
    },
  ]);
  await expect.poll(async () => (await posted(page)).slice(mark).some((m) => m.type === "saveDraft" && m.text === "")).toBe(true);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("line one\nline two\nline three");
  // Caret on the last line: Up moves between lines, not through history.
  await input.press("ArrowUp");
  await expect(input).toHaveValue("line one\nline two\nline three");
  await input.press("ArrowUp");
  await expect(input).toHaveValue("line one\nline two\nline three");
  // Now on the first line: Up recalls the previous prompt.
  await input.press("ArrowUp");
  await expect(input).toHaveValue("old prompt");
  await input.press("ArrowDown");
  await expect(input).toHaveValue("line one\nline two\nline three");
});

test("Up/Down move the caret between soft-wrapped lines before recalling prompts", async ({ page }) => {
  await boot(page);
  const mark = (await posted(page)).length;
  await openSession(page, S1, [
    {
      type: "session.inbox.enqueued",
      data: { sessionID: S1, inboxID: "msg_old", item: { type: "user", payload: { text: "old prompt" } } },
    },
  ]);
  await expect.poll(async () => (await posted(page)).slice(mark).some((m) => m.type === "saveDraft" && m.text === "")).toBe(true);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  // One paragraph, no line breaks, long enough to wrap onto several visual lines.
  const paragraph = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");
  await input.fill(paragraph);
  const caret = () => input.evaluate((el: HTMLTextAreaElement) => el.selectionStart);
  const lineHeight = await input.evaluate((el: HTMLTextAreaElement) => parseFloat(getComputedStyle(el).lineHeight));
  expect(await input.evaluate((el: HTMLTextAreaElement) => el.scrollHeight)).toBeGreaterThan(lineHeight * 2.5);

  // Caret at the end (last visual line): Up moves to the line above instead of recalling history.
  expect(await caret()).toBe(paragraph.length);
  await input.press("ArrowUp");
  await expect(input).toHaveValue(paragraph);
  expect(await caret()).toBeLessThan(paragraph.length);
  // Caret in the middle of a wrapped line: Down moves down, it does not jump through history.
  await input.press("ArrowDown");
  await expect(input).toHaveValue(paragraph);

  // From the first visual line Up recalls the previous prompt, and Down restores the draft.
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 2));
  await input.press("ArrowUp");
  await expect(input).toHaveValue("old prompt");
  await input.press("ArrowDown");
  await expect(input).toHaveValue(paragraph);
});

test("modified Up/Down keys move the caret instead of recalling prompts", async ({ page }) => {
  await boot(page);
  const mark = (await posted(page)).length;
  await openSession(page, S1, [
    {
      type: "session.inbox.enqueued",
      data: { sessionID: S1, inboxID: "msg_old", item: { type: "user", payload: { text: "first prompt" } } },
    },
  ]);
  // The composer persists the old draft when the session switches; wait for that effect before
  // typing, otherwise the switch can land after `fill` and silently clear the new text.
  await expect.poll(async () => (await posted(page)).slice(mark).some((m) => m.type === "saveDraft" && m.text === "")).toBe(true);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("draft in progress");
  // Cmd/Ctrl+Up are standard caret shortcuts, not prompt-history navigation.
  await input.press("Meta+ArrowUp");
  await expect(input).toHaveValue("draft in progress");
  await input.press("Control+ArrowUp");
  await expect(input).toHaveValue("draft in progress");
  await input.press("Alt+ArrowDown");
  await expect(input).toHaveValue("draft in progress");
});

test("streams a real recorded conversation with reasoning, markdown and tool cards", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse1.jsonl");
  // Stop in the middle of the reasoning stream.
  const firstDelta = events.findIndex((e) => e.type === "session.reasoning.delta") + 1;
  await openSession(page, S1, events.slice(0, firstDelta));
  // While streaming: stop button visible, reasoning shows "Thinking…"
  await expect(page.getByRole("button", { name: STRINGS.stop })).toBeVisible();
  await expect(page.locator(".reasoning summary")).toContainText(STRINGS.thinking);
  await page.getByRole("button", { name: STRINGS.stop }).click();
  expect(await lastPosted(page, "abort")).toEqual({ type: "abort" });

  for (const event of events.slice(firstDelta)) await host(page, { type: "event", event });
  await expect(page.getByRole("button", { name: STRINGS.send })).toBeVisible();
  await expect(page.locator(".msg.assistant .md").first()).toContainText("hello world");

  // Each step keeps its prose visible and folds its own thoughts/tools; expand them all.
  const blocks = page.locator(".step-block");
  await expect(blocks.first()).toBeVisible();
  await expandSteps(page);

  // The first step holds thoughts only: opening it shows them, and they can still be folded.
  const thoughts = page.locator(".reasoning").first();
  await expect(thoughts).toHaveAttribute("open", "");
  await thoughts.locator("summary").click();
  await expect(thoughts).not.toHaveAttribute("open", "");

  // Tool calls keep the order the model produced them in, around their narration.
  const tools = page.locator(".tool");
  await expect(tools).toHaveCount(3);
  await expect(tools.nth(0).locator(".tool-name")).toHaveText("write");
  await expect(tools.nth(0).locator(".chevron")).toHaveCount(1);
  await expect(tools.nth(0).locator(".file-base")).toHaveText("hello.txt");
  await tools.nth(1).locator(".tool-header").click();
  await expect(tools.nth(1).locator(".tool-body")).toContainText("PATH_DOES_NOT_EXIST");
  await expect(tools.nth(1).locator(".tool-header")).toHaveAttribute("aria-expanded", "true");
  await page.screenshot({ path: join(SHOTS, "02-conversation-dark.png"), fullPage: true });
  // The same conversation in a wide editor tab: prose must stay readable, not span the whole width.
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.screenshot({ path: join(SHOTS, "02-conversation-wide-dark.png") });
});

test("keeps thoughts and tools in production order with one line per call", async ({ page }) => {
  await boot(page);
  const sid = "ses_order";
  const m1 = { sessionID: sid, assistantMessageID: "m1" };
  const m2 = { sessionID: sid, assistantMessageID: "m2" };
  const tool = (base: typeof m1, id: string, name: string, input: Record<string, unknown>): ServerEvent[] => [
    { type: "session.tool.input.started", data: { ...base, id, name } },
    { type: "session.tool.input.ended", data: { ...base, id, text: JSON.stringify(input) } },
    { type: "session.tool.called", data: { ...base, id, input } },
    { type: "session.tool.success", data: { ...base, id, content: [{ type: "text", text: "ok" }] } },
  ];
  await openSession(page, sid, [
    { type: "session.step.started", data: { ...m1, agent: "build" } },
    { type: "session.reasoning.started", data: { ...m1, ordinal: 0 } },
    { type: "session.reasoning.ended", data: { ...m1, ordinal: 0, text: "first thought" } },
    { type: "session.text.started", data: { ...m1, ordinal: 0 } },
    { type: "session.text.ended", data: { ...m1, ordinal: 0, text: "checking files" } },
    ...tool(m1, "t1", "read", { path: "a.txt" }),
    ...tool(m1, "t2", "read", { path: "b.txt" }),
    { type: "session.step.ended", data: { ...m1, finish: "tool-calls" } },
    { type: "session.step.started", data: { ...m2, agent: "build" } },
    { type: "session.reasoning.started", data: { ...m2, ordinal: 0 } },
    { type: "session.reasoning.ended", data: { ...m2, ordinal: 0, text: "second thought" } },
    ...tool(m2, "t3", "shell", { command: "ls" }),
    { type: "session.step.ended", data: { ...m2, finish: "tool-calls" } },
    { type: "session.execution.succeeded", data: { sessionID: sid } },
  ]);

  // Production order is preserved: the thought before the sentence folds above it, while the tool
  // calls that came after it stay below. Step 2 has no prose, so its tool joins that trailing fold.
  const blocks = page.locator(".step-block");
  await expect(blocks).toHaveCount(2);
  await expandSteps(page);

  // Every call is one click away, with no group in between.
  await expect(blocks.nth(1).locator(".tool")).toHaveCount(3);
  // read/edit steps are one line: status, action, file icon + name/path, no separate file card.
  const reads = blocks.nth(1).locator(".tool");
  await expect(reads.nth(0).locator(".chevron")).toHaveCount(1);
  await expect(reads.nth(0).locator(".tool-name")).toHaveText("read");
  await expect(reads.nth(0).locator(".file-base")).toHaveText("a.txt");
  await expect(reads.nth(0).locator(".tool-open-file")).toHaveCount(0);
  await expect(reads.nth(0).locator(".file-list")).toHaveCount(0);
  // A read has no patch, so the file name still opens the file; the rest of the row folds the details.
  await reads.nth(0).locator(".file-name").click();
  expect(await lastPosted(page, "openToolFile")).toEqual({ type: "openToolFile", path: "a.txt" });
  await expect(reads.nth(0).locator(".tool-header")).toHaveAttribute("aria-expanded", "false");
  const standalone = blocks.nth(1).locator(".tool").filter({ hasText: "shell" });
  await expect(standalone).toHaveCount(1);
  await expect(standalone.locator(".tool-name")).toHaveText("shell");

  // Measure all four in one task: expanding cards can scroll the conversation, and separate
  // boundingBox() awaits could otherwise straddle that scroll and produce a false ordering failure.
  const y = await page.evaluate(() => {
    const at = (el: Element | null | undefined) => (el ? el.getBoundingClientRect().y : Number.POSITIVE_INFINITY);
    const byText = (selector: string, text: string) =>
      [...document.querySelectorAll(selector)].find((el) => el.textContent?.includes(text));
    return {
      thought: at(document.querySelector(".reasoning")),
      narration: at(byText(".md", "checking files")),
      read: at(document.querySelector(".tool")),
      standalone: at(byText(".tool", "shell")),
    };
  });
  expect(y.thought).toBeLessThan(y.narration);
  expect(y.narration).toBeLessThan(y.read);
  expect(y.read).toBeLessThan(y.standalone);
});

test("a finished turn folds its intermediate steps and can expand them", async ({ page }) => {
  await boot(page);
  const sid = "ses_fold";
  const base = { sessionID: sid };
  const events: ServerEvent[] = [
    { type: "session.inbox.enqueued", created: 1000, data: { ...base, inboxID: "u1", item: { type: "user", payload: { text: "do it" } } } },
    { type: "session.execution.started", created: 1010, data: base },
    { type: "session.step.started", created: 1100, data: { ...base, assistantMessageID: "m1", agent: "build" } },
    { type: "session.reasoning.started", created: 1110, data: { ...base, assistantMessageID: "m1", ordinal: 0 } },
    { type: "session.reasoning.ended", created: 1120, data: { ...base, assistantMessageID: "m1", ordinal: 0, text: "thinking hard" } },
    { type: "session.text.started", created: 1130, data: { ...base, assistantMessageID: "m1", ordinal: 0 } },
    { type: "session.text.ended", created: 1140, data: { ...base, assistantMessageID: "m1", ordinal: 0, text: "intermediate narration" } },
    { type: "session.step.ended", created: 1150, data: { ...base, assistantMessageID: "m1", finish: "tool-calls" } },
    { type: "session.step.started", created: 1200, data: { ...base, assistantMessageID: "m2", agent: "build" } },
    { type: "session.reasoning.started", created: 1205, data: { ...base, assistantMessageID: "m2", ordinal: 0 } },
    { type: "session.reasoning.ended", created: 1206, data: { ...base, assistantMessageID: "m2", ordinal: 0, text: "final thought" } },
    { type: "session.text.started", created: 1210, data: { ...base, assistantMessageID: "m2", ordinal: 0 } },
    { type: "session.text.ended", created: 1220, data: { ...base, assistantMessageID: "m2", ordinal: 0, text: "final answer" } },
    { type: "session.step.ended", created: 1230, data: { ...base, assistantMessageID: "m2", finish: "stop" } },
  ];
  await openSession(page, sid, events);
  // Both steps carry prose, so each keeps its own fold; the live one shows its latest work.
  const blocks = page.locator(".step-block");
  await expect(blocks).toHaveCount(2);
  await expect(page.locator(".conversation")).toContainText("intermediate narration");
  await expect(page.locator(".conversation")).toContainText("final answer");
  await expect(page.locator(".step-fold-body.tail")).toHaveCount(1);
  await expect(blocks.nth(1).locator(".step-fold-body.tail")).toContainText("final thought");

  await host(page, { type: "event", event: { type: "session.execution.succeeded", created: 1300, data: base } });

  // Finished: every fold closes, including the final step's; both prose blocks stay visible.
  const headers = blocks.locator(".step-fold-header");
  await expect(headers.nth(0)).toHaveAttribute("aria-expanded", "false");
  await expect(headers.nth(1)).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".conversation")).not.toContainText("thinking hard");
  await expect(page.locator(".conversation")).not.toContainText("final thought");
  await expect(page.locator(".conversation")).toContainText("final answer");
  await expect(page.locator(".conversation")).toContainText("intermediate narration");
  await expect(blocks.first().locator(".step-fold-all")).toHaveAttribute("aria-label", STRINGS.expandAllSteps);

  // One control can still reopen the whole turn, and each fold stays independently toggleable.
  await blocks.first().locator(".step-fold-all").click();
  await expect(headers.nth(0)).toHaveAttribute("aria-expanded", "true");
  await expect(headers.nth(1)).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".conversation")).toContainText("thinking hard");
  await expect(page.locator(".conversation")).toContainText("final thought");
  await expect(blocks.first().locator(".step-fold-all")).toHaveAttribute("aria-label", STRINGS.collapseAllSteps);

  await headers.first().click();
  await expect(headers.first()).toHaveAttribute("aria-expanded", "false");
  await expect(blocks.first().locator(".step-fold-body")).toHaveCount(0);
  await expect(blocks.nth(1).locator(".step-fold-body")).toContainText("final thought");
});

/** A turn of four steps: a look, an edit with a failed test, a second run, the answer. */
function longTurn(answer = "All fixed."): SessionMessage[] {
  const step = (n: number, content: unknown[]) => ({
    id: `m${n}`,
    type: "assistant",
    agent: "build",
    model: { id: "m", providerID: "p" },
    time: { created: 1000 + n * 100, completed: 1050 + n * 100 },
    tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } },
    content,
  });
  // A command that ran is a success for OpenCode, with its exit code aside.
  const tool = (id: string, name: string, input: object, exit?: number) => ({
    type: "tool",
    id,
    name,
    state: {
      status: "completed",
      input,
      content: exit ? [{ type: "text", text: "1 failed" }] : [],
      ...(exit === undefined ? {} : { metadata: { status: "completed", exit } }),
    },
  });
  return [
    { id: "u1", type: "user", text: "fix it", time: { created: 1000 } },
    step(1, [
      { type: "text", text: "Looking first." },
      tool("t1", "read", { filePath: "src/cart.ts" }),
      tool("t2", "grep", { pattern: "total" }),
    ]),
    step(2, [
      { type: "text", text: "Fixing it." },
      tool("t3", "edit", { filePath: "src/cart.ts" }),
      tool("t4", "shell", { command: "npm test" }, 1),
    ]),
    step(3, [{ type: "text", text: "Once more." }, tool("t5", "shell", { command: "npm test" }, 0)]),
    step(4, [{ type: "text", text: answer }]),
    { id: "i1", type: "idle", outcome: "succeeded", time: { created: 1600 } },
  ] as unknown as SessionMessage[];
}

test("a long finished turn shows its answer, with the work in one line that opens in order", async ({ page }) => {
  await boot(page);
  const session = { id: "ses_work", busy: false, permissions: [], forms: [] };
  await host(page, { type: "session", session: { ...session, messages: longTurn() } });
  const chat = page.locator(".conversation");
  const work = page.locator(".work-fold button");
  // The test that failed passed later: nothing is left to worry about.
  await expect(work).toHaveText("4 steps · 1 file changed");
  await expect(chat).toContainText("All fixed.");
  await expect(chat).not.toContainText("Looking first.");

  await work.click();
  // The comments head the calls that follow, with no step to open in turn.
  await expect(page.locator(".step-block")).toHaveCount(0);
  await expect(page.locator(".work-block .tool")).toHaveCount(5);
  const text = await chat.innerText();
  const order = ["Looking first.", "Fixing it.", "Once more.", "All fixed."].map((part) => text.indexOf(part));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(order[0]).toBeGreaterThan(0);
  await work.click();
  await expect(chat).not.toContainText("Looking first.");

  // The search reaches what is folded.
  await page.getByRole("button", { name: STRINGS.searchMessages }).click();
  await page.getByRole("searchbox", { name: STRINGS.searchMessages }).fill("once more");
  await expect(page.locator(".conversation mark[data-search-match]")).toHaveCount(1);
  await expect(page.locator(".tool-body")).toHaveCount(0);

  // A match inside a call opens that call only.
  await page.getByRole("searchbox", { name: STRINGS.searchMessages }).fill("1 failed");
  await expect(page.locator(".conversation mark[data-search-match]")).toHaveCount(1);
  await expect(page.locator(".tool-body")).toHaveCount(1);
  // It can still be folded, and closing the search leaves the turn as it was.
  await work.click();
  await expect(page.locator(".step-fold-body")).toHaveCount(0);
  await page.getByRole("searchbox", { name: STRINGS.searchMessages }).press("Escape");
  await expect(work).toHaveAttribute("aria-expanded", "false");
});

test("thoughts take one click in a step that holds nothing else, and the search reaches them", async ({ page }) => {
  await boot(page);
  const messages = longTurn().filter((m) => ["u1", "m1", "m4", "i1"].includes(m.id));
  const content = (i: number) => (messages[i] as unknown as { content: unknown[] }).content;
  content(1).splice(0, 3, { type: "reasoning", text: "only a hunch. Nothing more" }, { type: "text", text: "Looking first." });
  content(2).unshift(
    { type: "reasoning", text: "a second idea to try. It could be the cache." },
    { type: "tool", id: "t9", name: "shell", state: { status: "completed", input: { command: "ls" }, content: [] } },
  );
  await host(page, { type: "session", session: { id: "ses_thoughts", busy: false, messages, permissions: [], forms: [] } });
  const headers = page.locator(".step-block .step-fold-header");
  await expect(headers.first()).toHaveText(STRINGS.thoughts);
  await headers.first().click();
  await expect(page.getByText("Nothing more")).toBeVisible();
  // Next to a call only their first sentence shows, as its title.
  await headers.nth(1).click();
  await expect(page.locator(".reasoning")).toHaveCount(2);
  await expect(page.locator(".reasoning-title").nth(1)).toHaveText("a second idea to try");
  await expect(page.getByText("It could be the cache.")).toBeHidden();

  await page.getByRole("button", { name: STRINGS.searchMessages }).click();
  await page.getByRole("searchbox", { name: STRINGS.searchMessages }).fill("the cache");
  await expect(page.locator(".reasoning mark[data-search-match]")).toBeVisible();
});

test("a long turn without comments takes one click to open, not two", async ({ page }) => {
  await boot(page);
  const messages = longTurn();
  // Some models work in silence until the answer: the calls of every step are one run.
  for (const i of [1, 2, 3]) (messages[i] as unknown as { content: unknown[] }).content.shift();
  await host(page, { type: "session", session: { id: "ses_silent", busy: false, messages, permissions: [], forms: [] } });
  await expect(page.locator(".conversation")).toContainText("All fixed.");
  await expect(page.locator(".work-fold")).toHaveCount(0);
  const header = page.locator(".step-block .step-fold-header");
  // The test passed in the end: no failure to report.
  await expect(header).toHaveText("3 steps · Edited cart.ts · npm test");
  // What it looked at is in the tooltip.
  await expect(header).toHaveAttribute("title", "Steps 1–3: Edited cart.ts · npm test · Read cart.ts · Searched “total”");
  // Nothing else to expand.
  await expect(page.locator(".step-fold-all")).toHaveCount(0);
  await header.click();
  await expect(page.locator(".tool").first()).toBeVisible();
});

/** A model that works without a word: each step is a thought and `calls` commands. */
function silentSteps(from: number, to: number, calls = 3): SessionMessage[] {
  return Array.from({ length: to - from + 1 }, (_, i) => {
    const n = from + i;
    return {
      id: `m${n}`,
      type: "assistant",
      agent: "build",
      model: { id: "m", providerID: "p" },
      time: { created: 1000 + n * 100, completed: 1050 + n * 100 },
      tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } },
      content: [
        { type: "reasoning", text: `**Checking part ${n}**\n\nThe details of part ${n}.` },
        ...Array.from({ length: calls }, (_, c) => ({
          type: "tool",
          id: `t${n}-${c}`,
          name: "shell",
          state: { status: "completed", input: { command: `run ${n}-${c}` }, content: [{ type: "text", text: `out ${n}-${c}` }] },
        })),
      ],
    };
  }) as unknown as SessionMessage[];
}
const goPrompt = { id: "u1", type: "user", text: "check again", time: { created: 1000 } } as SessionMessage;
const compactedAt = (created: number) =>
  ({
    id: "c1",
    type: "compaction",
    status: "completed",
    reason: "auto",
    summary: "",
    recent: "",
    time: { created },
  }) as unknown as SessionMessage;

test("a long silent turn takes a few lines while it runs, compacted or not", async ({ page }) => {
  await boot(page);
  const id = "ses_silent_live";
  const messages = [goPrompt, ...silentSteps(1, 4), compactedAt(1460), ...silentSteps(5, 21)];
  await host(page, { type: "session", session: { id, busy: true, messages, permissions: [], forms: [] } });
  const header = page.locator(".step-fold-header");
  const tools = page.locator(".conversation .tool");
  // One fold for the whole turn: the compaction neither splits it nor restarts the count.
  await expect(header).toHaveCount(1);
  await expect(header).toHaveText("21 steps · 63 commands");
  await expect(tools).toHaveCount(3);
  await expect(tools.last()).toContainText("run 21-2");
  await expect(page.locator(".notice")).toHaveCount(0);
  await page.screenshot({ path: join(SHOTS, "30-live-tail-dark.png") });

  // A call opened to be read stays when newer ones arrive, and goes once it is closed.
  await tools.first().locator(".tool-header").click();
  await expect(page.locator(".tool-body")).toContainText("out 21-0");
  const send = (type: string, data: Record<string, unknown>) =>
    host(page, {
      type: "event",
      event: { type, created: 9000, data: { sessionID: id, assistantMessageID: "m22", ...data } } as ServerEvent,
    });
  await send("session.step.started", { agent: "build" });
  for (const n of [0, 1, 2, 3]) {
    await send("session.tool.input.started", { id: `n${n}`, name: "shell" });
    await send("session.tool.called", { id: `n${n}`, input: { command: `new ${n}` } });
    // The first one goes on while the others end.
    if (n > 0) await send("session.tool.success", { id: `n${n}`, content: [{ type: "text", text: "ok" }] });
  }
  await expect(tools).toHaveCount(5);
  await expect(page.locator(".tool-body")).toContainText("out 21-0");
  await expect(tools.nth(1)).toContainText("new 0");
  await tools.first().locator(".tool-header").click();
  await expect(tools).toHaveCount(4);
  await send("session.tool.success", { id: "n0", content: [{ type: "text", text: "ok" }] });
  await expect(tools).toHaveCount(3);

  // Opened, it lists everything in order, and new steps do not close it.
  await header.click();
  await expect(tools).toHaveCount(67);
  await expect(page.locator(".reasoning-title").first()).toHaveText("Checking part 1");
  await expect(page.locator(".step-fold-body .notice")).toHaveText(STRINGS.compacted);
  await send("session.step.ended", { finish: "tool-calls" });
  await send("session.step.started", { assistantMessageID: "m23", agent: "build" });
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await page.locator(".conversation").evaluate((el) => (el.scrollTop = 0));
  await page.screenshot({ path: join(SHOTS, "31-flat-steps-dark.png") });
});

test("a row shows its chevron only when approached or open, and a command reads as in a terminal", async ({ page }) => {
  await boot(page);
  const messages = longTurn();
  await host(page, { type: "session", session: { id: "ses_rows", busy: false, messages, permissions: [], forms: [] } });
  await expandSteps(page);
  const opacity = (row: Locator, part: string) => row.locator(`.row-icon > ${part}`).evaluate((el) => getComputedStyle(el).opacity);
  const passed = page.locator(".tool", { hasText: "npm test" }).last();
  const failed = page.locator(".tool", { hasText: "npm test" }).first();
  await page.mouse.move(0, 0);
  await expect.poll(() => opacity(passed, ".chevron")).toBe("0");
  await expect.poll(() => opacity(passed, ".status-dot")).toBe("1");
  await passed.locator(".tool-header").hover();
  await expect.poll(() => opacity(passed, ".chevron")).toBe("1");
  await expect.poll(() => opacity(passed, ".status-dot")).toBe("0");

  await failed.locator(".tool-header").click();
  await page.mouse.move(0, 0);
  await page.locator(".conversation").focus();
  // Open, a failure is still marked as one.
  await expect.poll(() => opacity(failed, ".status-dot")).toBe("1");
  await expect(failed.locator(".tool-command")).toHaveText("$ npm test");
  await expect(failed.locator(".tool-body")).toContainText("1 failed");
  await expect(failed.locator(".tool-body")).not.toContainText('"command"');
});

test("a file step that went well shows its diff or its text, without the raw input and the confirmation", async ({ page }) => {
  await boot(page);
  const patch = "--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,1 @@\n-old line\n+new line\n";
  const call = (id: string, name: string, input: object, text: string, status = "completed", files?: object[]) => ({
    type: "tool",
    id,
    name,
    state: {
      status,
      input,
      content: [{ type: "text", text }],
      ...(files ? { metadata: { files } } : {}),
      ...(status === "error" ? { error: { type: "unknown", message: "no match" } } : {}),
    },
  });
  const files = [{ file: "a.ts", additions: 1, deletions: 1, patch }];
  const messages = longTurn();
  (messages[1] as unknown as { content: unknown[] }).content = [
    call("e1", "edit", { path: "a.ts", oldString: "old line" }, "Edited a.ts (1 replacement)", "completed", files),
    call("e2", "edit", { path: "b.ts" }, "Edited b.ts\nunused variable", "completed", files),
    call("r1", "read", { path: "c.ts" }, "Read file c.ts, lines 1-1\n1: hello"),
    call("w1", "write", { path: "d.ts", content: "first\nsecond" }, "Created file successfully: d.ts"),
    call("e3", "edit", { path: "f.ts" }, "", "error"),
  ];
  await host(page, { type: "session", session: { id: "ses_files", busy: false, messages, permissions: [], forms: [] } });
  await expandSteps(page);
  const body = async (id: string) => {
    await page.locator(`[data-tool-id="${id}"] .tool-header`).click();
    return page.locator(`[data-tool-id="${id}"] .tool-body`);
  };
  const edited = await body("e1");
  await expect(edited).toContainText("new line");
  await expect(edited).not.toContainText("replacement");
  await expect(edited.locator(".tool-label")).toHaveCount(0);
  // More than a confirmation: worth reading.
  await expect(await body("e2")).toContainText("unused variable");
  const read = await body("r1");
  await expect(read).toContainText("1: hello");
  await expect(read).not.toContainText('"path"');
  const written = await body("w1");
  await expect(written.locator(".tool-pre")).toHaveText("first\nsecond");
  // What went wrong keeps everything.
  const failed = await body("e3");
  await expect(failed).toContainText("no match");
  await expect(failed).toContainText('"path"');
});

test("a running turn gathers its past comments, leaving the last one and what follows it", async ({ page }) => {
  await boot(page);
  const messages = longTurn().slice(0, -2);
  await host(page, { type: "session", session: { id: "ses_gather", busy: true, messages, permissions: [], forms: [] } });
  const chat = page.locator(".conversation");
  const work = page.locator(".work-fold button");
  await expect(work).toHaveText("2 steps · 1 file changed");
  await expect(chat).toContainText("Once more.");
  await expect(chat).not.toContainText("Fixing it.");
  await expect(page.locator(".step-fold-body.tail .tool")).toHaveCount(1);

  // Opened, it stays open as the turn goes on, and the comments keep joining it.
  await work.click();
  await expect(chat).toContainText("Fixing it.");
  const data = { sessionID: "ses_gather", assistantMessageID: "x1" };
  await host(page, { type: "event", event: { type: "session.step.started", created: 2000, data: { ...data, agent: "build" } } });
  await host(page, {
    type: "event",
    event: { type: "session.text.ended", created: 2010, data: { ...data, ordinal: 0, text: "Last words." } },
  });
  await expect(work).toHaveText("3 steps · 1 file changed");
  await expect(work).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".work-block")).toContainText("Once more.");
  await expect(page.locator(".work-block")).not.toContainText("Last words.");
});

test("a rebuilt view goes back to the comment being read, also when it is gathered by now", async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 420 });
  await page.addInitScript(() => {
    (window as unknown as { __initialState: object }).__initialState = {
      scroll: { sessionId: "ses_back", messageId: "m2", offset: 10 },
    };
  });
  await boot(page);
  const messages = longTurn("A long answer. ".repeat(80));
  await host(page, { type: "session", session: { id: "ses_back", busy: false, messages, permissions: [], forms: [] } });
  await expect(page.locator(".work-fold button")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("Fixing it.")).toBeInViewport();
  await expect(page.locator(".jump-latest")).toBeVisible();
});

test("the same call made again in a row is one row that opens on every attempt", async ({ page }) => {
  await boot(page);
  const call = (id: string, command: string, text: string) => ({
    type: "tool",
    id,
    name: "shell",
    state: { status: "completed", input: { command, description: `try ${id}` }, content: [{ type: "text", text }] },
  });
  const messages = longTurn().slice(0, 2);
  (messages[1] as unknown as { content: unknown[] }).content = [
    call("c1", "gh run view", "queued"),
    {
      ...call("c2", "gh run view", "running"),
      state: { ...call("c2", "gh run view", "running").state, metadata: { status: "completed", exit: 1 } },
    },
    call("c3", "gh run view", "done"),
    call("c4", "git tag", "v1"),
  ];
  await host(page, { type: "session", session: { id: "ses_repeat", busy: true, messages, permissions: [], forms: [] } });
  const rows = page.locator(".step-call");
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator(".tool-times")).toHaveText("×3 · 1 error");
  await expect(rows.last().locator(".tool-times")).toHaveCount(0);
  await rows.first().locator(".tool-header").first().click();
  await expect(rows.first()).toContainText("done");
  const attempts = rows.first().locator(".tool-earlier .tool");
  await expect(attempts).toHaveCount(2);
  await attempts.first().locator(".tool-header").click();
  await expect(attempts.first()).toContainText("queued");
});

test("a call that waits for the user stays among the latest ones", async ({ page }) => {
  await boot(page);
  const id = "ses_waiting_call";
  const messages = [goPrompt, ...silentSteps(1, 2, 4)];
  const source = { type: "tool", messageID: "m1", id: "t1-0" };
  const permission = { id: "per_1", sessionID: id, action: "shell", resources: ["run 1-0"], source };
  await host(page, {
    type: "session",
    session: { id, busy: true, messages, permissions: [permission], forms: [] },
  } as unknown as HostMessage);
  await expect(page.locator(".conversation .tool")).toHaveCount(4);
  await expect(page.locator(".conversation .tool.attention")).toContainText("run 1-0");
});

test("a compaction asked for after the answer stays out of the work", async ({ page }) => {
  await boot(page);
  const messages = [
    ...longTurn(),
    { ...compactedAt(5000), reason: "manual" },
    { id: "u2", type: "user", text: "next", time: { created: 6000 } },
  ] as unknown as SessionMessage[];
  await host(page, { type: "session", session: { id: "ses_after", busy: false, messages, permissions: [], forms: [] } });
  await expect(page.locator(".work-fold button")).toHaveText("4 steps · 1 file changed");
  await expect(page.locator(".conversation > .notice")).toHaveText(STRINGS.compacted);
});

test("a question asked along the way stays in sight, with the text that introduces it", async ({ page }) => {
  await boot(page);
  const messages = longTurn();
  const asked = messages[3] as unknown as { content: { name?: string; state?: { input: unknown; metadata?: unknown } }[] };
  asked.content[1].name = "question";
  asked.content[1].state!.input = {
    questions: [{ header: "Scope", question: "Which cart?", options: [{ label: "Both", description: "" }] }],
  };
  asked.content[1].state!.metadata = { answers: [["Both"]] };
  await host(page, { type: "session", session: { id: "ses_asked", busy: false, messages, permissions: [], forms: [] } });
  const chat = page.locator(".conversation");
  await expect(page.locator(".work-fold button")).toHaveText("2 steps · 1 file changed · 1 error");
  await expect(chat).not.toContainText("Looking first.");
  for (const text of ["Once more.", "Which cart?", "All fixed."]) await expect(chat).toContainText(text);
});

test("the work of a turn does not hide its answer, and stays in sight when switched off", async ({ page }) => {
  await boot(page);
  const session = { id: "ses_work2", busy: false, permissions: [], forms: [] };
  const work = page.locator(".work-fold");
  // The report came before a last check: "Done." is not the answer.
  const report = longTurn("Done.");
  (report[3] as unknown as { content: { text: string }[] }).content[0].text = "Here is the report. ".repeat(40);
  await host(page, { type: "session", session: { ...session, messages: report } });
  await expect(page.locator(".conversation")).toContainText("Here is the report.");
  await expect(page.locator(".conversation")).toContainText("Done.");
  await expect(page.locator(".conversation")).not.toContainText("Looking first.");

  // Stopped before an answer.
  await host(page, { type: "session", session: { ...session, id: "ses_work3", messages: longTurn().filter((m) => m.id !== "m4") } });
  await expect(page.locator(".conversation")).toContainText("Once more.");
  await expect(page.locator(".step-block .step-fold-label")).toHaveText("npm test");
  await expect(work).toHaveText("2 steps · 1 file changed");

  await host(page, { type: "session", session: { ...session, id: "ses_work4", messages: longTurn() } });
  await expect(work).toHaveCount(1);
  await host(page, { type: "init", strings: STRINGS, platform: "mac", folders: [], collapseFinishedTurns: false });
  await expect(work).toHaveCount(0);
  await expect(page.locator(".conversation")).toContainText("Looking first.");
});

test("a turn that ends while its steps are being read keeps them open", async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 420 });
  await boot(page);
  const id = "ses_reading";
  // Two steps: nothing is gathered yet.
  const messages = longTurn().slice(0, 3);
  (messages[2] as unknown as { content: { text: string }[] }).content[0].text = "A long comment. ".repeat(29);
  await host(page, { type: "session", session: { id, busy: true, messages, permissions: [], forms: [] } });
  await expect(page.locator(".conversation")).toContainText("Looking first.");
  await page.locator(".conversation").hover();
  await page.mouse.wheel(0, -3000);
  await expect(page.locator(".jump-latest")).toBeVisible();
  const say = async (n: number, text: string) => {
    const data = { sessionID: id, assistantMessageID: `x${n}` };
    const send = (type: string, extra: object) =>
      host(page, { type: "event", event: { type, created: 2000 + n, data: { ...data, ...extra } } as ServerEvent });
    await send("session.step.started", { agent: "build" });
    await send("session.text.ended", { ordinal: 0, text });
    await send("session.tool.input.started", { id: `r${n}`, name: "shell" });
    await send("session.tool.called", { id: `r${n}`, input: { command: `echo ${n}` } });
    await send("session.tool.success", { id: `r${n}`, content: [] });
  };
  await say(1, "Third comment.");
  await say(2, "Fourth comment.");
  // More steps came, but what is being read is not taken away...
  await expect(page.locator(".conversation")).toContainText("Fourth comment.");
  await expect(page.locator(".conversation")).toContainText("Looking first.");
  await expect(page.locator(".work-fold")).toHaveCount(0);
  // ...until the reader goes back to the end.
  await page.locator(".jump-latest").click();
  await expect(page.locator(".work-fold button")).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".conversation")).not.toContainText("Looking first.");
  await expect(page.locator(".conversation")).toContainText("Fourth comment.");
});

test("a turn that ends while its first steps are being read stays as it is until the reader leaves", async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 420 });
  await boot(page);
  const id = "ses_reading_end";
  const messages = longTurn("A long answer. ".repeat(80));
  const two = messages.slice(0, 3);
  (two[2] as unknown as { content: { text: string }[] }).content[0].text = "A long comment. ".repeat(29);
  await host(page, { type: "session", session: { id, busy: true, messages: two, permissions: [], forms: [] } });
  await expect(page.locator(".conversation")).toContainText("Looking first.");
  await page.locator(".conversation").hover();
  await page.mouse.wheel(0, -3000);
  await expect(page.locator(".jump-latest")).toBeVisible();
  const data = { sessionID: id, assistantMessageID: "x1" };
  await host(page, { type: "event", event: { type: "session.step.started", created: 1600, data: { ...data, agent: "build" } } });
  await host(page, {
    type: "event",
    event: { type: "session.text.ended", created: 1610, data: { ...data, ordinal: 0, text: "All good." } },
  });
  await host(page, { type: "event", event: { type: "session.execution.succeeded", created: 1700, data: { sessionID: id } } });
  await expect(page.locator(".turn-stats")).toHaveCount(1);
  await expect(page.locator(".work-fold")).toHaveCount(0);
  await expect(page.locator(".conversation")).toContainText("Looking first.");
  await page.locator(".jump-latest").click();
  await expect(page.locator(".work-fold button")).toHaveText("3 steps · 1 file changed · 1 error");
  await expect(page.locator(".conversation")).not.toContainText("Looking first.");
  // Scrolling up again, now that it is over, does not undo it.
  await page.locator(".conversation").hover();
  await page.mouse.wheel(0, -3000);
  await expect(page.locator(".work-fold")).toHaveCount(1);
});

test("a turn that changed code without checking it says so and offers to verify", async ({ page }) => {
  await boot(page);
  const session = { busy: false, permissions: [], forms: [] };
  const hint = page.locator(".turn-hint");
  await host(page, { type: "session", session: { ...session, id: "ses_checked", messages: longTurn() } });
  await expect(page.locator(".conversation")).toContainText("All fixed.");
  await expect(hint).toHaveCount(0);

  // The same turn without its last run: the test that failed is the last word.
  await host(page, { type: "session", session: { ...session, id: "ses_failed", messages: longTurn().filter((m) => m.id !== "m3") } });
  await expect(hint).toHaveText("npm test failed after the last change");
  // Its card says so too, instead of a green tick.
  await expandSteps(page);
  await expect(page.locator(".status-dot.error").first()).toBeVisible();

  const messages = longTurn().filter((m) => m.id !== "m3");
  (messages[2] as unknown as { content: unknown[] }).content.pop();
  await host(page, { type: "session", session: { ...session, id: "ses_unchecked", messages } });
  await expect(hint).toContainText(STRINGS.notCheckedOne);
  await hint.getByRole("button", { name: STRINGS.verifyChanges }).click();
  expect(await lastPosted(page, "verifyChanges")).toEqual({ type: "verifyChanges" });

  // Not while the agent works, nor when the turn was stopped.
  await host(page, { type: "session", session: { ...session, busy: true, id: "ses_busy", messages: messages.slice(0, -1) } });
  await expect(page.locator(".turn-live")).toBeVisible();
  await expect(hint).toHaveCount(0);
  const stopped = messages.map((m) => (m.id === "i1" ? { ...m, outcome: "interrupted" } : m)) as SessionMessage[];
  await host(page, { type: "session", session: { ...session, id: "ses_stopped", messages: stopped } });
  await expect(page.locator(".turn-live")).toHaveCount(0);
  await expect(hint).toHaveCount(0);
});

test("a command that keeps failing offers to stop and step in", async ({ page }) => {
  await boot(page);
  const id = "ses_stuck";
  const messages = longTurn().slice(0, 3);
  await host(page, { type: "session", session: { id, busy: true, messages, permissions: [], forms: [] } });
  const hint = page.locator(".turn-hint");
  const attempt = async (n: number, exit: number) => {
    const data = { sessionID: id, assistantMessageID: `x${n}` };
    const send = (type: string, extra: object) =>
      host(page, { type: "event", event: { type, created: 2000 + n * 10, data: { ...data, ...extra } } as ServerEvent });
    await send("session.step.started", { agent: "build" });
    await send("session.tool.input.started", { id: `r${n}`, name: "shell" });
    await send("session.tool.called", { id: `r${n}`, input: { command: "npm test" } });
    await send("session.tool.success", { id: `r${n}`, content: [], metadata: { status: "completed", exit } });
  };
  await attempt(1, 1);
  await expect(page.locator(".turn-live")).toBeVisible();
  await expect(hint).toHaveCount(0);
  await attempt(2, 1);
  await expect(hint).toContainText("npm test has failed 3 times in a row");
  await hint.getByRole("button", { name: STRINGS.stepIn }).click();
  expect(await lastPosted(page, "abort")).toEqual({ type: "abort" });
  await expect(page.getByRole("textbox", { name: STRINGS.inputLabel })).toBeFocused();
  await attempt(3, 0);
  await expect(hint).toHaveCount(0);
});

test("the end of the chat stays in view when the composer grows right after a scroll to it", async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 420 });
  await boot(page);
  const messages = longTurn("A long answer. ".repeat(80));
  await host(page, { type: "session", session: { id: "ses_grow", busy: false, messages, permissions: [], forms: [] } });
  const gap = () => page.locator(".conversation").evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
  await expect.poll(gap).toBeLessThan(2);
  // The scroll event of the first change is delivered when the view is already shorter.
  await page.locator(".conversation").evaluate((el) => {
    el.scrollTop -= 10;
    el.scrollTop = el.scrollHeight;
    (el.closest(".conversation-wrap") as HTMLElement).style.marginBottom = "80px";
  });
  await expect.poll(gap).toBeLessThan(2);
  await expect(page.locator(".jump-latest")).toHaveCount(0);
  // Leaving the end on purpose still works.
  await page.locator(".conversation").hover();
  await page.mouse.wheel(0, -200);
  await expect(page.locator(".jump-latest")).toBeVisible();
});

test("the live row says what is running, also when scrolled up", async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 420 });
  await boot(page);
  const id = "ses_live";
  await host(page, { type: "session", session: { id, busy: true, messages: longTurn().slice(0, -2), permissions: [], forms: [] } });
  const base = { sessionID: id, assistantMessageID: "m9" };
  await host(page, { type: "event", event: { type: "session.step.started", created: 2000, data: { ...base, agent: "build" } } });
  await host(page, {
    type: "event",
    event: { type: "session.tool.input.started", created: 2010, data: { ...base, id: "t9", name: "shell" } },
  });
  await host(page, {
    type: "event",
    event: { type: "session.tool.called", created: 2020, data: { ...base, id: "t9", input: { command: "npm run lint" } } },
  });
  // The command is the row right above: the live row does not repeat it, but still says it aloud.
  await expect(page.locator(".step-fold-body.tail")).toContainText("npm run lint");
  await expect(page.locator(".turn-live")).toContainText(STRINGS.running);
  await expect(page.locator(".turn-live")).not.toContainText("npm run lint");
  await expect(page.locator(".turn-live")).toHaveAttribute("aria-label", /Running npm run lint/);
  // How long this command has been going, next to the time of the whole turn.
  await expect(page.locator(".turn-live .live-elapsed")).toHaveText(/ · [3-9]s/, { timeout: 8000 });
  await page.locator(".conversation").hover();
  await page.mouse.wheel(0, -3000);
  await expect(page.getByRole("button", { name: STRINGS.jumpToLatest })).toContainText("Running npm run lint");
});

test("a long conversation lays out only its newest items and adds older ones on demand", async ({ page }) => {
  await boot(page);
  const messages: SessionMessage[] = [];
  for (let i = 0; i < 200; i++) {
    messages.push({ id: `u${i}`, type: "user", text: `question ${i}`, time: { created: 1000 + i * 10 } });
    messages.push({
      id: `a${i}`,
      type: "assistant",
      agent: "build",
      model: { id: "m", providerID: "p" },
      content: [{ type: "text", text: `answer ${i}` }],
      time: { created: 1005 + i * 10, completed: 1006 + i * 10 },
      tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
    });
  }
  await host(page, { type: "session", session: { id: "ses_long", busy: false, messages, permissions: [], forms: [] } });
  const prompts = page.locator(".msg.user");
  const earlier = page.locator(".load-earlier");
  await expect(page.locator(".msg.user").last()).toContainText("question 199");
  await expect(earlier).toBeVisible();
  const first = await prompts.count();
  expect(first).toBeLessThan(200);

  // Scrolling to the top adds older items and keeps the reader where they were.
  const anchorText = (await prompts.first().textContent()) ?? "";
  await page.locator(".conversation").evaluate((el) => (el.scrollTop = 0));
  await expect.poll(() => prompts.count()).toBeGreaterThan(first);
  const position = await page.evaluate((text) => {
    const container = document.querySelector(".conversation")!;
    const anchor = Array.from(document.querySelectorAll(".msg.user")).find((el) => el.textContent === text)!;
    return { scrollTop: container.scrollTop, top: anchor.getBoundingClientRect().top - container.getBoundingClientRect().top };
  }, anchorText);
  expect(position.scrollTop).toBeGreaterThan(0);
  expect(position.top).toBeGreaterThanOrEqual(0);
  expect(position.top).toBeLessThan(200);
  await earlier.click();
  await expect.poll(() => prompts.count()).toBeGreaterThan(first + 1);

  // Search covers the whole conversation.
  await page.getByRole("button", { name: STRINGS.searchMessages }).click();
  await page.getByRole("searchbox", { name: STRINGS.searchMessages }).fill("question 0");
  await expect(page.locator(".msg.user", { hasText: /^question 0$/ })).toHaveCount(1);
  await page.keyboard.press("Escape");

  // Revealing a message outside the window renders it and scrolls to it.
  await host(page, { type: "session", session: { id: "ses_long2", busy: false, messages, permissions: [], forms: [] } });
  await expect(earlier).toBeVisible();
  await host(page, { type: "revealMessage", messageId: "u1" });
  await expect(page.locator(".msg.user", { hasText: /^question 1$/ })).toBeInViewport();
});

test("a streaming reply redraws only its tail and ends up like the same reply loaded from history", async ({ page }) => {
  await boot(page);
  const text = [
    "# Plan",
    "Edit src/app.ts:42 and see [the docs][d].",
    "- one\n- two\n\n- three",
    "```ts\nconst a = 1;\n```",
    "| a | b |\n|---|---|\n| 1 | 2 |",
    "> quoted",
    "[d]: https://example.com/docs",
    "Done, **finally**.",
  ].join("\n\n");
  const sid = "ses_blocks";
  const old: SessionMessage[] = [
    { id: "u0", type: "user", text: "before", time: { created: 1000 } },
    {
      id: "a0",
      type: "assistant",
      agent: "build",
      model: { id: "m", providerID: "p" },
      content: [{ type: "text", text: "An older answer." }],
      time: { created: 1001, completed: 1002 },
      tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
    },
  ];
  await host(page, { type: "session", session: { id: sid, busy: true, messages: old, permissions: [], forms: [] } });
  const send = (type: string, data: Record<string, unknown>) =>
    host(page, { type: "event", event: { type, created: 2000, data: { sessionID: sid, assistantMessageID: "a1", ...data } } });
  await send("session.step.started", { agent: "build", model: { id: "m", providerID: "p" } });
  await send("session.text.started", { ordinal: 0 });
  const live = page.locator('[data-message-id="a1"] .md');
  const half = text.indexOf("| a | b |");
  await send("session.text.delta", { ordinal: 0, delta: text.slice(0, half) });
  await expect(live.locator(".code-block")).toBeVisible();
  await live.evaluate((el) => {
    for (const node of el.querySelectorAll("h1, .code-block")) (node as HTMLElement).dataset.kept = "true";
  });
  const stream = async (from: number, to: number) => {
    for (let i = from; i < to; i += 9) await send("session.text.delta", { ordinal: 0, delta: text.slice(i, Math.min(i + 9, to)) });
  };
  const definition = text.indexOf("[d]: ");
  await stream(half, definition);
  await expect(live.locator("blockquote")).toHaveText("quoted");
  // Finished blocks keep their elements while the rest arrives.
  await expect(live.locator("[data-kept]")).toHaveCount(2);
  await stream(definition, text.length);
  await expect(live.locator("strong")).toHaveText("finally");
  // The definition arrived last and still turned the reference above it into a link.
  await expect(live.locator('a[href="https://example.com/docs"]')).toHaveText("the docs");
  await expect(live.locator("table td")).toHaveCount(2);
  // The definition changed the paragraph, so everything from there on is redrawn; the heading stays.
  const streamed = await live.innerHTML();
  expect(streamed.match(/data-kept="true"/g) ?? []).toHaveLength(1);

  const loaded: SessionMessage = { ...old[1], id: "a1", content: [{ type: "text", text }] } as SessionMessage;
  await host(page, {
    type: "session",
    session: { id: "ses_blocks2", busy: false, messages: [old[0], loaded], permissions: [], forms: [] },
  });
  await expect(page.locator('[data-message-id="a0"]')).toHaveCount(0);
  const unmarked = (html: string) => html.replace(/ data-kept="true"/g, "");
  expect(unmarked(await live.innerHTML())).toBe(unmarked(streamed));
});

test("parts already drawn follow a later step and the end of the turn", async ({ page }) => {
  await boot(page);
  await host(page, { type: "init", strings: STRINGS, platform: "mac", folders: [], collapseFinishedTurns: false });
  const sid = "ses_reuse";
  const send = (type: string, data: Record<string, unknown> = {}, created = 2000) =>
    host(page, { type: "event", event: { type, created, data: { sessionID: sid, ...data } } });
  const step = async (id: string) => {
    const m = { assistantMessageID: id };
    await send("session.step.started", { ...m, agent: "build" });
    await send("session.tool.input.started", { ...m, id: `t-${id}`, name: "shell" });
    await send("session.tool.called", { ...m, id: `t-${id}`, input: { command: "ls" } });
    await send("session.tool.success", { ...m, id: `t-${id}`, content: [{ type: "text", text: "ok" }] });
    await send("session.text.started", { ...m, ordinal: 0 });
    await send("session.text.ended", { ...m, ordinal: 0, text: `text of ${id}` });
  };
  const messages: SessionMessage[] = [{ id: "u1", type: "user", text: "go", time: { created: 1000 } }];
  await host(page, { type: "session", session: { id: sid, busy: true, messages, permissions: [], forms: [] } });
  await expect(page.locator(".regenerate-turn")).toBeDisabled();
  await step("a1");
  const folds = page.locator(".step-fold-header");
  await expect(folds).toHaveCount(1);
  await step("a2");
  await expect(folds).toHaveCount(2);
  await step("a3");
  await expect(folds).toHaveCount(3);
  // The first step was last redrawn before the third one existed; its button still acts on all.
  await expect(folds.first()).toHaveAttribute("aria-expanded", "false");
  await page.locator(".step-fold-all").click();
  await expect(folds.first()).toHaveAttribute("aria-expanded", "true");
  await page.locator(".step-fold-all").click();
  await expect(folds.first()).toHaveAttribute("aria-expanded", "false");
  await expect(folds.last()).toHaveAttribute("aria-expanded", "false");
  await send("session.execution.succeeded", {}, 3000);
  await expect(page.locator(".regenerate-turn")).toBeEnabled();
});

test("a mermaid code block renders as a diagram image, with its source one click away", async ({ page }) => {
  await boot(page);
  const text =
    "Flow:\n\n```mermaid\ngraph TD\n  A[Start] --> B{Ready?}\n  B -->|yes| C[Ship]\n```\n\nAnd a broken one:\n\n```mermaid\ngraph TD\n  A -->\n```";
  const messages: SessionMessage[] = [
    { id: "u1", type: "user", text: "draw it", time: { created: 1000 } },
    {
      id: "m1",
      type: "assistant",
      agent: "build",
      model: { id: "m", providerID: "p" },
      content: [{ type: "text", text }],
      time: { created: 1100, completed: 1110 },
      tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } },
    },
  ];
  await host(page, { type: "session", session: { id: S1, busy: false, messages, permissions: [], forms: [] } });
  const blocks = page.locator(".code-block.mermaid-block");
  await expect(blocks).toHaveCount(2);
  const diagram = blocks.first().locator(".mermaid-diagram img");
  await expect(diagram).toBeVisible({ timeout: 15_000 });
  expect(await diagram.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
  // The image keeps the diagram's own size instead of stretching to the chat width.
  const size = await diagram.evaluate((img: HTMLImageElement) => ({ natural: img.naturalWidth, shown: img.clientWidth }));
  expect(size.natural).toBeGreaterThan(0);
  expect(size.shown).toBeLessThanOrEqual(size.natural);
  await expect(blocks.first().locator("pre")).toBeHidden();
  await page.screenshot({ path: join(SHOTS, "mermaid-dark.png") });

  const toggle = blocks.first().getByRole("button", { name: STRINGS.diagramSource });
  await toggle.click();
  await expect(blocks.first().locator("pre")).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");

  // An invalid diagram stays readable as code.
  await expect(blocks.nth(1).locator(".mermaid-diagram")).toHaveCount(0);
  await expect(blocks.nth(1).locator("pre")).toBeVisible();
});

test("a finished plan-agent turn offers to implement the plan with Build", async ({ page }) => {
  await boot(page);
  const reply = (agent: string, id: string, created: number): SessionMessage => ({
    id,
    type: "assistant",
    agent,
    model: { id: "m", providerID: "p" },
    content: [{ type: "text", text: "1. Do this\n2. Then that" }],
    time: { created, completed: created + 10 },
    tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } },
  });
  const planned: SessionMessage[] = [{ id: "u1", type: "user", text: "plan it", time: { created: 1000 } }, reply("plan", "m1", 1100)];
  await host(page, { type: "session", session: { id: S1, busy: false, messages: planned, permissions: [], forms: [] } });
  const card = page.locator(".plan-ready");
  await expect(card).toContainText(STRINGS.planReady);
  await page.screenshot({ path: join(SHOTS, "plan-ready-dark.png") });
  await card.getByRole("button", { name: STRINGS.implementPlan }).click();
  expect(await lastPosted(page, "implementPlan")).toEqual({ type: "implementPlan" });

  // A Build reply, a running turn or a newer prompt do not offer it.
  const built = [...planned, { id: "u2", type: "user", text: "go", time: { created: 1200 } } as SessionMessage, reply("build", "m2", 1300)];
  await host(page, { type: "session", session: { id: S1, busy: false, messages: built, permissions: [], forms: [] } });
  await expect(card).toHaveCount(0);
  await host(page, { type: "session", session: { id: S1, busy: true, messages: planned, permissions: [], forms: [] } });
  await expect(card).toHaveCount(0);
});

test("a running turn keeps following its steps after switching to another chat and back", async ({ page }) => {
  await boot(page);
  const sid = "ses_switch_back";
  const base = { sessionID: sid };
  await openSession(page, sid, [
    { type: "session.inbox.enqueued", created: 1000, data: { ...base, inboxID: "u1", item: { type: "user", payload: { text: "go" } } } },
    { type: "session.execution.started", created: 1010, data: base },
    { type: "session.step.started", created: 1100, data: { ...base, assistantMessageID: "m1", agent: "build" } },
    { type: "session.reasoning.ended", created: 1110, data: { ...base, assistantMessageID: "m1", ordinal: 0, text: "thinking one" } },
    { type: "session.text.ended", created: 1120, data: { ...base, assistantMessageID: "m1", ordinal: 0, text: "first step" } },
    { type: "session.step.ended", created: 1130, data: { ...base, assistantMessageID: "m1", finish: "tool-calls" } },
  ]);
  // Between two steps the last assistant message is complete, but the turn is still running.
  const history: SessionMessage[] = [
    { id: "u1", type: "user", text: "go", time: { created: 1000 } },
    {
      id: "m1",
      type: "assistant",
      agent: "build",
      model: { id: "m", providerID: "p" },
      content: [
        { type: "reasoning", text: "thinking one", time: { created: 1110 } },
        { type: "text", text: "first step" },
      ],
      time: { created: 1100, completed: 1130 },
      tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } },
    },
  ];
  const headers = page.locator(".step-block .step-fold-header");
  const tail = page.locator(".step-fold-body.tail");
  await expect(tail).toContainText("thinking one");

  await host(page, { type: "session", session: { id: S2, busy: false, messages: [], permissions: [], forms: [] } });
  await expect(headers).toHaveCount(0);
  // Returning to the chat reloads it from server history: the still-running turn must stay live.
  await host(page, { type: "session", session: { id: sid, busy: true, messages: history, permissions: [], forms: [] } });
  await expect(headers).toHaveCount(1);
  await expect(tail).toContainText("thinking one");
  await expect(page.locator(".turn-stats")).toHaveCount(0);

  // New steps show their work too, instead of folding as if the turn had ended.
  await host(page, {
    type: "event",
    event: { type: "session.step.started", created: 1200, data: { ...base, assistantMessageID: "m2", agent: "build" } },
  });
  await host(page, {
    type: "event",
    event: {
      type: "session.reasoning.ended",
      created: 1210,
      data: { ...base, assistantMessageID: "m2", ordinal: 0, text: "thinking two" },
    },
  });
  await host(page, {
    type: "event",
    event: { type: "session.text.ended", created: 1220, data: { ...base, assistantMessageID: "m2", ordinal: 0, text: "second step" } },
  });
  await host(page, {
    type: "event",
    event: { type: "session.step.ended", created: 1230, data: { ...base, assistantMessageID: "m2", finish: "tool-calls" } },
  });
  await expect(headers).toHaveCount(2);
  await expect(tail).toHaveCount(1);
  await expect(tail).toContainText("thinking two");

  // Only the terminal event closes the folds, exactly as if we had never left the chat.
  await host(page, { type: "event", event: { type: "session.execution.succeeded", created: 1300, data: base } });
  await expect(tail).toHaveCount(0);
});

test("a queued prompt does not show the running turn's summary early", async ({ page }) => {
  await boot(page);
  const sid = "ses_queued_summary";
  const base = { sessionID: sid };
  await openSession(page, sid, [
    { type: "session.inbox.enqueued", created: 1000, data: { ...base, inboxID: "u1", item: { type: "user", payload: { text: "first" } } } },
    { type: "session.execution.started", created: 1010, data: base },
    { type: "session.step.started", created: 1100, data: { ...base, assistantMessageID: "m1", agent: "build" } },
    { type: "session.text.ended", created: 1120, data: { ...base, assistantMessageID: "m1", ordinal: 0, text: "still working" } },
    { type: "session.step.ended", created: 1130, data: { ...base, assistantMessageID: "m1", finish: "tool-calls" } },
  ]);
  const stats = page.locator(".turn-stats");
  await expect(stats).toHaveCount(0);
  // While the turn runs, a live footer shows how long it has taken so far.
  const live = page.locator(".turn-live");
  await expect(live).toHaveCount(1);
  await expect(live).toContainText(STRINGS.thinking);
  await expect(live).toContainText(/\d+(s|m \d+s|h \d+m)/);

  await host(page, {
    type: "event",
    event: {
      type: "session.inbox.enqueued",
      created: 1200,
      data: { ...base, inboxID: "u2", item: { type: "user", payload: { text: "queued next" }, delivery: "queue" } },
    },
  });
  // A queued prompt lives in the inbox panel until it is delivered — not in the chat yet.
  await expect(page.locator(".conversation")).not.toContainText("queued next");
  await expect(stats).toHaveCount(0);

  await host(page, { type: "event", event: { type: "session.execution.succeeded", created: 1300, data: base } });
  await expect(stats).toHaveCount(1);
  await expect(live).toHaveCount(0);

  // Once delivered, it appears in the conversation. The queued prompt starts its own turn: the old
  // summary stays, no premature second one.
  await host(page, { type: "event", event: { type: "session.inbox.delivered", created: 1350, data: { ...base, inboxID: "u2" } } });
  await expect(page.locator(".conversation")).toContainText("queued next");
  await expect(stats).toHaveCount(1);
  await host(page, { type: "event", event: { type: "session.execution.started", created: 1400, data: base } });
  await expect(stats).toHaveCount(1);
  await expect(page.locator(".conversation")).toContainText("queued next");
});

test("a rebuilt chat returns to the message the user was reading, not the end", async ({ page }) => {
  const messages = Array.from({ length: 30 }, (_, i) => ({
    id: `msg_${String(i).padStart(2, "0")}`,
    type: "user" as const,
    text: `prompt number ${i}\n\nwith a second paragraph so each card has some height`,
    time: { created: 1000 + i },
  }));
  const load = () => host(page, { type: "session", session: { id: S1, busy: false, permissions: [], forms: [], messages } });
  const anchor = () =>
    page.evaluate(() => (window as unknown as { __lastState?: { scroll?: { messageId: string } } }).__lastState?.scroll?.messageId ?? null);

  // First view: the user scrolls up with the wheel; the anchor is saved once scrolling stops.
  await boot(page);
  await load();
  await expect(page.locator("[data-message-id='msg_29']")).toBeInViewport();
  const box = (await page.locator(".conversation").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -1200);
  await expect.poll(anchor).not.toBeNull();
  const reading = (await anchor())!;
  expect(reading).not.toBe("msg_29");
  const saved = await page.evaluate(() => (window as unknown as { __lastState: unknown }).__lastState);

  // Rebuilt view (window reload, or a hidden view shown again): VS Code hands that state back.
  await page.addInitScript((state) => ((window as unknown as { __initialState: unknown }).__initialState = state), saved);
  await boot(page);
  await load();
  await expect(page.locator(`[data-message-id='${reading}']`)).toBeInViewport();
  await expect(page.locator("[data-message-id='msg_29']")).not.toBeInViewport();
  await expect(page.getByRole("button", { name: STRINGS.jumpToLatest })).toBeVisible();

  // Back to the end through "Jump to latest", the anchor is cleared: the next rebuild follows the latest.
  await page.getByRole("button", { name: STRINGS.jumpToLatest }).click();
  await expect.poll(anchor).toBeNull();

  // ... and through the wheel as well.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -1200);
  await expect.poll(anchor).not.toBeNull();
  await page.mouse.wheel(0, 5000);
  await expect.poll(anchor).toBeNull();
});

test("a thought emitted after a sentence stays below it, also once tools arrive", async ({ page }) => {
  await boot(page);
  const sid = "ses_late_thought";
  const base = { sessionID: sid };
  await openSession(page, sid, [
    { type: "session.inbox.enqueued", created: 1000, data: { ...base, inboxID: "u1", item: { type: "user", payload: { text: "hi" } } } },
    { type: "session.execution.started", created: 1010, data: base },
    { type: "session.step.started", created: 1100, data: { ...base, assistantMessageID: "m1", agent: "build" } },
    // A late reasoning part: the text of the answer is already in the message.
    { type: "session.text.ended", created: 1120, data: { ...base, assistantMessageID: "m1", ordinal: 0, text: "ANSWER_ONE" } },
    { type: "session.reasoning.ended", created: 1130, data: { ...base, assistantMessageID: "m1", ordinal: 0, text: "LATE_THOUGHT" } },
  ]);
  const order = async () =>
    (await page
      .locator(".conversation")
      .evaluate((el) => [...(el as HTMLElement).children].map((c) => (c.textContent ?? "").trim().replace(/\s+/g, " ")))) as string[];
  // Events are applied on the next render: poll instead of reading the DOM once.
  await expect.poll(async () => (await order()).slice(1, 3).join(" | ")).toMatch(/ANSWER_ONE.* \| .*LATE_THOUGHT/);

  // The tool joins the same step: the answer must stay above its thought/tool fold.
  await host(page, {
    type: "event",
    event: { type: "session.tool.input.started", created: 1140, data: { ...base, assistantMessageID: "m1", id: "t1", name: "shell" } },
  });
  await host(page, {
    type: "event",
    event: {
      type: "session.tool.success",
      created: 1150,
      data: { ...base, assistantMessageID: "m1", id: "t1", content: [], metadata: {} },
    },
  });
  await expect(page.locator(".conversation .tool")).not.toHaveCount(0);
  await page.locator(".step-fold-header").click();
  await expect.poll(async () => (await order()).slice(1, 3).join(" | ")).toMatch(/ANSWER_ONE.* \| .*LATE_THOUGHT/);
});

test("folds past steps while streaming and moves the latest work forward as new steps arrive", async ({ page }) => {
  await boot(page);
  await host(page, { type: "init", strings: STRINGS, platform: "mac", folders: [], collapseFinishedTurns: false });
  const sid = "ses_stream_fold";
  const base = { sessionID: sid };
  const ev = (type: ServerEvent["type"], created: number, data: Record<string, unknown>): ServerEvent =>
    ({ type, created, data }) as ServerEvent;
  const step = (id: string, created: number, text: string, done: boolean): ServerEvent[] => {
    const m = { ...base, assistantMessageID: id };
    return [
      ev("session.step.started", created, { ...m, agent: "build" }),
      ev("session.reasoning.started", created, { ...m, ordinal: 0 }),
      ev("session.reasoning.ended", created + 1, { ...m, ordinal: 0, text: `thought ${text}` }),
      ev("session.text.started", created + 2, { ...m, ordinal: 0 }),
      ev("session.text.delta", created + 3, { ...m, ordinal: 0, delta: text }),
      ...(done
        ? [
            ev("session.text.ended", created + 4, { ...m, ordinal: 0, text }),
            ev("session.step.ended", created + 5, { ...m, finish: "tool-calls" }),
          ]
        : []),
    ];
  };

  await openSession(page, sid, [
    ev("session.inbox.enqueued", 1000, { ...base, inboxID: "u1", item: { type: "user", payload: { text: "do it" } } }),
    ev("session.execution.started", 1010, base),
    ...step("m1", 1100, "one", true),
    ...step("m2", 1200, "two", true),
    ...step("m3", 1300, "three", false),
  ]);

  const blocks = page.locator(".step-block");
  const fold = (i: number) => blocks.nth(i).locator(".step-fold-header");
  await expect(blocks).toHaveCount(3);
  // Prose from every step stays visible; each step folds only its own thought.
  await expect(page.locator(".conversation")).toContainText("one");
  await expect(page.locator(".conversation")).toContainText("two");
  await expect(page.locator(".conversation")).toContainText("three");
  await expect(fold(0)).toHaveAttribute("aria-expanded", "false");
  await expect(fold(1)).toHaveAttribute("aria-expanded", "false");
  const tail = (i: number) => blocks.nth(i).locator(".step-fold-body.tail");
  await expect(tail(0)).toHaveCount(0);
  await expect(tail(1)).toHaveCount(0);
  await expect(tail(2)).toContainText("thought three"); // streaming step

  await fold(0).click();
  await expect(fold(0)).toHaveAttribute("aria-expanded", "true");
  await expect(blocks.nth(0)).toContainText("thought one");
  await expect(blocks.nth(0)).not.toContainText("thought two");

  // Finishing the current step and starting the next one moves the live fold forward.
  await host(page, { type: "event", event: ev("session.step.ended", 1350, { ...base, assistantMessageID: "m3", finish: "tool-calls" }) });
  await host(page, { type: "event", event: ev("session.step.started", 1400, { ...base, assistantMessageID: "m4", agent: "build" }) });
  await host(page, {
    type: "event",
    event: ev("session.reasoning.ended", 1405, { ...base, assistantMessageID: "m4", ordinal: 0, text: "thought four" }),
  });
  await host(page, {
    type: "event",
    event: ev("session.text.delta", 1410, { ...base, assistantMessageID: "m4", ordinal: 0, delta: "four" }),
  });

  await expect(blocks).toHaveCount(4);
  await expect(tail(2)).toHaveCount(0);
  await expect(tail(3)).toContainText("thought four");
  await expect(page.locator(".conversation")).toContainText("four");
});

test("a manual fold in one turn does not leak into the next reply", async ({ page }) => {
  await boot(page);
  const sid = "ses_fold_keys";
  const base = { sessionID: sid };
  const ev = (type: ServerEvent["type"], created: number, data: Record<string, unknown>): ServerEvent =>
    ({ type, created, data }) as ServerEvent;
  const step = (id: string, created: number, thought: string, text: string): ServerEvent[] => [
    ev("session.step.started", created, { ...base, assistantMessageID: id, agent: "build" }),
    ev("session.reasoning.ended", created + 1, { ...base, assistantMessageID: id, ordinal: 0, text: thought }),
    ev("session.text.ended", created + 2, { ...base, assistantMessageID: id, ordinal: 0, text }),
  ];
  const prompt = (id: string, created: number, text: string): ServerEvent =>
    ev("session.inbox.enqueued", created, { ...base, inboxID: id, item: { type: "user", payload: { text } } });
  const headers = page.locator(".step-block .step-fold-header");
  const states = () => headers.evaluateAll((els) => els.map((el) => el.getAttribute("aria-expanded")));

  await openSession(page, sid, [
    prompt("u1", 1000, "first"),
    ev("session.execution.started", 1010, base),
    ...step("m1", 1100, "thought one", "answer one"),
  ]);
  await expect(headers).toHaveCount(1);
  await expect(headers.first()).toHaveAttribute("aria-expanded", "false");
  await headers.first().click();
  await expect(headers.first()).toHaveAttribute("aria-expanded", "true");
  for (const event of [
    ev("session.step.ended", 1150, { ...base, assistantMessageID: "m1", finish: "stop" }),
    ev("session.execution.succeeded", 1200, base),
  ])
    await host(page, { type: "event", event });
  await expect.poll(states).toEqual(["true"]);

  // Same group/step indices in a new turn must not inherit the previous turn's override: it
  // starts folded, with its latest work below.
  for (const event of [
    prompt("u2", 2000, "second"),
    ev("session.execution.started", 2010, base),
    ...step("m2", 2100, "thought two", "answer two"),
  ])
    await host(page, { type: "event", event });
  await expect.poll(states).toEqual(["true", "false"]);

  for (const event of [
    ev("session.step.ended", 2150, { ...base, assistantMessageID: "m2", finish: "stop" }),
    ev("session.execution.succeeded", 2200, base),
    prompt("u3", 3000, "third"),
    ev("session.execution.started", 3010, base),
    ...step("m3", 3100, "thought three", "answer three"),
  ])
    await host(page, { type: "event", event });
  await expect.poll(states).toEqual(["true", "false", "false"]);
});

test("expanding an older turn does not stop later turns from auto-folding", async ({ page }) => {
  await boot(page);
  const sid = "ses_fold_review";
  const base = { sessionID: sid };
  const ev = (type: ServerEvent["type"], created: number, data: Record<string, unknown>): ServerEvent =>
    ({ type, created, data }) as ServerEvent;
  const step = (id: string, created: number, thought: string, text: string): ServerEvent[] => [
    ev("session.step.started", created, { ...base, assistantMessageID: id, agent: "build" }),
    ev("session.reasoning.ended", created + 1, { ...base, assistantMessageID: id, ordinal: 0, text: thought }),
    ev("session.text.ended", created + 2, { ...base, assistantMessageID: id, ordinal: 0, text }),
  ];
  const headers = page.locator(".step-block .step-fold-header");
  const states = () => headers.evaluateAll((els) => els.map((el) => el.getAttribute("aria-expanded")));

  await openSession(page, sid, [
    ev("session.inbox.enqueued", 1000, { ...base, inboxID: "u1", item: { type: "user", payload: { text: "first" } } }),
    ev("session.execution.started", 1010, base),
    ...step("m1", 1100, "thought one", "answer one"),
    ev("session.step.ended", 1150, { ...base, assistantMessageID: "m1", finish: "stop" }),
    ev("session.execution.succeeded", 1200, base),
    ev("session.inbox.enqueued", 2000, { ...base, inboxID: "u2", item: { type: "user", payload: { text: "second" } } }),
    ev("session.execution.started", 2010, base),
    ...step("m2", 2100, "thought two", "answer two"),
    ev("session.step.ended", 2150, { ...base, assistantMessageID: "m2", finish: "stop" }),
    ev("session.execution.succeeded", 2200, base),
  ]);
  await expect.poll(states).toEqual(["false", "false"]);
  // Reviewing a reply must not keep later replies expanded when they are not current.
  await headers.first().click();
  await expect(headers.first()).toHaveAttribute("aria-expanded", "true");

  for (const event of [
    ev("session.inbox.enqueued", 3000, { ...base, inboxID: "u3", item: { type: "user", payload: { text: "third" } } }),
    ev("session.execution.started", 3010, base),
    ...step("m3", 3100, "thought three", "answer three"),
  ])
    await host(page, { type: "event", event });
  await expect.poll(states).toEqual(["true", "false", "false"]);
});

test("a new prompt follows the latest message even after scrolling up", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 500 });
  await boot(page);
  await openSession(page, S1, fixture("real-sse1.jsonl"));
  const conversation = page.locator(".conversation");
  await expect.poll(async () => conversation.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);

  await conversation.evaluate((el) => {
    el.scrollTop = 0;
    el.dispatchEvent(new Event("scroll"));
  });
  const jump = page.getByRole("button", { name: STRINGS.jumpToLatest });
  await expect(jump).toBeVisible();

  await host(page, {
    type: "event",
    event: {
      type: "session.inbox.enqueued",
      data: { sessionID: S1, inboxID: "msg_follow", item: { type: "user", payload: { text: "a second prompt" } } },
    },
  });
  await expect.poll(async () => conversation.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(40);
  await expect(jump).toHaveCount(0);
  await expect(page.locator(".msg.user .user-text").last()).toHaveText("a second prompt");
});

test("opening a long session lands at the bottom and the view stays scrollable", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 500 });
  await boot(page);
  // Many turns make `content-visibility: auto` estimate the height of off-screen cards, so a single
  // A plain scrollTop assignment stops ~1400px short of the real bottom on session open.
  const longHistory: SessionMessage[] = Array.from({ length: 60 }, (_, i) =>
    i % 2 === 0
      ? { id: `u${i}`, type: "user", text: `prompt ${i}`, time: { created: i } }
      : {
          id: `a${i}`,
          type: "assistant",
          agent: "build",
          model: { id: "m", providerID: "p" },
          content: [{ type: "text", text: `answer ${i} ` + "x".repeat(200) }],
          time: { created: i, completed: i },
        },
  );
  await host(page, { type: "session", session: { id: S1, busy: false, messages: longHistory, permissions: [], forms: [] } });
  const conversation = page.locator(".conversation");
  await expect.poll(async () => conversation.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await expect.poll(async () => conversation.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(40);

  // Scrolling still works after landing at the bottom: an explicit scroll up must stick.
  await conversation.evaluate((el) => {
    el.scrollTop = Math.max(0, el.scrollTop - 300);
    el.dispatchEvent(new Event("scroll"));
  });
  const moved = await conversation.evaluate((el) => el.scrollTop);
  expect(moved).toBeLessThan(await conversation.evaluate((el) => el.scrollHeight - el.clientHeight - 100));
});

test("scrolling up near the bottom is not snapped back by unrelated re-renders", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 500 });
  await boot(page);
  // A long history so the conversation is scrollable.
  await openSession(page, S1, fixture("real-sse1.jsonl"));
  const conversation = page.locator(".conversation");
  await expect.poll(async () => conversation.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);

  await conversation.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    el.dispatchEvent(new Event("scroll"));
  });
  await expect.poll(async () => conversation.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2);
  const bottom = await conversation.evaluate((el) => el.scrollTop);

  // Nudge up a few pixels: still inside the 40px "at bottom" band, so `stick` stays true.
  await conversation.evaluate((el) => {
    el.scrollTop = Math.max(0, el.scrollTop - 10);
    el.dispatchEvent(new Event("scroll"));
  });
  const nudged = await conversation.evaluate((el) => el.scrollTop);
  expect(nudged).toBeLessThan(bottom);

  // An unrelated state update would trigger an unconditional scrollToBottom and undo the nudge.
  await host(page, {
    type: "context",
    items: [{ id: "file:///work/src/app.ts", kind: "file", uri: "file:///work/src/app.ts", label: "app.ts", detail: "src/app.ts" }],
  });
  await page.waitForTimeout(100);
  expect(await conversation.evaluate((el) => el.scrollTop)).toBeLessThanOrEqual(nudged + 1);
});

test("a live prompt with a file attachment renders without crashing", async ({ page }) => {
  await boot(page);
  await openSession(page, S1, []);
  await host(page, {
    type: "event",
    event: {
      type: "session.inbox.enqueued",
      data: {
        sessionID: S1,
        inboxID: "msg_file",
        item: {
          type: "user",
          payload: {
            text: "What is in this file?",
            // Live attachments carry the location under `source`, not at the top level.
            files: [{ data: "YQo=", mime: "text/plain", source: { type: "uri", uri: "file:///work/src/app.ts" }, name: "app.ts" }],
          },
        },
      },
    },
  });
  await expect(page.locator(".msg.user .user-text").last()).toHaveText("What is in this file?");
  await expect(page.locator(".msg.user .chip")).toHaveText(["app.ts"]);
  await expect(page.getByText(STRINGS.crashBody)).toHaveCount(0);
});

test("renders markdown with highlighted code and copies code via the host", async ({ page }) => {
  await boot(page);
  const md = "Here:\n\n```ts\nconst answer: number = 42;\n```\n\n<img src=x onerror=alert(1)> [docs](https://opencode.ai)";
  await openSession(page, "ses_md", [
    {
      type: "session.step.started",
      data: { sessionID: "ses_md", assistantMessageID: "m1", agent: "build", model: { id: "x", providerID: "y" } },
    },
    { type: "session.text.started", data: { sessionID: "ses_md", assistantMessageID: "m1", ordinal: 0 } },
    { type: "session.text.delta", data: { sessionID: "ses_md", assistantMessageID: "m1", ordinal: 0, delta: md } },
    { type: "session.step.ended", data: { sessionID: "ses_md", assistantMessageID: "m1", finish: "stop" } },
  ]);
  await expect(page.locator(".hljs-keyword").first()).toHaveText("const");
  // DOMPurify strips the event handler, and an image the CSP cannot load is not rendered at all.
  await expect(page.locator(".md img")).toHaveCount(0);
  await expect(page.locator(".md [onerror]")).toHaveCount(0);
  await page.getByRole("button", { name: STRINGS.copy, exact: true }).click();
  expect(await lastPosted(page, "copy")).toEqual({ type: "copy", text: "const answer: number = 42;" });
  // VS Code's webview frame opens clicked links from a window listener; it must never see this one.
  await page.evaluate(() => {
    const w = window as unknown as { __windowLinkClicks: number };
    w.__windowLinkClicks = 0;
    window.addEventListener("click", (e) => {
      if ((e.target as Element).closest("a")) w.__windowLinkClicks++;
    });
  });
  await page.getByRole("link", { name: "docs" }).click();
  expect(await lastPosted(page, "openLink")).toEqual({ type: "openLink", href: "https://opencode.ai" });
  expect(await page.evaluate(() => (window as unknown as { __windowLinkClicks: number }).__windowLinkClicks)).toBe(0);
});

test("a code block can be applied to the file referenced just above it", async ({ page }) => {
  await boot(page);
  const sid = "ses_apply";
  await openSession(page, sid, [
    {
      type: "session.step.started",
      data: { sessionID: sid, assistantMessageID: "m1", agent: "build", model: { id: "x", providerID: "y" } },
    },
    { type: "session.text.started", data: { sessionID: sid, assistantMessageID: "m1", ordinal: 0 } },
    {
      type: "session.text.delta",
      data: {
        sessionID: sid,
        assistantMessageID: "m1",
        ordinal: 0,
        delta: "Update src/app.ts:12 like this:\n\n```ts\nconst answer = 42;\n```",
      },
    },
    { type: "session.step.ended", data: { sessionID: sid, assistantMessageID: "m1", finish: "stop" } },
  ]);
  const block = page.locator(".code-block").first();
  await expect(block.getByRole("button", { name: STRINGS.applyCode, exact: true })).toBeVisible();
  await block.getByRole("button", { name: STRINGS.applyCode, exact: true }).click();
  expect(await lastPosted(page, "applyCode")).toEqual({
    type: "applyCode",
    text: "const answer = 42;",
    path: "src/app.ts",
  });
  await page.screenshot({ path: join(SHOTS, "19-apply-code-dark.png") });
});

test("sanitises crafted HTML without smuggling fake actions or file links", async ({ page }) => {
  await boot(page);
  const sid = "ses_xss";
  const md = [
    '<a data-file="/etc/passwd" href="/etc/passwd">fake file</a>',
    '<button data-action="copy-code">fake copy</button>',
    '<button data-action="apply-code">fake apply</button>',
    '<a href="javascript:alert(1)">js link</a>',
    "<svg><script>alert(1)</script></svg>",
    '<form><input type="text"></form>',
    '<img src=x onerror="alert(1)">',
    "legit.ts:12",
  ].join("\n\n");
  await openSession(page, sid, [
    {
      type: "session.step.started",
      data: { sessionID: sid, assistantMessageID: "m1", agent: "build", model: { id: "x", providerID: "y" } },
    },
    { type: "session.text.started", data: { sessionID: sid, assistantMessageID: "m1", ordinal: 0 } },
    { type: "session.text.delta", data: { sessionID: sid, assistantMessageID: "m1", ordinal: 0, delta: md } },
    { type: "session.step.ended", data: { sessionID: sid, assistantMessageID: "m1", finish: "stop" } },
  ]);
  await expect(page.locator(".md a[data-file='/etc/passwd']")).toHaveCount(0);
  await expect(page.locator('.md button[data-action="copy-code"]')).toHaveCount(0);
  await expect(page.locator('.md button[data-action="apply-code"]')).toHaveCount(0);
  await expect(page.locator('.md a[href^="javascript:"]')).toHaveCount(0);
  await expect(page.locator(".md svg script")).toHaveCount(0);
  await expect(page.locator(".md form, .md input")).toHaveCount(0);
  await expect(page.locator(".md img[onerror]")).toHaveCount(0);
  // A genuine prose file reference is still linkified after sanitisation.
  await expect(page.locator(".md a[data-file='legit.ts:12']")).toHaveCount(1);
});

test("remote images in a reply become links instead of broken icons", async ({ page }) => {
  await boot(page);
  const sid = "ses_img";
  const md = "![diagram](https://example.com/a.png)\n\n![local](./pic.png)";
  await openSession(page, sid, [
    { type: "session.step.started", data: { sessionID: sid, assistantMessageID: "m1", agent: "build" } },
    { type: "session.text.started", data: { sessionID: sid, assistantMessageID: "m1", ordinal: 0 } },
    { type: "session.text.delta", data: { sessionID: sid, assistantMessageID: "m1", ordinal: 0, delta: md } },
    { type: "session.step.ended", data: { sessionID: sid, assistantMessageID: "m1", finish: "stop" } },
  ]);
  const body = page.locator(".msg.assistant .md").first();
  await expect(body.locator("img")).toHaveCount(0);
  const link = body.locator("a.md-image-link");
  await expect(link).toHaveText("diagram");
  await link.click();
  expect(await lastPosted(page, "openLink")).toEqual({ type: "openLink", href: "https://example.com/a.png" });
  await expect(body).toContainText("local");
});

test("plain-text file references open at the exact line", async ({ page }) => {
  await boot(page);
  const sid = "ses_refs";
  await openSession(page, sid, [
    { type: "session.step.started", data: { sessionID: sid, assistantMessageID: "m1", agent: "build" } },
    { type: "session.text.started", data: { sessionID: sid, assistantMessageID: "m1", ordinal: 0 } },
    {
      type: "session.text.delta",
      data: {
        sessionID: sid,
        assistantMessageID: "m1",
        ordinal: 0,
        delta: "Fix in src/app.ts:42, then see foo.ts#L7. Inline code `bar.ts:3` stays text.",
      },
    },
    { type: "session.step.ended", data: { sessionID: sid, assistantMessageID: "m1", finish: "stop" } },
  ]);
  const md = page.locator(".msg.assistant .md").first();
  const refs = md.locator("a.file-ref");
  // Inline code is skipped; the two prose references are clickable.
  await expect(refs).toHaveCount(2);
  await expect(refs.nth(0)).toHaveText("src/app.ts:42");
  await expect(md.locator("code")).toHaveText("bar.ts:3");

  await refs.nth(0).click();
  expect(await lastPosted(page, "openFile")).toEqual({ type: "openFile", path: "src/app.ts:42" });
  await refs.nth(1).click();
  expect(await lastPosted(page, "openFile")).toEqual({ type: "openFile", path: "foo.ts:7" });
});

test("numbers and versions in a reply are not turned into file links", async ({ page }) => {
  await boot(page);
  const sid = "ses_numbers";
  await openSession(page, sid, [
    { type: "session.step.started", data: { sessionID: sid, assistantMessageID: "m1", agent: "build" } },
    { type: "session.text.started", data: { sessionID: sid, assistantMessageID: "m1", ordinal: 0 } },
    {
      type: "session.text.delta",
      data: {
        sessionID: sid,
        assistantMessageID: "m1",
        ordinal: 0,
        delta: "Ho cambiato il timer da 0.25s a 0.30s (v2.10.0). Il file è src/app.ts:42.",
      },
    },
    { type: "session.step.ended", data: { sessionID: sid, assistantMessageID: "m1", finish: "stop" } },
  ]);
  const refs = page.locator(".msg.assistant .md").first().locator("a.file-ref");
  await expect(refs).toHaveCount(1);
  await expect(refs).toHaveText("src/app.ts:42");
});

test("permission and compact file links open the file; changed files offer diffs only", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse3.jsonl");
  const asked = events.findIndex((e) => e.type === "permission.asked");
  await openSession(page, S2, events.slice(0, asked + 1));
  const card = page.getByRole("group", { name: new RegExp(STRINGS.permissionTitle) });

  // a.txt comes with its proposed diff: the card lists it once, in the file list, not again as a
  // bare resource link.
  await expect(card.locator(".file-list .file-row")).toHaveCount(1);
  await expect(card.locator(".resources")).toHaveCount(0);

  // The pending edit keeps its action and file on one row: the file name itself opens the file.
  await expect(page.locator(".tool.attention .tool-name")).toHaveText("edit");
  await expect(page.locator(".tool.attention .tool-open-file")).toHaveCount(0);
  await page.locator(".tool.attention .file-name").click();
  expect(await lastPosted(page, "openToolFile")).toEqual({ type: "openToolFile", path: "a.txt" });

  // The file list of a proposed change exposes only the diff action, not an "open file" icon.
  await expect(card.locator(".file-list .file-open")).toHaveCount(0);
  await card.locator(".file-row").click();
  expect(await lastPosted(page, "openDiff")).toMatchObject({ type: "openDiff", file: "a.txt" });
});

test("a permission request shows its diff in place; the edit step keeps it, with nothing else", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse3.jsonl");
  const asked = events.findIndex((e) => e.type === "permission.asked");
  await openSession(page, S2, events.slice(0, asked + 1));
  const card = page.getByRole("group", { name: new RegExp(STRINGS.permissionTitle) });
  const name = STRINGS.diffOf.replace("{0}", "a.txt");
  await expect(card.getByRole("group", { name })).toBeVisible();
  await expect(card.locator(".diff-row.del .diff-text")).toHaveText("a");
  await expect(card.locator(".diff-row.add .diff-text")).toHaveText("b");
  await expect(card.locator(".diff-more")).toHaveCount(0);
  // The docked request already shows it: the waiting step does not unfold a second copy.
  await expect(page.locator(".conversation .inline-diff")).toHaveCount(0);

  for (const event of events.slice(asked + 1)) await host(page, { type: "event", event });
  await expandSteps(page);
  const step = page.locator(".tool.compact", { has: page.locator(".tool-name", { hasText: /^edit$/ }) }).first();
  await step.locator(".tool-header").click();
  await expect(step.getByRole("group", { name })).toBeVisible();
  await expect(step.locator(".tool-pre")).toHaveCount(0);
});

test("a long proposed diff starts folded, wraps its lines and keeps the answer in reach", async ({ page }) => {
  await boot(page);
  await page.setViewportSize({ width: 320, height: 640 });
  const added = Array.from({ length: 60 }, (_, i) => `+const line${i} = "${"x".repeat(90)}";`);
  const patch = ["@@ -1,1 +1,61 @@", " start", ...added, "@@ -90,2 +150,1 @@", " tail", "-gone", ""].join("\n");
  await host(page, {
    type: "session",
    session: {
      id: S2,
      busy: true,
      messages: [],
      permissions: [
        {
          id: "per_long",
          sessionID: S2,
          action: "edit",
          resources: ["src/long.ts"],
          save: ["*"],
          metadata: { files: [{ file: "src/long.ts", patch, additions: 60, deletions: 1, status: "modified" }] },
        },
      ],
      forms: [],
    },
  });
  const card = page.getByRole("group", { name: new RegExp(STRINGS.permissionTitle) });
  await expect(card.locator(".diff-row")).toHaveCount(14);
  const more = card.locator(".diff-more");
  await expect(more).toHaveText(STRINGS.diffShowAll.replace("{0}", "64"));
  await more.click();
  await expect(card.locator(".diff-row")).toHaveCount(64);
  await expect(card.locator(".diff-row.gap")).toHaveCount(1);
  await expect(card.locator(".diff-row.del .diff-line")).toHaveText("91");
  await expect(more).toHaveText(STRINGS.diffShowLess);
  // Nothing is hidden sideways, and Allow / Reject stay on screen while the diff scrolls.
  const body = page.locator(".attention-body");
  expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await body.evaluate((el) => (el.scrollTop = 200));
  await expect(card.getByRole("button", { name: STRINGS.permissionAllowOnce })).toBeInViewport({ ratio: 1 });
  await expect(card.getByRole("button", { name: STRINGS.permissionReject })).toBeInViewport({ ratio: 1 });
});

test("permission requests appear in the attention overlay and are never auto-approved", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse3.jsonl");
  const asked = events.findIndex((e) => e.type === "permission.asked");
  await openSession(page, S2, events.slice(0, asked + 1));
  const card = page.getByRole("group", { name: new RegExp(STRINGS.permissionTitle) });
  await expect(card).toBeVisible();
  await expect(page.locator(".attention-overlay .card.permission")).toHaveCount(1);
  await expect(page.locator(".conversation .card.permission")).toHaveCount(0);
  expect(await lastPosted(page, "permissionReply")).toBeUndefined();
  await page.screenshot({ path: join(SHOTS, "03-permission-dark.png"), fullPage: true });

  await card.locator(".file-row").click();
  expect(await lastPosted(page, "openDiff")).toMatchObject({ type: "openDiff", file: "a.txt", applied: false });

  await card.getByRole("button", { name: STRINGS.permissionAllowOnce }).click();
  const reply = await lastPosted(page, "permissionReply");
  expect(reply).toMatchObject({ sessionId: S2, decision: "once" });
  for (const event of events.slice(asked + 1)) await host(page, { type: "event", event });
  await expect(card).toHaveCount(0);
});

test("a new permission takes focus and 1/2/3 answer it without tabbing through the chat", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "session",
    session: {
      id: S2,
      busy: true,
      messages: [],
      permissions: [{ id: "per_k", sessionID: S2, action: "edit", resources: ["a.txt"], save: ["*"], metadata: {} }],
      forms: [],
    },
  });
  const overlay = page.locator(".attention-overlay");
  await expect(overlay).toBeVisible();
  await expect(overlay).toBeFocused();
  // A key pressed as the card appears was meant for something else: it answers nothing.
  await page.keyboard.press("3");
  expect(await lastPosted(page, "permissionReply")).toBeUndefined();
  await page.waitForTimeout(450);
  await page.keyboard.press("1");
  // The request is answered once: another key while the server replies does not change the decision.
  await page.keyboard.press("3");
  expect((await posted(page)).filter((m) => m.type === "permissionReply")).toHaveLength(1);
  expect(await lastPosted(page, "permissionReply")).toMatchObject({ sessionId: S2, requestId: "per_k", decision: "once" });

  // A second request re-focuses the overlay; "2" maps to "always" only when a rule can be saved.
  await host(page, {
    type: "session",
    session: {
      id: S2,
      busy: true,
      messages: [],
      permissions: [{ id: "per_k2", sessionID: S2, action: "shell", resources: ["ls"], save: ["*"], metadata: {} }],
      forms: [],
    },
  });
  await expect(overlay.locator(".card.permission .card-title code")).toHaveText("shell");
  await expect(overlay).toBeFocused();
  await page.waitForTimeout(450);
  await page.keyboard.press("2");
  expect(await lastPosted(page, "permissionReply")).toMatchObject({ sessionId: S2, requestId: "per_k2", decision: "always" });
});

test("pending requests are shown one at a time with a counter and navigation", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "session",
    session: {
      id: S2,
      busy: true,
      messages: [],
      permissions: [
        { id: "per_a", sessionID: S2, action: "edit", resources: ["a.txt"], save: ["*"], metadata: {} },
        { id: "per_b", sessionID: S2, action: "shell", resources: ["ls"], save: ["*"], metadata: {} },
      ],
      forms: [{ id: "frm_a", sessionID: S2, title: "Question", fields: [{ key: "q0", title: "Color", type: "string" }], metadata: {} }],
    },
  });
  const overlay = page.locator(".attention-overlay");
  await expect(overlay).toBeVisible();
  // The newest request (the form) takes the spotlight; the others stay in the queue.
  await expect(overlay.locator("form.card.question")).toBeVisible();
  await expect(overlay.locator(".attention-count")).toHaveText("1 of 3");
  await expect(overlay.locator(".card.permission")).toHaveCount(0);

  // The arrows follow the counter: the right one goes from 1 to 2.
  await expect(overlay.getByRole("button", { name: STRINGS.attentionPrevious })).toBeDisabled();
  await overlay.getByRole("button", { name: STRINGS.attentionNext }).click();
  await expect(overlay.locator(".card.permission .card-title code")).toHaveText("shell");
  await expect(overlay.locator(".attention-count")).toHaveText("2 of 3");

  await overlay.getByRole("button", { name: STRINGS.attentionNext }).click();
  await expect(overlay.locator(".card.permission .card-title code")).toHaveText("edit");
  await expect(overlay.locator(".attention-count")).toHaveText("3 of 3");
  await expect(overlay.getByRole("button", { name: STRINGS.attentionNext })).toBeDisabled();

  // Answering the visible request removes it and moves on to the next one.
  await overlay.getByRole("button", { name: STRINGS.permissionAllowOnce }).click();
  await host(page, { type: "event", event: { type: "permission.replied", data: { sessionID: S2, requestID: "per_a" } } });
  await expect(overlay.locator(".card.permission .card-title code")).toHaveText("shell");
  await expect(overlay.locator(".attention-count")).toHaveText("2 of 2");
});

test("a pending permission stays visible after its step is folded", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse3.jsonl");
  const asked = events.findIndex((e) => e.type === "permission.asked");
  await openSession(page, S2, events.slice(0, asked + 1));
  await expect(page.locator(".attention-overlay .card.permission")).toBeVisible();
  await expect(page.locator(".step-fold-body")).toHaveCount(1);
  // The turn ends with the request still pending: closing the fold must not hide the overlay.
  await host(page, { type: "event", event: { type: "session.execution.succeeded", data: { sessionID: S2 }, created: 1794853100000 } });
  await expect(page.locator(".step-fold-body")).toHaveCount(0);
  await expect(page.locator(".attention-overlay .card.permission")).toBeVisible();
});

test("a failed permission reply re-enables the card for a retry", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse3.jsonl");
  const asked = events.findIndex((e) => e.type === "permission.asked");
  await openSession(page, S2, events.slice(0, asked + 1));
  const card = page.getByRole("group", { name: new RegExp(STRINGS.permissionTitle) });
  const allow = card.getByRole("button", { name: STRINGS.permissionAllowOnce });

  await allow.click();
  await expect(allow).toBeDisabled();
  const requestId = (events[asked].data as { id: string }).id;
  // A failed reply produces only a notice tagged with the card, never a `permission.replied`.
  await host(page, {
    type: "notice",
    error: { kind: "requestFailed", message: "Request failed", actions: [], target: { kind: "permission", id: requestId } },
  });
  await expect(allow).toBeEnabled();
  await allow.click();
  expect((await posted(page)).filter((m) => m.type === "permissionReply")).toHaveLength(2);
});

test("a failed form reply re-enables submit for a retry", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse4.jsonl");
  const created = events.findIndex((e) => e.type === "form.created");
  await openSession(page, S2, events.slice(0, created + 1));
  const form = page.locator("form.card.question");
  const submit = form.getByRole("button", { name: STRINGS.submit });
  await form.getByLabel("Blue").check();

  await submit.click();
  await expect(submit).toBeDisabled();
  const formId = (events[created].data as { form: { id: string } }).form.id;
  await host(page, {
    type: "notice",
    error: { kind: "requestFailed", message: "Request failed", actions: [], target: { kind: "form", id: formId } },
  });
  await expect(submit).toBeEnabled();
  await submit.click();
  expect((await posted(page)).filter((m) => m.type === "formReply")).toHaveLength(2);
});

test("the composer toggles auto-approval for the current chat", async ({ page }) => {
  await boot(page);
  await openSession(page, S1, []);
  const toggle = page.getByRole("button", { name: STRINGS.autoApprove });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  expect(await lastPosted(page, "setAutoApprove")).toEqual({ type: "setAutoApprove", enabled: true });
  await host(page, { type: "autoApprove", enabled: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(toggle).toHaveAttribute("data-tooltip", STRINGS.autoApproveOn);
});

test("question forms render options and submit the answer", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse4.jsonl");
  const created = events.findIndex((e) => e.type === "form.created");
  await openSession(page, S2, events.slice(0, created + 1));
  const form = page.locator(".attention-overlay form.card.question");
  await expect(form).toBeVisible();
  await expect(page.locator(".conversation form.card.question")).toHaveCount(0);
  // The raw JSON input is redundant while the friendly question is pending.
  await expect(page.locator(".tool.attention .tool-pre")).toHaveCount(0);
  // While pending, the call keeps its ordinary tool card; the answer card comes later.
  await expect(page.locator(".conversation .tool.attention")).toBeVisible();
  await expect(page.locator(".conversation .card.question-turn")).toHaveCount(0);
  await form.getByLabel("Blue").check();
  await page.screenshot({ path: join(SHOTS, "04-question-dark.png"), fullPage: true });
  await form.getByRole("button", { name: STRINGS.submit }).click();
  expect(await lastPosted(page, "formReply")).toMatchObject({ answer: { q0: "Blue" } });
});

test("a completed question stays in the conversation with its answer", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse4.jsonl");
  const success = events.findIndex((e) => e.type === "session.tool.success");
  await openSession(page, S2, events.slice(0, success + 1));

  const card = page.locator(".conversation .card.question-turn");
  await expect(card).toBeVisible();
  await expect(card).toContainText("What is your favorite color?");
  await expect(card).toContainText(STRINGS.questionAnswer);
  await expect(card).toContainText("Blue");
  // It is prose, not a folded tool call, and no longer needs an approval card.
  await expect(page.locator(".step-fold")).toHaveCount(0);
  await expect(page.locator(".attention-overlay")).toHaveCount(0);
  await expect(page.locator(".tool")).toHaveCount(0);
  await page.screenshot({ path: join(SHOTS, "04-question-answered-dark.png"), fullPage: true });
});

test("a required multiselect question needs at least one choice before submit", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "session",
    session: {
      id: "ses_required_multi",
      busy: true,
      messages: [],
      permissions: [],
      forms: [
        {
          id: "frm_required_multi",
          sessionID: "ses_required_multi",
          title: "Questions",
          metadata: { kind: "question" },
          fields: [
            {
              key: "q0",
              type: "multiselect",
              title: "Pick at least one",
              required: true,
              options: [
                { value: "a", label: "Alpha" },
                { value: "b", label: "Beta" },
              ],
            },
          ],
        },
      ],
    },
  });
  const form = page.locator(".attention-overlay form.card.question");
  const submit = form.getByRole("button", { name: STRINGS.submit });
  await expect(submit).toBeDisabled();
  await form.getByLabel("Alpha").check();
  await expect(submit).toBeEnabled();
  await submit.click();
  expect(await lastPosted(page, "formReply")).toMatchObject({ answer: { q0: ["a"] } });
});

test("multi-question forms are asked one at a time and answered with a single reply", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "session",
    session: {
      id: "ses_multi",
      busy: true,
      messages: [],
      permissions: [],
      forms: [
        {
          id: "frm_multi",
          sessionID: "ses_multi",
          title: "Questions",
          metadata: { kind: "question" },
          fields: [
            {
              key: "q0",
              type: "string",
              title: "First",
              options: [
                { value: "a", label: "A" },
                { value: "b", label: "B" },
              ],
            },
            {
              key: "q1",
              type: "string",
              title: "Second",
              options: [
                { value: "x", label: "X" },
                { value: "y", label: "Y" },
              ],
            },
          ],
        },
      ],
    },
  });
  const overlay = page.locator(".attention-overlay");
  await expect(overlay.locator(".attention-count")).toHaveText("1 of 2");
  await expect(overlay.getByText("First")).toBeVisible();
  await expect(overlay.getByText("Second")).toHaveCount(0);
  await expect(overlay.getByRole("button", { name: STRINGS.nextQuestion })).toBeVisible();
  await expect(overlay.getByRole("button", { name: STRINGS.submit })).toHaveCount(0);

  await overlay.getByLabel("A").check();
  await overlay.getByRole("button", { name: STRINGS.nextQuestion }).click();
  await expect(overlay.locator(".attention-count")).toHaveText("2 of 2");
  await expect(overlay.getByText("Second")).toBeVisible();
  // Going back to the first question keeps its answer instead of resetting it.
  await overlay.getByRole("button", { name: STRINGS.attentionPrevious }).click();
  await expect(overlay.getByLabel("A")).toBeChecked();
  await overlay.getByRole("button", { name: STRINGS.nextQuestion }).click();

  await overlay.getByLabel("Y").check();
  await overlay.getByRole("button", { name: STRINGS.submit }).click();
  expect(await lastPosted(page, "formReply")).toMatchObject({ formId: "frm_multi", answer: { q0: "a", q1: "y" } });
});

test("a question with a when rule appears only when an earlier answer calls for it", async ({ page }) => {
  await boot(page);
  const form = {
    id: "frm_when",
    sessionID: "ses_when",
    title: "Questions",
    metadata: { kind: "question" },
    fields: [
      {
        key: "deploy",
        type: "string" as const,
        title: "Deploy now?",
        options: [
          { value: "yes", label: "Yes" },
          { value: "no", label: "No" },
        ],
      },
      {
        key: "env",
        type: "string" as const,
        title: "Which environment?",
        options: [
          { value: "staging", label: "Staging" },
          { value: "prod", label: "Production" },
        ],
        when: [{ key: "deploy", op: "eq" as const, value: "yes" }],
      },
    ],
  };
  await host(page, { type: "session", session: { id: "ses_when", busy: true, messages: [], permissions: [], forms: [form] } });
  const overlay = page.locator(".attention-overlay");

  // Nothing answered yet: the conditional question is not part of the flow, so this one submits.
  await expect(overlay.locator(".attention-count")).toHaveText("");
  await overlay.getByLabel("No").check();
  await expect(overlay.getByRole("button", { name: STRINGS.submit })).toBeVisible();

  // "Yes" brings the follow-up in, and the first card turns into a Next step.
  await overlay.getByLabel("Yes").check();
  await expect(overlay.locator(".attention-count")).toHaveText("1 of 2");
  await overlay.getByRole("button", { name: STRINGS.nextQuestion }).click();
  await expect(overlay.getByText("Which environment?")).toBeVisible();
  await overlay.getByLabel("Staging").check();
  await overlay.getByRole("button", { name: STRINGS.submit }).click();
  expect(await lastPosted(page, "formReply")).toMatchObject({ formId: "frm_when", answer: { deploy: "yes", env: "staging" } });
});

test("a reply leaves out questions whose when rule no longer holds", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "session",
    session: {
      id: "ses_when2",
      busy: true,
      messages: [],
      permissions: [],
      forms: [
        {
          id: "frm_when2",
          sessionID: "ses_when2",
          title: "Questions",
          metadata: { kind: "question" },
          fields: [
            {
              key: "deploy",
              type: "string",
              title: "Deploy now?",
              options: [
                { value: "yes", label: "Yes" },
                { value: "no", label: "No" },
              ],
            },
            {
              key: "env",
              type: "string",
              title: "Which environment?",
              default: "staging",
              when: [{ key: "deploy", op: "eq", value: "yes" }],
            },
          ],
        },
      ],
    },
  });
  const overlay = page.locator(".attention-overlay");
  await overlay.getByLabel("No").check();
  await overlay.getByRole("button", { name: STRINGS.submit }).click();
  const reply = await lastPosted(page, "formReply");
  expect(reply).toMatchObject({ formId: "frm_when2", answer: { deploy: "no" } });
  expect((reply as { answer: Record<string, unknown> }).answer).not.toHaveProperty("env");
});

test("a library prompt keeps its variables in the composer and asks the host to fill them on send", async ({ page }) => {
  await boot(page);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });

  await host(page, { type: "prefillDraft", text: "Review these changes:\n\n$diff", attachments: [], template: true });
  await expect(input).toHaveValue("Review these changes:\n\n$diff");
  await expect(page.locator(".input-highlight .variable-token")).toHaveText("$diff");
  await input.press("Enter");
  expect(await lastPosted(page, "send")).toMatchObject({ text: "Review these changes:\n\n$diff", resolveVariables: true });

  // The same token typed by hand (say, in a shell snippet) is neither marked nor filled.
  await input.fill("echo $diff");
  await expect(page.locator(".input-highlight .variable-token")).toHaveCount(0);
  await input.press("Enter");
  const typed = await lastPosted(page, "send");
  expect(typed).toMatchObject({ text: "echo $diff" });
  expect(typed).not.toHaveProperty("resolveVariables");
});

test("cancelling a question unlocks the composer", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse4.jsonl");
  const created = events.findIndex((e) => e.type === "form.created");
  await openSession(page, S2, events.slice(0, created + 1));
  await expect(page.getByRole("button", { name: STRINGS.stop })).toBeVisible();

  const form = page.locator("form.card.question");
  await form.getByRole("button", { name: STRINGS.cancel }).click();
  const formId = (events[created].data as { form: { id: string } }).form.id;
  expect(await lastPosted(page, "formCancel")).toMatchObject({ formId });

  // The server may answer with only `form.cancelled` and no terminal execution event.
  await host(page, { type: "event", event: { type: "form.cancelled", data: { id: formId, sessionID: S2 } } });
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("button", { name: STRINGS.send })).toBeVisible();
});

test("todo list from todowrite", async ({ page }) => {
  await boot(page);
  await openSession(page, S3, fixture("real-sse6.jsonl"));
  const panel = page.locator(".panel.todos");
  await expect(panel).toContainText(`${STRINGS.todos} (0/3)`);
  await expect(panel.locator("li")).toHaveCount(3);
});

test("keyboard isolation: VS Code chords stay in the composer, clipboard and select all pass through", async ({ page }) => {
  await boot(page);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.click();
  await page.evaluate(() => ((window as unknown as { __windowKeys: string[] }).__windowKeys.length = 0));
  await page.keyboard.press("Control+j");
  await page.keyboard.press("Control+r");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("abc");
  await page.keyboard.press("Control+Shift+P");
  await page.keyboard.press("Control+c");
  // VS Code implements Select All for webviews via webview.selectAll(), so the chord must reach
  // the preload's bubble listener just like copy/paste.
  await page.keyboard.press("Control+a");
  const keys = await page.evaluate(() => (window as unknown as { __windowKeys: string[] }).__windowKeys);
  expect(keys).not.toContain("Ctrl+j");
  expect(keys).not.toContain("Ctrl+r");
  expect(keys).not.toContain("a");
  expect(keys).toContain("Ctrl+c");
  expect(keys).toContain("Ctrl+a");
  expect(keys.some((k) => k.toLowerCase() === "ctrl+p")).toBe(true);
});

test("Cmd/Ctrl+N starts a new session only while the chat has focus", async ({ page }) => {
  await boot(page); // init platform: windows
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.click();
  await page.evaluate(() => ((window as unknown as { __windowKeys: string[] }).__windowKeys.length = 0));
  await page.keyboard.press("Control+n");
  expect(await lastPosted(page, "newSession")).toEqual({ type: "newSession" });
  // The VS Code preload listens in the bubble phase: the chord must not reach the workbench,
  // otherwise it would run "File: New Untitled File" as well.
  expect(await page.evaluate(() => (window as unknown as { __windowKeys: string[] }).__windowKeys)).not.toContain("Ctrl+n");

  // Modified variants are left alone (the composer's key isolation keeps them in the webview).
  await page.keyboard.press("Control+Shift+n");
  await page.keyboard.press("Alt+n");
  expect((await posted(page)).filter((m) => m.type === "newSession")).toHaveLength(1);

  // Same behaviour with Cmd on macOS.
  await host(page, {
    type: "init",
    strings: { ...STRINGS },
    platform: "mac",
    folders: [{ uri: "file:///work", name: "work" }],
    activeFolder: "file:///work",
    issuesUrl: ISSUES_URL,
  });
  await input.click();
  await page.evaluate(() => ((window as unknown as { __windowKeys: string[] }).__windowKeys.length = 0));
  await page.keyboard.press("Meta+n");
  expect((await posted(page)).filter((m) => m.type === "newSession")).toHaveLength(2);
  expect(await page.evaluate(() => (window as unknown as { __windowKeys: string[] }).__windowKeys)).not.toContain("Meta+n");
});

test("Cmd/Ctrl+F opens and focuses the chat message search without reaching the workbench", async ({ page }) => {
  await boot(page); // init platform: windows
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  const search = page.getByRole("searchbox", { name: STRINGS.searchMessages });
  const windowKeys = () => page.evaluate(() => (window as unknown as { __windowKeys: string[] }).__windowKeys);
  await input.click();
  await expect(search).toHaveCount(0);
  await page.evaluate(() => ((window as unknown as { __windowKeys: string[] }).__windowKeys.length = 0));

  await page.keyboard.press("Control+f");
  await expect(search).toBeVisible();
  await expect(search).toBeFocused();
  // The preload listens in the bubble phase: the chord must not reach the workbench's "Find".
  expect(await windowKeys()).not.toContain("Ctrl+f");

  // Subsequent typing goes into the search, not into the composer.
  await page.keyboard.type("hello");
  await expect(search).toHaveValue("hello");
  await expect(input).toHaveValue("");

  // Pressing it again while the search is open re-focuses and selects the current query.
  await input.click();
  await page.evaluate(() => ((window as unknown as { __windowKeys: string[] }).__windowKeys.length = 0));
  await page.keyboard.press("Control+f");
  await expect(search).toBeFocused();
  expect(await search.evaluate((el) => [(el as HTMLInputElement).selectionStart, (el as HTMLInputElement).selectionEnd])).toEqual([0, 5]);
  expect(await windowKeys()).not.toContain("Ctrl+f");

  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);
  // Cmd/Ctrl+Shift+F is left alone so VS Code's "Find in Files" still works. The harness does not
  // encode Shift in its key log, so check that the chord still reaches the workbench and that the
  // chat search stays closed.
  await input.click();
  await page.evaluate(() => ((window as unknown as { __windowKeys: string[] }).__windowKeys.length = 0));
  await page.keyboard.press("Control+Shift+f");
  await expect(search).toHaveCount(0);
  expect(await windowKeys()).toContain("Ctrl+f");

  // Same behaviour with Cmd on macOS.
  await host(page, {
    type: "init",
    strings: { ...STRINGS },
    platform: "mac",
    folders: [{ uri: "file:///work", name: "work" }],
    activeFolder: "file:///work",
    issuesUrl: ISSUES_URL,
  });
  await input.click();
  await page.evaluate(() => ((window as unknown as { __windowKeys: string[] }).__windowKeys.length = 0));
  await page.keyboard.press("Meta+f");
  await expect(search).toBeVisible();
  await expect(search).toBeFocused();
  expect(await windowKeys()).not.toContain("Meta+f");
});

test("search hits use theme background colours and Markdown stays formatted while searching", async ({ page }) => {
  await boot(page);
  const messages: SessionMessage[] = [
    {
      id: "a1",
      type: "assistant",
      agent: "build",
      model: { id: "m", providerID: "p" },
      content: [{ type: "text", text: "find this **needle** here and a plain needle" }],
      time: { created: 1100, completed: 1200 },
    },
  ];
  await host(page, { type: "session", session: { id: S1, busy: false, messages, permissions: [], forms: [] } });
  await page.getByRole("button", { name: STRINGS.searchMessages }).click();
  await page.getByRole("searchbox", { name: STRINGS.searchMessages }).fill("needle");

  // The highlight is inside the rendered <strong>, not in a raw-text fallback.
  await expect(page.locator(".msg.assistant .md strong mark[data-search-match]")).toHaveCount(1);
  await expect(page.locator(".md.search-plain")).toHaveCount(0);
  expect(await page.locator(".msg.assistant .md").innerText()).not.toContain("**");

  const marks = page.locator(".conversation mark[data-search-match]");
  await expect(marks).toHaveCount(2);
  // One theme colour for every hit, current included, and no outline/underline.
  const style = await marks.first().evaluate((el) => {
    const s = getComputedStyle(el);
    return { background: s.backgroundColor, outline: s.outlineStyle, decoration: s.textDecorationLine };
  });
  expect(style.background).toBe("rgb(234, 94, 0)");
  expect(style.outline).toBe("none");
  expect(style.decoration).toBe("none");

  await page.getByRole("searchbox", { name: STRINGS.searchMessages }).press("Enter");
  await expect(page.locator(".conversation mark.match-current")).toHaveCount(1);
  expect(await marks.first().evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(234, 94, 0)");
});

test("search scrolls to matches instantly instead of animating", async ({ page }) => {
  await page.addInitScript(() => {
    const calls: unknown[] = [];
    (window as unknown as { __scrollCalls: unknown[] }).__scrollCalls = calls;
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (arg?: boolean | ScrollIntoViewOptions) {
      calls.push(arg);
      return original.call(this, arg);
    };
  });
  await boot(page);
  const messages: SessionMessage[] = [
    { id: "u1", type: "user", text: "first needle", time: { created: 1000 } },
    { id: "u2", type: "user", text: "second needle", time: { created: 1100 } },
  ];
  await host(page, { type: "session", session: { id: S1, busy: false, messages, permissions: [], forms: [] } });
  const search = page.getByRole("searchbox", { name: STRINGS.searchMessages });
  await page.getByRole("button", { name: STRINGS.searchMessages }).click();
  await search.fill("needle");
  const scrollCalls = () => page.evaluate(() => (window as unknown as { __scrollCalls: unknown[] }).__scrollCalls);
  expect((await scrollCalls()).length).toBeGreaterThan(0);
  await search.press("Enter");
  const all = await scrollCalls();
  expect(all.length).toBeGreaterThan(1);
  for (const call of all) expect(call).toMatchObject({ block: "center", behavior: "instant" });
});

test("Escape closes the search and restores the undimmed, formatted conversation", async ({ page }) => {
  await boot(page);
  const messages: SessionMessage[] = [
    { id: "u1", type: "user", text: "find this needle here", time: { created: 1000 } },
    { id: "u2", type: "user", text: "a different message", time: { created: 1100 } },
  ];
  await host(page, { type: "session", session: { id: S1, busy: false, messages, permissions: [], forms: [] } });
  const search = page.getByRole("searchbox", { name: STRINGS.searchMessages });
  await page.getByRole("button", { name: STRINGS.searchMessages }).click();
  await search.fill("needle");
  await expect(page.locator(".msg.user.filtered-out")).toHaveCount(1);

  await search.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(page.locator(".conversation mark[data-search-match]")).toHaveCount(0);
  await expect(page.locator(".filtered-out")).toHaveCount(0);
  expect(
    await page
      .locator(".msg.user")
      .first()
      .evaluate((el) => getComputedStyle(el).opacity),
  ).toBe("1");
});

test("Cmd/Ctrl+R syncs the session without reaching the workbench", async ({ page }) => {
  await boot(page); // init platform: windows
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  const more = page.getByRole("button", { name: STRINGS.moreActions });
  const windowKeys = () => page.evaluate(() => (window as unknown as { __windowKeys: string[] }).__windowKeys);
  const syncCount = async () => (await posted(page)).filter((m) => m.type === "sync").length;
  await input.click();
  await page.evaluate(() => ((window as unknown as { __windowKeys: string[] }).__windowKeys.length = 0));

  await page.keyboard.press("Control+r");
  expect(await lastPosted(page, "sync")).toEqual({ type: "sync" });
  // The preload listens in the bubble phase: the chord must not reach the workbench's "Open Recent".
  expect(await windowKeys()).not.toContain("Ctrl+r");
  await expect(more).toHaveAttribute("aria-busy", "true");

  // While the first sync is in flight, the same guard as the menu entry prevents a second one.
  await page.keyboard.press("Control+r");
  expect(await syncCount()).toBe(1);
  await host(page, { type: "synced" });
  await expect(more).toHaveAttribute("aria-busy", "false");
  await page.keyboard.press("Control+r");
  expect(await syncCount()).toBe(2);

  // Modified variants are left alone (the composer keeps Ctrl+Shift+R inside the webview).
  await page.evaluate(() => ((window as unknown as { __windowKeys: string[] }).__windowKeys.length = 0));
  await page.keyboard.press("Control+Shift+r");
  expect(await syncCount()).toBe(2);

  // Same behaviour with Cmd on macOS.
  await host(page, { type: "synced" });
  await expect(more).toHaveAttribute("aria-busy", "false");
  await host(page, {
    type: "init",
    strings: { ...STRINGS },
    platform: "mac",
    folders: [{ uri: "file:///work", name: "work" }],
    activeFolder: "file:///work",
    issuesUrl: ISSUES_URL,
  });
  await input.click();
  await page.evaluate(() => ((window as unknown as { __windowKeys: string[] }).__windowKeys.length = 0));
  await page.keyboard.press("Meta+r");
  expect(await syncCount()).toBe(3);
  expect(await windowKeys()).not.toContain("Meta+r");
});

test("IME composition: Enter confirming a candidate does not send", async ({ page }) => {
  await boot(page);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.click();
  await page.evaluate(() => {
    const el = document.querySelector("textarea")!;
    el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
    el.value = "にほん";
    el.dispatchEvent(new InputEvent("input", { bubbles: true, data: "にほん", isComposing: true }));
    const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true });
    Object.defineProperty(ev, "keyCode", { value: 229 });
    el.dispatchEvent(ev);
    el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "日本" }));
    // WebKit: the confirming Enter can arrive right after compositionend with isComposing=false.
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  expect(await lastPosted(page, "send")).toBeUndefined();
  // After the composition settles, Enter sends.
  await page.waitForTimeout(20);
  await input.press("Enter");
  expect(await lastPosted(page, "send")).toMatchObject({ text: "にほん" });
});

test("@ mentions search files and attach the selection", async ({ page }) => {
  await boot(page);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.click();
  await page.keyboard.type("look at @app");
  await expect.poll(async () => (await lastPosted(page, "searchFiles")) as unknown).toEqual({ type: "searchFiles", query: "app" });
  await host(page, {
    type: "fileResults",
    query: "app",
    items: [
      { uri: "file:///work/src/app.ts", name: "app.ts", kind: "file", detail: "src/app.ts" },
      { uri: "file:///work/src/apply.ts", name: "apply.ts", kind: "file", detail: "src/apply.ts" },
    ],
  });
  await expect(page.getByRole("listbox")).toBeVisible();
  await expect(input).toHaveAttribute("aria-activedescendant", "mention-0");
  await page.screenshot({ path: join(SHOTS, "05-mention-dark.png") });
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  // The file becomes a chip; its `@query` must disappear from the text.
  await expect(input).toHaveValue("look at ");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await page.keyboard.type("please");
  await page.keyboard.press("Enter");
  const send = await lastPosted(page, "send");
  expect(send && "attachments" in send && send.attachments.map((a) => a.uri)).toEqual(["file:///work/src/apply.ts"]);
});

test("slash commands select skills and preserve other slash commands", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "catalog",
    models: MODELS as never,
    agents: AGENTS as never,
    skills: [{ id: "mock-review", name: "Code review", description: "Review code changes." }],
    selectedModel: { id: "hy4-flash-free", providerID: "opencode" },
    selectedAgent: "build",
  });
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("/mock");
  await expect(page.getByRole("option", { name: /Code review/ })).toBeVisible();
  await page.getByRole("option", { name: /Code review/ }).click();
  await expect(input).toHaveValue("/mock-review ");
  await input.press("Enter");
  expect(await lastPosted(page, "send")).toMatchObject({ type: "send", text: "@mock-review", attachments: [] });

  await input.fill("/unknown command");
  await input.press("Enter");
  expect(await lastPosted(page, "send")).toMatchObject({ type: "send", text: "/unknown command" });
});

test("slash suggestions include reusable prompts that prefill the composer", async ({ page }) => {
  await boot(page);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("/rev");
  await expect(page.locator(".mention-popup")).toContainText("Review uncommitted changes");
  await page.locator(".mention-popup li").filter({ hasText: "Review uncommitted changes" }).click();
  expect(await lastPosted(page, "usePrompt")).toEqual({ type: "usePrompt", id: "review" });
  await expect(input).toHaveValue("");
});

test("slash suggestions include commands, which stay as /command when sent", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "catalog",
    models: MODELS as never,
    agents: AGENTS as never,
    skills: [{ id: "mock-review", name: "Code review", description: "Review code changes." }],
    commands: [{ name: "mock-init", description: "Set up the project." }],
    selectedModel: { id: "hy4-flash-free", providerID: "opencode" },
    selectedAgent: "build",
  });
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("/");
  await expect(page.getByRole("option", { name: /mock-init/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /Code review/ })).toBeVisible();
  await page.getByRole("option", { name: /mock-init/ }).click();
  await expect(input).toHaveValue("/mock-init ");
  await input.press("Enter");
  expect(await lastPosted(page, "send")).toMatchObject({ type: "send", text: "/mock-init", attachments: [] });
});

test("known /commands and /skills are highlighted like links in the input", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "catalog",
    models: MODELS as never,
    agents: AGENTS as never,
    skills: [{ id: "mock-review", name: "Code review", description: "Review code changes." }],
    commands: [{ name: "mock-init", description: "Set up the project." }],
    selectedModel: { id: "hy4-flash-free", providerID: "opencode" },
    selectedAgent: "build",
  });
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  const highlight = page.locator(".input-highlight");

  await input.fill("please /mock-review this");
  await expect(highlight.locator(".command-token")).toHaveText("/mock-review");
  await page.screenshot({ path: join(SHOTS, "16-command-highlight-dark.png") });

  // A typo stays plain text even when it sits next to a valid command.
  await input.fill("/mock-init /nope");
  await expect(highlight.locator(".command-token")).toHaveCount(1);
  await expect(highlight.locator(".command-token")).toHaveText("/mock-init");
  await expect(highlight).toContainText("/mock-init /nope");
});

test("# suggests subagents, inserts #agent and highlights it; #123 opens nothing", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "catalog",
    models: MODELS as never,
    agents: [{ id: "build", name: "Build", mode: "primary", hidden: false }] as never,
    mentionAgents: [
      { id: "explore", name: "Explore", description: "Searches the codebase.", mode: "subagent", hidden: false },
      { id: "general", name: "General", description: "Multi-step research.", mode: "subagent", hidden: false },
    ] as never,
    skills: [],
    commands: [],
    selectedModel: { id: "hy4-flash-free", providerID: "opencode" },
    selectedAgent: "build",
  });
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  const highlight = page.locator(".input-highlight");

  // A bare `#` lists every agent that can be mentioned, like `/` lists commands and skills.
  await input.fill("ask #");
  await expect(page.locator(".mention-popup li")).toHaveCount(2);
  await expect(page.locator(".mention-popup")).toContainText("#explore · Searches the codebase.");
  await expect(page.locator(".mention-popup")).toContainText("#general · Multi-step research.");
  await input.fill("ask #exp");
  await expect(page.locator(".mention-popup li")).toHaveCount(1);
  await input.press("Enter");
  await expect(input).toHaveValue("ask #explore ");
  await expect(highlight.locator(".command-token")).toHaveText("#explore");

  await input.fill("fixes #123");
  await expect(page.locator(".mention-popup")).toHaveCount(0);
  await expect(highlight.locator(".command-token")).toHaveCount(0);
});

test("keyboard navigation keeps the active suggestion scrolled into view", async ({ page }) => {
  await boot(page);
  const many = Array.from({ length: 30 }, (_, i) => ({
    id: `skill-${i}`,
    name: `Skill ${String(i).padStart(2, "0")}`,
    description: "A description long enough to fill the row.",
  }));
  await host(page, {
    type: "catalog",
    models: MODELS as never,
    agents: AGENTS as never,
    skills: many,
    commands: [],
    selectedModel: { id: "hy4-flash-free", providerID: "opencode" },
    selectedAgent: "build",
  });
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("/");
  const popup = page.getByRole("listbox", { name: STRINGS.suggestions });
  await expect(popup).toBeVisible();
  for (let i = 0; i < 25; i++) {
    await input.press("ArrowDown");
    const active = popup.locator('li[aria-selected="true"]');
    const popupBox = (await popup.boundingBox())!;
    const activeBox = (await active.boundingBox())!;
    expect(activeBox.y, `step ${i}`).toBeGreaterThanOrEqual(popupBox.y);
    expect(activeBox.y + activeBox.height, `step ${i}`).toBeLessThanOrEqual(popupBox.y + popupBox.height);
  }
  await expect(popup.locator('li[aria-selected="true"]')).toHaveAttribute("id", /^mention-2[0-9]$/);
});

test("build/plan mode picker defaults to build and switches agents", async ({ page }) => {
  await boot(page);
  // With custom agents the agent picker lists Build and Plan itself: one control, never two "Build".
  await expect(page.getByRole("button", { name: `${STRINGS.mode}: ${STRINGS.build}` })).toHaveCount(0);
  await expect(page.getByRole("button", { name: `${STRINGS.agent}: Build` })).toBeVisible();

  const BUILTIN = AGENTS.filter((a) => a.id === "build" || a.id === "plan");
  const catalog = (selectedAgent: string) =>
    host(page, {
      type: "catalog",
      models: MODELS as never,
      agents: BUILTIN as never,
      skills: [],
      selectedModel: { id: "hy4-flash-free", providerID: "opencode" },
      selectedAgent,
    });
  await catalog("build");
  const trigger = page.getByRole("button", { name: `${STRINGS.mode}: ${STRINGS.build}` });
  await expect(trigger).toBeVisible();

  await trigger.click();
  const menu = page.getByRole("listbox", { name: STRINGS.mode });
  await expect(menu.getByRole("option", { name: /Build/ })).toHaveAttribute("aria-selected", "true");
  await menu.getByRole("option", { name: /Plan/ }).click();
  expect(await lastPosted(page, "setAgent")).toEqual({ type: "setAgent", agent: "plan" });
  await expect(menu).toHaveCount(0);
  // The host echoes the new selection; until then the trigger still shows Build.
  await expect(page.getByRole("button", { name: `${STRINGS.mode}: ${STRINGS.build}` })).toBeVisible();

  await catalog("plan");
  await expect(page.getByRole("button", { name: `${STRINGS.mode}: ${STRINGS.plan}` })).toBeVisible();

  await page.getByRole("button", { name: `${STRINGS.mode}: ${STRINGS.plan}` }).click();
  await page.getByRole("listbox", { name: STRINGS.mode }).getByRole("option", { name: /Build/ }).click();
  expect(await lastPosted(page, "setAgent")).toEqual({ type: "setAgent", agent: "build" });
  await catalog("build");
  await expect(page.getByRole("button", { name: `${STRINGS.mode}: ${STRINGS.build}` })).toBeVisible();

  // Servers without /api/agent have no agent picker, but the built-in mode picker must still work.
  await host(page, {
    type: "catalog",
    models: MODELS as never,
    agents: [] as never,
    skills: [],
    selectedModel: { id: "hy4-flash-free", providerID: "opencode" },
    selectedAgent: "build",
  });
  await expect(page.getByRole("button", { name: `${STRINGS.mode}: ${STRINGS.build}` })).toBeVisible();
  await expect(page.getByRole("button", { name: `${STRINGS.agent}: Build` })).toHaveCount(0);
  await page.getByRole("button", { name: `${STRINGS.mode}: ${STRINGS.build}` }).click();
  await page.getByRole("listbox", { name: STRINGS.mode }).getByRole("option", { name: /Plan/ }).click();
  expect(await lastPosted(page, "setAgent")).toEqual({ type: "setAgent", agent: "plan" });
});

test("custom pickers: agent, variant and searchable model (mouse + keyboard)", async ({ page }) => {
  await boot(page);
  expect(await page.locator("select").count()).toBe(0);

  const agent = page.getByRole("button", { name: `${STRINGS.agent}: Build` });
  await agent.click();
  const agentList = page.getByRole("listbox", { name: STRINGS.agent });
  await expect(agentList).toBeVisible();
  await expect(agentList.getByRole("option", { name: /Build/ })).toHaveAttribute("aria-selected", "true");
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(SHOTS, "09-agent-picker-dark.png") });
  await agentList.getByRole("option", { name: /Plan/ }).click();
  expect(await lastPosted(page, "setAgent")).toEqual({ type: "setAgent", agent: "plan" });
  await expect(agentList).toHaveCount(0);

  // Reasoning effort is a side menu of the model row: ArrowRight opens it, ArrowLeft/Escape leave it.
  expect(await page.getByRole("button", { name: new RegExp(`^${STRINGS.variant}:`) }).count()).toBe(0);
  const modelTrigger = page.getByRole("button", { name: `${STRINGS.model}: Hy4 flash Free` });
  await modelTrigger.focus();
  await page.keyboard.press("ArrowDown");
  const efforts = page.getByRole("listbox", { name: STRINGS.variant });
  await page.keyboard.press("ArrowRight");
  await expect(efforts).toBeVisible();
  await expect(efforts.getByRole("option")).toHaveText([STRINGS.defaultVariant, "none", "high"]);
  await page.keyboard.press("ArrowLeft");
  await expect(efforts).toHaveCount(0);
  await expect(page.getByRole("listbox", { name: STRINGS.model })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  expect(await lastPosted(page, "setModel")).toEqual({
    type: "setModel",
    model: { providerID: "opencode", id: "hy4-flash-free", variant: "high" },
  });
  await expect(page.getByRole("listbox", { name: STRINGS.model })).toHaveCount(0);
  // A model without efforts has no side menu.
  await modelTrigger.click();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  await expect(efforts).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: `${STRINGS.model}: Hy4 flash Free` }).click();
  const models = page.getByRole("listbox", { name: STRINGS.model });
  await expect(models.locator(".picker-group")).toHaveText(["github-copilot", "opencode"]);
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(SHOTS, "10-model-picker-dark.png") });
  await models.getByRole("option", { name: /Claude Sonnet/ }).click();
  expect(await lastPosted(page, "setModel")).toEqual({
    type: "setModel",
    model: { providerID: "github-copilot", id: "claude-sonnet-5.5" },
  });

  // Clicking outside closes.
  await page.getByRole("button", { name: `${STRINGS.agent}: Build` }).click();
  await page.locator(".conversation").click({ position: { x: 20, y: 20 } });
  await expect(page.getByRole("listbox", { name: STRINGS.agent })).toHaveCount(0);
});

test("Ctrl+M opens the model picker and selecting a model focuses the composer", async ({ page }) => {
  await boot(page);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await page.keyboard.press("Control+m");
  const models = page.getByRole("listbox", { name: STRINGS.model });
  await expect(models).toBeVisible();
  await expect(models).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  expect(await lastPosted(page, "setModel")).toEqual({
    type: "setModel",
    model: { providerID: "github-copilot", id: "claude-sonnet-5.5" },
  });
  await expect(models).toHaveCount(0);
  await expect(input).toBeFocused();
});

test("model picker search filters when there are many models", async ({ page }) => {
  await boot(page);
  const many = Array.from({ length: 12 }, (_, i) => ({
    id: `m${i}`,
    modelID: `m${i}`,
    providerID: i % 2 ? "alpha" : "beta",
    name: `Model ${i}`,
    enabled: true,
    variants: [],
  }));
  many.push({ id: "gpt-x", modelID: "gpt-x", providerID: "alpha", name: "GPT X", enabled: true, variants: [] });
  await host(page, {
    type: "catalog",
    models: many as never,
    agents: AGENTS as never,
    skills: [],
    selectedModel: { id: "m0", providerID: "beta" },
    selectedAgent: "build",
  });
  await page.getByRole("button", { name: `${STRINGS.model}: Model 0` }).click();
  const search = page.getByRole("combobox", { name: STRINGS.searchModels });
  await expect(search).toBeFocused();
  await page.keyboard.type("gpt");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  expect(await lastPosted(page, "setModel")).toEqual({ type: "setModel", model: { providerID: "alpha", id: "gpt-x" } });
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.model}:`) }).click();
  await page.keyboard.type("zzz");
  await expect(page.locator(".picker-empty")).toHaveText(STRINGS.noModelsFound);
});

test("Ctrl+G opens the session timeline and jumps to a turn", async ({ page }) => {
  await boot(page);
  const tokens = { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } };
  const assistant = (id: string, created: number): SessionMessage => ({
    id,
    type: "assistant",
    agent: "build",
    model: { id: "m", providerID: "p" },
    time: { created, completed: created + 10 },
    tokens,
    cost: 0.01,
    content: [{ type: "text", text: "ok" }],
  });
  await host(page, {
    type: "session",
    session: {
      id: S1,
      busy: false,
      messages: [
        { id: "u1", type: "user", text: "first question", time: { created: 100 } },
        assistant("a1", 110),
        { id: "i1", type: "idle", outcome: "succeeded", time: { created: 200 } },
        { id: "u2", type: "user", text: "second question", time: { created: 300 } },
        assistant("a2", 310),
      ],
      permissions: [],
      forms: [],
    },
  });
  await page.locator("textarea.input").focus();
  await page.keyboard.press("Control+g");
  const search = page.getByRole("combobox", { name: STRINGS.timelineSearchPlaceholder });
  await expect(search).toBeFocused();
  const options = page.getByRole("option");
  await expect(options).toHaveCount(2);
  await expect(options.first()).toContainText("second question");
  // The panel keeps the same margin from both edges as the others, with the figures under the prompt.
  const popup = (await page.locator(".timeline-picker .picker-popup").boundingBox())!;
  const view = page.viewportSize()!;
  expect(Math.round(view.width - popup.x - popup.width)).toBe(8);
  expect(popup.x).toBeGreaterThanOrEqual(8);
  await expect(options.first().locator(".picker-meta")).toHaveCount(0);
  await options.first().click();
  await expect(page.locator('[data-message-id="u2"].revealed')).toContainText("second question");
  await expect(page.locator("textarea.input")).toBeFocused();
});

test("Cmd+G opens the timeline on macOS", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "init",
    strings: { ...STRINGS },
    platform: "mac",
    folders: [{ uri: "file:///work", name: "work" }],
    activeFolder: "file:///work",
  });
  await page.locator("textarea.input").focus();
  await page.keyboard.press("Meta+g");
  await expect(page.getByRole("combobox", { name: STRINGS.timelineSearchPlaceholder })).toBeFocused();
});

test("Ctrl+G on a session without turns shows an empty timeline", async ({ page }) => {
  await boot(page);
  await page.locator("textarea.input").focus();
  await page.keyboard.press("Control+g");
  await expect(page.locator(".timeline-picker .picker-empty")).toHaveText(STRINGS.timelineEmpty);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox", { name: STRINGS.sessionTimeline })).toHaveCount(0);
});

test("picker popup stays inside a narrow view", async ({ page }) => {
  await page.setViewportSize({ width: 260, height: 600 });
  await boot(page);
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.model}:`) }).click();
  const box = await page.locator(".picker-popup").boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(260);
  // The effort side menu has no room beside the popup here: it opens under the row, inside the view.
  await page.locator(".picker-option.selected").hover();
  const sub = page.getByRole("listbox", { name: STRINGS.variant });
  await expect(sub).toBeVisible();
  const subBox = await sub.boundingBox();
  expect(subBox!.x).toBeGreaterThanOrEqual(0);
  expect(subBox!.x + subBox!.width).toBeLessThanOrEqual(260);
});

test("session list: switch and delete with confirmation", async ({ page }) => {
  await boot(page);
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  const dialog = page.getByRole("dialog", { name: STRINGS.sessions });
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "06-sessions-dark.png") });
  await dialog.getByRole("button", { name: /^Hello world reply/ }).click();
  expect(await lastPosted(page, "selectSession")).toEqual({ type: "selectSession", id: S1 });
  // Picking a chat closes the menu at once and hands the focus to the composer.
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: STRINGS.inputLabel })).toBeFocused();
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  await dialog.getByRole("button", { name: `${STRINGS.deleteSession}: Hello world reply` }).click();
  expect(await lastPosted(page, "deleteSession")).toBeUndefined();
  // The confirmation names the session it is about to remove and defaults focus to Cancel.
  const confirm = dialog.getByRole("group", { name: `${STRINGS.confirmDelete}: Hello world reply` });
  await expect(confirm).toContainText("Hello world reply");
  await expect(dialog.getByRole("button", { name: STRINGS.cancel })).toBeFocused();
  await page.screenshot({ path: join(SHOTS, "15-session-delete-confirm-dark.png") });
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  expect(await lastPosted(page, "deleteSession")).toBeUndefined();
  await dialog.getByRole("button", { name: `${STRINGS.deleteSession}: Hello world reply` }).click();
  await dialog.getByRole("button", { name: STRINGS.deleteSession, exact: true }).click();
  expect(await lastPosted(page, "deleteSession")).toEqual({ type: "deleteSession", id: S1 });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("a selected variant the model does not list still shows in the effort menu", async ({ page }) => {
  await boot(page);
  const trigger = page.locator(".picker.model .picker-trigger");
  const details = trigger.locator(".picker-model-details");
  // Closed, the picker shows the context window and the effort after the name.
  await expect(details).toHaveText(`1M · ${STRINGS.defaultVariant}`);
  await expect(trigger).toHaveAccessibleName(
    `${STRINGS.model}: Hy4 flash Free, 1M context window, ${STRINGS.variant} ${STRINGS.defaultVariant}`,
  );
  const catalog = (variant: string) =>
    host(page, {
      type: "catalog",
      models: MODELS as never,
      agents: AGENTS as never,
      skills: [],
      selectedModel: { id: "hy4-flash-free", providerID: "opencode", variant },
      selectedAgent: "build",
    });
  // A session started elsewhere can carry a variant the model list does not have: never hidden.
  await catalog("max");
  await expect(details).toHaveText("1M · max");
  await expect(trigger).toHaveAccessibleName(`${STRINGS.model}: Hy4 flash Free, 1M context window, ${STRINGS.variant} max`);
  // OpenCode names the model's default effort "default": that is the Default entry, not a second one.
  await catalog("default");
  await expect(details).toHaveText(`1M · ${STRINGS.defaultVariant}`);
  await trigger.click();
  await page.keyboard.press("ArrowRight");
  const efforts = page.getByRole("listbox", { name: STRINGS.variant }).getByRole("option");
  await expect(efforts).toHaveCount(3);
  await expect(efforts.first()).toHaveAttribute("aria-selected", "true");
  // Under the efforts: what the model accepts (unknown kinds as reported).
  const info = page.locator(".picker-sub-info > div");
  await expect(info).toHaveText([`${STRINGS.modelInputText}, ${STRINGS.modelInputImage}, hologram, ${STRINGS.modelTools}`]);
  await expect(page.getByRole("listbox", { name: STRINGS.variant })).toHaveAccessibleDescription(
    `${STRINGS.modelInputText}, ${STRINGS.modelInputImage}, hologram, ${STRINGS.modelTools}`,
  );
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await catalog("max");
  await trigger.click();
  // Hovering a model opens its efforts; clicking the model itself keeps whatever it uses.
  await page.locator(".picker-option.selected").hover();
  await expect(efforts).toHaveCount(4);
  await page.getByRole("listbox", { name: STRINGS.variant }).getByRole("option", { name: STRINGS.defaultVariant }).click();
  expect(await lastPosted(page, "setModel")).toEqual({ type: "setModel", model: { providerID: "opencode", id: "hy4-flash-free" } });

  // Moving to a model without efforts closes the side menu; picking it uses its default.
  await trigger.click();
  await page.locator(".picker-option.selected").hover();
  await expect(efforts).toHaveCount(4);
  const sonnet = page.getByRole("listbox", { name: STRINGS.model }).getByRole("option", { name: /Claude Sonnet/ });
  // In a sidebar-wide view the menu sits over the right part of nearby rows: their names stay reachable.
  await sonnet.locator(".picker-label").hover();
  await expect(efforts).toHaveCount(0);
  await sonnet.click();
  await host(page, {
    type: "catalog",
    models: MODELS as never,
    agents: AGENTS as never,
    skills: [],
    selectedModel: { id: "claude-sonnet-5.5", providerID: "github-copilot" },
    selectedAgent: "build",
  });
  await expect(details).toHaveText("200K");
  expect(await lastPosted(page, "setModel")).toEqual({
    type: "setModel",
    model: { providerID: "github-copilot", id: "claude-sonnet-5.5" },
  });
});

test("session list: archive a session, browse the archive and restore it", async ({ page }) => {
  await boot(page);
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  const dialog = page.getByRole("dialog", { name: STRINGS.sessions });
  await dialog.getByRole("button", { name: `${STRINGS.archiveSession}: Hello world reply` }).click();
  expect(await lastPosted(page, "archiveSession")).toEqual({ type: "archiveSession", id: S1, archived: true });

  await dialog.getByRole("button", { name: STRINGS.showArchivedSessions }).click();
  expect(await lastPosted(page, "listArchivedSessions")).toEqual({ type: "listArchivedSessions" });
  await expect(dialog.locator(".empty")).toHaveText(STRINGS.toolsLoading);
  await host(page, { type: "archivedSessions", items: [] });
  await expect(dialog.locator(".empty")).toHaveText(STRINGS.noArchivedSessions);
  await host(page, { type: "archivedSessions", items: [{ id: S2, title: "Old chat", updated: Date.now() - 86_400_000 }] });
  await expect(dialog.getByRole("button", { name: /^Old chat/ })).toBeVisible();
  // Archive rows have no rename action and no paging.
  await expect(dialog.getByRole("button", { name: `${STRINGS.renameSession}: Old chat` })).toHaveCount(0);
  await page.screenshot({ path: join(SHOTS, "session-archive-dark.png") });

  await dialog.getByRole("button", { name: `${STRINGS.restoreSession}: Old chat` }).click();
  expect(await lastPosted(page, "archiveSession")).toEqual({ type: "archiveSession", id: S2, archived: false });
  await expect(dialog.getByRole("button", { name: /^Old chat/ })).toHaveCount(0);

  await dialog.getByRole("button", { name: STRINGS.archivedSessions }).click();
  await expect(dialog.getByRole("button", { name: /^Hello world reply/ })).toBeVisible();
});

test("session list: Ctrl+L opens it, arrows walk the rows and Enter focuses the composer", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "sessions",
    items: [
      { id: S1, title: "Hello world reply", updated: Date.now(), busy: false, needsInput: false },
      { id: S2, title: "Second chat", updated: Date.now() - 1000, busy: false, needsInput: false },
      { id: S3, title: "Third chat", updated: Date.now() - 2000, busy: false, needsInput: false },
    ],
  });
  await page.keyboard.press("Control+l");
  const dialog = page.getByRole("dialog", { name: STRINGS.sessions });
  await expect(dialog).toBeVisible();
  expect(await lastPosted(page, "refreshSessions")).toEqual({ type: "refreshSessions" });
  await expect(dialog.locator(".session-filter")).toBeFocused();
  // The first Down from the filter highlights the first row; the next ones walk the list.
  await page.keyboard.press("ArrowDown");
  await expect(dialog.locator(".session-item").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(dialog.locator(".session-item").nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(dialog.locator(".session-item").first()).toBeFocused();
  await page.keyboard.press("Enter");
  expect(await lastPosted(page, "selectSession")).toEqual({ type: "selectSession", id: S1 });
  await expect(page.getByRole("textbox", { name: STRINGS.inputLabel })).toBeFocused();
  // The host closes the list by replacing the conversation, as it does for a real selection.
  await host(page, { type: "session", session: { id: S1, busy: false, messages: [], permissions: [], forms: [] } });
  await expect(dialog).toHaveCount(0);
});

test("session list: Ctrl+L toggles it closed and Escape returns focus to the composer", async ({ page }) => {
  await boot(page);
  const dialog = page.getByRole("dialog", { name: STRINGS.sessions });
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await page.keyboard.press("Control+l");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".session-filter")).toBeFocused();
  await page.keyboard.press("Control+l");
  await expect(dialog).toHaveCount(0);
  await expect(input).toBeFocused();
  await page.keyboard.press("Control+l");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(input).toBeFocused();
});

test("session list: delete-all is a quiet icon that posts the host message", async ({ page }) => {
  await boot(page);
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  const dialog = page.getByRole("dialog", { name: STRINGS.sessions });
  // Out of the way at the bottom, far from the filter and the rows.
  const deleteAll = dialog.locator(".session-footer button.session-delete-all");
  await expect(deleteAll).toBeVisible();
  // Icon only: the label lives in the tooltip/aria-label, not in a wide destructive button,
  // and there is no in-webview confirmation card (VS Code shows the native dialog instead).
  await expect(deleteAll).toHaveText("");
  await expect(deleteAll.locator("svg")).toHaveCount(1);
  await expect(deleteAll).toHaveAttribute("data-tooltip", STRINGS.deleteAllSessions);
  expect(await lastPosted(page, "deleteAllSessions")).toBeUndefined();
  await deleteAll.click();
  expect(await lastPosted(page, "deleteAllSessions")).toEqual({ type: "deleteAllSessions" });
});

test("the header menu posts a manual sync and shows it running until completion", async ({ page }) => {
  await boot(page);
  const more = page.getByRole("button", { name: STRINGS.moreActions });
  const sync = page.getByRole("menuitem", { name: STRINGS.syncConversation });
  await more.click();
  expect(await lastPosted(page, "sync")).toBeUndefined();
  await sync.click();
  expect(await lastPosted(page, "sync")).toEqual({ type: "sync" });
  await expect(sync).toHaveCount(0);
  await expect(more).toHaveAttribute("aria-busy", "true");
  await more.click();
  await expect(sync).toBeDisabled();
  // The host always answers with `synced`, even when there is no session to reload.
  await host(page, { type: "synced" });
  await expect(sync).toBeEnabled();
});

test("the header holds session actions only, with new session set apart at the end", async ({ page }) => {
  await boot(page);
  const labels = await page
    .locator(".header button.icon-button")
    .evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label")));
  expect(labels).toEqual([STRINGS.searchMessages, STRINGS.moreActions, STRINGS.newSession]);
  // Extension-wide actions live in the view's title bar, not in the chat.
  await expect(page.locator(".header").getByRole("button", { name: STRINGS.toolsPanel })).toHaveCount(0);
  const newSession = page.locator(".header .new-session");
  expect(await newSession.evaluate((el) => el.previousElementSibling?.classList.contains("header-actions"))).toBe(true);
  await newSession.click();
  expect(await lastPosted(page, "newSession")).toEqual({ type: "newSession" });
  await page.locator(".header").screenshot({ path: join(SHOTS, "header-dark.png") });
});

test("the header menu works from the keyboard and Escape closes it without stopping the reply", async ({ page }) => {
  await boot(page);
  const messages: SessionMessage[] = [{ id: "u1", type: "user", text: "hello", time: { created: 1000 } }];
  await host(page, { type: "session", session: { id: S1, busy: true, messages, permissions: [], forms: [] } });
  const more = page.getByRole("button", { name: STRINGS.moreActions });
  const menu = page.getByRole("menu", { name: STRINGS.moreActions });
  const item = (name: string) => menu.getByRole("menuitem", { name });
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(item(STRINGS.sessionTimeline)).toBeFocused();
  await expect(item(STRINGS.sessionTimeline)).toContainText("Ctrl+G");
  await page.keyboard.press("ArrowDown");
  await expect(item(STRINGS.syncConversation)).toBeFocused();
  // Compacting waits for the reply: the entry says so and the arrows skip it.
  await expect(item(STRINGS.compactConversation)).toBeDisabled();
  await expect(item(STRINGS.compactConversation)).toContainText(STRINGS.compactBusy);
  await page.keyboard.press("ArrowDown");
  await expect(item(STRINGS.exportConversation)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item(STRINGS.sessionTimeline)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(item(STRINGS.exportConversation)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  expect(await lastPosted(page, "abort")).toBeUndefined();

  // A click elsewhere closes it too, and it never leaves a narrow view.
  await page.setViewportSize({ width: 220, height: 600 });
  await more.click();
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(220);
  await page.locator(".conversation").click({ position: { x: 20, y: 300 } });
  await expect(menu).toHaveCount(0);
});

test("session list: delete all follows the list being empty or not", async ({ page }) => {
  await boot(page);
  await host(page, { type: "sessions", items: [] });
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  const dialog = page.getByRole("dialog", { name: STRINGS.sessions });
  await expect(dialog.getByText(STRINGS.noSessions)).toBeVisible();
  await expect(dialog.getByRole("button", { name: STRINGS.deleteAllSessions })).toHaveCount(0);
  await host(page, {
    type: "sessions",
    items: [{ id: S1, title: "Hello world reply", updated: Date.now(), busy: false, needsInput: false }],
  });
  await expect(dialog.getByRole("button", { name: STRINGS.deleteAllSessions })).toBeVisible();
});

test("session rows show their workspace folder in multi-root workspaces", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "sessions",
    items: [
      { id: "s1", title: "Frontend work", updated: Date.now(), busy: false, needsInput: false, folder: "web" },
      { id: "s2", title: "API work", updated: Date.now() - 1000, busy: false, needsInput: false, folder: "api" },
    ],
  });
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  const dialog = page.getByRole("dialog", { name: STRINGS.sessions });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".session-folder")).toHaveCount(2);
  await expect(dialog.locator(".session-folder").first()).toHaveText("web");
  await dialog.locator(".session-filter").fill("api");
  await expect(dialog.locator(".session-item")).toHaveCount(1);
});

test("session list: busy and waiting-for-input sessions show distinct indicators", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "sessions",
    items: [
      { id: S1, title: "Hello world reply", updated: Date.now() - 120_000, busy: true, needsInput: false },
      { id: S2, title: "Idle chat", updated: Date.now() - 120_000, busy: false, needsInput: false },
    ],
  });
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  const dialog = page.getByRole("dialog", { name: STRINGS.sessions });
  const busyItem = dialog.locator("li").filter({ hasText: "Hello world reply" });
  const idleItem = dialog.locator("li").filter({ hasText: "Idle chat" });
  await expect(busyItem.locator(".status-dot.session-busy.running")).toHaveCount(1);
  await expect(busyItem).toContainText(STRINGS.running);
  await expect(idleItem.locator(".status-dot.session-busy")).toHaveCount(0);

  await host(page, {
    type: "sessions",
    items: [
      { id: S1, title: "Hello world reply", updated: Date.now(), busy: true, needsInput: true },
      { id: S2, title: "Idle chat", updated: Date.now(), busy: false, needsInput: false },
    ],
  });
  await expect(busyItem.locator(".status-dot.session-busy.waiting")).toHaveCount(1);
  await expect(busyItem).toContainText(STRINGS.needsInput);
  await expect(idleItem.locator(".status-dot.session-busy")).toHaveCount(0);

  await host(page, {
    type: "sessions",
    items: [{ id: S1, title: "Hello world reply", updated: Date.now(), busy: false, needsInput: false }],
  });
  await expect(dialog.locator(".status-dot.session-busy")).toHaveCount(0);
});

test("session list: a background subagent says what the session is waiting for", async ({ page }) => {
  await boot(page);
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  const dialog = page.getByRole("dialog", { name: STRINGS.sessions });
  const session = dialog.locator("li").filter({ hasText: "Hello world reply" });
  await host(page, {
    type: "sessions",
    items: [
      { id: S1, title: "Hello world reply", updated: Date.now(), busy: false, waiting: true, waitingJob: "subagent", needsInput: false },
    ],
  });
  await expect(session.locator(".status-dot.session-busy.waiting")).toHaveCount(1);
  await expect(session).toContainText(STRINGS.jobSubagent);
  await host(page, {
    type: "sessions",
    items: [{ id: S1, title: "Hello world reply", updated: Date.now(), busy: false, waiting: true, needsInput: false }],
  });
  await expect(session).toContainText(STRINGS.waitingForShell);
});

test("session list: failed and interrupted sessions show a red indicator", async ({ page }) => {
  await boot(page);
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  const dialog = page.getByRole("dialog", { name: STRINGS.sessions });
  const session = dialog.locator("li").filter({ hasText: "Hello world reply" });

  await host(page, {
    type: "sessions",
    items: [{ id: S1, title: "Hello world reply", updated: Date.now(), busy: false, needsInput: false, error: "failed" }],
  });
  await expect(session.locator(".status-dot.session-busy.error")).toHaveCount(1);
  await expect(session).toContainText(STRINGS.failed);

  await host(page, {
    type: "sessions",
    items: [{ id: S1, title: "Hello world reply", updated: Date.now(), busy: false, needsInput: false, error: "interrupted" }],
  });
  await expect(session.locator(".status-dot.session-busy.error")).toHaveCount(1);
  await expect(session).toContainText(STRINGS.interrupted);

  // A pending request still takes precedence over a stale error.
  await host(page, {
    type: "sessions",
    items: [{ id: S1, title: "Hello world reply", updated: Date.now(), busy: false, needsInput: true, error: "failed" }],
  });
  await expect(session.locator(".status-dot.session-busy.waiting")).toHaveCount(1);
  await expect(session.locator(".status-dot.session-busy.error")).toHaveCount(0);
});

test("session list: rename posts the new title", async ({ page }) => {
  await boot(page);
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  const dialog = page.getByRole("dialog", { name: STRINGS.sessions });
  await dialog.getByRole("button", { name: `${STRINGS.renameSession}: Hello world reply` }).click();
  const card = dialog.getByRole("group", { name: STRINGS.renameSession });
  await expect(card.locator(".inline-question")).toHaveText(STRINGS.renameSession);
  const input = dialog.getByRole("textbox", { name: STRINGS.sessionTitle });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Hello world reply");
  await input.fill("Renamed chat");
  await input.press("Enter");
  expect(await lastPosted(page, "renameSession")).toEqual({ type: "renameSession", id: S1, title: "Renamed chat" });
  await expect(dialog.getByRole("textbox", { name: STRINGS.sessionTitle })).toHaveCount(0);
});

test("session list: outside clicks close it, inside clicks and the trigger do not", async ({ page }) => {
  await boot(page);
  const trigger = page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: STRINGS.sessions });
  await expect(dialog).toBeVisible();
  await dialog.click({ position: { x: 4, y: 2 } });
  await expect(dialog).toBeVisible();
  await page.mouse.click(190, 400);
  await expect(dialog).toHaveCount(0);
  await trigger.click();
  await expect(dialog).toBeVisible();
  await trigger.click();
  await expect(dialog).toHaveCount(0);
});

test("the header trigger names the current chat", async ({ page }) => {
  await boot(page);
  const trigger = page.getByRole("button", { name: `${STRINGS.sessions}: ${STRINGS.untitled}` });
  await expect(trigger.locator(".session-title")).toHaveText(STRINGS.untitled);
  // The dot says a reply is running; an idle chat shows its title only.
  await expect(trigger.locator(".session-current-dot")).toHaveCount(0);
});

test("session list: load-more button follows the host's hasMore flag", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "sessions",
    items: [{ id: S1, title: "Hello world reply", updated: Date.now(), busy: false, needsInput: false }],
    hasMore: true,
  });
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  const dialog = page.getByRole("dialog", { name: STRINGS.sessions });
  const more = dialog.getByRole("button", { name: STRINGS.loadMoreSessions });
  await expect(more).toBeVisible();
  await more.click();
  expect(await lastPosted(page, "loadMoreSessions")).toEqual({ type: "loadMoreSessions" });
  await host(page, { type: "sessions", items: [], hasMore: false });
  await expect(dialog.getByRole("button", { name: STRINGS.loadMoreSessions })).toHaveCount(0);
});

test("the composer keeps a separate draft for each session", async ({ page }) => {
  await boot(page);
  await openSession(page, S1, []);
  // `host()` only posts the message; wait until the app has actually applied the session before typing.
  await expect(page.locator(".session-title")).toHaveText("Hello world reply");
  await page.waitForTimeout(100); // let the session-switch effect run before typing
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("draft for the first session");
  await expect(input).toHaveValue("draft for the first session");
  // Let the effect that feeds the debounce (and the 300ms debounce itself) settle before switching.
  await page.waitForTimeout(350);

  // Switching sessions stashes the first draft and shows the new session's empty draft.
  await openSession(page, S2, []);
  await expect(page.locator(".session-title")).toHaveText(STRINGS.untitled);
  await expect(input).toHaveValue("");

  // Coming back restores the first session's draft.
  await openSession(page, S1, []);
  await expect(page.locator(".session-title")).toHaveText("Hello world reply");
  await expect(input).toHaveValue("draft for the first session");
});

test("loading another session clears staged attachments and changes, a resync does not", async ({ page }) => {
  await bootWithOwnedChanges(page, ["src/a.txt"]);
  const attachment = { uri: "file:///work/a.ts", name: "a.ts", kind: "file" as const };
  const session = (id: string) => ({ type: "session" as const, session: { id, busy: false, messages: [], permissions: [], forms: [] } });
  await host(page, { type: "addAttachment", item: attachment });
  await host(page, { type: "changedFiles", files: [{ file: "src/a.txt", patch: "@@", additions: 1, deletions: 1, status: "modified" }] });
  await expect(page.locator(".chips li")).toHaveCount(3);
  await expect(page.locator(".panel.changes")).toBeVisible();

  await host(page, session(S2));
  await expect(page.locator(".chips li")).toHaveCount(2);
  await expect(page.locator(".panel.changes")).toHaveCount(0);

  await host(page, { type: "addAttachment", item: attachment });
  await host(page, session(S2)); // same-session resync
  await expect(page.locator(".chips li")).toHaveCount(3);
});

test("while busy, Enter queues and Ctrl+Enter steers", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse1.jsonl");
  const firstDelta = events.findIndex((e) => e.type === "session.text.delta") + 1;
  await openSession(page, S1, events.slice(0, firstDelta));
  await expect(page.getByRole("button", { name: STRINGS.stop })).toBeVisible();

  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("queued while busy");
  // The hint names the keys of this keyboard, not "Ctrl/Cmd".
  await expect(page.locator(".drop-hint")).toContainText(/(⌘|Ctrl\+)Enter sends now/);
  await input.press("Enter");
  expect(await lastPosted(page, "send")).toMatchObject({ text: "queued while busy", delivery: "queue" });

  // The send button does what Enter does: it never interrupts the reply.
  await input.fill("clicked while busy");
  await page.getByRole("button", { name: STRINGS.queueSend }).click();
  expect(await lastPosted(page, "send")).toMatchObject({ text: "clicked while busy", delivery: "queue" });

  // A `!command` does not wait for the turn, so the button does not say it queues.
  await input.fill("!ls");
  await expect(page.getByRole("button", { name: STRINGS.send, exact: true })).toBeVisible();

  await input.fill("send now");
  await input.press("Control+Enter");
  expect(await lastPosted(page, "send")).toMatchObject({ text: "send now", delivery: "steer" });
});

test("drafts restored by the host hydrate the composer", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: S1, busy: false, messages: [], permissions: [], forms: [] } });
  await expect(page.locator(".session-title")).toHaveText("Hello world reply");

  await host(page, { type: "drafts", drafts: { [S1]: "restored after reload" } });
  await expect(page.getByRole("textbox", { name: STRINGS.inputLabel })).toHaveValue("restored after reload");
});

test("a sessionDelta appends the tail without clearing the conversation's UI state", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: S1, busy: false, messages: [], permissions: [], forms: [] } });
  await expect(page.locator(".conversation")).toBeVisible();
  await host(page, { type: "addAttachment", item: { uri: "file:///work/a.ts", name: "a.ts", kind: "file" } });
  const chips = await page.locator(".chips li").count();

  await host(page, {
    type: "sessionDelta",
    delta: {
      sessionId: S1,
      messages: [{ id: "msg_tail", type: "user", text: "message from the resync tail", time: { created: 100 } }],
    },
  });
  await expect(page.locator(".conversation .msg.user .user-text")).toHaveText("message from the resync tail");
  await expect(page.locator(".chips li")).toHaveCount(chips);
});

test("the changed-files panel falls back to patches from tool metadata", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "session",
    session: {
      id: S1,
      busy: false,
      permissions: [],
      forms: [],
      messages: [
        {
          id: "msg_1",
          type: "assistant",
          agent: "build",
          model: { id: "hy4-flash-free", providerID: "opencode" },
          time: { created: 1, completed: 2 },
          content: [
            {
              type: "tool",
              id: "t1",
              name: "edit",
              state: {
                status: "completed",
                input: {},
                content: [],
                metadata: { files: [{ file: "src/tool.txt", patch: "@@ -1 +1 @@", additions: 2, deletions: 0, status: "modified" }] },
              },
            },
          ],
        },
      ],
    },
  });
  const panel = page.locator(".panel.changes");
  await expect(panel).toBeVisible();
  await expect(panel.locator(".file-base")).toHaveText("tool.txt");
  await expect(panel.locator(".file-path")).toHaveText("src/");
});

test("the changed-files panel ignores diffs for files another session edited", async ({ page }) => {
  await bootWithOwnedChanges(page, ["mine.ts"]);
  // OpenCode's /diff reaches HEAD, so it can carry another chat's commits: the webview must drop them.
  await host(page, {
    type: "changedFiles",
    files: [
      { file: "mine.ts", patch: "@@", additions: 1, deletions: 0, status: "modified" },
      { file: "other-session.ts", patch: "@@", additions: 9, deletions: 2, status: "modified" },
    ],
  });
  await expect(page.locator(".panel.changes")).toBeVisible();
  await expect(page.locator(".panel.changes .file-base")).toHaveText("mine.ts");
});

test("the changed-files refresh button has an instant tooltip and still refreshes", async ({ page }) => {
  await bootWithOwnedChanges(page, ["src/a.txt"]);
  await host(page, { type: "changedFiles", files: [{ file: "src/a.txt", patch: "@@", additions: 1, deletions: 1, status: "modified" }] });
  const button = page.locator(".changes-actions .refresh-changes");
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("aria-label", STRINGS.refresh);

  const tip = () =>
    button.evaluate((el) => {
      const s = getComputedStyle(el, "::after");
      return { content: s.content, visibility: s.visibility };
    });
  expect(await tip()).toMatchObject({ visibility: "hidden", content: `"${STRINGS.refresh}"` });
  await button.hover();
  expect(await tip()).toMatchObject({ visibility: "visible", content: `"${STRINGS.refresh}"` });

  await button.click();
  expect(await lastPosted(page, "refreshChanges")).toEqual({ type: "refreshChanges" });
});

test("the changed-files header shows the count first with only the chevron icon", async ({ page }) => {
  await bootWithOwnedChanges(page, ["src/a.txt"]);
  const file = (name: string) => ({ file: name, patch: "@@", additions: 1, deletions: 1, status: "modified" as const });
  await host(page, { type: "changedFiles", files: [file("src/a.txt")] });
  const summary = page.locator(".panel.changes > summary");
  await expect(summary).toContainText("1 Changed file");
  // Only the disclosure chevron remains as a direct-child icon.
  expect(await summary.locator(":scope > svg").count()).toBe(1);

  await ownFiles(page, ["src/b.txt"], 2);
  await host(page, { type: "changedFiles", files: [file("src/a.txt"), file("src/b.txt")] });
  await expect(summary).toContainText("2 Changed files");
});

test("the changed-files view-all button opens one diff with every session file", async ({ page }) => {
  await bootWithOwnedChanges(page, ["src/a.txt", "src/b.txt"]);
  const files = [
    { file: "src/a.txt", patch: "@@ -1 +1 @@\n-a\n+b\n", additions: 1, deletions: 1, status: "modified" as const },
    { file: "src/b.txt", patch: "@@ -1 +1 @@\n-c\n+d\n", additions: 1, deletions: 1, status: "modified" as const },
  ];
  await host(page, { type: "changedFiles", files });
  const button = page.locator(".changes-actions .view-all-changes");
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("aria-label", STRINGS.viewAllChanges);
  await expect(button.locator(".adds")).toHaveText("+2");
  await expect(button.locator(".dels")).toHaveText("-2");
  expect(await button.evaluate((el) => getComputedStyle(el).gap)).toBe("4px");
  await button.click();
  expect(await lastPosted(page, "openDiffs")).toEqual({
    type: "openDiffs",
    files: files.map((f) => ({ file: f.file, patch: f.patch })),
  });
});

test("a changed file can be undone alone, and leaves the panel until it changes again", async ({ page }) => {
  await bootWithOwnedChanges(page, ["src/a.txt", "src/b.txt"]);
  const file = (name: string, to: string) => ({
    file: name,
    patch: `@@ -1 +1 @@\n-a\n+${to}\n`,
    additions: 1,
    deletions: 1,
    status: "modified" as const,
  });
  await host(page, { type: "changedFiles", files: [file("src/a.txt", "b")] });
  await page.locator(".panel.changes > summary").click();
  // b.txt was touched but the server gives no patch for it: there is nothing to go back to.
  await expect(page.locator(".panel.changes .file-item")).toHaveCount(2);
  const undo = page.getByRole("button", { name: `${STRINGS.undoFileChanges}: src/a.txt` });
  await expect(page.locator(".undo-file")).toHaveCount(1);
  await undo.click();
  expect(await lastPosted(page, "undoFile")).toEqual({
    type: "undoFile",
    sessionId: S1,
    file: "src/a.txt",
    patch: file("", "b").patch,
    status: "modified",
  });
  await expect(undo).toBeVisible();
  await host(page, { type: "fileUndone", sessionId: S1, file: "src/a.txt", patch: file("", "b").patch });
  await expect(undo).toHaveCount(0);
  // The server keeps reporting the old change until the next turn.
  await host(page, { type: "changedFiles", files: [file("src/a.txt", "b")] });
  await expect(undo).toHaveCount(0);
  await host(page, { type: "changedFiles", files: [file("src/a.txt", "c")] });
  await expect(undo).toBeVisible();
  // Not while the agent works: it may be writing the same file.
  await host(page, {
    type: "event",
    event: { type: "session.execution.started", id: "evt_busy", created: Date.now(), data: { sessionID: S1 } },
  });
  await expect(undo).toHaveCount(0);
});

test("the changed-files check button hides the panel until the changes change", async ({ page }) => {
  await bootWithOwnedChanges(page, ["src/a.txt"]);
  const file = (name: string) => ({ file: name, patch: "@@", additions: 1, deletions: 1, status: "modified" as const });
  await host(page, { type: "changedFiles", files: [file("src/a.txt")] });
  const panel = page.locator(".panel.changes");
  await expect(panel).toBeVisible();

  const check = page.locator(".changes-actions .dismiss-changes");
  await expect(check).toHaveAttribute("aria-label", STRINGS.dismissChanges);
  await check.click();
  await expect(panel).toHaveCount(0);

  // A resync with the same files keeps it hidden.
  await host(page, { type: "changedFiles", files: [file("src/a.txt")] });
  await expect(panel).toHaveCount(0);

  // New changes bring it back.
  await ownFiles(page, ["src/b.txt"], 2);
  await host(page, { type: "changedFiles", files: [file("src/b.txt")] });
  await expect(panel).toBeVisible();
  await expect(panel.locator(".file-base").last()).toHaveText("b.txt");
  await expect(panel.locator(".file-path").last()).toHaveText("src/");
});

test("the changed-files refresh and check buttons sit together on the right", async ({ page }) => {
  await bootWithOwnedChanges(page, ["src/a.txt"]);
  await host(page, { type: "changedFiles", files: [{ file: "src/a.txt", patch: "@@", additions: 1, deletions: 1, status: "modified" }] });
  const summary = page.locator(".panel.changes > summary");
  const actions = page.locator(".changes-actions");
  const refresh = actions.locator(".refresh-changes");
  const check = actions.locator(".dismiss-changes");
  await expect(refresh).toBeVisible();
  await expect(check).toBeVisible();

  const s = (await summary.boundingBox())!;
  const r = (await refresh.boundingBox())!;
  const c = (await check.boundingBox())!;
  // The two buttons are adjacent, and the group is flush with the summary's right edge.
  expect(c.x - (r.x + r.width)).toBeLessThan(8);
  expect(s.x + s.width - (c.x + c.width)).toBeLessThan(8);
});

test("session cost from usage updates appears in the context meter tooltip", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: S1, busy: false, messages: [], permissions: [], forms: [] } });
  const meter = page.locator(".context-meter");
  await expect(meter).toBeVisible();
  await expect.poll(async () => meter.getAttribute("data-tooltip")).not.toContain("$");
  await host(page, {
    type: "event",
    event: {
      type: "session.usage.updated",
      data: { sessionID: S1, cost: 0.1234, tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } } },
    },
  });
  await expect.poll(async () => meter.getAttribute("data-tooltip")).toContain("$0.12");

  // A same-session reload (e.g. the post-turn resync) must not erase it.
  await host(page, {
    type: "session",
    session: {
      id: S1,
      busy: false,
      messages: [],
      permissions: [],
      forms: [],
      usage: { cost: 0.4321, tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } } },
    },
  });
  await expect.poll(async () => meter.getAttribute("data-tooltip")).toContain("$0.43");
});

test("errors show actionable banners (startup failure, provider, interrupted stream)", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "connection",
    status: "error",
    error: {
      kind: "startFailed",
      message: STRINGS["error.startFailed"],
      detail: "The embedded host failed to start.",
      actions: ["install", "openSettings", "showLogs"],
    },
  });
  const alert = page.getByRole("alert");
  await expect(alert).toContainText(STRINGS["error.startFailed"]);
  await expect(page.getByRole("textbox", { name: STRINGS.inputLabel })).toBeDisabled();
  await page.screenshot({ path: join(SHOTS, "07-error-start-failed-dark.png") });
  await alert.getByRole("button", { name: STRINGS["action.install"] }).click();
  expect(await lastPosted(page, "action")).toEqual({ type: "action", id: "install" });

  await host(page, { type: "connection", status: "reconnecting" });
  await expect(page.getByRole("status").filter({ hasText: STRINGS.reconnecting })).toBeVisible();

  await host(page, { type: "connection", status: "connected" });
  await openSession(page, "ses_err", [
    { type: "session.execution.started", data: { sessionID: "ses_err" } },
    {
      id: "e1",
      type: "session.execution.failed",
      data: { sessionID: "ses_err", error: { type: "provider_auth", message: "Missing API key for provider" } },
    },
  ]);
  const failure = page.locator(".notice.error");
  await expect(failure).toContainText("Missing API key for provider");
  await failure.getByRole("button", { name: STRINGS["action.login"] }).click();
  expect(await lastPosted(page, "action")).toEqual({ type: "action", id: "login" });

  await openSession(page, S2, fixture("real-sse5.jsonl"));
  await expect(page.locator(".notice.warning").last()).toContainText(STRINGS.interrupted);
});

test("light theme rendering", async ({ page }) => {
  await boot(page, "light");
  const events = fixture("real-sse3.jsonl");
  const asked = events.findIndex((e) => e.type === "permission.asked");
  await openSession(page, S2, events.slice(0, asked + 1));
  await expect(page.locator(".attention-overlay")).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "08-permission-light.png"), fullPage: true });
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe("rgb(248, 248, 248)");
});

test("localized strings from the host are used", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "init",
    strings: { ...STRINGS, send: "Invia", inputLabel: "Messaggio per OpenCode" },
    platform: "mac",
    folders: [],
    activeFolder: undefined,
  });
  await expect(page.getByRole("button", { name: "Invia" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Messaggio per OpenCode" })).toBeVisible();
});

test("untested OpenCode version shows a dismissible warning", async ({ page }) => {
  await boot(page);
  await expect(page.locator(".banner.warning")).toHaveCount(0);

  await host(page, { type: "connection", status: "connected", version: "2.9.0", compatibility: "untested" });
  const banner = page.locator(".banner.warning");
  await expect(banner).toContainText("2.9.0");
  await expect(banner).toContainText("2.6.7");

  await banner.getByRole("button", { name: STRINGS.dismiss }).click();
  await expect(page.locator(".banner.warning")).toHaveCount(0);
  expect(await lastPosted(page, "dismissCompatibility")).toEqual({ type: "dismissCompatibility", version: "2.9.0" });
  // Dismissal sticks for this version, but a new one warns again.
  await host(page, { type: "connection", status: "connected", version: "2.9.0", compatibility: "untested" });
  await expect(page.locator(".banner.warning")).toHaveCount(0);
  await host(page, { type: "connection", status: "connected", version: "2.10.0", compatibility: "untested" });
  await expect(page.locator(".banner.warning")).toContainText("2.10.0");
  // After a reload the host reports the stored dismissal for that version.
  await host(page, { type: "connection", status: "connected", version: "2.10.0", compatibility: "untested", compatibilityDismissed: true });
  await expect(page.locator(".banner.warning")).toHaveCount(0);
});

test("the usage panel compacts the open session from its context section, only while idle", async ({ page }) => {
  await boot(page);
  await openSession(page, "ses_usage", [
    {
      type: "session.step.ended",
      data: {
        sessionID: "ses_usage",
        assistantMessageID: "m1",
        finish: "stop",
        tokens: { input: 12000, output: 3400, reasoning: 0, cache: { read: 0, write: 0 } },
      },
    },
    {
      type: "session.usage.updated",
      data: {
        sessionID: "ses_usage",
        cost: 0.42,
        tokens: { input: 12000, output: 3400, reasoning: 0, cache: { read: 0, write: 0 } },
      },
    },
  ]);
  const meter = page.getByRole("button", { name: new RegExp(`${STRINGS.showUsage}$`) });
  await meter.click();
  const panel = page.getByRole("dialog", { name: STRINGS.usageTitle });
  const compact = panel.getByRole("button", { name: STRINGS.usageCompact });
  await expect(compact).toBeEnabled();
  await expect(compact).toHaveAttribute("data-tooltip", STRINGS.compactTooltip);
  await compact.click();
  expect(await lastPosted(page, "compact")).toEqual({ type: "compact" });
  await expect(panel).toBeHidden();

  await host(page, {
    type: "event",
    event: { type: "session.status", created: 3000, data: { sessionID: "ses_usage", status: { type: "busy" } } },
  });
  await meter.click();
  await expect(compact).toBeDisabled();
  await expect(compact).toHaveAttribute("data-tooltip", STRINGS.compactBusy);
});

test("the usage panel does not offer to compact a session before its first reply", async ({ page }) => {
  await boot(page);
  await openSession(page, "ses_usage_empty", []);
  await page.getByRole("button", { name: new RegExp(`${STRINGS.showUsage}$`) }).click();
  const panel = page.getByRole("dialog", { name: STRINGS.usageTitle });
  await expect(panel).toContainText(STRINGS.usageContextUnknown);
  await expect(panel.getByRole("button", { name: STRINGS.usageCompact })).toBeDisabled();
});

test("unsupported OpenCode version shows an error banner with a report link", async ({ page }) => {
  await boot(page);
  await host(page, { type: "connection", status: "connected", version: "3.0.0", compatibility: "unsupported" });
  const banner = page.getByRole("alert").filter({ hasText: "3.0.0" });
  await expect(banner).toContainText("2.6.7");
  await banner.getByRole("button", { name: STRINGS.reportIssue }).click();
  expect(await lastPosted(page, "openLink")).toEqual({
    type: "openLink",
    href: ISSUES_URL,
  });
});

test("the context meter opens a usage panel with session totals and Console limits", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "sessions",
    items: [
      { id: S1, title: "Hello world reply", updated: Date.now(), busy: false, needsInput: false, cost: 1.25 },
      { id: S2, title: "Second chat", updated: Date.now() - 1000, busy: false, needsInput: false, cost: 0.5 },
    ],
  });
  await openSession(page, "ses_usage", [
    {
      type: "session.usage.updated",
      data: {
        sessionID: "ses_usage",
        cost: 0.42,
        tokens: { input: 12000, output: 3400, reasoning: 0, cache: { read: 80000, write: 2000 } },
      },
    },
  ]);
  const meter = page.getByRole("button", { name: new RegExp(`${STRINGS.showUsage}$`) });
  await meter.click();
  const panel = page.getByRole("dialog", { name: STRINGS.usageTitle });
  await expect(panel).toBeVisible();
  await expect(meter).toHaveAttribute("aria-expanded", "true");
  await expect.poll(() => lastPosted(page, "usageLimits")).toEqual({ type: "usageLimits" });
  await expect(panel).toContainText(STRINGS.usageLoading);
  await expect(panel).toContainText("$0.42");
  await expect(panel).toContainText("12K");
  await expect(panel).toContainText("$1.75 across the 2 sessions in the list");

  const day = 86_400_000;
  await host(page, {
    type: "usageLimits",
    data: {
      workspace: { name: "Acme", usageURL: "https://opencode.ai/workspace/wrk/usage" },
      go: {
        rolling: { percent: 35, limited: false, resetsAt: Date.now() + 3_600_000 },
        weekly: { percent: 80, limited: false, resetsAt: Date.now() + 3 * day },
        monthly: { percent: 100, limited: true, resetsAt: Date.now() + 20 * day },
      },
      budgets: [{ id: "b1", limit: 50, spent: 12.5, resetsAt: Date.now() + 10 * day, models: ["Claude"] }],
    },
  });
  await expect(panel.getByRole("progressbar", { name: STRINGS.usageGoWeekly })).toHaveAttribute("aria-valuenow", "80");
  await expect(panel.locator(".usage-bar.critical")).toContainText(STRINGS.usageGoMonthly);
  await expect(panel).toContainText("$12.50 / $50.00");
  await page.screenshot({ path: join(SHOTS, "usage-panel-dark.png") });
  await panel.getByRole("button", { name: STRINGS.usageOpenConsole }).click();
  expect(await lastPosted(page, "openLink")).toEqual({ type: "openLink", href: "https://opencode.ai/workspace/wrk/usage" });

  // Activity: 7 days by default, 30 on request; a reply for another period keeps it loading.
  await expect.poll(() => lastPosted(page, "usageStats")).toEqual({ type: "usageStats", days: 7 });
  const stats = (days: number) => ({
    from: Date.now() - days * day,
    to: Date.now(),
    sessions: 12,
    prompts: 40,
    steps: 210,
    cost: 9.87,
    tokens: { input: 1_200_000, output: 90_000, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    activeDays: 5,
    tools: { calls: 300, failed: 15 },
    models: [{ name: "anthropic/claude", cost: 8.5, steps: 150 }],
  });
  await host(page, { type: "usageStats", days: 7, data: stats(7) });
  await expect(panel).toContainText("$9.87");
  await expect(panel).toContainText("300 (5% failed)");
  await expect(panel).toContainText("anthropic/claude");
  await panel.getByRole("button", { name: "30 days" }).click();
  await expect.poll(() => lastPosted(page, "usageStats")).toEqual({ type: "usageStats", days: 30 });
  await host(page, { type: "usageStats", days: 30, data: null });
  await expect(panel).toContainText(STRINGS.usageStatsUnavailable);

  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await meter.click();
  await host(page, { type: "usageLimits", data: null });
  await expect(page.getByRole("dialog", { name: STRINGS.usageTitle })).toContainText(STRINGS.usageNotSignedIn);
});

test("model picker shows context windows and the meter shows context usage", async ({ page }) => {
  await boot(page);
  const meter = page.getByRole("button", { name: /^Context:/ });
  const show = ` · ${STRINGS.showUsage}`;
  await expect(meter).toHaveAttribute("aria-label", `Context: 1M tokens window, usage available after the first reply${show}`);

  await page.getByRole("button", { name: `${STRINGS.model}: Hy4 flash Free` }).click();
  const models = page.getByRole("listbox", { name: STRINGS.model });
  await expect(models.getByRole("option", { name: /Claude Sonnet/ }).locator(".picker-meta")).toHaveText("200K200K context window");
  await expect(models.getByRole("option", { name: /Hy4/ }).locator(".picker-meta [aria-hidden]")).toHaveText("1M");
  // Name, id and context size only: the effort is not shown in the row.
  await expect(models.getByRole("option", { name: /Hy4/ })).toHaveText("Hy4 flash Freehy4-flash-free1M1M context window");
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(SHOTS, "11-model-context-dark.png") });
  await page.keyboard.press("Escape");

  // One step of a real session, then a big one against the 200K model.
  await host(page, {
    type: "catalog",
    models: MODELS as never,
    agents: AGENTS as never,
    skills: [],
    selectedModel: { id: "claude-sonnet-5.5", providerID: "github-copilot" },
    selectedAgent: "build",
  });
  await openSession(page, "ses_ctx", [
    {
      type: "session.step.ended",
      data: {
        sessionID: "ses_ctx",
        assistantMessageID: "m1",
        finish: "stop",
        tokens: { input: 324, output: 3, reasoning: 17, cache: { read: 8192, write: 0 } },
      },
    },
  ]);
  await expect(meter).toHaveAttribute("aria-label", `Context: 8.5K of 200K tokens used (4%)${show}`);
  await expect(meter.locator(".context-percent")).toHaveText("4%");
  await host(page, {
    type: "event",
    event: {
      type: "session.step.ended",
      data: {
        sessionID: "ses_ctx",
        assistantMessageID: "m2",
        finish: "stop",
        tokens: { input: 2000, output: 1000, reasoning: 0, cache: { read: 180000, write: 0 } },
      },
    },
  });
  await expect(meter).toHaveClass(/critical/);
  await expect(meter.locator(".context-percent")).toHaveText("92%");
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOTS, "12-context-meter-dark.png"), clip: { x: 0, y: 700, width: 380, height: 60 } });
});

test("a finished turn shows one total for all its steps", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: "ses_turn", busy: false, messages: [], permissions: [], forms: [] } });
  const events: ServerEvent[] = [
    {
      type: "session.inbox.enqueued",
      created: 1000,
      data: { sessionID: "ses_turn", inboxID: "u1", item: { type: "user", payload: { text: "hi" } } },
    },
    { type: "session.execution.started", created: 1010, data: { sessionID: "ses_turn" } },
    {
      type: "session.step.started",
      created: 1100,
      data: {
        sessionID: "ses_turn",
        assistantMessageID: "m1",
        agent: "build",
        model: { id: "hy4-flash-free", providerID: "opencode" },
      },
    },
    { type: "session.text.delta", created: 1200, data: { sessionID: "ses_turn", assistantMessageID: "m1", ordinal: 0, delta: "one" } },
    {
      type: "session.step.ended",
      created: 3000,
      data: {
        sessionID: "ses_turn",
        assistantMessageID: "m1",
        finish: "tool-use",
        cost: 0.001,
        tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 200, write: 0 } },
      },
    },
    {
      type: "session.step.started",
      created: 3100,
      data: {
        sessionID: "ses_turn",
        assistantMessageID: "m2",
        agent: "build",
        model: { id: "claude-sonnet-5.5", providerID: "github-copilot" },
      },
    },
    { type: "session.text.delta", created: 3200, data: { sessionID: "ses_turn", assistantMessageID: "m2", ordinal: 0, delta: "two" } },
    {
      type: "session.step.ended",
      created: 6000,
      data: {
        sessionID: "ses_turn",
        assistantMessageID: "m2",
        finish: "stop",
        cost: 0.002,
        tokens: { input: 50, output: 10, reasoning: 0, cache: { read: 100, write: 20 } },
      },
    },
  ];
  for (const event of events) await host(page, { type: "event", event });
  const stats = page.locator(".turn-stats");
  await expect(stats).toHaveCount(0); // still running: no summary yet

  await host(page, {
    type: "event",
    event: { type: "session.execution.succeeded", created: 6500, data: { sessionID: "ses_turn" } },
  });
  await expect(stats).toHaveCount(1);
  await expect(stats).toContainText("5.5s");
  await expect(stats).toContainText("$0.0030");
  // The rest is one click away. The friendly name comes from the catalog and stays the one the turn started with.
  const details = page.locator(".turn-stats-details");
  await expect(details).toHaveCount(0);
  await stats.locator(".turn-stats-figures").click();
  await expect(details).toHaveText("Hy4 flash Free · 2 steps · 505 tokens");
  await stats.locator(".turn-stats-figures").click();
  await expect(details).toHaveCount(0);
  // Start/end clock times are pinned to the two ends of the footer (locale-aware, TZ-independent).
  const clock = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  await expect(stats.locator(".turn-stats-time")).toHaveText([clock.format(new Date(1000)), clock.format(new Date(6500))]);
  await expect(stats).not.toHaveClass(/tooltip-host/);
  await page.screenshot({ path: join(SHOTS, "13-turn-stats-dark.png") });
});

test("a finished turn loaded from history shows its footer with the first model", async ({ page }) => {
  await boot(page);
  const messages: SessionMessage[] = [
    { id: "u1", type: "user", text: "hi", time: { created: 1000 } },
    {
      id: "m1",
      type: "assistant",
      agent: "build",
      model: { id: "hy4-flash-free", providerID: "opencode" },
      time: { created: 1100, completed: 1500 },
      tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 200, write: 0 } },
      cost: 0.003,
      content: [{ type: "text", text: "hello" }],
    },
    { id: "i1", type: "idle", outcome: "succeeded", time: { created: 1600 } },
  ];
  await host(page, { type: "session", session: { id: "ses_hist", busy: false, messages, permissions: [], forms: [] } });
  const stats = page.locator(".turn-stats");
  await expect(stats).toHaveCount(1);
  await stats.locator(".turn-stats-figures").click();
  await expect(page.locator(".turn-stats-details")).toContainText("Hy4 flash Free");
});

test("a narrow finished-turn footer stays visible without scrolling the chat", async ({ page }) => {
  await boot(page);
  await page.setViewportSize({ width: 220, height: 760 });
  const sid = "ses_narrow";
  await host(page, { type: "session", session: { id: sid, busy: false, messages: [], permissions: [], forms: [] } });
  const events: ServerEvent[] = [
    {
      type: "session.inbox.enqueued",
      created: 1000,
      data: { sessionID: sid, inboxID: "u1", item: { type: "user", payload: { text: "hi" } } },
    },
    { type: "session.execution.started", created: 1010, data: { sessionID: sid } },
    {
      type: "session.step.started",
      created: 1100,
      data: { sessionID: sid, assistantMessageID: "m1", model: { id: "hy4-flash-free", providerID: "opencode" } },
    },
    {
      type: "session.step.ended",
      created: 1500,
      data: {
        sessionID: sid,
        assistantMessageID: "m1",
        finish: "stop",
        cost: 0.003,
        tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 200, write: 0 } },
      },
    },
    { type: "session.execution.succeeded", created: 1600, data: { sessionID: sid } },
  ];
  for (const event of events) await host(page, { type: "event", event });
  await expect(page.locator(".turn-stats")).toHaveCount(1);

  // The bar shrinks instead of widening the conversation's scroll area.
  const overflow = await page.evaluate(() => {
    const conversation = document.querySelector(".conversation") as HTMLElement;
    const bar = document.querySelector(".turn-stats") as HTMLElement;
    return {
      document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      conversation: conversation.scrollWidth - conversation.clientWidth,
      bar: bar.scrollWidth - bar.clientWidth,
    };
  });
  expect(overflow).toEqual({ document: 0, conversation: 0, bar: 0 });

  const stats = page.locator(".turn-stats");
  await expect(stats).toBeVisible();
  // Always a single line; the totals stay in the DOM (and the accessible label) even when clipped.
  const nowrap = await page.locator(".turn-stats-text").evaluate((el) => getComputedStyle(el).whiteSpace);
  expect(nowrap).toBe("nowrap");
  for (const text of ["0.6s", "$0.0030"]) await expect(stats).toContainText(text);
  await stats.locator(".turn-stats-figures").click();
  for (const text of ["Hy4 flash Free", "1 step", "325 tokens"]) await expect(page.locator(".turn-stats-details")).toContainText(text);

  // Even an extremely narrow side bar keeps the footer on one line, without scroll.
  await page.setViewportSize({ width: 140, height: 760 });
  const tiny = await page.evaluate(() => {
    const conversation = document.querySelector(".conversation") as HTMLElement;
    return conversation.scrollWidth - conversation.clientWidth;
  });
  expect(tiny).toBe(0);
  await expect(stats).toBeVisible();
});

test("a finished turn shows insertions and deletions from its file edits", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: "ses_edits", busy: false, messages: [], permissions: [], forms: [] } });
  const sid = "ses_edits";
  const base = { sessionID: sid, assistantMessageID: "m1" };
  const events: ServerEvent[] = [
    {
      type: "session.inbox.enqueued",
      created: 1000,
      data: { sessionID: sid, inboxID: "u1", item: { type: "user", payload: { text: "edit files" } } },
    },
    { type: "session.execution.started", created: 1010, data: { sessionID: sid } },
    { type: "session.step.started", created: 1100, data: { ...base, agent: "build" } },
    { type: "session.tool.input.started", created: 1200, data: { ...base, id: "t1", name: "edit" } },
    { type: "session.tool.called", created: 1250, data: { ...base, id: "t1", input: {} } },
    {
      type: "session.tool.success",
      created: 1300,
      data: {
        ...base,
        id: "t1",
        content: [{ type: "text", text: "ok" }],
        metadata: {
          files: [
            { file: "a.ts", patch: "@@", additions: 4, deletions: 2, status: "modified" },
            { file: "b.ts", patch: "@@", additions: 3, deletions: 0, status: "added" },
          ],
        },
      },
    },
    {
      type: "session.step.ended",
      created: 1500,
      data: { ...base, finish: "stop", tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } } },
    },
  ];
  for (const event of events) await host(page, { type: "event", event });

  // The edit step shows its first file and diff on the same line; extra files stay in the body.
  await expandSteps(page);
  const step = page.locator(".tool.compact");
  await expect(step.locator(".tool-name")).toHaveText("edit");
  await expect(step.locator(".file-base").first()).toHaveText("a.ts");
  await expect(step.locator(".compact-diff .adds")).toHaveText("+4");
  await expect(step.locator(".compact-diff .dels")).toHaveText("-2");
  await expect(step.locator(".file-list .file-base")).toHaveText("b.ts");

  // The file name opens the same native diff as the + / - counts.
  await step.locator(".compact-step-row .file-name").click();
  expect(await lastPosted(page, "openDiff")).toEqual({ type: "openDiff", file: "a.ts", patch: "@@", applied: true });
  await step.locator(".compact-diff").click();
  expect(await lastPosted(page, "openDiff")).toEqual({ type: "openDiff", file: "a.ts", patch: "@@", applied: true });

  const stats = page.locator(".turn-stats");
  await expect(stats).toHaveCount(0);
  await host(page, { type: "event", event: { type: "session.execution.succeeded", created: 1600, data: { sessionID: sid } } });
  await expect(stats).toHaveCount(1);
  await expect(stats.locator(".adds")).toHaveText("+7");
  await expect(stats.locator(".dels")).toHaveText("-2");
  await expect(stats).not.toHaveClass(/tooltip-host/);
  const openDiffs = {
    type: "openDiffs" as const,
    files: [
      { file: "a.ts", patch: "@@" },
      { file: "b.ts", patch: "@@" },
    ],
  };
  await stats.locator(".change-counts").click();
  expect(await lastPosted(page, "openDiffs")).toEqual(openDiffs);

  // A reconcile replaces the live tool parts with server history, which may drop `metadata.files`.
  // The counts captured when the edits happened must survive that resync.
  await host(page, {
    type: "sessionDelta",
    delta: {
      sessionId: sid,
      messages: [
        { id: "u1", type: "user", text: "edit files", time: { created: 1000 } },
        {
          id: "m1",
          type: "assistant",
          agent: "build",
          model: { id: "m", providerID: "p" },
          time: { created: 1100, completed: 1500 },
          content: [
            {
              type: "tool",
              id: "t1",
              name: "edit",
              state: { status: "completed", input: {}, content: [], metadata: { status: "completed", truncated: false } },
            },
          ],
        },
        { id: "idle1", type: "idle", outcome: "succeeded", time: { created: 1600 } },
      ],
    },
  });
  await expect(stats).toHaveCount(1);
  await expect(stats.locator(".adds")).toHaveText("+7");
  await expect(stats.locator(".dels")).toHaveText("-2");
  await stats.locator(".change-counts").click();
  expect(await lastPosted(page, "openDiffs")).toEqual(openDiffs);
});

test("question options stack title above description in one column", async ({ page }) => {
  await boot(page);
  const form = {
    id: "frm_long",
    sessionID: "ses_q",
    title: "Questions",
    metadata: { kind: "question" },
    fields: [
      {
        key: "q0",
        type: "string",
        title: "Direzione dei nomi",
        description: "Quale famiglia di nomi vuoi per i cinque mondi?",
        custom: true,
        options: [
          {
            value: "a",
            label: "Parole · Numeri · Suoni · Ore · Forme (Recommended)",
            description: "Cinque sostantivi plurali, italiani, concreti: dicono cosa trovi dentro, restano corti nella nav.",
          },
          {
            value: "b",
            label: "Parla! · Conta! · Scrivi! · Tic Tac! · Pensa!",
            description: "Nomi-azione, giocosi e da gridare: più personalità, ma meno espliciti sul contenuto.",
          },
          {
            value: "c",
            label: "Solo togliere 'Little'",
            description: "English · Math · Italiano · Orologio · Logica. Rischio zero, ma nessun nome nuovo.",
          },
        ],
      },
    ],
  };
  await host(page, { type: "session", session: { id: "ses_q", busy: true, messages: [], permissions: [], forms: [form as never] } });
  const options = page.locator("form.card.question .option-text");
  await expect(options).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    const label = await options.nth(i).locator(".option-label").boundingBox();
    const desc = await options.nth(i).locator(".field-desc").boundingBox();
    expect(desc!.y).toBeGreaterThanOrEqual(label!.y + label!.height - 1);
    expect(Math.abs(desc!.x - label!.x)).toBeLessThan(1);
  }
  await page.getByText("Solo togliere 'Little'").click();
  await page.getByRole("button", { name: STRINGS.submit }).click();
  expect(await lastPosted(page, "formReply")).toMatchObject({ answer: { q0: "c" } });
  await page.screenshot({ path: join(SHOTS, "13-question-long-dark.png"), fullPage: true });
});

test("long chip tooltips do not create horizontal scroll", async ({ page }) => {
  await boot(page);
  // Long labels make chips wrap all the way to the right edge. Their hidden tooltips can grow
  // rightwards past the viewport, leaving an empty horizontal scrollbar (issue reported on 0.3.8).
  const items = Array.from({ length: 6 }, (_, i) => ({
    id: `file:///work/src/a/very/long/path/to/component-${i}.tsx`,
    kind: "file" as const,
    uri: `file:///work/src/a/very/long/path/to/component-${i}.tsx`,
    label: `component-with-a-very-long-name-${i}.tsx`,
    detail: "src/a/very/long/path",
  }));
  await host(page, { type: "context", items });
  await expect(page.locator(".chip")).toHaveCount(6);
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  // The rightmost chip's tooltip must be anchored to the left, where there is room.
  const dirs = await page.locator(".chip .tooltip-host").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.tipDir));
  expect(dirs).toContain("left");
});

test("subagent progress stays one line until the tool card is expanded", async ({ page }) => {
  const csp = await boot(page);
  const events = fixture("real-sse-subagent.jsonl");
  const parent = "ses_e0d1a594affeRHT5ks6SqFzeKs";
  const child = "ses_e0d1a3fbaffewFAJSNZEYUBF3e";
  const childEvents = events.filter((e) => (e.data as { sessionID?: string }).sessionID === child);
  // Stop at the parent's tool progress: the child id is known and the turn is still live, so the
  // card is visible instead of being folded away with the finished turn's steps.
  const mark = events.findIndex((e) => e.type === "session.tool.progress" && (e.data as { sessionID?: string }).sessionID === parent);
  expect(mark).toBeGreaterThan(0);
  await openSession(
    page,
    parent,
    events.slice(0, mark + 1).filter((e) => (e.data as { sessionID?: string }).sessionID === parent),
  );

  // Mid-run: the child's current tool is visible in the single collapsed line.
  const called = childEvents.findIndex((e) => e.type === "session.tool.called");
  for (const event of childEvents.slice(0, called + 1)) await host(page, { type: "subagentEvent", sessionId: child, event });
  const card = page.locator(".tool.subagent").first();
  await expect(card.locator(".subagent-badge")).toHaveText(STRINGS.subagent);
  const header = card.locator(".tool-summary");
  await expect(header).toContainText("explore");
  await expect(header).toContainText("List files in working directory");
  await expect.poll(async () => (await header.getAttribute("title")) ?? "").toContain("shell");
  await expect(card.locator(".subagent-steps")).toHaveCount(0);

  await card.locator(".tool-header").click();
  await expect(card.locator(".subagent-step").first()).toBeVisible();
  // Step status is an icon plus an accessible name, not an empty colour-only dot.
  const dot = card.locator(".subagent-step .status-dot").first();
  await expect(dot).toHaveAttribute("role", "img");
  expect([STRINGS.completed, STRINGS.failed, STRINGS.running, STRINGS.cancelled]).toContain(await dot.getAttribute("aria-label"));
  await expect(dot.locator("svg")).toHaveCount(1);
  for (const event of childEvents.slice(called + 1)) await host(page, { type: "subagentEvent", sessionId: child, event });
  await expect(card).toContainText("The directory contains only a `.git` repository");
  expect(csp).toEqual([]);
});

test("an explicit subagent link makes a card openable even without history metadata", async ({ page }) => {
  await boot(page);
  const sid = "ses_link";
  const base = { sessionID: sid, assistantMessageID: "m1" };
  await openSession(page, sid, [
    { type: "session.step.started", created: 1, data: { ...base, agent: "build" } },
    { type: "session.tool.input.started", created: 2, data: { ...base, id: "tool-1", name: "subagent" } },
    { type: "session.tool.called", created: 3, data: { ...base, id: "tool-1", input: { description: "a job" } } },
  ]);
  const card = page.locator(".tool.subagent").first();
  await expect(card.locator(".tool-open")).toHaveCount(0);
  await host(page, { type: "linkSubagent", toolId: "tool-1", sessionId: "child-1" });
  await expect(card.locator(".tool-open")).toHaveCount(1);
  await expect(card.locator(".tool-open")).toHaveAttribute("aria-label", STRINGS.openSubagent);
});

test("a subagent card opens a conversation modal with breadcrumbs", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse-subagent.jsonl");
  const parent = "ses_e0d1a594affeRHT5ks6SqFzeKs";
  const child = "ses_e0d1a3fbaffewFAJSNZEYUBF3e";
  const mark = events.findIndex((e) => e.type === "session.tool.progress" && (e.data as { sessionID?: string }).sessionID === parent);
  await openSession(
    page,
    parent,
    events.slice(0, mark + 1).filter((e) => (e.data as { sessionID?: string }).sessionID === parent),
  );
  for (const event of events.filter((e) => (e.data as { sessionID?: string }).sessionID === child)) {
    await host(page, { type: "subagentEvent", sessionId: child, event });
  }

  const card = page.locator(".tool.subagent").first();
  await expect(card.locator(".tool-open")).toHaveAttribute("aria-label", STRINGS.openSubagent);
  await card.locator(".tool-open").click();

  const modal = page.getByRole("dialog", { name: STRINGS.subagentConversation });
  await expect(modal).toBeVisible();
  // The child's own conversation is rendered, not the compact inline card. Its composer is a
  // compact one that addresses the child, not the main chat's full composer.
  await expect(modal.locator(".msg.user")).toContainText("You are a subagent spawned by another session.");
  await expect(modal.locator(".composer")).toHaveCount(0);
  await expect(modal.locator(".subagent-composer")).toHaveCount(1);
  await expect(modal.locator(".crumb")).toHaveCount(2);
  await expect(modal.locator(".crumb").last()).toHaveText("explore");

  await expect(modal).toBeFocused();
  // Tab cycles inside the dialog instead of escaping into the conversation behind the backdrop.
  const trigger = card.locator(".tool-open");
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    expect(await modal.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  // While a word is being chosen with an input method, Escape and Enter belong to it.
  const input = modal.locator(".subagent-composer-input");
  await input.fill("にほん");
  await input.evaluate((el) => {
    const press = (init: KeyboardEventInit) => el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
    press({ key: "Escape", isComposing: true });
    press({ key: "Enter", keyCode: 229 } as KeyboardEventInit);
  });
  await expect(modal).toBeVisible();
  await expect(input).toHaveValue("にほん");
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("the subagent modal replies to the child and can stop it", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse-subagent.jsonl");
  const parent = "ses_e0d1a594affeRHT5ks6SqFzeKs";
  const child = "ses_e0d1a3fbaffewFAJSNZEYUBF3e";
  const mark = events.findIndex((e) => e.type === "session.tool.progress" && (e.data as { sessionID?: string }).sessionID === parent);
  await openSession(
    page,
    parent,
    events.slice(0, mark + 1).filter((e) => (e.data as { sessionID?: string }).sessionID === parent),
  );
  for (const event of events.filter((e) => (e.data as { sessionID?: string }).sessionID === child)) {
    await host(page, { type: "subagentEvent", sessionId: child, event });
  }
  await host(page, {
    type: "subagentEvent",
    sessionId: child,
    event: { type: "session.status", created: 2000, data: { sessionID: child, status: { type: "busy" } } } as ServerEvent,
  });

  const modal = page.getByRole("dialog", { name: STRINGS.subagentConversation });
  await page.locator(".tool.subagent .tool-open").first().click();
  await expect(modal).toBeVisible();

  const input = modal.getByRole("textbox", { name: STRINGS.subagentReplyLabel });
  await input.fill("keep going");
  await expect(input).toHaveValue("keep going");
  // Wait for Preact to adopt the typed value before sending from state.
  await expect(modal.getByRole("button", { name: STRINGS.queueSend })).toBeEnabled();
  await input.press("Enter");
  // The child is busy, so Enter queues instead of stealing the parent's turn.
  await expect.poll(async () => ((await lastPosted(page, "send")) as SendMessage | undefined)?.text).toBe("keep going");
  expect(await lastPosted(page, "send")).toMatchObject({ sessionId: child, delivery: "queue" });
  await expect(input).toHaveValue("");
  await expect(modal.getByRole("button", { name: STRINGS.queueSend })).toBeDisabled();

  // Stop, then Send at the far right: the order of the main composer.
  const stop = modal.getByRole("button", { name: STRINGS.stop });
  const send = modal.getByRole("button", { name: STRINGS.queueSend });
  expect((await stop.boundingBox())!.x).toBeLessThan((await send.boundingBox())!.x);
  await stop.click();
  await expect.poll(async () => ((await lastPosted(page, "abort")) as AbortMessage | undefined)?.sessionId).toBe(child);
});

test("a permission from another client's turn is answerable from this chat", async ({ page }) => {
  await boot(page);
  await openSession(page, S1, []);
  await host(page, {
    type: "externalAttention",
    items: [
      {
        sessionId: "ses_external",
        label: "TUI session",
        permission: {
          id: "per_external",
          sessionID: "ses_external",
          action: "shell",
          resources: ["git status"],
          save: [],
          metadata: {},
        },
      },
    ],
  });

  const overlay = page.locator(".attention-overlay");
  await expect(overlay).toBeVisible();
  await expect(overlay.locator(".attention-source")).toHaveText(`${STRINGS.otherSession}: TUI session`);
  await overlay.getByRole("button", { name: STRINGS.permissionAllowOnce }).click();
  await expect
    .poll(async () => ((await lastPosted(page, "permissionReply")) as { sessionId?: string } | undefined)?.sessionId)
    .toBe("ses_external");
  expect(await lastPosted(page, "permissionReply")).toMatchObject({ requestId: "per_external", decision: "once" });
});

test("the open session's own request is never duplicated from the external list", async ({ page }) => {
  await boot(page);
  await openSession(page, S1, []);
  await host(page, {
    type: "externalAttention",
    items: [
      {
        sessionId: S1,
        permission: { id: "per_duplicate", sessionID: S1, action: "shell", resources: ["echo hi"], save: [], metadata: {} },
      },
    ],
  });
  await expect(page.locator(".attention-overlay")).toHaveCount(0);
});

test("a subagent's permission is answerable from the parent chat", async ({ page }) => {
  await boot(page);
  const child = "ses_child_permission";
  await openSession(page, S2, []);
  await host(page, {
    type: "subagentEvent",
    sessionId: child,
    event: {
      type: "permission.asked",
      created: Date.now(),
      data: { id: "per_child", sessionID: child, action: "shell", resources: ["git status"], save: ["*"], metadata: {} },
    } as ServerEvent,
  });

  const overlay = page.locator(".attention-overlay");
  await expect(overlay).toBeVisible();
  await expect(overlay.locator(".attention-source")).toHaveText(STRINGS.subagent);
  await expect(overlay.locator(".attention-open")).toHaveAttribute("aria-label", STRINGS.openSubagent);
  await expect(overlay.locator(".card.permission .card-title code")).toHaveText("shell");
  // The card is shown in the parent chat, but the reply must go to the child session or the
  // subagent keeps waiting forever.
  await overlay.getByRole("button", { name: STRINGS.permissionAllowOnce }).click();
  expect(await lastPosted(page, "permissionReply")).toMatchObject({
    sessionId: child,
    requestId: "per_child",
    decision: "once",
  });
  await host(page, {
    type: "subagentEvent",
    sessionId: child,
    event: { type: "permission.replied", created: Date.now(), data: { sessionID: child, requestID: "per_child" } } as ServerEvent,
  });
  await expect(overlay).toHaveCount(0);
});

test("a subagent's permission stays answerable inside its conversation modal", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse-subagent.jsonl");
  const parent = "ses_e0d1a594affeRHT5ks6SqFzeKs";
  const child = "ses_e0d1a3fbaffewFAJSNZEYUBF3e";
  const mark = events.findIndex((e) => e.type === "session.tool.progress" && (e.data as { sessionID?: string }).sessionID === parent);
  await openSession(
    page,
    parent,
    events.slice(0, mark + 1).filter((e) => (e.data as { sessionID?: string }).sessionID === parent),
  );
  await host(page, {
    type: "subagentEvent",
    sessionId: child,
    event: {
      type: "permission.asked",
      created: Date.now(),
      data: { id: "per_in_modal", sessionID: child, action: "edit", resources: ["a.txt"], save: ["*"], metadata: {} },
    } as ServerEvent,
  });

  const card = page.locator(".tool.subagent").first();
  await card.locator(".tool-open").click();
  const modal = page.getByRole("dialog", { name: STRINGS.subagentConversation });
  await expect(modal).toBeVisible();
  // The backdrop hides the parent chat's overlay, so the modal needs its own actionable card.
  const overlay = modal.locator(".attention-overlay");
  await expect(overlay.locator(".card.permission .card-title code")).toHaveText("edit");
  await overlay.getByRole("button", { name: STRINGS.permissionAllowOnce }).click();
  expect(await lastPosted(page, "permissionReply")).toMatchObject({ sessionId: child, requestId: "per_in_modal" });
});

test("a subagent waiting for approval is marked as such in the parent thread", async ({ page }) => {
  await boot(page);
  const events = fixture("real-sse-subagent.jsonl");
  const parent = "ses_e0d1a594affeRHT5ks6SqFzeKs";
  const child = "ses_e0d1a3fbaffewFAJSNZEYUBF3e";
  const mark = events.findIndex((e) => e.type === "session.tool.progress" && (e.data as { sessionID?: string }).sessionID === parent);
  await openSession(
    page,
    parent,
    events.slice(0, mark + 1).filter((e) => (e.data as { sessionID?: string }).sessionID === parent),
  );

  const card = page.locator(".tool.subagent").first();
  await expect(card).toHaveClass(/running/);
  await expect(card.locator(".status-dot.running")).toHaveCount(1);
  await expect(card.locator(".subagent-waiting")).toHaveCount(0);

  await host(page, {
    type: "subagentEvent",
    sessionId: child,
    event: {
      type: "permission.asked",
      created: Date.now(),
      data: { id: "per_thread", sessionID: child, action: "shell", resources: ["git status"], save: ["*"], metadata: {} },
    } as ServerEvent,
  });

  await expect(card).toHaveClass(/waiting/);
  await expect(card).toHaveClass(/attention/);
  await expect(card.locator(".subagent-waiting")).toHaveText(STRINGS.needsInput);
  await expect(card.locator(".status-dot.waiting")).toHaveCount(1);
  await expect(card.locator(".tool-summary")).toContainText(STRINGS.subagentWaitingForInput);
  // The actionable card is still only in the overlay, never duplicated inside the thread.
  await expect(card.locator(".card.permission")).toHaveCount(0);
  await expect(page.locator(".attention-overlay .card.permission")).toHaveCount(1);

  await host(page, {
    type: "subagentEvent",
    sessionId: child,
    event: { type: "permission.replied", created: Date.now(), data: { sessionID: child, requestID: "per_thread" } } as ServerEvent,
  });
  await expect(card.locator(".subagent-waiting")).toHaveCount(0);
  await expect(card.locator(".status-dot.running")).toHaveCount(1);
});

test("a background subagent's report shows up when it completes", async ({ page }) => {
  const csp = await boot(page);
  const events = fixture("real-sse-subagent-background.jsonl");
  const parent = "ses_e0cfd7ffaffem5qaFtNbJsTQHB";
  const mark = events.findIndex((e) => e.type === "session.tool.progress" && (e.data as { sessionID?: string }).sessionID === parent);
  expect(mark).toBeGreaterThan(0);
  await openSession(
    page,
    parent,
    events.slice(0, mark + 1).filter((e) => (e.data as { sessionID?: string }).sessionID === parent),
  );

  // Background children report after the parent turn has ended, via a synthetic notification.
  const notice = events.find(
    (e) => e.type === "session.inbox.enqueued" && (e.data as { item?: { type?: string } }).item?.type === "synthetic",
  );
  expect(notice).toBeDefined();
  await host(page, { type: "event", event: notice! });

  const card = page.locator(".tool.subagent").first();
  await expect
    .poll(async () => (await card.locator(".tool-summary").getAttribute("title")) ?? "")
    .toContain("Project Structure Analysis Report");
  await card.locator(".tool-header").click();
  await expect(card.locator(".tool-label").filter({ hasText: STRINGS.report })).toBeVisible();
  await expect(card).toContainText("# Project Structure Analysis Report");
  // With no live child state, expanding asks the host for its history so the steps appear too.
  expect((await posted(page)).some((m) => m.type === "refreshSubagent")).toBe(true);
  expect(csp).toEqual([]);
});

test("crafted data-file HTML in a reply is not a clickable file link", async ({ page }) => {
  await boot(page);
  const base = { sessionID: S1, assistantMessageID: "a1" };
  await openSession(page, S1, [
    { type: "session.inbox.enqueued", data: { sessionID: S1, inboxID: "u1", item: { type: "user", payload: { text: "hi" } } } },
    { type: "session.step.started", data: base },
    { type: "session.text.ended", data: { ...base, ordinal: 0, text: '<a href="#" data-file="/etc/passwd">open secret</a>' } },
    { type: "session.text.ended", data: { ...base, ordinal: 1, text: "see src/app.ts:42" } },
  ]);
  const links = page.locator(".conversation a[data-file]");
  await expect(links).toHaveCount(1);
  expect(await links.first().getAttribute("data-file")).toContain("src/app.ts:42");
});

test("crafted copy-code HTML in a reply is not a clickable copy button", async ({ page }) => {
  await boot(page);
  const base = { sessionID: S1, assistantMessageID: "a1" };
  await openSession(page, S1, [
    { type: "session.inbox.enqueued", data: { sessionID: S1, inboxID: "u1", item: { type: "user", payload: { text: "hi" } } } },
    { type: "session.step.started", data: base },
    {
      type: "session.text.ended",
      data: {
        ...base,
        ordinal: 0,
        // Both the raw attribute and the renderer's full class structure must stay inert: a reply
        // can forge `class`, so a fixed selector would hand it a working copy button.
        text:
          '<div><button type="button" data-action="copy-code">Fake copy</button><code>secret</code></div>' +
          '<div class="code-block"><div class="code-header">' +
          '<button type="button" class="code-copy">Forged copy</button></div>' +
          "<pre><code>attacker-controlled</code></pre></div>",
      },
    },
  ]);
  await expect(page.locator(".conversation [data-action='copy-code']")).toHaveCount(0);
  await page.locator(".conversation .code-copy").click();
  expect((await posted(page)).some((m) => m.type === "copy")).toBe(false);
});

test("every turn has a rollback button that targets its own prompt and restores it", async ({ page }) => {
  await boot(page);
  const messages: SessionMessage[] = [
    { id: "u1", type: "user", text: "first prompt", time: { created: 1000 } },
    { id: "u2", type: "user", text: "second prompt", time: { created: 2000 } },
  ];
  await host(page, { type: "session", session: { id: S1, busy: false, messages, permissions: [], forms: [] } });

  const buttons = page.locator(".msg.user .revert-turn");
  await expect(buttons).toHaveCount(2);
  await expect(buttons.nth(0)).toHaveAttribute("aria-label", STRINGS.revertTurn);
  await buttons.nth(0).click();
  expect(await lastPosted(page, "revertTo")).toEqual({
    type: "revertTo",
    sessionId: S1,
    messageID: "u1",
    text: "first prompt",
  });
  await buttons.nth(1).click();
  expect(await lastPosted(page, "revertTo")).toEqual({
    type: "revertTo",
    sessionId: S1,
    messageID: "u2",
    text: "second prompt",
  });

  // While the agent is working, rolling back is suspended so a stream cannot fight the commit.
  await host(page, { type: "event", event: { type: "session.status", created: 3000, data: { sessionID: S1, status: { type: "busy" } } } });
  await expect(buttons.first()).toBeDisabled();
  await expect(buttons.first()).toHaveAttribute("data-tooltip", STRINGS.revertTurnBusy);

  // The returned prompt goes above text the user has already typed, which is kept.
  await host(page, { type: "event", event: { type: "session.status", created: 4000, data: { sessionID: S1, status: { type: "idle" } } } });
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("half-typed draft");
  await host(page, { type: "reverted", sessionId: S1, text: "first prompt" });
  await expect(input).toHaveValue("first prompt\n\nhalf-typed draft");
  await expect
    .poll(() => lastPosted(page, "saveDraft"))
    .toEqual({ type: "saveDraft", sessionId: S1, text: "first prompt\n\nhalf-typed draft" });
});

test("a flood of live events is bounded and requests a single resync", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: S1, busy: false, messages: [], permissions: [], forms: [] } });
  // Dispatch synchronously so no animation frame can drain the queue between events, like a hidden
  // webview whose rAF is suspended.
  await page.evaluate((sid) => {
    for (let i = 0; i < 700; i++) {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "event", event: { type: "session.status", created: i, data: { sessionID: sid, status: { type: "idle" } } } },
        }),
      );
    }
  }, S1);
  expect((await posted(page)).filter((m) => m.type === "sync")).toHaveLength(1);
});

test("very large code blocks are escaped instead of highlighted", async ({ page }) => {
  await boot(page);
  const sid = "ses_big_code";
  const big = "const answer = 42;\n".repeat(1200); // ~21 KB, above the highlighter cap
  await openSession(page, sid, [
    { type: "session.step.started", data: { sessionID: sid, assistantMessageID: "m1" } },
    { type: "session.text.ended", data: { sessionID: sid, assistantMessageID: "m1", ordinal: 0, text: `\`\`\`ts\n${big}\`\`\`` } },
  ]);
  await expect(page.locator(".conversation pre code").first()).toBeVisible();
  await expect(page.locator(".conversation .hljs-keyword")).toHaveCount(0);
  expect((await page.locator(".conversation pre code").first().textContent())?.length).toBeGreaterThan(20_000);
});

test("conversation cards are laid out so the scroll position is exact", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "session",
    session: {
      id: S1,
      busy: false,
      messages: [{ id: "u1", type: "user", text: "hello", time: { created: 1000 } }],
      permissions: [],
      forms: [],
    },
  });
  const card = page.locator(".conversation > .msg.user").first();
  await expect(card).toBeVisible();
  // `content-visibility: auto` made off-screen cards contribute only an estimated height, which
  // left a newly opened long conversation hundreds of pixels short of the real bottom.
  expect(await card.evaluate((el) => getComputedStyle(el).contentVisibility)).toBe("visible");
});

test("a failed prompt returns to the composer without overwriting newer typing", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: S1, busy: false, messages: [], permissions: [], forms: [] } });
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });

  await host(page, { type: "draftRestored", sessionId: S1, text: "unsent prompt" });
  await expect(input).toHaveValue("unsent prompt");

  // A newer draft must win: the host restore is best-effort and arrives asynchronously.
  await input.fill("newer text");
  await host(page, { type: "draftRestored", sessionId: S1, text: "older prompt" });
  await expect(input).toHaveValue("newer text");

  // After a successful retry the host force-clears the text it had restored.
  await host(page, { type: "draftRestored", sessionId: S1, text: "", force: true });
  await expect(input).toHaveValue("");
});

test("files of a prompt that failed in another chat wait in that chat", async ({ page }) => {
  await boot(page);
  const open = (id: string) => host(page, { type: "session", session: { id, busy: false, messages: [], permissions: [], forms: [] } });
  const file = page.getByText("notes.md");
  await open("s2");
  const attachments = [{ uri: "file:///work/notes.md", name: "notes.md", kind: "file" as const }];
  await host(page, { type: "draftRestored", sessionId: S1, text: "for the first chat", attachments });
  await expect(page.getByRole("textbox", { name: STRINGS.inputLabel })).toHaveValue("");
  await expect(file).toHaveCount(0);
  await open(S1);
  await expect(page.getByRole("textbox", { name: STRINGS.inputLabel })).toHaveValue("for the first chat");
  await expect(file).toBeVisible();
});

test("the composer forks and the header compacts the current session only while idle", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: S1, busy: false, messages: [], permissions: [], forms: [] } });

  await expect(page.locator(".msg.user .fork-turn")).toHaveCount(0);
  const fork = page.getByRole("button", { name: STRINGS.forkConversation });
  await expect(fork).toBeEnabled();
  await fork.click();
  expect(await lastPosted(page, "fork")).toEqual({ type: "fork" });

  const more = page.getByRole("button", { name: STRINGS.moreActions });
  const compact = page.getByRole("menuitem", { name: STRINGS.compactConversation });
  await more.click();
  await expect(compact).toBeEnabled();
  await expect(compact).toContainText(STRINGS.compactTooltip);
  await compact.click();
  expect(await lastPosted(page, "compact")).toEqual({ type: "compact" });

  await host(page, { type: "event", event: { type: "session.status", created: 3000, data: { sessionID: S1, status: { type: "busy" } } } });
  await expect(fork).toBeDisabled();
  await expect(fork).toHaveAttribute("data-tooltip", STRINGS.forkBusy);
  await more.click();
  await expect(compact).toBeDisabled();
  await expect(compact).toContainText(STRINGS.compactBusy);
});

test("the queued-messages panel can promote, edit and remove pending prompts", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: S1, busy: true, messages: [], permissions: [], forms: [] } });
  await host(page, {
    type: "inbox",
    items: [
      { id: "q1", sessionID: S1, time: { created: 1 }, type: "user", delivery: "queue", payload: { text: "queued prompt" } },
      { id: "q2", sessionID: S1, time: { created: 2 }, type: "synthetic", delivery: "steer", payload: { text: "report" } },
    ],
  });

  const panel = page.locator(".panel.inbox");
  await expect(panel).toBeVisible();
  await expect(panel.locator(".inbox-item")).toHaveCount(2);
  await expect(panel.locator(".inbox-item").first()).toContainText("queued prompt");
  await expect(panel.locator(".inbox-item").first()).toContainText(STRINGS.inboxDeliveryQueue);
  await expect(panel.locator(".inbox-item").nth(1)).toContainText("report");

  await panel.locator(".inbox-item").first().getByRole("button", { name: STRINGS.inboxSendNow }).click();
  expect(await lastPosted(page, "setInboxDelivery")).toEqual({
    type: "setInboxDelivery",
    sessionId: S1,
    inboxId: "q1",
    delivery: "steer",
  });

  await panel.locator(".inbox-item").first().getByRole("button", { name: STRINGS.inboxEdit }).click();
  expect(await lastPosted(page, "cancelInbox")).toEqual({ type: "cancelInbox", sessionId: S1, inboxId: "q1", edit: true });
  await expect(page.getByRole("textbox", { name: STRINGS.inputLabel })).toHaveValue("queued prompt");

  await panel.locator(".inbox-item").nth(1).getByRole("button", { name: STRINGS.inboxRemove }).click();
  expect(await lastPosted(page, "cancelInbox")).toEqual({ type: "cancelInbox", sessionId: S1, inboxId: "q2" });

  await host(page, { type: "inbox", items: [] });
  await expect(panel).toHaveCount(0);
});

test("an authoritative inbox list drops a queued prompt whose delivery event was lost", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: S1, busy: true, messages: [], permissions: [], forms: [] } });
  await host(page, {
    type: "inbox",
    items: [{ id: "q1", sessionID: S1, time: { created: 1 }, type: "user", delivery: "queue", payload: { text: "queued prompt" } }],
  });
  await expect(page.locator(".panel.inbox .inbox-item")).toHaveCount(1);

  // The race: the enqueued event, the authoritative (empty) inbox and the turn start all arrive
  // before the rAF that normally applies events. The snapshot must flush the queue first, or the
  // optimistic prompt is recreated after it was removed and delivered by `execution.started`.
  await page.evaluate(
    (messages) => {
      for (const message of messages) window.dispatchEvent(new MessageEvent("message", { data: message }));
    },
    [
      {
        type: "event",
        event: {
          type: "session.inbox.enqueued",
          data: { sessionID: S1, inboxID: "q1", item: { type: "user", payload: { text: "queued prompt" }, delivery: "queue" } },
        },
      },
      { type: "inbox", items: [] },
      { type: "event", event: { type: "session.execution.started", data: { sessionID: S1 } } },
    ],
  );
  // A delta forces any still-queued events to be applied synchronously, so the assertion cannot
  // pass just because the rAF flush has not happened yet.
  await host(page, { type: "sessionDelta", delta: { sessionId: S1, messages: [], busy: false } });
  await expect(page.locator(".panel.inbox .inbox-item")).toHaveCount(0);
  await expect(page.locator(".msg.user")).toHaveCount(0);
});

test("a cross-session search hit scrolls to and highlights its message", async ({ page }) => {
  await boot(page);
  const messages: SessionMessage[] = [
    { id: "u1", type: "user", text: "first prompt", time: { created: 1000 } },
    {
      id: "a1",
      type: "assistant",
      agent: "build",
      model: { id: "m", providerID: "p" },
      content: [{ type: "text", text: "answer" }],
      time: { created: 1100, completed: 1200 },
    },
  ];
  await host(page, { type: "session", session: { id: S1, busy: false, messages, permissions: [], forms: [] } });
  await host(page, { type: "revealMessage", messageId: "a1", sessionId: S1 });
  await expect(page.locator('.msg.assistant[data-message-id="a1"].revealed')).toHaveCount(1);
});

test("a reveal is consumed once and CSS-special ids cannot break the selector", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 500 });
  await boot(page);
  const crafted = 'hit"] [x';
  const messages: SessionMessage[] = [
    ...Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, type: "user" as const, text: `message ${i}`, time: { created: 1000 + i } })),
    {
      id: crafted,
      type: "assistant",
      agent: "build",
      model: { id: "m", providerID: "p" },
      content: [{ type: "text", text: "the hit" }],
      time: { created: 2000, completed: 2100 },
    },
  ];
  await host(page, { type: "session", session: { id: S1, busy: false, messages, permissions: [], forms: [] } });
  const conversation = page.locator(".conversation");
  await expect.poll(() => conversation.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await host(page, { type: "revealMessage", messageId: crafted, sessionId: S1 });
  await expect(page.locator(".msg.assistant.revealed")).toHaveCount(1);
  await expect(page.locator(".msg.assistant").filter({ hasText: "the hit" })).toBeVisible();

  // Scrolling away and streaming more tokens must not yank the view back to the old hit.
  await conversation.evaluate((el) => {
    el.scrollTop = 0;
    el.dispatchEvent(new Event("scroll"));
  });
  await host(page, {
    type: "sessionDelta",
    delta: {
      sessionId: S1,
      messages: [
        {
          id: "tail",
          type: "assistant",
          agent: "build",
          model: { id: "m", providerID: "p" },
          content: [{ type: "text", text: "more" }],
          time: { created: 3000 },
        },
      ],
    },
  });
  await expect.poll(() => conversation.evaluate((el) => el.scrollTop)).toBe(0);
});

test("the welcome screen offers suggested prompts that fill the composer", async ({ page }) => {
  await boot(page);
  await expect(page.getByRole("heading", { name: STRINGS.welcomeTitle })).toBeVisible();
  const starter = page.getByRole("button", { name: STRINGS.starterBugs });
  await expect(starter).toBeVisible();
  await starter.click();
  await expect(page.getByRole("textbox", { name: STRINGS.inputLabel })).toHaveValue(STRINGS.starterBugs);
  await expect.poll(() => lastPosted(page, "saveDraft")).toEqual({ type: "saveDraft", text: STRINGS.starterBugs });
});

test("an editor context action prefills the prompt and attaches the selection", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "prefillDraft",
    text: "Explain this code",
    attachments: [{ uri: "file:///work/src/app.ts?start=3&end=9", name: "app.ts", kind: "selection" }],
  });
  await expect(page.getByRole("textbox", { name: STRINGS.inputLabel })).toHaveValue("Explain this code");
  await expect(page.locator(".chip .file-icon").first()).toBeVisible();
});

test("a finished response can be copied as plain text", async ({ page }) => {
  await boot(page);
  const messages: SessionMessage[] = [
    { id: "u1", type: "user", text: "summarise", time: { created: 1000 } },
    {
      id: "a1",
      type: "assistant",
      agent: "build",
      model: { id: "m", providerID: "p" },
      content: [{ type: "text", text: "the short answer" }],
      time: { created: 1100, completed: 1200 },
    },
  ];
  await host(page, { type: "session", session: { id: S1, busy: false, messages, permissions: [], forms: [] } });
  const copy = page.locator(".msg.assistant .copy-response");
  const message = page.locator(".msg.assistant");
  await expect(copy).toHaveCount(1);
  // The action sits next to the first line, not alone in the empty bottom-right of the card.
  const actions = message.locator(".assistant-actions");
  expect(await actions.evaluate((el) => getComputedStyle(el).opacity)).toBe("0");
  await message.hover();
  await expect.poll(() => actions.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
  const articleBox = await message.boundingBox();
  const copyBox = await copy.boundingBox();
  expect(articleBox).not.toBeNull();
  expect(copyBox).not.toBeNull();
  expect(copyBox!.y - articleBox!.y).toBeLessThan(8);
  await copy.click();
  expect(await lastPosted(page, "copy")).toEqual({ type: "copy", text: "the short answer" });
});

test("a prompt can be regenerated with its original text and files", async ({ page }) => {
  await boot(page);
  const messages: SessionMessage[] = [
    {
      id: "u1",
      type: "user",
      text: "check this file",
      files: [{ uri: "file:///work/src/app.ts", name: "app.ts" }],
      time: { created: 1000 },
    },
    {
      id: "a1",
      type: "assistant",
      agent: "build",
      model: { id: "m", providerID: "p" },
      content: [{ type: "text", text: "old answer" }],
      time: { created: 1100, completed: 1200 },
    },
  ];
  await host(page, { type: "session", session: { id: S1, busy: false, messages, permissions: [], forms: [] } });
  await page.locator(".msg.user .regenerate-turn").click();
  expect(await lastPosted(page, "regenerate")).toEqual({
    type: "regenerate",
    sessionId: S1,
    messageID: "u1",
    text: "check this file",
    attachments: [{ uri: "file:///work/src/app.ts", name: "app.ts", kind: "file" }],
  });
});

test("the webview CSP refuses an inline script that has no nonce", async ({ page }) => {
  const cspErrors: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) cspErrors.push(m.text());
  });
  await boot(page);
  // The fake host bridge and the bundle carry the harness nonce. A fresh inline script does not,
  // so the production-style `script-src 'nonce-…'` must refuse it in a real browser.
  await page.evaluate(() => {
    const s = document.createElement("script");
    s.textContent = "window.__inlineRan = true";
    document.body.appendChild(s);
  });
  expect(await page.evaluate(() => (window as unknown as { __inlineRan?: boolean }).__inlineRan)).toBeUndefined();
  await expect.poll(() => cspErrors.length).toBeGreaterThan(0);
  expect(cspErrors.join("\n")).toMatch(/Content Security Policy|Refused to execute/);
});

test("a setup blocker replaces the welcome prompts with a first-run checklist", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "connection",
    status: "error",
    error: {
      kind: "startFailed",
      message: STRINGS["error.startFailed"],
      detail: "embedded host ENOENT",
      actions: ["install", "openSettings", "showLogs"],
    },
  });
  await expect(page.getByRole("heading", { name: STRINGS.setupTitle })).toBeVisible();
  await expect(page.locator(".setup-steps li.pending")).toHaveCount(1);
  await expect(page.locator(".setup-steps li.done")).toHaveCount(1);
  // The provider is not known before OpenCode starts: no tick for it.
  await expect(page.locator(".setup-steps li.todo")).toContainText(STRINGS.setupProvider);
  // The actual cause stays visible instead of hiding behind a collapsed "Details" toggle.
  await expect(page.locator(".banner-detail-inline")).toContainText("ENOENT");
  await expect(page.locator(".welcome-starter")).toHaveCount(0);
  await expect(page.locator(".banner-detail")).toHaveCount(0);
  await page.locator(".welcome.setup").getByRole("button", { name: STRINGS["action.install"] }).click();
  expect(await lastPosted(page, "action")).toMatchObject({ type: "action", id: "install" });
});

test("welcome starters only offer prompts the current editor context can satisfy", async ({ page }) => {
  await boot(page);
  await expect(page.locator(".welcome-starter")).toHaveCount(4);
  await host(page, { type: "context", items: [] });
  // With no editor open there are still questions about the whole project.
  await expect(page.locator(".welcome-starter")).toHaveCount(2);
  await expect(page.locator(".welcome-starters")).toContainText(STRINGS.starterAvailabilityHint);
  await page.getByRole("button", { name: STRINGS.starterProject }).click();
  await expect(page.getByRole("textbox", { name: STRINGS.inputLabel })).toHaveValue(STRINGS.starterProject);
});

test("the welcome screen opens on its first line in a short view", async ({ page }) => {
  await page.setViewportSize({ width: 300, height: 420 });
  await boot(page);
  await expect(page.locator(".welcome-starter")).toHaveCount(4);
  await page.waitForTimeout(100);
  expect(await page.locator(".conversation").evaluate((el) => [el.scrollHeight > el.clientHeight, el.scrollTop])).toEqual([true, 0]);
});

test("the composer stays on screen whatever is docked above it", async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 500 });
  await boot(page);
  const id = "ses_docked";
  const todos = Array.from({ length: 8 }, (_, i) => ({ content: `Step ${i}`, status: i ? "pending" : "in_progress" }));
  await host(page, {
    type: "session",
    session: {
      id,
      busy: true,
      messages: [
        { id: "u", type: "user", text: "Go", time: { created: 1 } },
        {
          id: "a",
          type: "assistant",
          time: { created: 2 },
          content: [
            { type: "tool", id: "t", name: "todowrite", state: { status: "completed", input: { todos }, content: [], metadata: {} } },
          ],
        },
      ],
      permissions: [
        {
          id: "p",
          sessionID: id,
          action: "edit",
          resources: ["a.ts"],
          save: ["*"],
          metadata: {
            files: [{ file: "a.ts", patch: `@@ -1,0 +1,30 @@\n${"+line\n".repeat(30)}`, additions: 30, deletions: 0, status: "modified" }],
          },
        },
      ],
      forms: [],
    },
  } as never);
  await host(page, {
    type: "inbox",
    items: [1, 2, 3].map((i) => ({ id: `q${i}`, type: "user", delivery: "queue", payload: { text: `Queued ${i}` }, time: {} })),
  } as never);
  await expect(page.locator(".panel.inbox")).toBeVisible();
  await expect(page.locator(".attention-overlay")).toBeVisible();
  await expect(page.getByRole("button", { name: STRINGS.stop })).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".attention-overlay .card-actions button").first()).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.querySelector(".app")!.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);
});

test("in a panel as short as VS Code's bottom one, a request and Stop are both on screen", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 300 });
  await boot(page);
  const id = "ses_short";
  const request = { id: "p", sessionID: id, action: "shell", resources: ["npm test"], save: ["npm *"], metadata: {} };
  const messages = [{ id: "u", type: "user", text: "Go", time: { created: 1 } }];
  await host(page, { type: "session", session: { id, busy: true, messages, permissions: [request], forms: [] } } as never);
  await expect(page.locator(".attention-overlay .card-actions button").first()).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: STRINGS.stop })).toBeInViewport({ ratio: 1 });

  await host(page, { type: "session", session: { id, busy: false, messages, permissions: [], forms: [] } } as never);
  await page.getByRole("textbox", { name: STRINGS.inputLabel }).fill("line\n".repeat(20));
  await expect(page.getByRole("button", { name: STRINGS.send, exact: true })).toBeInViewport({ ratio: 1 });
});

test("a long tooltip stays inside a narrow view", async ({ page }) => {
  await page.setViewportSize({ width: 240, height: 700 });
  await boot(page);
  // These buttons move once the context percentage shows up next to them.
  for (const button of [page.locator(".auto-approve"), page.locator(".fork")]) {
    await button.hover();
    const [left, right] = await button.evaluate((el) => {
      const tip = getComputedStyle(el, "::after");
      const end = el.getBoundingClientRect().right - parseFloat(tip.right);
      return [end - parseFloat(tip.width), end];
    });
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(240);
  }
});

test("a checklist in a reply shows what is done and what is not", async ({ page }) => {
  await boot(page);
  await host(page, {
    type: "session",
    session: {
      id: "ses_tasks",
      busy: false,
      messages: [
        { id: "u", type: "user", text: "Status?", time: { created: 1 } },
        {
          id: "a",
          type: "assistant",
          time: { created: 2, completed: 3 },
          content: [{ type: "text", text: "- [x] fixed\n- [ ] released" }],
          finish: "stop",
        },
      ],
      permissions: [],
      forms: [],
    },
  } as never);
  await expect(page.locator(".md li")).toHaveText([/☑\s+fixed/, /☐\s+released/]);
  // Copying confirms it, then the button goes back to its name.
  await page.locator(".msg.assistant").hover();
  await page.locator(".copy-response").click();
  await expect(page.locator(".copy-response")).toHaveAttribute("aria-label", STRINGS.copied);
  await expect(page.locator(".copy-response")).toHaveAttribute("aria-label", STRINGS.copyResponse);
});

test("a draft keeps its full height when the view gets narrower", async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 700 });
  await boot(page);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("a prompt that wraps on more lines ".repeat(5));
  await page.setViewportSize({ width: 280, height: 700 });
  await expect.poll(() => input.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
});

test("compaction and user shells show their real state, background output is expandable", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: "ses_states_ui", busy: false, messages: [], permissions: [], forms: [] } });
  await host(page, {
    type: "event",
    event: { type: "session.compaction.started", data: { sessionID: "ses_states_ui", reason: "auto" } } as ServerEvent,
  });
  await expect(page.locator(".notice").filter({ hasText: STRINGS.compacting })).toBeVisible();
  await host(page, {
    type: "event",
    event: {
      type: "session.compaction.failed",
      data: { sessionID: "ses_states_ui", error: { type: "api", message: "context too large" } },
    } as ServerEvent,
  });
  await expect(page.locator(".notice.error").filter({ hasText: STRINGS.compactionFailed })).toContainText("context too large");

  await host(page, {
    type: "event",
    event: {
      type: "session.shell.started",
      data: { sessionID: "ses_states_ui", shell: { id: "sh_ui", status: "running", command: "npm test" } },
    } as ServerEvent,
  });
  await expect(page.locator(".notice").filter({ hasText: STRINGS.userShell })).toContainText("npm test");

  await host(page, {
    type: "event",
    event: {
      type: "session.inbox.enqueued",
      data: {
        sessionID: "ses_states_ui",
        item: {
          type: "synthetic",
          payload: {
            text: '<background-result kind="shell" id="sh_bg" state="completed" command="check">line one\nline two</background-result>',
          },
        },
      },
    } as ServerEvent,
  });
  const result = page.locator(".notice").filter({ hasText: STRINGS.backgroundResult });
  await expect(result.locator("details")).toContainText("line one");
});

test("a server idle settles a pending step instead of leaving three dots pulsing", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: S1, busy: false, messages: [], permissions: [], forms: [] } });
  await host(page, {
    type: "event",
    event: {
      type: "session.step.started",
      created: 1200,
      data: { sessionID: S1, assistantMessageID: "pending-1", agent: "build" },
    } as ServerEvent,
  });
  const dots = page.locator(".conversation .typing");
  await expect(dots).toBeVisible();

  // No `session.execution.*` terminal event arrives (e.g. dropped after a reconnect); only the
  // server's idle remains. It must close the card the same way a local idle does.
  await host(page, {
    type: "event",
    event: { type: "session.status", created: 1300, data: { sessionID: S1, status: { type: "idle" } } } as ServerEvent,
  });
  await expect(dots).toHaveCount(0);
});

test("a background job card can stop the job", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: "ses_jobs_stop", busy: false, messages: [], permissions: [], forms: [] } });
  await host(page, {
    type: "jobs",
    jobs: [{ id: "job-9", sessionID: "ses_jobs_stop", kind: "shell", status: "running", command: "npm run build", started: 1 }],
  });
  await page.getByRole("button", { name: `${STRINGS.cancelJob}: npm run build` }).click();
  expect(await lastPosted(page, "cancelJob")).toEqual({ type: "cancelJob", id: "job-9" });
});

test("tools & permissions lists MCP servers and revokes saved permissions", async ({ page }) => {
  await boot(page);
  // The chat header has session actions only: the panel opens from the view's title bar.
  await expect(page.locator(".header").getByRole("button", { name: STRINGS.toolsPanel })).toHaveCount(0);
  await host(page, { type: "openTools" });
  const panel = page.getByRole("dialog", { name: STRINGS.toolsPanel });
  await expect(panel).toBeVisible();
  await expect.poll(() => lastPosted(page, "toolsPanel")).toEqual({ type: "toolsPanel" });
  await expect(panel).toContainText(STRINGS.toolsLoading);

  await host(page, {
    type: "toolsPanel",
    mcp: [
      { name: "github", title: "GitHub", status: "connected" },
      { name: "db", status: "failed", error: "connect ECONNREFUSED 127.0.0.1:5432" },
      { name: "linear", status: "needs_auth", error: "Sign in required" },
    ],
    permissions: [{ id: "per_1", action: "shell", resource: "npm test", created: Date.now() }],
  });
  await expect(panel.locator(".mcp-dot.connected")).toHaveCount(1);
  await expect(panel).toContainText("ECONNREFUSED");
  await page.screenshot({ path: join(SHOTS, "tools-panel-dark.png") });

  await panel.getByRole("button", { name: `${STRINGS.mcpDisconnect}: GitHub` }).click();
  expect(await lastPosted(page, "setMcpConnected")).toEqual({ type: "setMcpConnected", server: "github", connected: false });
  await panel.getByRole("button", { name: `${STRINGS.mcpConnect}: db` }).click();
  expect(await lastPosted(page, "setMcpConnected")).toEqual({ type: "setMcpConnected", server: "db", connected: true });
  await panel.getByRole("button", { name: `${STRINGS.revokePermission}: shell npm test` }).click();
  expect(await lastPosted(page, "removeSavedPermission")).toEqual({ type: "removeSavedPermission", id: "per_1" });

  await host(page, { type: "toolsPanel", mcp: null, permissions: [] });
  await expect(panel).toContainText(STRINGS.mcpUnavailable);
  await expect(panel).toContainText(STRINGS.savedPermissionsNone);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
});

test("the headless browser is turned on from the panel, which says what it can reach", async ({ page }) => {
  await boot(page);
  await host(page, { type: "openTools" });
  const panel = page.getByRole("dialog", { name: STRINGS.toolsPanel });
  const section = panel.getByRole("region", { name: STRINGS.browser });
  const show = (browser: Extract<HostMessage, { type: "toolsPanel" }>["browser"]) =>
    host(page, { type: "toolsPanel", mcp: [], permissions: [], plugins: [], browser });
  await show({ enabled: false, hosts: [] });
  await expect(section).toContainText(STRINGS.browserOff);
  await page.screenshot({ path: join(SHOTS, "tools-browser-off-dark.png") });
  await section.getByRole("button", { name: STRINGS.browserTurnOn }).click();
  expect(await lastPosted(page, "setBrowser")).toEqual({ type: "setBrowser", enabled: true });
  await show({ enabled: true, hosts: [], status: "pending" });
  await expect(section).toContainText(STRINGS.browserStarting);
  await show({ enabled: true, hosts: [], status: "connected" });
  await expect(section).toContainText(STRINGS.browserLocalOnly);
  await page.setViewportSize({ width: 280, height: 760 });
  expect(await section.locator(".browser-detail").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await show({ enabled: true, hosts: ["example.com"], status: "connected" });
  await expect(section).toContainText("localhost, example.com");
  await page.screenshot({ path: join(SHOTS, "tools-browser-on-dark.png") });
  await section.getByRole("button", { name: STRINGS.browserTurnOff }).click();
  expect(await lastPosted(page, "setBrowser")).toEqual({ type: "setBrowser", enabled: false });
  await show({ enabled: true, hosts: [], status: "failed", error: "npx was not found" });
  await expect(section).toContainText("npx was not found");
  await show(null);
  await expect(section).toHaveCount(0);
});

test("a screenshot is shown under its call, and a permission says which page it is about", async ({ page }) => {
  const csp = await boot(page);
  const png = readFileSync(join(__dirname, "../../media/icon.png")).toString("base64");
  const base = { sessionID: S1, assistantMessageID: "msg_shot" };
  const send = (type: string, data: Record<string, unknown>) => ({ type, data: { ...base, ...data } }) as unknown as ServerEvent;
  await openSession(page, S1, [
    send("session.step.started", { agent: "build", model: { id: "m", providerID: "p" } }),
    send("session.tool.input.started", { id: "shot", name: "headless_browser_take_screenshot" }),
    send("session.tool.called", { id: "shot", input: { type: "png" }, executed: false }),
    send("session.tool.success", {
      id: "shot",
      content: [
        { type: "text", text: "### Result" },
        { type: "file", uri: `data:image/png;base64,${png}`, mime: "image/png" },
      ],
    }),
    send("session.tool.input.started", { id: "nav", name: "headless_browser_navigate" }),
    send("session.tool.called", { id: "nav", input: { url: "http://localhost:3000/login" }, executed: false }),
  ]);
  const image = page.getByRole("img", { name: STRINGS.toolImage.replace("{0}", "headless_browser_take_screenshot") });
  await expect(image).toBeVisible();
  expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  expect((await image.boundingBox())!.height).toBeLessThanOrEqual(220);
  const request = {
    id: "per_nav",
    sessionID: S1,
    action: "headless_browser_navigate",
    resources: ["*"],
    save: ["*"],
    metadata: { input: { url: "http://localhost:3000/login" } },
    source: { type: "tool", messageID: "msg_shot", id: "nav" },
  };
  await host(page, { type: "event", event: { type: "permission.asked", data: request } as unknown as ServerEvent });
  await expect(page.locator(".card.permission")).toContainText("url: http://localhost:3000/login");
  await page.screenshot({ path: join(SHOTS, "tool-image-dark.png") });
  await page.setViewportSize({ width: 260, height: 760 });
  for (const header of await page.locator(".tool-header").all()) {
    expect(await header.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  }
  const button = page.locator(".tool-image");
  await button.click();
  expect(await lastPosted(page, "openImage")).toEqual({ type: "openImage", src: `data:image/png;base64,${png}` });
  // The base64 is never text on the page.
  expect(await page.locator("body").innerText()).not.toContain(png.slice(0, 60));
  expect(csp).toEqual([]);
});

test("the screenshots of a finished turn stay in sight before its answer, not the images it read", async ({ page }) => {
  await boot(page);
  const png = readFileSync(join(__dirname, "../../media/icon.png")).toString("base64");
  const base = { sessionID: S1 };
  let created = 1000;
  const send = (type: string, data: Record<string, unknown>) =>
    ({ type, created: (created += 100), data: { ...base, ...data } }) as unknown as ServerEvent;
  const picture = [{ type: "file", uri: `data:image/png;base64,${png}`, mime: "image/png" }];
  const call = (assistantMessageID: string, id: string, name: string, input: object) => [
    send("session.step.started", { assistantMessageID, agent: "build", model: { id: "m", providerID: "p" } }),
    send("session.tool.input.started", { assistantMessageID, id, name }),
    send("session.tool.called", { assistantMessageID, id, input, executed: false }),
    send("session.tool.success", { assistantMessageID, id, content: picture }),
    send("session.step.ended", {
      assistantMessageID,
      finish: "tool-calls",
      cost: 0,
      tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
    }),
  ];
  const last = { assistantMessageID: "msg_4" };
  await openSession(page, S1, [
    send("session.execution.started", {}),
    ...call("msg_1", "before", "headless_browser_take_screenshot", { type: "png" }),
    ...call("msg_2", "logo", "read", { filePath: "logo.png" }),
    ...call("msg_3", "after", "headless_browser_take_screenshot", { type: "png" }),
    send("session.step.started", { ...last, agent: "build", model: { id: "m", providerID: "p" } }),
    send("session.text.started", { ...last, ordinal: 0 }),
    send("session.text.delta", { ...last, ordinal: 0, delta: "The button is visible now." }),
  ]);
  const pictures = page.locator(".turn-pictures img");
  await expect(page.locator(".conversation")).toContainText("The button is visible now.");
  await expect(pictures).toHaveCount(0);
  await host(page, { type: "event", event: send("session.text.ended", { ...last, ordinal: 0, text: "The button is visible now." }) });
  await host(page, { type: "event", event: send("session.execution.succeeded", {}) });
  await expect(pictures).toHaveCount(2);
  await expect(page.locator(".tool-image")).toHaveCount(2); // the steps are closed
  await expect(pictures.first()).toBeVisible();
  const answer = (await page.getByText("The button is visible now.").boundingBox())!;
  const picture1 = (await pictures.first().boundingBox())!;
  expect(picture1.y + picture1.height).toBeLessThan(answer.y);
  expect(picture1.y).toBeGreaterThan((await page.locator(".step-fold-header, .work-fold").first().boundingBox())!.y);
  await page.screenshot({ path: join(SHOTS, "turn-pictures-dark.png") });
  await page.setViewportSize({ width: 260, height: 760 });
  await page.locator(".turn-pictures .tool-image").first().click();
  expect((await lastPosted(page, "openImage"))?.type).toBe("openImage");
  expect(await page.locator(".conversation").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test("a changed OpenCode config offers a reload; the tools panel lists and updates plugins", async ({ page }) => {
  await boot(page);
  await host(page, { type: "configChanged", changed: true });
  const banner = page.locator(".banner", { hasText: STRINGS.configChanged });
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: STRINGS.reloadConfig }).click();
  expect(await lastPosted(page, "reloadConfig")).toEqual({ type: "reloadConfig" });
  await host(page, { type: "configChanged", changed: false });
  await expect(banner).toHaveCount(0);

  await host(page, { type: "openTools" });
  const panel = page.getByRole("dialog", { name: STRINGS.toolsPanel });
  await host(page, {
    type: "toolsPanel",
    mcp: [],
    permissions: [],
    plugins: [
      { name: "opencode-wakatime", kind: "package", status: "active", version: "1.2.0", outdated: true },
      { name: "opencode-notify", kind: "package", status: "active", version: "0.4.1", outdated: true },
      { name: "/repo/.opencode/plugin/lint.ts", kind: "local", status: "failed", error: "SyntaxError: Unexpected token" },
    ],
  });
  await expect(panel).toContainText("SyntaxError");
  await page.screenshot({ path: join(SHOTS, "tools-plugins-dark.png") });
  await panel.getByRole("button", { name: `${STRINGS.updatePlugin}: opencode-wakatime` }).click();
  expect(await lastPosted(page, "updatePlugins")).toEqual({ type: "updatePlugins", targets: ["opencode-wakatime"] });
  // Busy until the host sends the refreshed list.
  await expect(panel.getByRole("button", { name: STRINGS.updateAllPlugins })).toBeDisabled();
  await host(page, {
    type: "toolsPanel",
    mcp: [],
    permissions: [],
    plugins: [{ name: "opencode-notify", kind: "package", status: "active", outdated: true }],
  });
  await panel.getByRole("button", { name: STRINGS.checkPluginUpdates }).click();
  expect(await lastPosted(page, "checkPlugins")).toEqual({ type: "checkPlugins" });
  await panel.getByRole("button", { name: STRINGS.reloadConfig }).click();
  expect(await lastPosted(page, "reloadConfig")).toEqual({ type: "reloadConfig" });
});

test("a /btw side question shows its answer outside the conversation", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: S1, busy: false, messages: [], permissions: [], forms: [] } });
  const aside = { id: "aside-1", sessionId: S1, question: "what does X mean?" };
  await host(page, { type: "aside", aside: { ...aside, state: "loading" } });
  const card = page.getByRole("complementary", { name: STRINGS.asideTitle });
  await expect(card).toContainText("what does X mean?");
  await expect(card.locator(".typing")).toBeVisible();
  await host(page, { type: "aside", aside: { ...aside, state: "done", text: "**X** is the cache key.", cost: 0.0021 } });
  await expect(card).toHaveCount(1);
  await expect(card.locator("strong", { hasText: "X" })).toBeVisible();
  await expect(card).toContainText("$0.0021");
  await expect(page.locator(".msg.user")).toHaveCount(0);
  await page.screenshot({ path: join(SHOTS, "aside-dark.png") });
  // Asides belong to their session.
  await host(page, { type: "session", session: { id: S2, busy: false, messages: [], permissions: [], forms: [] } });
  await expect(card).toHaveCount(0);
  await host(page, { type: "session", session: { id: S1, busy: false, messages: [], permissions: [], forms: [] } });
  await card.getByRole("button", { name: STRINGS.dismiss }).click();
  await expect(card).toHaveCount(0);
});

test("live jobs show a waiting card and synthetics show a compact notice", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: "ses_jobs_ui", busy: false, messages: [], permissions: [], forms: [] } });
  await host(page, {
    type: "jobs",
    jobs: [{ id: "job-1", sessionID: "ses_jobs_ui", kind: "codemode", status: "running", title: "Analyze project", started: 1 }],
  });
  const card = page.locator(".waiting-shell");
  await expect(card).toContainText(STRINGS.jobCodemode);
  await expect(card).toContainText("Analyze project");
  await expect(card.locator(".waiting-shell-open")).toHaveCount(0);
  await host(page, {
    type: "jobs",
    jobs: [
      {
        id: "job-2",
        sessionID: "ses_jobs_ui",
        kind: "subagent",
        status: "running",
        title: "Find code",
        childSessionID: "ses_child_job",
        started: 2,
      },
    ],
  });
  await expect(card).toContainText(STRINGS.jobSubagent);
  await expect(card.locator(".waiting-shell-elapsed")).toBeVisible();
  await expect(card.locator(".waiting-shell-open")).toHaveAttribute("aria-label", STRINGS.openSubagent);
  await host(page, { type: "jobs", jobs: [] });
  await expect(card).toHaveCount(0);

  await host(page, {
    type: "event",
    event: {
      type: "session.synthetic",
      data: { sessionID: "ses_jobs_ui", text: "<goal>Keep working on the release</goal>\nsecond line", metadata: { resume: false } },
    } as ServerEvent,
  });
  const note = page.locator(".notice").filter({ hasText: STRINGS.syntheticNotice });
  await expect(note).toContainText("Keep working on the release");
  await expect(note.locator("details")).toHaveCount(1);
  await expect(note.locator("details")).toContainText("<goal>");
});

test("a background shell keeps the chat visibly waiting until its result arrives", async ({ page }) => {
  await boot(page);
  const shellMessage: SessionMessage = {
    id: "msg-shell",
    type: "assistant",
    agent: "build",
    model: { id: "m", providerID: "p" },
    time: { created: 1, completed: 2 },
    content: [
      {
        type: "tool",
        id: "tool-shell",
        name: "shell",
        state: {
          status: "completed",
          input: { command: "npm run check", background: true },
          content: [{ type: "text", text: "Command moved to the background" }],
          metadata: { shellID: "sh_1", status: "running" },
        },
      },
    ],
  };
  await host(page, {
    type: "session",
    session: { id: "ses_bg", busy: false, messages: [shellMessage], permissions: [], forms: [] },
  });
  await expect(page.locator(".waiting-shell")).toBeVisible();
  await expect(page.locator(".waiting-shell")).toContainText("npm run check");
  await expect(page.locator(".waiting-shell-row .waiting-shell-elapsed")).toBeVisible();
  await expect(page.locator(".drop-hint-waiting")).toContainText(STRINGS.waitingForShellHint);
  // "Show in chat" unfolds the step holding the call and points at it.
  await page.locator(".waiting-shell-row").getByRole("button", { name: STRINGS.showInChat }).click();
  await expect(page.locator('[data-tool-id="tool-shell"]').first()).toBeVisible();
  await expect(page.locator(".revealed")).toHaveCount(1);

  await host(page, {
    type: "event",
    event: {
      type: "session.inbox.enqueued",
      data: {
        sessionID: "ses_bg",
        item: {
          id: "bg-1",
          type: "synthetic",
          delivery: "steer",
          payload: {
            text: '<background-result kind="shell" id="sh_1" state="completed" command="npm run check">all checks passed</background-result>',
          },
        },
      },
    } as ServerEvent,
  });
  await expect(page.locator(".waiting-shell")).toHaveCount(0);
  await expect(page.locator(".notice").filter({ hasText: STRINGS.backgroundResult })).toContainText("all checks passed");
});

test("answered side questions survive a rebuilt view; one still loading does not", async ({ page }) => {
  await boot(page);
  await host(page, { type: "session", session: { id: S1, busy: false, messages: [], permissions: [], forms: [] } });
  await host(page, { type: "aside", aside: { id: "aside-1", sessionId: S1, question: "kept?", state: "done", text: "Yes, kept." } });
  await host(page, { type: "aside", aside: { id: "aside-2", sessionId: S1, question: "pending?", state: "loading" } });
  const cards = page.getByRole("complementary", { name: STRINGS.asideTitle });
  await expect(cards).toHaveCount(2);
  const saved = await page.evaluate(() => (window as unknown as { __lastState: unknown }).__lastState);

  await page.addInitScript((state) => ((window as unknown as { __initialState: unknown }).__initialState = state), saved);
  await boot(page);
  await host(page, { type: "session", session: { id: S1, busy: false, messages: [], permissions: [], forms: [] } });
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText("Yes, kept.");
  // Dismissing it forgets it for the next rebuild as well.
  await cards.getByRole("button", { name: STRINGS.dismiss }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __lastState?: { asides?: unknown[] } }).__lastState?.asides ?? []))
    .toEqual([]);
});

test("steps the user opened stay open in a rebuilt view", async ({ page }) => {
  const sid = "ses_fold_saved";
  const base = { sessionID: sid };
  const events: ServerEvent[] = [
    { type: "session.inbox.enqueued", created: 1000, data: { ...base, inboxID: "u1", item: { type: "user", payload: { text: "do it" } } } },
    { type: "session.execution.started", created: 1010, data: base },
    { type: "session.step.started", created: 1100, data: { ...base, assistantMessageID: "m1", agent: "build" } },
    { type: "session.reasoning.ended", created: 1120, data: { ...base, assistantMessageID: "m1", ordinal: 0, text: "thinking hard" } },
    { type: "session.text.ended", created: 1140, data: { ...base, assistantMessageID: "m1", ordinal: 0, text: "the answer" } },
    { type: "session.step.ended", created: 1150, data: { ...base, assistantMessageID: "m1", finish: "stop" } },
    { type: "session.execution.succeeded", created: 1300, data: base },
  ];
  await boot(page);
  await openSession(page, sid, events);
  const header = page.locator(".step-block .step-fold-header").first();
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await header.click();
  await expect(page.locator(".conversation")).toContainText("thinking hard");
  const lastState = () => page.evaluate(() => (window as unknown as { __lastState?: { folds?: unknown } }).__lastState);
  await expect.poll(async () => (await lastState())?.folds).toBeTruthy();
  const saved = await lastState();

  await page.addInitScript((state) => ((window as unknown as { __initialState: unknown }).__initialState = state), saved);
  await boot(page);
  await openSession(page, sid, events);
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".conversation")).toContainText("thinking hard");

  // Another session starts from its own defaults.
  await openSession(
    page,
    "ses_other",
    events.map((e) => ({ ...e, data: { ...(e.data as object), sessionID: "ses_other" } })),
  );
  await expect(header).toHaveAttribute("aria-expanded", "false");
});

test("a finished !command keeps its card with the exit code and its output", async ({ page }) => {
  await boot(page);
  const sid = "ses_shell_card";
  const base = { sessionID: sid };
  await openSession(page, sid, [
    { type: "session.shell.started", created: 1000, data: { ...base, shell: { id: "sh_1", status: "running", command: "npm test" } } },
  ]);
  await expect(page.locator(".notice")).toContainText(`${STRINGS.userShell}: npm test`);
  // A command such as a dev server never ends by itself.
  const stop = page.locator(".notice").getByRole("button", { name: `${STRINGS.cancelJob}: npm test` });
  await stop.click();
  expect((await posted(page)).filter((m) => m.type === "stopShell")).toEqual([{ type: "stopShell", id: "sh_1" }]);
  await host(page, {
    type: "event",
    event: {
      type: "session.shell.ended",
      created: 1500,
      data: { ...base, shell: { id: "sh_1", status: "exited", exit: 1, command: "npm test" }, output: { output: "1 failing\n" } },
    },
  });
  await expect(stop).toHaveCount(0);
  const card = page.locator(".notice.error");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(STRINGS.shellExited.replace("{0}", "1"));
  await expect(card.locator("code")).toHaveText("npm test");
  await card.getByText(STRINGS.shellOutput).click();
  await expect(card.locator("pre")).toHaveText("1 failing");
  await expect(page.locator(".notice")).toHaveCount(1);
});

test("the support prompt answers once, through the host, and honours Don't ask again", async ({ page }) => {
  await boot(page);
  await host(page, { type: "supportPrompt" });
  const dialog = page.getByRole("dialog", { name: STRINGS.supportTitle });
  await expect(dialog).toBeVisible();
  // The free action comes first and takes the focus.
  await expect(page.getByRole("button", { name: STRINGS.supportStar })).toBeFocused();
  await page.getByRole("button", { name: STRINGS.supportStar }).click();
  await expect(dialog).toHaveCount(0);
  expect(await lastPosted(page, "supportPrompt")).toEqual({ type: "supportPrompt", action: "star", never: false });

  // Escape is "later"…
  await host(page, { type: "supportPrompt" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await lastPosted(page, "supportPrompt")).toEqual({ type: "supportPrompt", action: "later", never: false });

  // …unless "Don't ask again" is ticked.
  await host(page, { type: "supportPrompt" });
  await page.getByRole("checkbox", { name: STRINGS.supportNever }).check();
  await page.getByRole("button", { name: STRINGS.supportLater, exact: true }).click();
  expect(await lastPosted(page, "supportPrompt")).toEqual({ type: "supportPrompt", action: "later", never: true });
  await expect(dialog).toHaveCount(0);

  // An action with the box ticked opens its link and still reports the choice.
  await host(page, { type: "supportPrompt" });
  await page.getByRole("checkbox", { name: STRINGS.supportNever }).check();
  await page.getByRole("button", { name: STRINGS.supportReview }).click();
  expect(await lastPosted(page, "supportPrompt")).toEqual({ type: "supportPrompt", action: "review", never: true });
});

test("a form is sent only when every required question has an answer", async ({ page }) => {
  await boot(page);
  const option = (label: string) => ({ value: label, label });
  const fields = [
    { key: "q0", type: "string", title: "Your name", required: true },
    { key: "q1", type: "multiselect", title: "Pick some", custom: true, options: [option("Alpha")] },
    { key: "q2", type: "string", title: "Why Alpha", when: [{ key: "q1", op: "eq", value: "Alpha" }] },
    { key: "q3", type: "string", title: "Colour", required: true, custom: true, options: [option("Red")] },
  ];
  const form = { id: "frm_rules", sessionID: S1, title: "Questions", metadata: {}, fields };
  await host(page, { type: "session", session: { id: S1, busy: true, messages: [], permissions: [], forms: [form] } } as HostMessage);
  const overlay = page.locator(".attention-overlay");
  const next = overlay.getByRole("button", { name: STRINGS.attentionNext });
  const submit = overlay.getByRole("button", { name: STRINGS.submit });

  // Walk past the first question, then try to send from the last one: a custom choice needs its text.
  await next.click();
  await next.click();
  await overlay.locator('input[type="radio"]').last().check();
  await expect(submit).toBeDisabled();
  await overlay.locator("input.text-input").fill("teal");
  await submit.click();
  await expect(overlay.getByText("Your name")).toBeVisible();
  expect(await lastPosted(page, "formReply")).toBeUndefined();

  // Enter moves to the next question instead of sending the form.
  await overlay.locator("input.text-input").fill("Ada");
  await page.keyboard.press("Enter");
  await expect(overlay.getByText("Pick some")).toBeVisible();
  expect(await lastPosted(page, "formReply")).toBeUndefined();

  // The conditional question comes up with the answer it depends on, and leaves with it.
  await expect(overlay.locator(".attention-count")).toHaveText("2 of 3");
  await overlay.getByLabel("Alpha").check();
  await expect(overlay.locator(".attention-count")).toHaveText("2 of 4");
  await overlay.getByLabel("Alpha").uncheck();
  await overlay.locator("input.text-input").fill("Gamma");
  await page.keyboard.press("Enter");
  await submit.click();
  expect(await lastPosted(page, "formReply")).toMatchObject({ answer: { q0: "Ada", q1: ["Gamma"], q3: "teal" } });
});

test("files and text given back for another chat wait in that chat", async ({ page }) => {
  await boot(page);
  const open = (id: string) => host(page, { type: "session", session: { id, busy: false, messages: [], permissions: [], forms: [] } });
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  const file = { uri: "file:///work/notes.md", name: "notes.md", kind: "file" as const };
  await open(S1);
  await input.fill("written later");
  await open(S2);
  await host(page, { type: "prefillDraft", sessionId: S1, text: "not sent", attachments: [file] });
  await expect.poll(async () => await lastPosted(page, "saveDraft")).toMatchObject({ sessionId: S1, text: "not sent\n\nwritten later" });
  await expect(input).toHaveValue("");
  await expect(page.locator(".composer").getByText("notes.md")).toHaveCount(0);
  await open(S1);
  await expect(input).toHaveValue("not sent\n\nwritten later");
  await expect(page.locator(".composer").getByText("notes.md")).toBeVisible();
  await input.fill("");
  await host(page, { type: "reverted", sessionId: S1, text: "again", attachments: [{ ...file, uri: "file:///work/b.md", name: "b.md" }] });
  await expect(input).toHaveValue("again");
  await expect(page.locator(".composer").getByText("b.md")).toBeVisible();
});

test("every skill named in a prompt is sent as a mention", async ({ page }) => {
  await boot(page);
  const skill = (id: string) => ({ id, name: id, description: id });
  await host(page, {
    type: "catalog",
    models: MODELS as never,
    agents: AGENTS as never,
    skills: [skill("one"), skill("two")],
  } as HostMessage);
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await input.fill("use /one and /two not /three");
  await page.getByRole("button", { name: STRINGS.send, exact: true }).click();
  expect(await lastPosted(page, "send")).toMatchObject({ text: "use @one and @two not /three" });
});

test("a step on a file with a long path opens that file, and the filter finds what grouped steps printed", async ({ page }) => {
  await boot(page);
  const path = `src/${"deeply-nested-folder/".repeat(9)}file.ts`;
  const tool = (id: string, name: string, input: Record<string, unknown>, text: string) => ({
    type: "tool" as const,
    id,
    name,
    state: { status: "completed" as const, input, content: [{ type: "text" as const, text }], metadata: {} },
    time: { created: 2 },
  });
  const messages = [
    { id: "u1", type: "user", text: "look", time: { created: 1 } },
    {
      id: "a1",
      type: "assistant",
      agent: "build",
      model: { id: "m", providerID: "p" },
      content: [tool("t1", "read", { filePath: path }, "needle-one"), tool("t2", "read", { filePath: "b.ts" }, "needle-two")],
      finish: "stop",
      time: { created: 2, completed: 3 },
    },
    { id: "i1", type: "idle", outcome: "succeeded", time: { created: 4 } },
  ];
  await host(page, { type: "session", session: { id: S1, busy: false, messages, permissions: [], forms: [] } } as HostMessage);
  await page.keyboard.press("Control+f");
  await page.getByRole("searchbox", { name: STRINGS.searchMessages }).fill("needle-two");
  // What was found inside a step is unfolded and marked, down to the output of the call.
  await expect(page.locator(".conversation mark", { hasText: "needle-two" })).toBeVisible();
  await page.getByRole("searchbox", { name: STRINGS.searchMessages }).fill("nested-folder");
  await page.locator(".conversation .file-open").first().click();
  expect(await lastPosted(page, "openToolFile")).toMatchObject({ path });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("while an input method composes a word, Enter and Escape act on the word only", async ({ page }) => {
  await boot(page);
  const compose = (locator: Locator, key: string) =>
    locator.evaluate((el, k) => {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, isComposing: true }));
    }, key);

  // Renaming a chat: Enter picks the candidate, it does not save half a title.
  await page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) }).click();
  const dialog = page.getByRole("dialog", { name: STRINGS.sessions });
  await dialog.getByRole("button", { name: `${STRINGS.renameSession}: Hello world reply` }).click();
  const title = dialog.getByRole("textbox", { name: STRINGS.sessionTitle });
  await title.fill("にほん");
  await compose(title, "Enter");
  await compose(title, "Escape");
  await expect(title).toHaveValue("にほん");
  expect(await lastPosted(page, "renameSession")).toBeUndefined();
  // Outside a word, Escape cancels the rename first and closes the list only the next time.
  await title.press("Escape");
  await expect(title).toHaveCount(0);
  await dialog.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Searching: Escape cancels the word, the search stays.
  await page.getByRole("button", { name: STRINGS.searchMessages }).click();
  const search = page.getByRole("searchbox", { name: STRINGS.searchMessages });
  await search.fill("にほん");
  await compose(search, "Escape");
  await expect(search).toHaveValue("にほん");
  await search.press("Escape");
  await expect(search).toHaveCount(0);

  // Writing the next prompt: Escape does not stop the reply in progress.
  await host(page, { type: "session", session: { id: S1, busy: true, messages: [], permissions: [], forms: [] } });
  const input = page.getByRole("textbox", { name: STRINGS.inputLabel });
  await expect(page.getByRole("log")).toHaveAttribute("aria-busy", "true");
  await compose(input, "Escape");
  expect(await lastPosted(page, "abort")).toBeUndefined();
  await input.press("Escape");
  expect(await lastPosted(page, "abort")).toBeDefined();
});
