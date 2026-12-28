import { describe, expect, it } from "vitest";
import { formatPromptDiagnostics, formatPromptDiff } from "../../src/chat/promptContext";

describe("$diff prompt variable", () => {
  it("formats the working-tree diff, its truncation flag and untracked files", () => {
    expect(formatPromptDiff({ diff: "@@ -1 +1 @@", truncated: true, untracked: ["new.ts"] })).toBe(
      "@@ -1 +1 @@\n(diff truncated)\nUntracked files: new.ts",
    );
  });

  it("explains an empty repository", () => {
    expect(formatPromptDiff({ diff: "", truncated: false, untracked: [] })).toBe("(no tracked changes)");
  });

  it("still names the untracked files after a very long diff", () => {
    const text = formatPromptDiff({ diff: "x".repeat(20_000), truncated: true, untracked: ["new.ts"] });
    expect(text).toContain("… truncated");
    expect(text.endsWith("(diff truncated)\nUntracked files: new.ts")).toBe(true);
  });

  it("caps very long diffs", () => {
    expect(formatPromptDiff({ diff: "x".repeat(12_100), truncated: false, untracked: [] })).toContain("… truncated");
  });
});

describe("$problems prompt variable", () => {
  it("puts errors first and says how many problems were left out", () => {
    const at = (severity: number, message: string) => ({ uri: "/a.ts", startLine: 0, message, severity });
    const text = formatPromptDiagnostics([...Array.from({ length: 45 }, () => at(3, "hint")), at(0, "broken")]);
    expect(text.split("\n")[0]).toContain("Error at /a.ts:1: broken");
    expect(text.split("\n").at(-1)).toBe("(6 more not shown)");
  });

  it("formats diagnostics with severity, path and line", () => {
    expect(formatPromptDiagnostics([{ uri: "/work/src/app.ts", startLine: 3, message: " unused import ", severity: 1 }])).toBe(
      "- Warning at /work/src/app.ts:4: unused import",
    );
  });

  it("says when there is nothing to report", () => {
    expect(formatPromptDiagnostics([])).toBe("No diagnostics reported for the active file.");
  });
});
