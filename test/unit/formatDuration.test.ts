import { describe, expect, it } from "vitest";
import { formatDuration } from "../../src/webview/messages/duration";
import { makeTranslator, STRINGS } from "../../src/shared/strings";

const t = makeTranslator(STRINGS);

describe("formatDuration", () => {
  it("uses seconds, then minutes and seconds, then hours and minutes", () => {
    expect(formatDuration(42_000, t)).toBe("42s");
    expect(formatDuration(125_000, t)).toBe("2m 5s");
    expect(formatDuration(59 * 60_000 + 59_600, t)).toBe("59m 59s");
    expect(formatDuration(3_600_000, t)).toBe("1h 0m");
    expect(formatDuration(2 * 3_600_000 + 5 * 60_000 + 30_000, t)).toBe("2h 5m");
  });

  it("never goes negative", () => {
    expect(formatDuration(-5_000, t)).toBe("0s");
  });
});
