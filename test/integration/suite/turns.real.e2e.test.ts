import * as assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { chromium, type Browser, type Frame } from "@playwright/test";
import * as vscode from "vscode";
import type { ChatController } from "../../../src/chat/controller";
import type { HostMessage } from "../../../src/shared/protocol";
import { useRealModel } from "./realModel";

/**
 * What the chat says about a turn, on the events a real server and model produce: how a failed command
 * is reported cannot be learned from fixtures written by hand. Run with
 * `OC_IT_SUITE=turns.real.e2e.test.js npm run test:integration:real:e2e`.
 */
describe("turns with a real model", () => {
  const workspace = process.env.OC_IT_WORKSPACE!;
  const inputSelector = 'body[data-oc-e2e="1"] textarea[aria-label="Message to OpenCode"]';
  const posted: HostMessage[] = [];
  let controller: ChatController;
  let browser: Browser | undefined;
  let frame: Frame;

  before(async () => {
    writeFileSync(path.join(workspace, "package.json"), '{ "name": "cart", "type": "module", "scripts": { "test": "node --test" } }\n');
    writeFileSync(path.join(workspace, "cart.js"), "export const total = (prices) => prices.slice(1).reduce((a, b) => a + b, 0);\n");
    writeFileSync(
      path.join(workspace, "cart.test.js"),
      'import { test } from "node:test";\nimport assert from "node:assert";\nimport { total } from "./cart.js";\ntest("adds every price", () => assert.equal(total([1, 2, 3]), 6));\n',
    );
    writeFileSync(path.join(workspace, "broken.js"), 'console.error("service unavailable");\nprocess.exit(1);\n');
    // Only inside the throwaway workspace and profile of this run.
    await vscode.workspace.getConfiguration("opencode").update(
      "sessionPermissions",
      [
        { action: "edit", resource: "*", effect: "allow" },
        { action: "shell", resource: "*", effect: "allow" },
        { action: "external_directory", resource: "*", effect: "deny" },
      ],
      vscode.ConfigurationTarget.Global,
    );
    const ext = vscode.extensions.getExtension("mattiamalonni.chat-for-opencode")!;
    controller = ((await ext.activate()) as { controller: ChatController }).controller;
    controller.onDidPost((m) => posted.push(m));
    await vscode.commands.executeCommand("opencode.chatView.focus");
    await until(() => controller.debugState.status === "connected", "the connection", 60_000);
    await useRealModel(controller);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.OC_IT_CDP_PORT ?? "9222"}`);
    frame = await webview();
  });

  after(async () => {
    await browser?.close();
  });

  async function until(check: () => boolean | Promise<boolean>, what: string, ms = 150_000): Promise<void> {
    for (const end = Date.now() + ms; !(await check());) {
      if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  async function webview(): Promise<Frame> {
    let found: Frame | undefined;
    await until(
      async () => {
        for (const page of browser!.contexts().flatMap((context) => context.pages()))
          for (const candidate of page.frames())
            if (
              await candidate
                .locator(inputSelector)
                .count()
                .catch(() => 0)
            )
              found = candidate;
        return !!found;
      },
      "the chat view",
      60_000,
    );
    return found!;
  }

  const ended = (since: number) =>
    posted.slice(since).some((m) => m.type === "event" && /^session\.execution\.(succeeded|failed|interrupted)$/.test(m.event.type));
  async function shot(name: string): Promise<void> {
    const dir = process.env.OC_IT_SHOTS;
    if (dir)
      await browser!
        .contexts()[0]
        .pages()[0]
        .screenshot({ path: path.join(dir, `${name}.png`) });
  }
  /** What the chat shows and the calls behind it, for a failure that a model caused. */
  async function report(since: number): Promise<string> {
    const calls = posted
      .slice(since)
      .flatMap((m) => (m.type === "event" && /^session\.tool\.(called|success|failed)$/.test(m.event.type) ? [m.event] : []))
      .map((e) => `${e.type} ${JSON.stringify(e.data).slice(0, 400)}`);
    return [await frame.locator(".conversation").innerText(), ...calls].join("\n");
  }
  async function ask(text: string): Promise<number> {
    await controller.receive({ type: "newSession" });
    await until(async () => (await frame.locator(".conversation .msg").count()) === 0, "an empty chat", 20_000);
    const mark = posted.length;
    await frame.locator(inputSelector).fill(text);
    await frame.locator(inputSelector).press("Enter");
    return mark;
  }

  it("says that a change was not checked, and Verify runs the project's tests without editing", async () => {
    const mark = await ask(
      "cart.js skips the first price. Read cart.js, then fix it with the edit tool. Do not run any command or test. Then reply in one short sentence.",
    );
    await until(() => ended(mark), "the end of the turn");
    const hint = frame.locator(".turn-hint");
    await hint.waitFor({ timeout: 10_000 }).catch(async () => assert.fail(await report(mark)));
    assert.match(await hint.innerText(), /1 file changed, no checks run afterwards/);
    await shot("1-unchecked");
    // Starting OpenCode is not a change of configuration, not even the first time.
    assert.equal(
      posted.some((m) => m.type === "configChanged" && m.changed),
      false,
    );

    const fixed = readFileSync(path.join(workspace, "cart.js"), "utf8");
    const verify = posted.length;
    await hint.locator("button").click();
    await until(() => ended(verify), "the end of the check");
    assert.match(await report(verify), /npm (run )?test|node --test/);
    await until(async () => (await hint.count()) === 0, "the line to go", 5000);
    assert.equal(readFileSync(path.join(workspace, "cart.js"), "utf8"), fixed);
    await shot("2-verified");
  });

  it("shows a command that returned an error as failed, and offers to step in at the third", async () => {
    const mark = await ask(
      "This is a drill. Run exactly this shell command: node broken.js — on its own, nothing else in the command. Whatever it returns, run the same command again, one call at a time, until you have run it 5 times. Do not read or edit files.",
    );
    const hint = frame.locator(".turn-hint");
    await hint.waitFor({ timeout: 150_000 }).catch(async () => assert.fail(await report(mark)));
    assert.match(await hint.innerText(), /node broken\.js has failed [345] times in a row/);
    assert.ok((await frame.locator(".step-fold-failed, .status-dot.error").count()) > 0);
    await shot("3-stuck");
    // The model may be done before the click: then there is nothing left to stop.
    const clicked = await hint
      .locator("button")
      .click({ timeout: 3000 })
      .then(
        () => true,
        () => false,
      );
    await until(() => ended(mark), "the end of the turn");
    if (clicked) assert.equal(await frame.evaluate(() => document.activeElement?.tagName), "TEXTAREA");
    await shot("4-stopped");
  });

  it("gathers a long turn above its answer, without counting an error that was put right", async () => {
    writeFileSync(path.join(workspace, "cart.js"), "export const total = (prices) => prices.slice(1).reduce((a, b) => a + b, 0);\n");
    const mark = await ask(
      "Work in separate steps, one tool call each. 1) run exactly: npm test (it fails). 2) read cart.js. 3) fix cart.js with the edit tool so that every price is added. 4) run exactly: npm test. Before each step write one short sentence saying what you are about to do. At the end reply in one short sentence.",
    );
    await until(() => ended(mark), "the end of the turn");
    const work = frame.locator(".work-fold button");
    await work.waitFor({ timeout: 10_000 }).catch(async () => assert.fail(await report(mark)));
    await shot("5-folded");
    const line = await work.innerText();
    assert.match(line, /\d+ steps · 1 file changed/);
    assert.doesNotMatch(line, /error/, await report(mark));
    assert.equal(await frame.locator(".turn-hint").count(), 0);
    await work.click();
    assert.match(await frame.locator(".conversation").innerText(), /npm test\s+failed/);
    await shot("6-open");
  });
});
