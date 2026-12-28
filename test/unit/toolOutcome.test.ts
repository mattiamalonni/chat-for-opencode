import { describe, expect, it } from "vitest";
import type { ToolPart } from "../../src/shared/chatReducer";
import { isCheck, toolFailed } from "../../src/shared/toolOutcome";

const shell = (command: string, metadata: Record<string, unknown>, status: ToolPart["status"] = "completed"): ToolPart => ({
  kind: "tool",
  key: "k",
  id: "t",
  name: "shell",
  status,
  input: { command },
  inputText: "",
  output: [],
  metadata,
});

describe("toolFailed", () => {
  it("goes by the exit code: OpenCode calls every finished command a success", () => {
    expect(toolFailed(shell("npm test", { status: "completed", exit: 1 }))).toBe(true);
    expect(toolFailed(shell("npm test", { status: "completed", exit: 0 }))).toBe(false);
    expect(toolFailed(shell("npm test", { status: "timeout" }))).toBe(true);
    expect(toolFailed(shell("npm test", {}, "error"))).toBe(true);
    expect(toolFailed(shell("npm run dev", { status: "running" }))).toBe(false);
  });

  it('does not take "nothing found" for a failure', () => {
    expect(toolFailed(shell("cat a.ts | grep total", { exit: 1 }))).toBe(false);
    expect(toolFailed(shell("cd web && git diff --exit-code", { exit: 1 }))).toBe(false);
    expect(toolFailed(shell("grep total missing.ts", { exit: 2 }))).toBe(true);
    expect(toolFailed(shell("testem ci", { exit: 1 }))).toBe(true);
  });

  it("only reads exit codes of commands", () => {
    expect(toolFailed({ ...shell("", { exit: 1 }), name: "webfetch" })).toBe(false);
  });
});

describe("isCheck", () => {
  it.each([
    "npm test",
    "npm t",
    "npm run test:unit -- cart",
    "cd web && CI=1 pnpm --filter web test",
    "npx --yes vitest run",
    "./node_modules/.bin/tsc --noEmit",
    "npm run typecheck 2>&1 | tail -20",
    "python3 -m pytest -q",
    "uv run pytest",
    "go test ./...",
    "cargo clippy",
    "./gradlew clean check",
    "make lint",
    "node --test",
    "php artisan test",
  ])("recognises %s", (command) => expect(isCheck(command)).toBe(true));

  it.each([
    "npm install vitest",
    "npm run dev",
    "npm ci",
    "cat vitest.config.ts",
    "git status",
    "vitest --version",
    "ls test",
    "echo test",
    "",
  ])("ignores %s", (command) => expect(isCheck(command)).toBe(false));
});
