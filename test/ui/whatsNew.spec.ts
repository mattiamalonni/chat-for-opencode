import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { test } from "./fixtures";
import type { WhatsNewHostMessage, WhatsNewText, WhatsNewWebviewMessage } from "../../src/shared/protocol";

const HARNESS = "file://" + join(__dirname, "whatsNew-harness.html");

const TEXT: WhatsNewText = {
  title: "Chat for OpenCode",
  subtitle: "Version 0.6.3",
  tabWhatsNew: "What's New",
  tabAbout: "About",
  whatsNewIntro: "The latest changes, newest first.",
  latest: "Latest",
  newSinceUpdate: "New for you",
  empty: "No release notes are available.",
  fullChangelog: "Full changelog on GitHub",
  showOnUpdate: "Show this page after the next update",
  showOnUpdateHint: "Reopen it from the … menu.",
  aboutDetails: "Details",
  aboutLinks: "Links",
  copyDetails: "Copy details",
  copied: "Copied",
};

const INIT: WhatsNewHostMessage = {
  type: "init",
  tab: "whatsNew",
  text: TEXT,
  releases: [
    {
      version: "0.6.3",
      date: "2026-12-02",
      entries: ["- **Compact from the header:** the button moved, see [docs](https://example.test/docs)."],
    },
    { version: "0.6.2", date: "2026-12-01", entries: ["- **Older change:** `code` and\n  a second line."] },
    { version: "0.6.1", date: "2026-11-30", entries: ["- **Already seen:** before the update."] },
  ],
  since: "0.6.1",
  changelogUrl: "https://example.test/CHANGELOG.md",
  showOnUpdate: true,
  about: {
    description: "Unofficial chat for OpenCode.",
    details: [
      { label: "Version", value: "0.6.3" },
      { label: "Bundled OpenCode", value: "2.4.3" },
    ],
    links: [{ label: "Report an issue", url: "https://example.test/issues" }],
    support: {
      title: "Support the project",
      text: "Free and open source.",
      actions: [
        { label: "Sponsor on GitHub", url: "https://example.test/sponsors", primary: true },
        { label: "Leave a review", url: "https://example.test/review" },
      ],
    },
    notice: "Not affiliated with the OpenCode team.",
  },
};

async function host(page: Page, msg: WhatsNewHostMessage): Promise<void> {
  await page.evaluate((m) => window.postMessage(m, "*"), msg as unknown as Record<string, unknown>);
}

async function posted(page: Page): Promise<WhatsNewWebviewMessage[]> {
  return page.evaluate(() => (window as unknown as { __posted: WhatsNewWebviewMessage[] }).__posted);
}

test.beforeEach(async ({ page }) => {
  await page.goto(HARNESS);
  // The real host answers `ready`; the listener is registered in an effect, after the first paint.
  await expect.poll(async () => (await posted(page)).length).toBeGreaterThan(0);
  await host(page, INIT);
  await expect(page.getByRole("heading", { name: TEXT.title })).toBeVisible();
});

test("asks for its content, then lists releases with titled entries", async ({ page }) => {
  expect((await posted(page))[0]).toEqual({ type: "ready" });
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["0.6.3", "0.6.2", "0.6.1"]);
  await expect(page.getByRole("heading", { name: "Compact from the header" })).toBeVisible();
  await expect(page.locator(".wn-entry-body code")).toHaveText("code");
  await expect(page.locator(".wn-entry-body").first()).toContainText("The button moved");
  await expect(page.locator(".wn-entry-body").nth(1)).toHaveText("code and a second line.");
  // Only the newest release is "Latest"; only releases after `since` are "New for you".
  await expect(page.locator(".wn-badge--accent")).toHaveCount(1);
  await expect(page.locator(".wn-badge", { hasText: TEXT.newSinceUpdate })).toHaveCount(2);
});

test("the checkbox posts the setting and follows host updates", async ({ page }) => {
  const box = page.getByRole("checkbox", { name: TEXT.showOnUpdate });
  await expect(box).toBeChecked();
  await box.uncheck();
  expect((await posted(page)).at(-1)).toEqual({ type: "setShowOnUpdate", value: false });
  await host(page, { type: "showOnUpdate", value: true });
  await expect(box).toBeChecked();
});

test("links open through the host, and only once", async ({ page }) => {
  // VS Code's webview frame opens any clicked `<a href>` from a window "click" listener that
  // ignores preventDefault(); a click reaching it would open the page a second time.
  await page.evaluate(() => {
    const w = window as unknown as { __windowLinkClicks: number };
    w.__windowLinkClicks = 0;
    window.addEventListener("click", (e) => {
      if ((e.target as Element).closest("a")) w.__windowLinkClicks++;
    });
  });
  await page.getByRole("link", { name: "docs" }).click();
  expect((await posted(page)).at(-1)).toEqual({ type: "openLink", href: "https://example.test/docs" });
  await page.getByRole("link", { name: /Full changelog/ }).click();
  expect((await posted(page)).at(-1)).toEqual({ type: "openLink", href: "https://example.test/CHANGELOG.md" });
  await page.getByRole("tab", { name: TEXT.tabAbout }).click();
  await page.getByRole("link", { name: /Report an issue/ }).click();
  expect(await page.evaluate(() => (window as unknown as { __windowLinkClicks: number }).__windowLinkClicks)).toBe(0);
});

test("says so when there are no notes", async ({ page }) => {
  await host(page, { ...INIT, releases: [] } as WhatsNewHostMessage);
  await expect(page.getByText(TEXT.empty)).toBeVisible();
});

test("About shows the details, copies them through the host and remembers the tab", async ({ page }) => {
  await page.getByRole("tab", { name: TEXT.tabAbout }).click();
  expect((await posted(page)).at(-1)).toEqual({ type: "tab", tab: "about" });
  await expect(page.getByRole("tab", { name: TEXT.tabAbout })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".wn-detail dd")).toHaveText(["0.6.3", "2.4.3"]);
  // The update checkbox belongs to What's New only.
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await page.getByRole("button", { name: TEXT.copyDetails }).click();
  expect((await posted(page)).at(-1)).toEqual({ type: "copyAbout" });
  await expect(page.getByRole("button", { name: `✓ ${TEXT.copied}` })).toBeVisible();
  await page.getByRole("link", { name: /Report an issue/ }).click();
  expect((await posted(page)).at(-1)).toEqual({ type: "openLink", href: "https://example.test/issues" });
});

test("opens on the tab the host asks for, and arrow keys switch tabs", async ({ page }) => {
  await host(page, { ...INIT, tab: "about" } as WhatsNewHostMessage);
  await expect(page.getByRole("tab", { name: TEXT.tabAbout })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: TEXT.tabAbout }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: TEXT.tabWhatsNew })).toBeFocused();
  await expect(page.getByRole("heading", { level: 2, name: "0.6.3" })).toBeVisible();
});

test("the support card opens the sponsorship through the host", async ({ page }) => {
  await page.getByRole("tab", { name: TEXT.tabAbout }).click();
  await expect(page.getByRole("heading", { name: /Support the project/ })).toBeVisible();
  const sponsor = page.getByRole("link", { name: "Sponsor on GitHub" });
  await expect(sponsor).toHaveClass(/wn-action--primary/);
  await sponsor.click();
  expect((await posted(page)).at(-1)).toEqual({ type: "openLink", href: "https://example.test/sponsors" });
});
