import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  l10n: { t: (s: string) => s },
  env: { language: "en" },
  workspace: { isTrusted: true },
  Uri: { joinPath: (_base: unknown, ...parts: string[]) => ({ toString: () => parts.join("/") }) },
}));

import type * as vscode from "vscode";
import { ConnectController, type ConnectControllerDeps } from "../../src/connect/controller";
import type { ConnectHostMessage, ConnectWebviewMessage } from "../../src/shared/protocol";
import { isConnectHostMessage } from "../../src/shared/protocolGuards";
import { STRINGS } from "../../src/shared/strings";

function setup(onChanged: ConnectControllerDeps["onChanged"]) {
  const posted: ConnectHostMessage[] = [];
  let receive: ((msg: unknown) => void) | undefined;
  const client = {
    integrations: vi.fn(async () => []),
    credentials: vi.fn(async () => []),
    connectKey: vi.fn(async () => undefined),
    oauthStatus: vi.fn(async () => ({ status: "complete" })),
  };
  const output = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };
  const controller = new ConnectController({} as vscode.Uri, {
    getClient: () => client as never,
    ensureClient: async () => client as never,
    getFolder: () => undefined,
    onChanged,
    output: output as never,
  });
  const panel = {
    webview: {
      cspSource: "vscode-resource:",
      asWebviewUri: (uri: unknown) => uri,
      postMessage: async (msg: ConnectHostMessage) => {
        posted.push(msg);
        return true;
      },
      onDidReceiveMessage: (fn: (msg: unknown) => void) => {
        receive = fn;
        return { dispose() {} };
      },
    },
    onDidDispose: () => ({ dispose() {} }),
    dispose() {},
  };
  controller.attachPanel(panel as unknown as vscode.WebviewPanel);
  const send = async (msg: ConnectWebviewMessage) => {
    receive!(msg);
    await vi.waitFor(() => expect(posted.some((m) => m.type === "busy" && !m.busy)).toBe(true));
  };
  const notices = () => posted.filter((m): m is Extract<ConnectHostMessage, { type: "notice" }> => m.type === "notice");
  return { controller, client, output, posted, send, notices };
}

describe("Connect panel after a credential change", () => {
  it("announces a saved key once the chat is refreshed", async () => {
    const t = setup(async () => undefined);
    await t.send({ type: "connectKey", integrationID: "openai", key: "sk-test", answer: {} });
    expect(t.notices()).toEqual([{ type: "notice", kind: "success", message: STRINGS.connectSuccess }]);
    t.controller.dispose();
  });

  it("reports a failed chat refresh without calling the saved key a failure", async () => {
    const t = setup(async () => {
      throw new Error("models unavailable");
    });
    await t.send({ type: "connectKey", integrationID: "openai", key: "sk-test", answer: {} });
    expect(t.client.connectKey).toHaveBeenCalledTimes(1);
    expect(t.notices()).toEqual([{ type: "notice", kind: "error", message: STRINGS.connectRefreshFailed }]);
    expect(t.output.error).not.toHaveBeenCalled();
    t.controller.dispose();
  });

  it("still tells the user when a completed OAuth sign-in could not refresh the chat", async () => {
    vi.useFakeTimers();
    try {
      const t = setup(async () => {
        throw new Error("models unavailable");
      });
      const client = t.client as typeof t.client & { startOAuth: ReturnType<typeof vi.fn> };
      client.startOAuth = vi.fn(async () => ({ attemptID: "a1", url: "https://example.test/login", mode: "auto" }));
      await t.send({ type: "startOAuth", integrationID: "copilot", methodID: "oauth", answer: {} });
      await vi.advanceTimersByTimeAsync(1500);
      expect(t.posted.some((m) => m.type === "attemptClosed")).toBe(true);
      expect(t.notices()).toEqual([{ type: "notice", kind: "error", message: STRINGS.connectRefreshFailed }]);
      t.controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops waiting for a sign-in that expired, and says so", async () => {
    vi.useFakeTimers();
    try {
      const t = setup(async () => undefined);
      const client = t.client as typeof t.client & { startOAuth: ReturnType<typeof vi.fn> };
      client.startOAuth = vi.fn(async () => ({ attemptID: "a1", url: "https://example.test/login", mode: "auto" }));
      client.oauthStatus.mockResolvedValue({ status: "expired" });
      await t.send({ type: "startOAuth", integrationID: "copilot", methodID: "oauth", answer: {} });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(client.oauthStatus).toHaveBeenCalledTimes(1);
      expect(t.posted.some((m) => m.type === "attemptClosed")).toBe(true);
      expect(t.notices()).toEqual([{ type: "notice", kind: "error", message: STRINGS.connectExpired }]);
      // The panel checks every message it receives: one it refuses would never be shown.
      for (const msg of t.posted) expect(isConnectHostMessage(msg)).toBe(true);
      t.controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
