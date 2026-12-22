import { afterEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ inspector: undefined as string | undefined, certificates: undefined as boolean | undefined }));
vi.mock("node:inspector", () => ({ url: () => env.inspector }));
vi.mock("vscode", () => ({
  ExtensionMode: { Production: 1, Development: 2, Test: 3 },
  version: "1.151.1",
  env: {},
  workspace: { isTrusted: true, workspaceFolders: [{}], getConfiguration: () => ({ get: () => env.certificates }) },
}));

import { logEnvironment, quietModelHint } from "../../src/log/environment";
import { fakeLog } from "./fakeLog";

const platform = (value: string) => vi.spyOn(process, "platform", "get").mockReturnValue(value as NodeJS.Platform);

afterEach(() => {
  vi.restoreAllMocks();
  env.inspector = env.certificates = undefined;
});

it("opens the log with the versions a bug report needs", () => {
  const lines: string[] = [];
  env.inspector = "ws://127.0.0.1:1";
  logEnvironment({ extension: { packageJSON: { version: "1.2.3" } }, extensionMode: 2 } as never, fakeLog(lines, "info"));
  expect(lines[0]).toContain("Chat for OpenCode 1.2.3 (development, debugger attached), VS Code 1.151.1");
  expect(lines).toHaveLength(3);
});

describe("quietModelHint", () => {
  it("names the setting only when the debugger can be what blocks the network", () => {
    platform("darwin");
    expect(quietModelHint()).toBeUndefined();
    env.inspector = "ws://127.0.0.1:1";
    expect(quietModelHint()).toContain("http.systemCertificatesNode");
    env.certificates = false;
    expect(quietModelHint()).toBeUndefined();
  });

  it("says nothing on other systems", () => {
    platform("linux");
    env.inspector = "ws://127.0.0.1:1";
    expect(quietModelHint()).toBeUndefined();
  });
});
