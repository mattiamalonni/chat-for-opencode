import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixtures";
import type { HostMessage, SessionLayout, SessionSummary, WebviewMessage } from "../../src/shared/protocol";
import { STRINGS } from "../../src/shared/strings";

const HARNESS = "file://" + join(__dirname, "harness.html");
const SHOTS = join(__dirname, "screenshots");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WIDE = { width: 1000, height: 700 };
const NARROW = { width: 380, height: 760 };

async function host(page: Page, msg: HostMessage): Promise<void> {
  await page.evaluate((m) => window.postMessage(m, "*"), msg as unknown as Record<string, unknown>);
}

async function posted(page: Page, type: WebviewMessage["type"]): Promise<WebviewMessage[]> {
  const all = await page.evaluate(() => (window as unknown as { __posted: WebviewMessage[] }).__posted);
  return all.filter((m) => m.type === type);
}

const row = (id: string, title: string, updated: number, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id,
  title,
  updated,
  busy: false,
  needsInput: false,
  ...extra,
});

function sessions(): SessionSummary[] {
  const now = Date.now();
  // Noon-based dates keep the sections stable whatever time the suite runs at.
  const noon = new Date().setHours(12, 0, 0, 0);
  return [
    row("s1", "Refactor the cart totals", now),
    row("s2", "Add retry to the payment client", now - 1000, { busy: true }),
    row("s3", "Migrate the CI workflow to Node 24", now - 2000, { needsInput: true }),
    row("s4", "Why does the reducer drop events after a reconnect?", noon - DAY),
    row("s5", "Write tests for the parser", noon - DAY - HOUR, { error: "failed" }),
    row("s6", "Release notes draft", noon - 4 * DAY),
    row("s7", "Explore the plugin API", noon - 40 * DAY),
  ];
}

async function boot(page: Page, layout: SessionLayout = "side", theme: "dark" | "light" = "dark"): Promise<void> {
  await page.goto(HARNESS);
  if (theme === "light") await page.evaluate(() => document.getElementById("theme")!.setAttribute("href", "theme-light.css"));
  await expect.poll(async () => (await posted(page, "ready")).length).toBeGreaterThan(0);
  await host(page, { type: "init", strings: { ...STRINGS }, platform: "windows", folders: [], sessionLayout: layout });
  await host(page, { type: "connection", status: "connected" });
  await host(page, { type: "sessions", items: sessions(), hasMore: true });
  await openSession(page, "s1");
}

async function openSession(page: Page, id: string): Promise<void> {
  const title = sessions().find((s) => s.id === id)?.title;
  await host(page, { type: "session", session: { id, title, busy: false, messages: [], permissions: [], forms: [] } });
  await expect(page.locator(".session-title")).toHaveText(title!);
}

const column = (page: Page) => page.getByRole("complementary", { name: STRINGS.sessions });
const drawer = (page: Page) => page.getByRole("dialog", { name: STRINGS.sessions });
const trigger = (page: Page) => page.getByRole("button", { name: new RegExp(`^${STRINGS.sessions}:`) });
/** Search on top, then the rows, then archive · layout · delete all: the same in every form of the list. */
async function expectSharedLayout(list: Locator): Promise<void> {
  const top = (await list.locator(".session-search").boundingBox())!;
  const rows = (await list.locator(".session-scroll").boundingBox())!;
  const footer = (await list.locator(".session-footer").boundingBox())!;
  expect(top.y + top.height).toBeLessThanOrEqual(rows.y + 1);
  expect(rows.y + rows.height).toBeLessThanOrEqual(footer.y + 1);
  const labels = await list.locator(".session-footer button").evaluateAll((all) => all.map((b) => b.className.split(" ").at(-1)));
  expect(labels).toEqual(["session-archive-open", "session-layout-toggle", "session-delete-all"]);
}

const composer = (page: Page) => page.getByRole("textbox", { name: STRINGS.inputLabel });

