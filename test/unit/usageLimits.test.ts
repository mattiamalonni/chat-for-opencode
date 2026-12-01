import { describe, expect, it } from "vitest";
import { normalizeUsageLimits } from "../../src/shared/usage";

const meter = (percent: number, limited = false) => ({ percent, limited, resetsAt: 1_800_000_000_000 });

describe("normalizeUsageLimits", () => {
  it("returns null when the location is not signed in", () => {
    expect(normalizeUsageLimits(null)).toBeNull();
    expect(normalizeUsageLimits({ budgets: [] })).toBeNull();
  });

  it("keeps the Go allowance, budgets and an https usage page", () => {
    const limits = normalizeUsageLimits({
      workspace: { id: "wrk", name: "Acme", usageURL: "https://opencode.ai/workspace/wrk/usage" },
      go: { rolling: meter(12), weekly: meter(140, true), monthly: meter(-5) },
      budgets: [
        {
          id: "b1",
          limit: 50,
          spent: 12.5,
          scope: "combined",
          per: "set",
          coverage: "models",
          models: [{ providerID: "anthropic", modelID: "claude", name: "Claude" }],
          vendors: [],
          picked: false,
          shared: true,
          resetsAt: 1_800_000_000_000,
        },
      ],
    });
    expect(limits).toEqual({
      workspace: { name: "Acme", usageURL: "https://opencode.ai/workspace/wrk/usage" },
      go: { rolling: meter(12), weekly: meter(100, true), monthly: meter(0) },
      budgets: [{ id: "b1", limit: 50, spent: 12.5, resetsAt: 1_800_000_000_000, models: ["Claude"] }],
    });
  });

  it("drops malformed parts instead of failing", () => {
    const limits = normalizeUsageLimits({
      workspace: { id: "wrk", usageURL: "javascript:alert(1)" },
      go: { rolling: meter(10), weekly: { percent: "x" }, monthly: meter(5) },
      budgets: [{ id: "b1", limit: "50" }, "nope"],
    });
    expect(limits).toEqual({ workspace: {}, budgets: [] });
  });
});
