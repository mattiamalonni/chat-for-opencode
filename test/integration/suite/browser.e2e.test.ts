import * as assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { chromium, type Browser, type Frame, type Page } from "@playwright/test";
import * as vscode from "vscode";
import type { ChatController } from "../../../src/chat/controller";
import type { HostMessage } from "../../../src/shared/protocol";
import { useRealModel } from "./realModel";

/**
 * The headless browser as a user meets it: turned on from the panel, then used on a local page. VS Code,
 * OpenCode, Playwright MCP and Chrome are real; the model is scripted, so no provider is needed. With
 * `OC_E2E_MODEL="provider/model"` a real model also gets a broken page to repair. Run with
 * `OC_IT_SUITE=browser.e2e.test.js npm run test:integration:real:e2e`.
 */
describe("headless browser in VS Code", () => {
  const workspace = process.env.OC_IT_WORKSPACE!;
  const inputSelector = 'body[data-oc-e2e="1"] textarea[aria-label="Message to OpenCode"]';
  const posted: HostMessage[] = [];
  let controller: ChatController;
  let browser: Browser | undefined;
  let workbench: Page;
  let frame: Frame;
  let site: Server;
  let model: Server;
  const script: { name: string; args: object }[] = [];
  const dialogs: string[] = [];
  let refuse = false;
  let url: string;

  before(async () => {
    const file = path.join(workspace, "index.html");
    writeFileSync(
      file,
      '<title>Shop</title><h1>Shop</h1><p id="total"></p><script>document.getElementById("totale").textContent = "Total: 6";</script>\n',
    );
    site = createServer((_req, res) =>
      res.setHeader("content-type", "text/html").end(`${readFileSync(file, "utf8")}<style>body { background: #1e9e3c }</style>`),
    );
    await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
    url = `http://localhost:${(site.address() as AddressInfo).port}/`;
    model = createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
      req.on("end", () => {
        const { tools } = JSON.parse(raw || "{}") as { tools?: unknown[] };
        const next = tools?.length ? script.shift() : undefined;
        const call = next && {
          index: 0,
          id: `call_${script.length}`,
          type: "function",
          function: { name: next.name, arguments: JSON.stringify(next.args) },
        };
        const chunk = (delta: object, finish: string | null) =>
          `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(
          chunk(call ? { role: "assistant", tool_calls: [call] } : { role: "assistant", content: "The page has a script error." }, null),
        );
        res.end(`${chunk({}, call ? "tool_calls" : "stop")}data: [DONE]\n\n`);
      });
    });
    await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
    const local = {
      name: "Local",
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`, apiKey: "none" },
      models: {
        scripted: {
          name: "Scripted",
          capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
          limit: { context: 100_000, output: 8000 },
        },
      },
    };
    writeFileSync(path.join(workspace, "opencode.json"), JSON.stringify({ providers: { local } }));
    // VS Code refuses to open dialogs while it runs tests: answer this one here.
    Object.defineProperty(vscode.window, "showWarningMessage", {
      configurable: true,
      value: async (message: string, options: { detail?: string }, ...choices: string[]) => {
        dialogs.push(`${message} ${options.detail}`);
        return refuse ? undefined : choices[0];
      },
    });
    const ext = vscode.extensions.getExtension("mattiamalonni.chat-for-opencode")!;
    controller = ((await ext.activate()) as { controller: ChatController }).controller;
    controller.onDidPost((m) => posted.push(m));
    await vscode.commands.executeCommand("opencode.chatView.focus");
    await until(() => controller.debugState.status === "connected", "the connection", 60_000);
    await controller.receive({ type: "setModel", model: { providerID: "local", id: "scripted" } });
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.OC_IT_CDP_PORT ?? "9222"}`);
    await until(
      async () => {
        for (const page of browser!.contexts().flatMap((context) => context.pages()))
          for (const candidate of page.frames())
            if (
              await candidate
                .locator(inputSelector)
                .count()
                .catch(() => 0)
            ) {
              frame = candidate;
              workbench = page;
            }
        return !!frame;
      },
      "the chat view",
      60_000,
    );
  });

  after(async () => {
    await browser?.close();
    site?.close();
    model?.close();
  });

  async function until(check: () => boolean | Promise<boolean>, what: string, ms = 150_000): Promise<void> {
    for (const end = Date.now() + ms; !(await check());) {
      if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  /** The free models refuse everyone for a while: that says nothing about the browser. */
  const atLimit = (mark: number) => /usage limit/i.test(JSON.stringify(posted.slice(mark)));
  async function shot(name: string): Promise<void> {
    if (process.env.OC_IT_SHOTS) await workbench.screenshot({ path: path.join(process.env.OC_IT_SHOTS, `${name}.png`) });
  }

  /** What the repaired page shows, seen by a browser that is not the agent's. */
  async function repairedPage(): Promise<string> {
    const other = await chromium.launch();
    try {
      const page = await other.newPage();
      await page.goto(url);
      return await page.locator("body").innerText();
    } finally {
      await other.close();
    }
  }

  it("is turned on from the panel after a confirmation", async () => {
    await vscode.commands.executeCommand("opencode.openTools");
    const section = frame.getByRole("region", { name: "Headless browser" });
    await section.getByRole("button", { name: /Turn on/ }).click();
    // Without opening the panel again.
    await until(async () => /Ready/.test(await section.innerText()), "the browser", 120_000);
    assert.equal(dialogs.length, 1);
    assert.match(dialogs[0], /headless browser\? .*npm/);
    await shot("browser-1-ready");
    await frame.locator("body").press("Escape");
  });

  it("asks before opening the page, finds the error and shows the screenshot", async () => {
    const mark = posted.length;
    script.push(
      { name: "headless_browser_navigate", args: { url } },
      { name: "headless_browser_take_screenshot", args: { type: "png", scale: "css" } },
      { name: "headless_browser_console_messages", args: { level: "error" } },
    );
    await frame.locator(inputSelector).fill("Check the page");
    await frame.locator(inputSelector).press("Enter");
    const card = frame.locator(".card.permission");
    const over = () => posted.slice(mark).some((m) => m.type === "event" && /^session\.execution\.(succeeded|failed)$/.test(m.event.type));
    let asked = "";
    await until(async () => {
      if (await card.count()) {
        const text = await card.innerText().catch(() => "");
        if (!asked) await shot("browser-2-permission");
        asked += text;
        await card
          .getByRole("button", { name: /Allow once/ })
          .click({ timeout: 2000 })
          .catch(() => undefined);
      }
      return over();
    }, "the end of the turn");
    const chat = await frame.locator(".conversation").innerText();
    assert.match(asked, /headless_browser_navigate/, chat);
    assert.ok(asked.includes(url), asked);
    const results = posted
      .slice(mark)
      .flatMap((m) => (m.type === "event" && m.event.type === "session.tool.success" ? [JSON.stringify(m.event.data)] : []));
    assert.ok(
      results.some((r) => r.includes("data:image/")),
      chat,
    );
    assert.ok(
      results.some((r) => r.includes("TypeError")),
      chat,
    );
    // In sight without opening the steps.
    await frame.locator(".turn-pictures img").first().waitFor({ timeout: 10_000 });
    await shot("browser-3-answer");
    await frame.locator(".turn-pictures .tool-image").first().click();
    const imageTab = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((tab) => /^page-.*\.png$/.test(tab.label));
    await until(async () => !!imageTab(), "the picture in an editor tab", 10_000);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await shot("browser-3-editor");
    await vscode.window.tabGroups.close(imageTab()!);
    for (const fold of await frame.locator('.work-fold button[aria-expanded="false"], .step-fold button[aria-expanded="false"]').all())
      await fold.click().catch(() => undefined);
    await frame.locator(".tool-image img").first().waitFor({ timeout: 10_000 });
    await shot("browser-3-done");
  });

  // The scripted model says that the tools work; only a real one says whether a model can use them.
  it("lets a real model find a fault in the page, fix it and look again", async function () {
    if (!process.env.OC_E2E_MODEL) return this.skip();
    this.timeout(300_000);
    await useRealModel(controller);
    await controller.receive({ type: "newSession" });
    await until(async () => (await frame.locator(".conversation .msg").count()) === 0, "an empty chat", 20_000);
    const mark = posted.length;
    await frame
      .locator(inputSelector)
      .fill(
        `The page at ${url} is index.html in this folder. It should show the total under the title, but it does not. Look at it in the browser to find out why, fix it, then take a screenshot to check it and tell me which background color you see in the picture. Judge the color by eye: do not run code in the page or look at its styles.`,
      );
    await frame.locator(inputSelector).press("Enter");
    const card = frame.locator(".card.permission");
    const asked: string[] = [];
    const events = () =>
      posted.slice(mark).flatMap((m) => (m.type === "event" ? [m.event as { type: string; data: Record<string, unknown> }] : []));
    await until(
      async () => {
        if (await card.count()) {
          asked.push((await card.innerText().catch(() => "")).replace(/\s+/g, " "));
          await card
            .getByRole("button", { name: /Allow once/ })
            .click({ timeout: 2000 })
            .catch(() => undefined);
        }
        return events().some((e) => /^session\.execution\.(succeeded|failed)$/.test(e.type));
      },
      "the end of the turn",
      280_000,
    );
    await shot("browser-4-real-model");
    if (atLimit(mark)) return this.skip();
    assert.ok((await frame.locator(".turn-pictures img").count()) > 0, "the screenshot is next to the answer");
    const names = new Map(
      events().flatMap((e) => (e.type === "session.tool.input.started" ? [[e.data.id, String(e.data.name)] as const] : [])),
    );
    const inputs = new Map(events().flatMap((e) => (e.type === "session.tool.called" ? [[e.data.id, e.data.input] as const] : [])));
    const calls = events().flatMap((e) => {
      if (e.type !== "session.tool.success" && e.type !== "session.tool.failed") return [];
      const failed = e.type === "session.tool.failed" ? ` FAILED ${JSON.stringify(e.data.error)}` : "";
      return [`${names.get(e.data.id)} ${JSON.stringify(inputs.get(e.data.id))}${failed}`];
    });
    const summary = [...calls, "--- asked", ...asked, "--- chat", await frame.locator(".conversation").innerText()].join("\n");
    if (process.env.OC_IT_SHOTS) writeFileSync(path.join(process.env.OC_IT_SHOTS, "real-model.txt"), summary);
    const edit = calls.findIndex((c) => /^(edit|write|patch|apply_patch|shell) /.test(c));
    const looks = calls.flatMap((c, i) => (/^headless_/.test(c) && !c.includes("FAILED") ? [i] : []));
    assert.ok(edit > 0 && looks[0] < edit && looks.at(-1)! > edit, summary);
    assert.match(await repairedPage(), /Total: 6/, summary);
    assert.equal(await frame.locator(".turn-hint").count(), 0, summary);
    // The color is not in the file, and running code in the page would give it away.
    assert.ok(!calls.slice(edit).some((c) => c.startsWith("headless_browser_evaluate")), summary);
    assert.match(await frame.locator(".conversation .msg").last().innerText(), /green/i, summary);
  });

  it("is turned off from the panel", async () => {
    await vscode.commands.executeCommand("opencode.openTools");
    const section = frame.getByRole("region", { name: "Headless browser" });
    await section.getByRole("button", { name: /Turn off/ }).click();
    await until(async () => /Off\./.test(await section.innerText()), "the browser to go", 20_000);
  });

  it("is offered when a message needs it, which is sent once the tools are there", async function () {
    await frame.locator("body").press("Escape");
    await controller.receive({ type: "newSession" });
    const before = dialogs.length;
    const mark = posted.length;
    script.push({ name: "headless_browser_navigate", args: { url } });
    await frame.locator(inputSelector).fill(`Open ${url} in the browser and take a screenshot`);
    await frame.locator(inputSelector).press("Enter");
    const events = () => posted.slice(mark).flatMap((m) => (m.type === "event" ? [m.event.type] : []));
    const card = frame.locator(".card.permission");
    await until(async () => atLimit(mark) || (await card.count()) > 0, "the request to open the page", 60_000);
    assert.equal(dialogs.length, before + 1);
    assert.match(dialogs.at(-1)!, /needs the headless browser/);
    if (atLimit(mark)) return this.skip();
    assert.match(await card.innerText(), /url: http/);
    await card.getByRole("button", { name: /Allow once/ }).click();
    // A real model, when there is one, may ask for more.
    await until(
      async () => {
        const more = card.getByRole("button", { name: /Allow once/ });
        if (await more.count()) await more.click({ timeout: 2000 }).catch(() => undefined);
        return events().includes("session.execution.succeeded");
      },
      "the end of the turn",
      90_000,
    );
    assert.ok(events().includes("session.tool.success"));
    await shot("browser-5-offered");
  });

  it("is not turned on by a change of its setting alone, not even with Auto-approve", async () => {
    const config = () => vscode.workspace.getConfiguration("opencode");
    const setting = () => config().get<boolean>("headlessBrowser");
    await controller.receive({ type: "setBrowser", enabled: false });
    await until(() => !setting(), "the browser to be off", 20_000);
    await config().update("autoApprovePermissions", true, vscode.ConfigurationTarget.Global);
    const before = dialogs.length;
    const mark = posted.length;
    refuse = true;
    try {
      // What an agent that edits the user's settings file does.
      await config().update("headlessBrowser", true, vscode.ConfigurationTarget.Global);
      await controller.receive({ type: "toolsPanel" });
      if (vscode.window.state.focused) {
        await until(() => dialogs.length > before && !setting(), "the refusal", 20_000);
        assert.match(dialogs.at(-1)!, /turned on in the settings\. .*without asking/);
      } else await new Promise((resolve) => setTimeout(resolve, 2000));
      const seen = posted.slice(mark).flatMap((m) => (m.type === "toolsPanel" ? [m.browser?.enabled] : []));
      assert.ok(seen.length > 0 && !seen.includes(true), String(seen));
    } finally {
      refuse = false;
      await config().update("autoApprovePermissions", undefined, vscode.ConfigurationTarget.Global);
      await config().update("headlessBrowser", undefined, vscode.ConfigurationTarget.Global);
    }
  });
});
