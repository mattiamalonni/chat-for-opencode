import { describe, expect, it } from "vitest";
import { groupSessions } from "../../src/shared/sessionGroups";

const now = new Date(2026, 5, 15, 10, 30).getTime();
const at = (day: number, hour = 12, minute = 0) => new Date(2026, 5, day, hour, minute).getTime();

describe("groupSessions", () => {
  it("splits by calendar day, not by elapsed hours", () => {
    const groups = groupSessions(
      [
        { id: "midnight", updated: at(15, 0) },
        { id: "lateYesterday", updated: at(14, 23, 59) },
        { id: "week", updated: at(8, 0) },
        { id: "older", updated: at(7, 23, 59) },
      ],
      now,
    );
    expect(groups.map((g) => [g.id, g.items.map((s) => s.id)])).toEqual([
      ["today", ["midnight"]],
      ["yesterday", ["lateYesterday"]],
      ["week", ["week"]],
      ["older", ["older"]],
    ]);
  });

  it("puts live sessions first, the ones blocked on the user on top, and drops empty sections", () => {
    const groups = groupSessions(
      [
        { id: "running", updated: at(15), busy: true },
        { id: "idle", updated: at(15, 9) },
        { id: "shell", updated: at(1), waiting: true },
        { id: "question", updated: at(15, 8), busy: true, needsInput: true },
      ],
      now,
    );
    expect(groups.map((g) => [g.id, g.items.map((s) => s.id)])).toEqual([
      ["active", ["question", "running", "shell"]],
      ["today", ["idle"]],
    ]);
  });

  it("keeps a clock-skewed future session under today and handles an empty list", () => {
    expect(groupSessions([{ updated: at(16) }], now).map((g) => g.id)).toEqual(["today"]);
    expect(groupSessions([], now)).toEqual([]);
  });
});
