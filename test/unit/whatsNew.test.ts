import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { changelogUrl, compareVersions, isUpdate, releaseNotes, whatsNewMarkdown } from "../../src/shared/whatsNew";

const CHANGELOG = `# Changelog

Legend: intro text.

## Unreleased

- **User — Not shipped yet:** must not appear.

## 0.6.0 — 2026-12-01

- **User — Archive sessions:** each row can be archived
  instead of deleted.
- **Internal — Build:** bundler change.
- **User — Usage panel:** the context meter opens a panel.

## 0.5.9 — 2026-11-30

- **Internal — Only internal work:** nothing for users.

## 0.5.4 — 2026-11-30

- **User — Arrow keys:** move between lines.

## 0.5.3 — 2026-11-29

- **User — Status bar:** richer panel.

## 0.5.2 — 2026-11-28

- **User — Too old:** beyond the three releases shown.

## Older releases

See GitHub.
`;

describe("releaseNotes", () => {
  it("keeps the user entries of the three newest released versions that have any", () => {
    const notes = releaseNotes(CHANGELOG);
    expect(notes.map((r) => r.version)).toEqual(["0.6.0", "0.5.4", "0.5.3"]);
    expect(notes[0]).toEqual({
      version: "0.6.0",
      date: "2026-12-01",
      entries: [
        "- **Archive sessions:** each row can be archived\n  instead of deleted.",
        "- **Usage panel:** the context meter opens a panel.",
      ],
    });
  });

  it("parses the CHANGELOG that ships with the extension", () => {
    const notes = releaseNotes(readFileSync(join(__dirname, "../../CHANGELOG.md"), "utf8"));
    expect(notes.length).toBeGreaterThan(0);
    expect(notes.length).toBeLessThanOrEqual(3);
    for (const release of notes) {
      expect(release.version).toMatch(/^\d+\.\d+\.\d+$/);
      for (const entry of release.entries) expect(entry).not.toMatch(/User —|Internal —/);
    }
  });
});

describe("whatsNewMarkdown", () => {
  const text = { title: "What's new", intro: "Latest changes.", empty: "Nothing yet." };

  it("renders each release as a section, then the changelog link", () => {
    const md = whatsNewMarkdown(releaseNotes(CHANGELOG, 1), {
      ...text,
      changelog: { label: "Full changelog", url: "https://x.test/CHANGELOG.md" },
    });
    expect(md).toContain("# What's new\n\nLatest changes.");
    expect(md).toContain("## 0.6.0 — 2026-12-01\n\n- **Archive sessions:**");
    expect(md).toContain("[Full changelog](https://x.test/CHANGELOG.md)");
    expect(md).not.toContain("Internal");
  });

  it("says so when there is nothing to show", () => {
    expect(whatsNewMarkdown([], text)).toContain("Nothing yet.");
  });
});

describe("compareVersions", () => {
  it("compares numerically, not as text", () => {
    expect(compareVersions("0.10.0", "0.9.9")).toBe(1);
    expect(compareVersions("1.0.0", "1.0")).toBe(0);
    expect(compareVersions("v0.6.0", "0.6.0")).toBe(0);
    expect(compareVersions("0.6.0-beta.1", "0.6.0")).toBe(0);
    expect(compareVersions("0.5.4", "0.6.0")).toBe(-1);
  });
});

describe("isUpdate", () => {
  it("is an update when the running version is newer than the last one seen", () => {
    expect(isUpdate("0.5.4", "0.6.0", true)).toBe(true);
    expect(isUpdate("0.6.0", "0.6.0", true)).toBe(false);
    expect(isUpdate("0.6.1", "0.6.0", true)).toBe(false);
  });

  it("treats a missing record as an update only for an install that was used before", () => {
    expect(isUpdate(undefined, "0.6.1", true)).toBe(true);
    expect(isUpdate(undefined, "0.6.1", false)).toBe(false);
  });
});

describe("changelogUrl", () => {
  it("points at the CHANGELOG of a GitHub repository", () => {
    expect(changelogUrl({ repository: { url: "https://github.com/acme/chat.git" } })).toBe(
      "https://github.com/acme/chat/blob/main/CHANGELOG.md",
    );
    expect(changelogUrl({ repository: { url: "git+https://github.com/acme/chat.git" } })).toBe(
      "https://github.com/acme/chat/blob/main/CHANGELOG.md",
    );
  });

  it("gives nothing for other hosts or a missing repository", () => {
    expect(changelogUrl({ repository: { url: "https://gitlab.com/acme/chat.git" } })).toBeUndefined();
    expect(changelogUrl({})).toBeUndefined();
  });
});
