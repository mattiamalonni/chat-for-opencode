/**
 * "What's new" highlights shown once in the chat after the extension is updated. Each entry names
 * the release that introduced it; its title and detail live in `STRINGS` as
 * `whatsNew.<id>.title` / `whatsNew.<id>.detail`, so they are translated like the rest of the UI.
 *
 * Add an entry when a release ships something people would not find on their own. Keep the list
 * short: only the highlights of the versions between the last one seen and the current one show.
 */

/** What a highlight's button does in the chat. */
export type WhatsNewAction = "tools" | "usage" | "btw" | "sessions";

export interface WhatsNewItem {
  id: "tools" | "usage" | "btw" | "sessions";
  /** First release that ships it. */
  since: string;
  action?: WhatsNewAction;
}

export const WHATS_NEW: readonly WhatsNewItem[] = [
  { id: "tools", since: "0.6.0", action: "tools" },
  { id: "usage", since: "0.6.0", action: "usage" },
  { id: "btw", since: "0.6.0", action: "btw" },
  { id: "sessions", since: "0.6.0", action: "sessions" },
];

/** Version of an install that used the extension before it remembered the last version seen. */
export const UNKNOWN_PREVIOUS_VERSION = "0.0.0";

/** Numeric comparison of `major.minor.patch`; a pre-release or build suffix is ignored. */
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

/** Highlights released after `lastSeen` and up to `current`. */
export function whatsNewSince(lastSeen: string, current: string, items: readonly WhatsNewItem[] = WHATS_NEW): WhatsNewItem[] {
  return items.filter((item) => compareVersions(item.since, lastSeen) > 0 && compareVersions(item.since, current) <= 0);
}

/** The repository's CHANGELOG on GitHub, derived from `repository.url` in package.json. */
export function changelogUrl(pkg: { repository?: { url?: string } }): string | undefined {
  const repo = pkg.repository?.url?.replace(/^git\+/, "").replace(/\.git$/, "");
  return repo && /^https:\/\/github\.com\//.test(repo) ? `${repo}/blob/main/CHANGELOG.md` : undefined;
}
