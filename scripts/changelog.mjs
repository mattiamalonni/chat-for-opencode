// CHANGELOG.md maintenance for a release, as pure functions (tested in test/unit/changelog.test.ts).
// The release workflow publishes the notes of the `## X.Y.Z — date` section at tag time, so older
// sections can be retired from the file before the next release: they live on in GitHub Releases.

/** Released versions the file keeps, the one being released included. */
export const RELEASES_KEPT = 6;

const VERSION = /^\d+\.\d+\.\d+$/;
const RELEASED = /^## (\d+\.\d+\.\d+) — /;

/**
 * Turns `## Unreleased` into `## <version> — <date>` and retires the released sections beyond
 * `keep` (oldest first), pointing "Older releases" at the oldest version still in the file.
 * Throws when the file is not in the expected shape, so a release never starts from a broken file.
 */
export function prepareChangelog(text, version, date, keep = RELEASES_KEPT) {
  if (!VERSION.test(version)) throw new Error(`Not a release version: ${version}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Not a date: ${date}`);
  const lines = text.split("\n");
  const unreleased = lines.findIndex((line) => line.trim() === "## Unreleased");
  if (unreleased < 0) throw new Error("CHANGELOG.md has no `## Unreleased` section to release.");
  const older = lines.findIndex((line) => line.trim() === "## Older releases");
  if (older < 0) throw new Error("CHANGELOG.md has no `## Older releases` section.");
  if (lines.some((line) => line.startsWith(`## ${version} `))) throw new Error(`CHANGELOG.md already has a ${version} section.`);
  const nextHeading = lines.findIndex((line, i) => i > unreleased && line.startsWith("## "));
  if (!lines.slice(unreleased + 1, nextHeading).some((line) => line.startsWith("- "))) {
    throw new Error("The `## Unreleased` section has no entries.");
  }
  lines[unreleased] = `## ${version} — ${date}`;

  // Released sections, newest first, up to "Older releases".
  const sections = [];
  for (let i = 0; i < older; i++) {
    const match = RELEASED.exec(lines[i]);
    if (match) sections.push({ version: match[1], start: i });
  }
  const retired = sections.slice(keep);
  const kept = sections.slice(0, keep);
  const out = retired.length > 0 ? [...lines.slice(0, retired[0].start), ...lines.slice(older)] : lines;

  // "Releases before X are documented in GitHub Releases": X is the oldest version still here.
  const oldest = kept.at(-1)?.version;
  const pointer = out.findIndex((line) => /^Releases before \d+\.\d+\.\d+ are documented/.test(line));
  if (oldest && pointer >= 0) out[pointer] = out[pointer].replace(/^Releases before \d+\.\d+\.\d+/, `Releases before ${oldest}`);

  return { text: out.join("\n"), retired: retired.map((s) => s.version), kept: kept.map((s) => s.version) };
}
