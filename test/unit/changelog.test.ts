import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

interface ChangelogModule {
  prepareChangelog(text: string, version: string, date: string): { text: string; retired: string[]; kept: string[] };
}

// A variable specifier keeps tsc from resolving the untyped .mjs module.
const modulePath = "../../scripts/changelog.mjs";
const load = () => import(modulePath) as Promise<ChangelogModule>;

const section = (version: string) => `## ${version} — 2026-01-01\n\n- **User — Change ${version}:** text.\n`;
const file = (versions: string[], unreleased = "- **User — New thing:** shipped next.\n") =>
  [
    "# Changelog\n\nLegend.\n",
    `## Unreleased\n\n${unreleased}`,
    ...versions.map(section),
    "## Older releases\n\nReleases before 0.1.0 are documented in [GitHub Releases](https://example.test).\n",
  ].join("\n");

describe("prepareChangelog", () => {
  it("dates the Unreleased section and keeps the patches down to the last released minor", async () => {
    const { prepareChangelog } = await load();
    const versions = ["0.6.1", "0.6.0", "0.5.4", "0.5.3", "0.5.0", "0.4.2"];
    const result = prepareChangelog(file(versions), "0.6.2", "2026-12-02");
    expect(result.kept).toEqual(["0.6.2", "0.6.1", "0.6.0"]);
    expect(result.retired).toEqual(["0.5.4", "0.5.3", "0.5.0", "0.4.2"]);
    expect(result.text).toContain("## 0.6.2 — 2026-12-02\n\n- **User — New thing:**");
    expect(result.text).not.toContain("## Unreleased");
    expect(result.text).not.toContain("## 0.5.4 ");
    expect(result.text).toContain("Releases before 0.6.0 are documented");
    // The section the workflow publishes is intact, and the pointer section survives.
    expect(result.text).toMatch(/## 0\.6\.2 — 2026-12-02\n\n- \*\*User — New thing:\*\* shipped next\.\n\n## 0\.6\.1/);
    expect(result.text.trimEnd().split("\n").at(-1)).toContain("GitHub Releases");
  });

  it("releasing a minor keeps the whole previous minor line", async () => {
    const { prepareChangelog } = await load();
    const result = prepareChangelog(file(["0.6.2", "0.6.1", "0.6.0", "0.5.4", "0.5.0"]), "0.7.0", "2026-12-02");
    expect(result.kept).toEqual(["0.7.0", "0.6.2", "0.6.1", "0.6.0"]);
    expect(result.retired).toEqual(["0.5.4", "0.5.0"]);
    expect(result.text).toContain("Releases before 0.6.0 are documented");
  });

  it("treats a major as a minor boundary", async () => {
    const { prepareChangelog } = await load();
    const result = prepareChangelog(file(["1.0.1", "1.0.0", "0.9.3"]), "1.0.2", "2026-12-02");
    expect(result.kept).toEqual(["1.0.2", "1.0.1", "1.0.0"]);
    expect(result.retired).toEqual(["0.9.3"]);
  });

  it("retires nothing while the file holds no earlier minor", async () => {
    const { prepareChangelog } = await load();
    const result = prepareChangelog(file(["0.1.2", "0.1.1"]), "0.1.3", "2026-12-02");
    expect(result.retired).toEqual([]);
    expect(result.kept).toEqual(["0.1.3", "0.1.2", "0.1.1"]);
    expect(result.text).toContain("Releases before 0.1.1 are documented");
  });

  it("refuses a file that is not ready to release", async () => {
    const { prepareChangelog } = await load();
    expect(() => prepareChangelog(file(["0.1.0"], ""), "0.1.1", "2026-12-02")).toThrow(/no entries/);
    expect(() => prepareChangelog(file(["0.1.0"]).replace("## Unreleased", "## Next"), "0.1.1", "2026-12-02")).toThrow(/Unreleased/);
    expect(() => prepareChangelog(file(["0.1.1"]), "0.1.1", "2026-12-02")).toThrow(/already has/);
    expect(() => prepareChangelog(file(["0.1.0"]), "v1", "2026-12-02")).toThrow(/release version/);
  });

  it("can prepare the CHANGELOG that is in the repository once it has an Unreleased section", async () => {
    const { prepareChangelog } = await load();
    const text = readFileSync(join(__dirname, "../../CHANGELOG.md"), "utf8");
    const withNext = text.includes("## Unreleased")
      ? text
      : text.replace(/\n## (\d+\.\d+\.\d+) — /, "\n## Unreleased\n\n- **User — Next:** placeholder.\n\n## $1 — ");
    const result = prepareChangelog(withNext, "99.0.0", "2026-12-02");
    expect(result.kept[0]).toBe("99.0.0");
    // The file ends at the last minor released before 99.0.0: the only X.Y.0 kept after it.
    const rest = result.kept.slice(1);
    expect(rest.at(-1)).toMatch(/\.0$/);
    expect(rest.filter((v) => v.endsWith(".0"))).toHaveLength(1);
  });
});
