import * as assert from "node:assert/strict";
import * as path from "node:path";
import { chromium, type Browser, type Frame } from "@playwright/test";
import * as vscode from "vscode";
import type { ChatController } from "../../../src/chat/controller";
import { useRealModel } from "./realModel";

/**
 * The last manual gap: real clicks in the real webview AND a real model provider.
 * Run with `npm run test:integration:real:e2e` (uses `OC_E2E_MODEL` or the default model).
 */
describe("real webview + embedded SDK", () => {
  const inputSelector = 'body[data-oc-e2e="1"] textarea[aria-label="Message to OpenCode"]';
  let browser: Browser | undefined;

  before(async () => {
    const ext = vscode.extensions.getExtension("mattiamalonni.chat-for-opencode")!;
    const controller = ((await ext.activate()) as { controller: ChatController }).controller;
    await vscode.commands.executeCommand("opencode.chatView.focus");
    for (const until = Date.now() + 60_000; controller.debugState.status !== "connected" && Date.now() < until;) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await useRealModel(controller);
    const port = process.env.OC_IT_CDP_PORT ?? "9222";
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  });

  after(async () => {
    await browser?.close();
  });

  async function webview(): Promise<Frame> {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const pages = browser?.contexts().flatMap((context) => context.pages()) ?? [];
      for (const page of pages) {
        for (const frame of page.frames()) {
          if (
            await frame
              .locator(inputSelector)
              .count()
              .catch(() => 0)
          )
            return frame;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error("Could not find the OpenCode webview in the VS Code window");
  }

  it("types a prompt in the real webview and receives a real streamed reply", async () => {
    const frame = await webview();
    const input = frame.locator(inputSelector);
    await frame.waitForFunction(
      (selector) => {
        const el = document.querySelector(selector);
        return !!el && !(el as HTMLTextAreaElement).disabled;
      },
      inputSelector,
      { timeout: 60_000 },
    );
    // A fresh folder on the bundled OpenCode has nothing to warn about.
    assert.equal(await frame.locator(".contract-failures").count(), 0);
    await input.fill("Reply with exactly the single word: pong. No tools.");
    await input.press("Enter");

    await frame.locator(".conversation .msg.user .user-text", { hasText: "pong" }).waitFor({ timeout: 60_000 });
    // The model's thoughts, shown in their own block, can say "pong" too: the reply is the last one.
    await frame.locator(".conversation .msg.assistant").filter({ hasText: "pong" }).last().waitFor({ timeout: 120_000 });
  });

  it("shows a real edit's changed lines in the permission card and applies it on Allow", async () => {
    const frame = await webview();
    const input = frame.locator(inputSelector);
    await input.fill("Edit a.txt so its only line is b instead of a. Use the edit tool. Nothing else.");
    await input.press("Enter");

    const card = frame.locator(".attention-overlay .card.permission");
    await card.locator(".diff-row.del", { hasText: "a" }).waitFor({ timeout: 120_000 });
    await card.locator(".diff-row.add", { hasText: "b" }).waitFor();
    await shot("permission");
    await card.locator("button.primary").click();

    const target = vscode.Uri.file(path.join(process.env.OC_IT_WORKSPACE!, "a.txt"));
    const read = async () =>
      Buffer.from(await vscode.workspace.fs.readFile(target))
        .toString("utf8")
        .trim();
    for (const until = Date.now() + 60_000; (await read()) !== "b" && Date.now() < until;) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert.equal(await read(), "b");
    await frame.locator(".turn-stats .adds").last().waitFor({ timeout: 120_000 });
    await shot("applied");
  });

  /** Whole-window screenshots for a manual look, only when `OC_IT_SHOTS` names a folder. */
  async function shot(name: string): Promise<void> {
    const dir = process.env.OC_IT_SHOTS;
    const window = browser?.contexts()[0]?.pages()[0];
    if (dir && window) await window.screenshot({ path: path.join(dir, `${name}.png`) });
  }
});