test.describe("session column in a wide view", () => {
  test.use({ viewport: WIDE });

  test("sits beside the chat, grouped by state and date, without taking focus", async ({ page }) => {
    await boot(page);
    const side = column(page);
    await expect(side).toBeVisible();
    await expectSharedLayout(side);
    await expect(side.locator(".session-group-title")).toHaveText([
      STRINGS.sessionsActive,
      STRINGS.sessionsToday,
      STRINGS.sessionsYesterday,
      STRINGS.sessionsWeek,
      STRINGS.sessionsOlder,
    ]);
    // Blocked on the user comes before merely running.
    await expect(side.locator(".session-group").first().locator(".session-name")).toHaveText([
      "Migrate the CI workflow to Node 24",
      "Add retry to the payment client",
    ]);
    // The heading says the day: the row adds the time.
    await expect(side.locator("li", { hasText: "Why does the reducer" }).locator(".session-time")).toHaveText(/12:00/);
    await expect(side.locator(".session-filter")).not.toBeFocused();
    const list = (await side.boundingBox())!;
    const chat = (await page.locator(".app").boundingBox())!;
    expect(list.x).toBe(0);
    expect(chat.x).toBeGreaterThanOrEqual(list.width);
    expect(chat.x + chat.width).toBe(WIDE.width);
    await page.screenshot({ path: join(SHOTS, "session-side-dark.png") });
  });

  test("stays open when a chat is selected and marks the open one", async ({ page }) => {
    await boot(page);
    const side = column(page);
    await side.locator(".session-item", { hasText: "Release notes draft" }).click();
    expect((await posted(page, "selectSession")).at(-1)).toEqual({ type: "selectSession", id: "s6" });
    await openSession(page, "s6");
    await expect(side).toBeVisible();
    await expect(side.locator("li.current")).toHaveText(/Release notes draft/);
    await expect(composer(page)).toBeFocused();
    // A click in the conversation dismisses the menu, never the column.
    await page.locator(".conversation").click({ position: { x: 20, y: 200 } });
    await expect(side).toBeVisible();
  });

  test("the header trigger hides and shows it, and the choice survives a rebuilt view", async ({ page }) => {
    await boot(page);
    await expect(trigger(page)).toHaveAttribute("aria-expanded", "true");
    await trigger(page).click();
    await expect(column(page)).toHaveCount(0);
    await expect(trigger(page)).toHaveAttribute("aria-expanded", "false");
    const state = await page.evaluate(() => (window as unknown as { __lastState: { sessionSide?: unknown } }).__lastState);
    expect(state.sessionSide).toEqual({ hidden: true });

    await page.addInitScript((s) => ((window as unknown as { __initialState: unknown }).__initialState = s), state);
    await boot(page);
    await expect(column(page)).toHaveCount(0);
    await trigger(page).click();
    await expect(column(page).locator(".session-filter")).toBeFocused();
    expect((await posted(page, "refreshSessions")).length).toBe(1);
  });

  test("Ctrl+L moves focus in and out, arrows follow the displayed order, Escape clears then leaves", async ({ page }) => {
    await boot(page);
    const filter = column(page).locator(".session-filter");
    await page.keyboard.press("Control+l");
    await expect(filter).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(".session-item:focus")).toContainText("Migrate the CI workflow");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(".session-item:focus")).toContainText("Refactor the cart totals");
    await page.keyboard.press("Control+l");
    await expect(composer(page)).toBeFocused();
    await page.keyboard.press("Control+l");
    await filter.fill("release");
    await expect(column(page).locator(".session-item")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(filter).toHaveValue("");
    await expect(filter).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(composer(page)).toBeFocused();
    await expect(column(page)).toBeVisible();
  });

  test("resizes by dragging and from the keyboard, within its limits", async ({ page }) => {
    await boot(page);
    const handle = page.getByRole("separator", { name: STRINGS.resizeSessions });
    await expect(handle).toHaveAttribute("aria-valuenow", "260");
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + 3, 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 63, 300, { steps: 4 });
    await page.mouse.up();
    await expect(handle).toHaveAttribute("aria-valuenow", "320");
    // Released: moving the pointer no longer resizes.
    await page.mouse.move(box.x + 200, 300);
    await expect(handle).toHaveAttribute("aria-valuenow", "320");
    await handle.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(handle).toHaveAttribute("aria-valuenow", "304");
    await page.keyboard.press("End");
    await expect(handle).toHaveAttribute("aria-valuenow", "420");
    const state = await page.evaluate(() => (window as unknown as { __lastState: { sessionSide?: unknown } }).__lastState);
    expect(state.sessionSide).toEqual({ width: 420 });
    // Less room: the column gives way to the chat.
    await page.setViewportSize({ width: 700, height: 700 });
    await expect(handle).toHaveAttribute("aria-valuenow", "260");
    expect((await page.locator(".app").boundingBox())!.width).toBeGreaterThanOrEqual(439);
    await page.setViewportSize(WIDE);
    await expect(handle).toHaveAttribute("aria-valuenow", "420");
    await handle.dblclick();
    await expect(handle).toHaveAttribute("aria-valuenow", "260");
  });

  test("row actions appear on hover without covering the title", async ({ page }) => {
    await boot(page);
    const item = column(page).locator("li", { hasText: "Release notes draft" });
    await expect(item.locator(".session-actions")).toHaveCSS("opacity", "0");
    await item.hover();
    await expect(item.locator(".session-actions")).toHaveCSS("opacity", "1");
    const name = (await item.locator(".session-name").boundingBox())!;
    const actions = (await item.locator(".session-actions").boundingBox())!;
    expect(actions.y).toBeGreaterThanOrEqual(name.y + name.height - 2);
    await item.getByRole("button", { name: `${STRINGS.renameSession}: Release notes draft` }).click();
    // The form replaces the row's text, so it is looked up in the column.
    await expect(column(page).getByRole("textbox", { name: STRINGS.sessionTitle })).toBeFocused();
    await page.keyboard.press("Escape");
    await item.hover();
    await item.getByRole("button", { name: `${STRINGS.deleteSession}: Release notes draft` }).click();
    await item.getByRole("button", { name: STRINGS.deleteSession }).click();
    expect((await posted(page, "deleteSession")).at(-1)).toEqual({ type: "deleteSession", id: "s6" });
  });

  test("the list button switches between menu and column and saves the choice", async ({ page }) => {
    await boot(page, "menu");
    await expect(column(page)).toHaveCount(0);
    await trigger(page).click();
    await page.screenshot({ path: join(SHOTS, "session-menu-dark.png") });
    await drawer(page).getByRole("button", { name: STRINGS.sessionsToSide }).click();
    await expect(column(page).locator(".session-filter")).toBeFocused();
    await expect(drawer(page)).toHaveCount(0);
    expect((await posted(page, "setSessionLayout")).at(-1)).toEqual({ type: "setSessionLayout", layout: "side" });
    await column(page).getByRole("button", { name: STRINGS.sessionsToMenu }).click();
    await expect(column(page)).toHaveCount(0);
    await expect(drawer(page)).toBeVisible();
    expect((await posted(page, "setSessionLayout")).at(-1)).toEqual({ type: "setSessionLayout", layout: "menu" });
    // A change made in the settings or in another view arrives from the host.
    await host(page, { type: "sessionLayout", layout: "side" });
    await expect(column(page)).toBeVisible();
    await expect(drawer(page)).toHaveCount(0);
  });

  test("a view made narrow swaps the column for a closed drawer", async ({ page }) => {
    await boot(page);
    await page.setViewportSize(NARROW);
    await expect(column(page)).toHaveCount(0);
    await expect(drawer(page)).toHaveCount(0);
    await page.setViewportSize(WIDE);
    await expect(column(page)).toBeVisible();
  });

  test("light theme", async ({ page }) => {
    await boot(page, "side", "light");
    await column(page).locator("li", { hasText: "Write tests" }).hover();
    await page.screenshot({ path: join(SHOTS, "session-side-light.png") });
  });
});

