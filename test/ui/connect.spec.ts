import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { test } from "./fixtures";
import type { ConnectHostMessage, ConnectWebviewMessage } from "../../src/shared/protocol";
import { STRINGS } from "../../src/shared/strings";

const HARNESS = "file://" + join(__dirname, "connect-harness.html");

async function host(page: Page, msg: ConnectHostMessage): Promise<void> {
  await page.evaluate((m) => window.postMessage(m, "*"), msg as unknown as Record<string, unknown>);
}

async function posted(page: Page): Promise<ConnectWebviewMessage[]> {
  return page.evaluate(() => (window as unknown as { __posted: ConnectWebviewMessage[] }).__posted);
}

const ANTHROPIC = {
  id: "anthropic",
  name: "Anthropic",
  methods: [{ type: "key" as const }, { type: "env" as const, names: ["ANTHROPIC_API_KEY"] }],
  connections: [],
};

test.beforeEach(async ({ page }) => {
  await page.goto(HARNESS);
  await expect(page.getByRole("heading", { name: STRINGS.connectTitle })).toBeVisible();
  await host(page, { type: "init", strings: STRINGS, platform: "mac" });
  await host(page, { type: "integrations", items: [ANTHROPIC], credentials: [] });
  // The real host clears the busy flag after loading; the harness has no controller to do it.
  await host(page, { type: "busy", busy: false });
});

test("posts a ready message and sends a key without keeping it in the input", async ({ page }) => {
  expect((await posted(page))[0]).toEqual({ type: "ready" });
  // Anthropic has one actionable method (key) plus an env hint: the picker is skipped.
  // The whole provider card is the click target, not a nested "Sign in" button.
  await page.locator(".connect-provider").first().click();
  await page.locator("#connect-key").fill("sk-test-secret");
  await page.getByRole("button", { name: STRINGS.connectSubmit }).click();
  expect((await posted(page)).at(-1)).toEqual({
    type: "connectKey",
    integrationID: "anthropic",
    key: "sk-test-secret",
    answer: {},
  });
  expect(await page.locator("#connect-key").inputValue()).toBe("");
  // Refused: the form stays for another try. Accepted: back to the list, where the account is.
  await host(page, { type: "notice", kind: "error", message: "Invalid key" });
  await expect(page.locator("#connect-key")).toBeVisible();
  await host(page, { type: "notice", kind: "success", message: STRINGS.connectSuccess });
  await expect(page.locator("#connect-key")).toHaveCount(0);
  await expect(page.locator(".connect-provider").first()).toBeVisible();
});

test("renders provider form fields and OAuth attempts", async ({ page }) => {
  await host(page, {
    type: "integrations",
    items: [
      {
        id: "azure",
        name: "Azure",
        methods: [
          {
            type: "key",
            label: "API key",
            form: [{ key: "resourceName", title: "Resource name", type: "string", required: true }],
          },
        ],
        connections: [],
      },
    ],
    credentials: [],
  });
  // The whole provider card is the click target, not a nested "Sign in" button.
  await page.locator(".connect-provider").first().click();
  await page.getByLabel("Resource name").fill("my-models");
  await page.locator("#connect-key").fill("key");
  await page.getByRole("button", { name: STRINGS.connectSubmit }).click();
  expect((await posted(page)).at(-1)).toEqual({
    type: "connectKey",
    integrationID: "azure",
    key: "key",
    answer: { resourceName: "my-models" },
  });

  await host(page, {
    type: "attempt",
    attempt: {
      kind: "oauth",
      integrationID: "azure",
      integrationName: "Azure",
      methodID: "browser",
      methodLabel: "Browser sign-in",
      attemptID: "att_1",
      url: "https://example.com/authorize",
      instructions: "Open the page",
      paste: true,
    },
  });
  await expect(page.getByRole("button", { name: STRINGS.connectOpenBrowser })).toBeVisible();
  await page.locator("#connect-code").fill("code-123");
  await page.getByRole("button", { name: STRINGS.connectComplete }).click();
  expect((await posted(page)).at(-1)).toEqual({ type: "completeOAuth", code: "code-123" });

  // Once the browser flow finishes the host closes the attempt and the wizard returns to the list.
  await host(page, { type: "attemptStatus", status: "complete" });
  await expect(page.locator("#connect-code")).toBeHidden();
  await expect(page.locator(".connect-provider").first()).toBeVisible();
});

test("shows connected accounts at the top, active ones first", async ({ page }) => {
  await host(page, {
    type: "integrations",
    items: [ANTHROPIC, { id: "openai", name: "OpenAI", methods: [], connections: [] }],
    credentials: [
      { id: "c1", integrationID: "openai", label: "Personal", active: false, type: "oauth" },
      { id: "c2", integrationID: "anthropic", label: "Work", active: true, type: "key" },
    ],
  });
  const section = page.locator(".connect-connected");
  await expect(section.getByRole("heading", { name: STRINGS.connectConnectedAccounts })).toBeVisible();
  expect(await section.locator(".connect-account-main strong").allTextContents()).toEqual(["Work", "Personal"]);
  await expect(section.locator(".connect-badge").first()).toHaveText(STRINGS.connectActive);
});

