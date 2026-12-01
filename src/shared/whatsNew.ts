/**
 * "What's new": the user-facing entries of the latest releases, taken from the CHANGELOG that ships
 * in the VSIX and shown as a Markdown preview after an update (see `src/whatsNew.ts`). Only
 * `**User — …**` entries are kept; `**Internal — …**` ones are build and architecture notes.
 */

/** Numeric comparison of `major.minor.patch`; a `v` prefix and a pre-release or build suffix are ignored. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) =>
    v
      .replace(/^v/, "")
      .split(/[-+]/)[0]
      .split(".")
      .map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

export interface ReleaseNotes {
  version: string;
  date: string;
  /** Markdown bullets, without the `User — ` label. */
  entries: string[];
}

const SECTION = /^## (\d+\.\d+\.\d+)\s+—\s+(.+?)\s*$/;
const USER_ENTRY = /^- \*\*User — /;

/** The newest `count` released sections that have user-facing entries, newest first. */
export function releaseNotes(changelog: string, count = 3): ReleaseNotes[] {
  const releases: ReleaseNotes[] = [];
  let current: ReleaseNotes | undefined;
  let entry: string[] | undefined;
  const closeEntry = () => {
    if (current && entry && USER_ENTRY.test(entry[0])) current.entries.push(entry.join("\n").replace(USER_ENTRY, "- **"));
    entry = undefined;
  };
  for (const line of changelog.split(/\r?\n/)) {
    if (line.startsWith("## ")) {
      closeEntry();
      const match = SECTION.exec(line);
      current = match ? { version: match[1], date: match[2], entries: [] } : undefined;
      if (current) releases.push(current);
      continue;
    }
    if (!current) continue;
    if (line.startsWith("- ")) {
      closeEntry();
      entry = [line];
    } else if (entry && /^\s+\S/.test(line)) {
      entry.push(line);
    } else {
      closeEntry();
    }
  }
  closeEntry();
  return releases.filter((r) => r.entries.length > 0).slice(0, count);
}

/** The Markdown document shown by "What's New". */
export function whatsNewMarkdown(
  releases: ReleaseNotes[],
  text: { title: string; intro: string; empty: string; changelog?: { label: string; url: string } },
): string {
  const lines = [`# ${text.title}`, "", text.intro, ""];
  if (releases.length === 0) lines.push(text.empty, "");
  for (const release of releases) lines.push(`## ${release.version} — ${release.date}`, "", ...release.entries, "");
  if (text.changelog) lines.push("---", "", `[${text.changelog.label}](${text.changelog.url})`, "");
  return lines.join("\n");
}

/** The repository's CHANGELOG on GitHub, derived from `repository.url` in package.json. */
export function changelogUrl(pkg: { repository?: { url?: string } }): string | undefined {
  const repo = pkg.repository?.url?.replace(/^git\+/, "").replace(/\.git$/, "");
  return repo && /^https:\/\/github\.com\//.test(repo) ? `${repo}/blob/main/CHANGELOG.md` : undefined;
}

/**
 * Whether this activation follows an update. `lastSeen` is the version recorded at the previous
 * activation; an install without one is an update only if the extension had been used before
 * (`usedBefore`), since a fresh install is introduced by the walkthrough instead.
 */
export function isUpdate(lastSeen: string | undefined, current: string, usedBefore: boolean): boolean {
  return lastSeen === undefined ? usedBefore : compareVersions(current, lastSeen) > 0;
}