test.describe("session drawer in a narrow view", () => {
  test.use({ viewport: NARROW });

  test("opens at full height over the chat and closes on selection, backdrop and Escape", async ({ page }) => {
    await boot(page);
    await expect(drawer(page)).toHaveCount(0);
    await trigger(page).click();
    await expect(drawer(page).locator(".session-filter")).toBeFocused();
    await expectSharedLayout(drawer(page));
    await expect(drawer(page).locator(".session-group-title").first()).toHaveText(STRINGS.sessionsActive);
    const box = (await drawer(page).boundingBox())!;
    expect(box.height).toBe(NARROW.height);
    expect(box.width).toBeLessThan(NARROW.width);
    await page.screenshot({ path: join(SHOTS, "session-drawer-dark.png"), animations: "disabled" });
    await page.mouse.click(NARROW.width - 10, 400);
    await expect(drawer(page)).toHaveCount(0);

    await page.keyboard.press("Control+l");
    await expect(drawer(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer(page)).toHaveCount(0);
    await expect(composer(page)).toBeFocused();

    await page.keyboard.press("Control+l");
    await drawer(page).locator(".session-item", { hasText: "Release notes draft" }).click();
    await openSession(page, "s6");
    await expect(drawer(page)).toHaveCount(0);
  });

  test("does not scroll sideways", async ({ page }) => {
    await boot(page);
    await trigger(page).click();
    const scroll = drawer(page).locator(".session-scroll");
    expect(await scroll.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  });
});

test.describe("session menu", () => {
  test.use({ viewport: NARROW });

  test("a long title shrinks instead of pushing the header's buttons to a second row", async ({ page }) => {
    await boot(page, "menu");
    const title = "Why does the reducer drop events after a reconnect to the server?";
    await host(page, { type: "session", session: { id: "s1", title, busy: true, messages: [], permissions: [], forms: [] } });
    await expect(page.locator(".session-title")).toHaveText(title);
    const button = (await trigger(page).boundingBox())!;
    const plus = (await page.locator(".new-session").boundingBox())!;
    expect(Math.abs(button.y + button.height / 2 - (plus.y + plus.height / 2))).toBeLessThanOrEqual(2);
    expect(plus.x + plus.width).toBeLessThanOrEqual(NARROW.width);
  });

  for (const theme of ["dark", "light"] as const) {
    test(`keeps rows to a title and a time, with actions on demand (${theme})`, async ({ page }) => {
      await boot(page, "menu", theme);
      await trigger(page).click();
      const menu = drawer(page);
      await expect(menu.locator(".session-filter")).toBeFocused();
      await expectSharedLayout(menu);
      await expect(menu.locator(".session-group-title").first()).toHaveText(STRINGS.sessionsActive);
      // The header right above already has this button.
      await expect(menu.getByRole("button", { name: STRINGS.newSession })).toHaveCount(0);

      const item = menu.locator("li", { hasText: "Release notes draft" });
      await expect(item.locator(".session-actions")).toHaveCSS("opacity", "0");
      await expect(item.locator(".session-time")).toBeVisible();
      await item.hover();
      await expect(item.locator(".session-actions")).toHaveCSS("opacity", "1");
      await expect(item.locator(".session-time")).toBeHidden();
      const name = (await item.locator(".session-name").boundingBox())!;
      const actions = (await item.locator(".session-actions").boundingBox())!;
      expect(name.x + name.width).toBeLessThanOrEqual(actions.x + 1);
      await page.screenshot({ path: join(SHOTS, `session-menu-narrow-${theme}.png`) });

      // A long list scrolls between the filter and the footer, which stay in place.
      await host(page, { type: "sessions", items: Array.from({ length: 40 }, (_, i) => row(`x${i}`, `Chat ${i}`, Date.now() - i)) });
      const box = (await menu.boundingBox())!;
      const footer = (await menu.locator(".session-footer").boundingBox())!;
      expect(footer.y + footer.height).toBeLessThanOrEqual(box.y + box.height);
      expect(await menu.locator(".session-scroll").evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    });
  }
});