test("renders provider options as a select and honours conditional fields", async ({ page }) => {
  await host(page, {
    type: "integrations",
    items: [
      {
        id: "github-copilot",
        name: "GitHub Copilot",
        methods: [
          {
            id: "device",
            type: "oauth",
            label: "Login with GitHub Copilot",
            form: [
              {
                key: "deploymentType",
                title: "Select GitHub deployment type",
                required: true,
                type: "string",
                options: [
                  { value: "github.com", label: "GitHub.com" },
                  { value: "enterprise", label: "GitHub Enterprise" },
                ],
              },
              {
                key: "enterpriseUrl",
                title: "Enterprise URL",
                required: true,
                type: "string",
                when: [{ key: "deploymentType", op: "eq", value: "enterprise" }],
              },
            ],
          },
        ],
        connections: [],
      },
    ],
    credentials: [],
  });
  // GitHub Copilot exposes env + one OAuth method: go straight to the OAuth form.
  // The whole provider card is the click target, not a nested "Sign in" button.
  await page.locator(".connect-provider").first().click();
  const deployment = page.getByLabel("Select GitHub deployment type");
  await expect(deployment).toHaveValue("github.com");
  await expect(page.getByLabel("Enterprise URL")).toBeHidden();
  await deployment.selectOption("enterprise");
  await page.getByLabel("Enterprise URL").fill("company.ghe.com");
  await page.getByRole("button", { name: STRINGS.connectSubmit }).click();
  expect((await posted(page)).at(-1)).toEqual({
    type: "startOAuth",
    integrationID: "github-copilot",
    methodID: "device",
    answer: { deploymentType: "enterprise", enterpriseUrl: "company.ghe.com" },
  });
});

