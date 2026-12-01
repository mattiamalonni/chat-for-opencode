import { describe, expect, it } from "vitest";
import { normalizeMcpServers, normalizePlugins, normalizeSavedPermissions } from "../../src/shared/workspaceTools";
import { normalizeUsageStats } from "../../src/shared/usage";

describe("normalizeMcpServers", () => {
  it("keeps name, status, a distinct title and the failure reason", () => {
    expect(
      normalizeMcpServers([
        { name: "github", title: "GitHub", status: { status: "connected" } },
        { name: "db", title: "db", status: { status: "failed", error: "ECONNREFUSED" } },
        { name: "linear", status: { status: "needs_auth", error: "Sign in required" } },
      ]),
    ).toEqual([
      { name: "github", title: "GitHub", status: "connected" },
      { name: "db", status: "failed", error: "ECONNREFUSED" },
      { name: "linear", status: "needs_auth", error: "Sign in required" },
    ]);
  });

  it("drops rows with an unknown status or no name", () => {
    expect(normalizeMcpServers([{ name: "x", status: { status: "exploded" } }, { status: { status: "connected" } }, "nope"])).toEqual([]);
    expect(normalizeMcpServers({ data: [] })).toEqual([]);
  });
});

describe("normalizePlugins", () => {
  it("lists package and local plugins and hides OpenCode's own", () => {
    expect(
      normalizePlugins([
        { source: { type: "builtin" }, features: {}, state: { status: "active" } },
        { source: { type: "sdk" }, features: {}, state: { status: "active" } },
        {
          source: { type: "package", target: "opencode-wakatime", version: "1.2.0", outdated: true },
          features: {},
          state: { status: "active" },
        },
        { source: { type: "local", path: "/repo/.opencode/plugin/x.ts" }, features: {}, state: { status: "failed", error: "SyntaxError" } },
      ]),
    ).toEqual([
      { name: "opencode-wakatime", kind: "package", status: "active", version: "1.2.0", outdated: true },
      { name: "/repo/.opencode/plugin/x.ts", kind: "local", status: "failed", error: "SyntaxError" },
    ]);
  });

  it("drops rows without a usable state or target", () => {
    expect(
      normalizePlugins([
        { source: { type: "package" }, state: { status: "active" } },
        { source: { type: "local", path: "/x" }, state: {} },
      ]),
    ).toEqual([]);
  });
});

describe("normalizeSavedPermissions", () => {
  it("accepts the bare list or the { data } envelope", () => {
    const rule = { id: "per_1", projectID: "prj", action: "shell", resource: "npm test", time: { created: 5, updated: 6 } };
    const expected = [{ id: "per_1", action: "shell", resource: "npm test", created: 5 }];
    expect(normalizeSavedPermissions([rule])).toEqual(expected);
    expect(normalizeSavedPermissions({ data: [rule] })).toEqual(expected);
  });

  it("keeps an empty resource (a rule for any target) but drops rows without an action", () => {
    expect(
      normalizeSavedPermissions([
        { id: "a", action: "edit", resource: "" },
        { id: "b", resource: "*" },
      ]),
    ).toEqual([{ id: "a", action: "edit", resource: "", created: 0 }]);
  });
});

describe("normalizeUsageStats", () => {
  it("sums what the panel shows and ranks the top models by cost", () => {
    const stats = normalizeUsageStats({
      range: { from: 1, to: 2 },
      sessions: 4,
      subagents: 1,
      prompts: 9,
      steps: 30,
      tokens: { input: 100, output: 50, reasoning: 5, cache: { read: 1000, write: 10 } },
      cost: 1.5,
      tools: { mode: "summary", totals: { calls: 20, succeeded: 18, failed: 2, unfinished: 0 } },
      activeDays: 3,
      streak: 2,
      activity: [],
      models: [
        { model: { providerID: "a", id: "cheap" }, steps: 20, tokens: {}, cost: 0.1 },
        { model: { providerID: "b", id: "pricey" }, steps: 10, tokens: {}, cost: 1.4 },
      ],
    });
    expect(stats).toEqual({
      from: 1,
      to: 2,
      sessions: 4,
      prompts: 9,
      steps: 30,
      cost: 1.5,
      tokens: { input: 100, output: 50, reasoning: 5, cacheRead: 1000, cacheWrite: 10 },
      activeDays: 3,
      tools: { calls: 20, failed: 2 },
      models: [
        { name: "b/pricey", cost: 1.4, steps: 10 },
        { name: "a/cheap", cost: 0.1, steps: 20 },
      ],
    });
  });

  it("returns null without a range", () => {
    expect(normalizeUsageStats({ sessions: 1 })).toBeNull();
  });
});
