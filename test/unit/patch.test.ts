import { describe, expect, it } from "vitest";
import { applyPatch, diffRows, hunksSides, parseHunks, sidesFromPatch } from "../../src/shared/patch";

// Real patches recorded from OpenCode 2.2.7.
const TOOL_PATCH =
  "Index: a.txt\n===================================================================\n--- a.txt\n+++ a.txt\n@@ -1,1 +1,1 @@\n-a\n+b\n";
const GIT_PATCH = "diff --git a/a.txt b/a.txt\nindex 7898192..6178079 100644\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+b\n";

describe("patch", () => {
  it("parses tool-style and git-style hunks", () => {
    expect(parseHunks(TOOL_PATCH)).toEqual([{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-a", "+b"] }]);
    expect(parseHunks(GIT_PATCH)[0].lines).toEqual(["-a", "+b"]);
  });

  it("builds a changes-only view from hunks, with a header per file", () => {
    const patch = "--- a\n+++ b\n@@ -1,3 +1,3 @@\n keep\n-old\n+new\n tail\n";
    expect(hunksSides([{ file: "src/a.ts", patch }])).toEqual({
      before: ["===== src/a.ts =====", "keep", "old", "tail"].join("\n"),
      after: ["===== src/a.ts =====", "keep", "new", "tail"].join("\n"),
    });
  });

  it("lists the rows of an inline diff with their line numbers, hunks separated by a gap", () => {
    const patch = "@@ -4,3 +4,3 @@\n keep\n-old\n+new\r\n tail\n@@ -20 +20,2 @@\n last\n+end\n\\ No newline at end of file\n";
    expect(diffRows(patch)).toEqual([
      { kind: "context", line: 4, text: "keep" },
      { kind: "del", line: 5, text: "old" },
      { kind: "add", line: 5, text: "new" },
      { kind: "context", line: 6, text: "tail" },
      { kind: "gap", text: "" },
      { kind: "context", line: 20, text: "last" },
      { kind: "add", line: 21, text: "end" },
    ]);
    expect(diffRows("not a patch")).toEqual([]);
  });

  it("applies forward (proposed change) and reverse (reconstruct original)", () => {
    expect(applyPatch("a\n", TOOL_PATCH)).toBe("b\n");
    expect(applyPatch("b\n", GIT_PATCH, { reverse: true })).toBe("a\n");
  });

  it("handles multiple hunks with context and offset drift", () => {
    const before = Array.from({ length: 20 }, (_, i) => `line${i + 1}`).join("\n") + "\n";
    const patch = [
      "--- f",
      "+++ f",
      "@@ -2,3 +2,3 @@",
      " line2",
      "-line3",
      "+LINE3",
      " line4",
      "@@ -15,3 +15,4 @@",
      " line15",
      " line16",
      "+inserted",
      " line17",
      "",
    ].join("\n");
    const after = applyPatch(before, patch)!;
    expect(after).toContain("LINE3\nline4");
    expect(after).toContain("line16\ninserted\nline17");
    expect(applyPatch(after, patch, { reverse: true })).toBe(before);
    // A line inserted at the top shifts everything: the patch must still apply.
    expect(applyPatch("header\n" + before, patch)).toContain("LINE3");
  });

  it("creates and deletes whole files", () => {
    const add = "--- /dev/null\n+++ new.txt\n@@ -0,0 +1,2 @@\n+x\n+y\n";
    expect(applyPatch("", add)).toBe("x\ny\n");
    expect(applyPatch("x\ny\n", add, { reverse: true })).toBe("");
  });

  it("respects '\\ No newline at end of file'", () => {
    const p = "--- f\n+++ f\n@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n\\ No newline at end of file\n";
    expect(applyPatch("old", p)).toBe("new");
  });

  it("preserves CRLF line endings", () => {
    expect(applyPatch("a\r\nz\r\n", "@@ -1,1 +1,1 @@\n-a\n+b\n")).toBe("b\r\nz\r\n");
  });

  it("applies the CRLF patches a Windows checkout produces, in both directions", () => {
    const patch = "--- f\n+++ f\n@@ -1,3 +1,3 @@\n a\r\n-b\r\n+B\r\n c\r\n";
    expect(applyPatch("a\r\nb\r\nc\r\n", patch)).toBe("a\r\nB\r\nc\r\n");
    expect(applyPatch("a\r\nB\r\nc\r\n", patch, { reverse: true })).toBe("a\r\nb\r\nc\r\n");
    // A patch saved with CRLF throughout must not bring those endings into an LF file.
    expect(applyPatch("a\nb\nc\n", patch.replace(/\r?\n/g, "\r\n"))).toBe("a\nB\nc\n");
  });

  it("leaves the endings of untouched lines alone in a file that mixes them", () => {
    expect(applyPatch("a\r\nb\nc\r\n", "@@ -2 +2 @@\n-b\n+B\n")).toBe("a\r\nB\nc\r\n");
    expect(applyPatch("a\r\nb", "@@ -2 +2,2 @@\n b\n+c\n")).toBe("a\r\nb\r\nc\r\n");
  });

  it("accepts the wrong line numbers and counts models write", () => {
    const hunk = (header: string) => `--- f\n+++ f\n${header}\n a\n-b\n+B\n c\n`;
    for (const header of ["@@ -1,2 +1,2 @@", "@@ -1,9 +1,9 @@", "@@ -1 +1 @@", "@@ -40,3 +40,3 @@"])
      expect(applyPatch("a\nb\nc\nd\n", hunk(header))).toBe("a\nB\nc\nd\n");
  });

  it("keeps the files of a multi-file patch apart and never applies it to one of them", () => {
    const two = `${TOOL_PATCH}--- b.txt\n+++ b.txt\n@@ -1 +1 @@\n-c\n+d\n`;
    expect(diffRows(two).map((row) => row.text)).toEqual(["a", "b", "", "c", "d"]);
    expect(applyPatch("a\nc\n", two)).toBeUndefined();
    // A removed `-- x` line is not the header of a file.
    expect(applyPatch("-- old\nx\n", "--- f\n+++ f\n@@ -1,2 +1,2 @@\n--- old\n+-- new\n x\n")).toBe("-- new\nx\n");
    expect(applyPatch("-- a\nx\n", "@@ -1,2 +1,2 @@\n--- a\n+++ b\n x\n")).toBe("++ b\nx\n");
  });

  it("returns undefined when the content does not match", () => {
    expect(applyPatch("something else\n", TOOL_PATCH)).toBeUndefined();
  });

  it("derives both sides from the patch alone", () => {
    expect(sidesFromPatch(TOOL_PATCH)).toEqual({ before: "a", after: "b" });
  });

  it("tells the files of a patch apart even when the first one's counts are wrong", () => {
    const second = "--- a/y\n+++ b/y\n@@ -1 +1 @@\n-one\n+uno\n";
    for (const counts of ["-1,9 +1,9", "-1,2 +1,2", "-1 +1"]) {
      const patch = `--- a/x\n+++ b/x\n@@ ${counts} @@\n ctx\n-old\n+new\n${second}`;
      expect(diffRows(patch).map((row) => row.text)).toEqual(["ctx", "old", "new", "", "one", "uno"]);
      expect(applyPatch("ctx\nold\none\n", patch)).toBeUndefined();
    }
  });

  it("keeps a changed line that only looks like a file header", () => {
    const patch = "--- a/q.sql\n+++ b/q.sql\n@@ -1,2 +1,2 @@\n a\n--- old\n+++ new\n@@ -4 +4 @@\n-d\n+D\n";
    expect(applyPatch("a\n-- old\nc\nd\n", patch)).toBe("a\n++ new\nc\nD\n");
  });
});
