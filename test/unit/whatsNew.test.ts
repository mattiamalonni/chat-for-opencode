import { describe, expect, it } from "vitest";
import { changelogUrl, compareVersions, UNKNOWN_PREVIOUS_VERSION, WHATS_NEW, whatsNewSince } from "../../src/shared/whatsNew";
import { STRINGS } from "../../src/shared/strings";

describe("compareVersions", () => {
  it("compares numerically, not as text", () => {
    expect(compareVersions("0.10.0", "0.9.9")).toBe(1);
    expect(compareVersions("1.0.0", "1.0")).toBe(0);
    expect(compareVersions("v0.6.0", "0.6.0")).toBe(0);
    expect(compareVersions("0.6.0-beta.1", "0.6.0")).toBe(0);
    expect(compareVersions("0.5.4", "0.6.0")).toBe(-1);
  });
});

describe("whatsNewSince", () => {
  const items = [
    { id: "tools", since: "0.6.0" },
    { id: "usage", since: "0.7.0" },
  ] as const;

  it("shows what shipped after the last version seen, up to the running one", () => {
    expect(whatsNewSince("0.5.4", "0.6.0", items).map((i) => i.id)).toEqual(["tools"]);
    expect(whatsNewSince("0.5.4", "0.7.1", items).map((i) => i.id)).toEqual(["tools", "usage"]);
    expect(whatsNewSince("0.6.0", "0.7.0", items).map((i) => i.id)).toEqual(["usage"]);
  });

  it("shows nothing before a release ships it, or once it was seen", () => {
    expect(whatsNewSince("0.5.4", "0.5.4", items)).toEqual([]);
    expect(whatsNewSince("0.7.0", "0.7.0", items)).toEqual([]);
  });

  it("treats an install from before this feature as having seen nothing", () => {
    expect(whatsNewSince(UNKNOWN_PREVIOUS_VERSION, "0.6.0", items).map((i) => i.id)).toEqual(["tools"]);
  });

  it("has a title and a detail string for every highlight", () => {
    const strings = STRINGS as Record<string, string>;
    for (const item of WHATS_NEW) {
      expect(strings[`whatsNew.${item.id}.title`], item.id).toBeTruthy();
      expect(strings[`whatsNew.${item.id}.detail`], item.id).toBeTruthy();
    }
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
