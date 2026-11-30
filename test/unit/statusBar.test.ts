import { beforeEach, describe, expect, it, vi } from "vitest";

const item = { name: "", text: "", tooltip: undefined as unknown, command: "", show: vi.fn(), dispose: vi.fn() };

vi.mock("vscode", () => ({
  l10n: { t: (s: string) => s },
  workspace: { isTrusted: true },
  StatusBarAlignment: { Right: 2 },
  window: { createStatusBarItem: () => item },
  MarkdownString: class {
    supportHtml = false;
    isTrusted: unknown;
    constructor(readonly value: string) {}
  },
}));

import type { CredentialSummary } from "../../src/shared/api";
import { createStatusBar } from "../../src/status/bar";

const account = (label: string): CredentialSummary => ({ id: label, integrationID: label, label, active: true, type: "key" });
const hover = () => (item.tooltip as { value: string }).value;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("status bar account hover", () => {
  beforeEach(() => {
    item.tooltip = undefined;
  });

  it("keeps the newest read when an older one finishes last", async () => {
    const reads = [deferred<CredentialSummary[]>(), deferred<CredentialSummary[]>()];
    let call = 0;
    const bar = createStatusBar(
      () => {},
      () => reads[call++].promise,
    );
    const first = bar.loadCredentials();
    const second = bar.loadCredentials();
    reads[1].resolve([account("fresh")]);
    await second;
    reads[0].resolve([account("stale")]);
    await first;
    expect(hover()).toContain("fresh");
    expect(hover()).not.toContain("stale");
  });

  it("does not repopulate the hover after the connection was cleared", async () => {
    const read = deferred<CredentialSummary[]>();
    const bar = createStatusBar(
      () => {},
      () => read.promise,
    );
    const pending = bar.loadCredentials();
    bar.clearCredentials();
    read.resolve([account("old-server")]);
    await pending;
    expect(hover()).not.toContain("old-server");
    expect(hover()).toContain("No connected account");
  });

  it("shows the spinner while a new connection starts", () => {
    const bar = createStatusBar(
      () => {},
      async () => [],
    );
    bar.setCredentials([account("someone")]);
    bar.clearCredentials(true);
    expect(hover()).toContain("Loading accounts");
    expect(hover()).not.toContain("someone");
  });

  it("shows the load error, not the sign-in hint, when a read failed", async () => {
    const errors: string[] = [];
    const bar = createStatusBar(
      (line) => errors.push(line),
      async () => {
        throw new Error("boom");
      },
    );
    await bar.loadCredentials();
    expect(hover()).toContain("Could not load OpenCode login information");
    expect(errors).toHaveLength(1);

    bar.setCredentials([account("someone")]);
    bar.markLoadFailed();
    expect(hover()).toContain("Could not load OpenCode login information");
    expect(hover()).not.toContain("someone");
  });
});