test("hides env-only methods and keeps the picker for multiple sign-in methods", async ({ page }) => {
  await host(page, {
    type: "integrations",
    items: [
      {
        id: "openai",
        name: "OpenAI",
        methods: [
          { type: "key" },
          { type: "env", names: ["OPENAI_API_KEY"] },
          { id: "chatgpt", type: "oauth", label: "Sign in with ChatGPT" },
        ],
        connections: [],
      },
    ],
    credentials: [],
  });
  // The whole provider card is the click target, not a nested "Sign in" button.
  await page.locator(".connect-provider").first().click();
  await expect(page.getByRole("button", { name: STRINGS.connectMethodKey })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in with ChatGPT" })).toBeVisible();
  await expect(page.getByRole("button", { name: STRINGS.connectMethodEnv })).toHaveCount(0);

  // The focus follows each step, down to the key field, and goes back to the provider that was opened.
  await expect(page.locator(".connect-method").first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#connect-key")).toBeFocused();
  await page.getByRole("button", { name: STRINGS.connectBack }).click();
  await expect(page.locator(".connect-provider").first()).toBeFocused();
});

const SHOTS = join(__dirname, "screenshots");
const ACCOUNTS = [
  { id: "c1", integrationID: "anthropic", label: "Work", active: true, type: "key" as const },
  { id: "c2", integrationID: "anthropic", label: "Personal", active: false, type: "oauth" as const },
];
const OLLAMA = { id: "ollama", name: "Ollama", methods: [{ type: "env" as const, names: ["OLLAMA_HOST"] }], connections: [] };

test("account rows switch, rename and remove with labelled controls", async ({ page }) => {
  await host(page, { type: "integrations", items: [ANTHROPIC, OLLAMA], credentials: ACCOUNTS });
  const rows = page.locator(".connect-account");
  await expect(rows.first()).toContainText(STRINGS.connectActive);
  // Saved credential types read like sign-in methods, not raw ids.
  await expect(rows.nth(1)).toContainText(`Anthropic · ${STRINGS.connectMethodOAuth}`);

  await page.getByRole("button", { name: `${STRINGS.connectActivate}: Personal` }).click();
  expect((await posted(page)).at(-1)).toEqual({ type: "activateCredential", id: "c2" });

  await page.getByRole("button", { name: `${STRINGS.connectRename}: Personal` }).click();
  const input = page.getByRole("textbox", { name: STRINGS.connectNewLabel });
  await expect(input).toBeFocused();
  await input.fill("Home");
  await input.press("Enter");
  expect((await posted(page)).at(-1)).toEqual({ type: "renameCredential", id: "c2", label: "Home" });
  await expect(input).toHaveCount(0);

  await page.getByRole("button", { name: `${STRINGS.connectDelete}: Work` }).click();
  expect((await posted(page)).at(-1)).toEqual({ type: "deleteCredential", id: "c1" });
});

test("provider cards count accounts and explain env-only providers", async ({ page }) => {
  await host(page, { type: "integrations", items: [ANTHROPIC, OLLAMA], credentials: ACCOUNTS });
  const anthropic = page.locator(".connect-provider", { hasText: "Anthropic" });
  await expect(anthropic.locator(".connect-count")).toHaveText(STRINGS.connectAccountCountMany.replace("{0}", "2"));
  await host(page, { type: "integrations", items: [ANTHROPIC, OLLAMA], credentials: [ACCOUNTS[0]] });
  await expect(anthropic.locator(".connect-count")).toHaveText(STRINGS.connectAccountCountOne);
  const ollama = page.locator(".connect-provider", { hasText: "Ollama" });
  await expect(ollama).toBeDisabled();
  await expect(ollama).toContainText(STRINGS.connectEnvOnly.replace("{0}", "OLLAMA_HOST"));
  await page.screenshot({ path: join(SHOTS, "connect-list-dark.png"), fullPage: true });

  await page.getByRole("searchbox", { name: STRINGS.connectSearch }).fill("zzz");
  await expect(page.getByText(STRINGS.connectNoMatch.replace("{0}", "zzz"))).toBeVisible();
});

test("a sign-in without a code to paste asks only to confirm, and notices can be dismissed", async ({ page }) => {
  await host(page, {
    type: "attempt",
    attempt: {
      kind: "oauth",
      integrationID: "github-copilot",
      integrationName: "GitHub Copilot",
      methodID: "device",
      methodLabel: "Device sign-in",
      attemptID: "a1",
      url: "https://github.com/login/device",
      instructions: "Enter code ABCD-1234",
      mode: "auto",
      paste: false,
    },
  });
  await expect(page.locator("#connect-code")).toHaveCount(0);
  await expect(page.getByRole("button", { name: STRINGS.connectOpenBrowser })).toHaveClass(/primary/);
  await page.getByRole("button", { name: STRINGS.connectComplete }).click();
  expect((await posted(page)).at(-1)).toEqual({ type: "checkAttempt" });
  await page.screenshot({ path: join(SHOTS, "connect-attempt-dark.png") });

  await host(page, { type: "notice", kind: "error", message: "Sign-in failed" });
  const notice = page.getByRole("alert");
  await expect(notice).toContainText("Sign-in failed");
  await notice.getByRole("button", { name: STRINGS.dismiss }).click();
  await expect(notice).toHaveCount(0);
});

test("a narrow editor column stacks account actions without horizontal scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await host(page, { type: "integrations", items: [ANTHROPIC, OLLAMA], credentials: ACCOUNTS });
  const row = page.locator(".connect-account").nth(1);
  const name = await row.locator(".connect-account-main").boundingBox();
  const actions = await row.locator(".connect-account-actions").boundingBox();
  expect(actions!.y).toBeGreaterThanOrEqual(name!.y + name!.height - 1);
  await expect(page.locator(".connect-refresh-label")).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.screenshot({ path: join(SHOTS, "connect-narrow-dark.png"), fullPage: true });
});

test("sends every kind of field the way the server expects it", async ({ page }) => {
  const option = (value: string) => ({ value, label: value });
  const form = [
    { key: "region", title: "Region", type: "string", default: "eu", options: [option("us"), option("eu")] },
    { key: "scopes", title: "Scopes", type: "multiselect", options: [option("read"), option("write")] },
    { key: "port", title: "Port", type: "number" },
    { key: "timeout", title: "Timeout", type: "number" },
    { key: "note", title: "Note", type: "string" },
    { key: "terms", title: "Terms", type: "external", url: "https://example.com" },
  ];
  const methods = [{ id: "device", type: "oauth", label: "Sign in", form }];
  await host(page, { type: "integrations", items: [{ id: "x", name: "Example", methods, connections: [] }], credentials: [] } as never);
  await page.locator(".connect-provider").first().click();
  await expect(page.getByLabel("Region")).toHaveValue("eu");
  await page.getByLabel("Scopes").selectOption(["read", "write"]);
  await page.getByLabel("Port").pressSequentially("1.5");
  await page.getByLabel("Timeout").fill("3");
  await page.getByLabel("Timeout").fill("");
  await page.getByRole("button", { name: STRINGS.connectSubmit }).click();
  expect((await posted(page)).at(-1)).toMatchObject({ type: "startOAuth", integrationID: "x" });
  expect(((await posted(page)).at(-1) as { answer: unknown }).answer).toEqual({
    region: "eu",
    scopes: ["read", "write"],
    port: 1.5,
    terms: true,
  });
});
