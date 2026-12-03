/**
 * "What's new": the user-facing entries of the latest releases, taken from the CHANGELOG that ships
 * in the VSIX and shown in the dedicated What's New panel after an update (see `src/whatsNew.ts`). Only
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

/** One release-note bullet split into its bold title and its Markdown body. */
export interface ReleaseEntry {
  /** The bold lead-in without its colon, as inline Markdown (it may hold `code`); absent when the bullet has none. */
  title?: string;
  /** Inline Markdown, continuation lines joined with a space, starting with a capital letter. */
  body: string;
}

/** Splits `- **Title:** text` (continuation lines indented) into a title and a body. */
export function parseEntry(entry: string): ReleaseEntry {
  const text = entry
    .replace(/^- /, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .join(" ")
    .trim();
  const match = /^\*\*(.+?):\*\*\s*([\s\S]*)$/.exec(text) ?? /^\*\*(.+?)\*\*:\s*([\s\S]*)$/.exec(text);
  if (!match) return { body: text };
  // In the CHANGELOG the body continues the title after a colon; standing alone it starts a sentence.
  const body = match[2].trim().replace(/^\p{Ll}/u, (c) => c.toUpperCase());
  return { title: match[1].trim(), body };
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
