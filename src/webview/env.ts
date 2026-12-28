import { shouldIsolateKey, type Platform } from "../shared/keys";

export const env: { platform: Platform; toolOutputLimit: number; collapseFinishedTurns: boolean } = {
  platform: /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
    ? "mac"
    : /Win/.test(navigator.platform)
      ? "windows"
      : "linux",
  toolOutputLimit: 4000,
  collapseFinishedTurns: true,
};

/** "⌘F" on a Mac, "Ctrl+F" elsewhere: how a chat shortcut is written in tooltips and menus. */
export function chord(letter: string): string {
  return env.platform === "mac" ? `⌘${letter}` : `Ctrl+${letter}`;
}

/** Keeps typing keys inside text fields instead of letting VS Code run keybindings (see docs/DECISIONS.md D7). */
export function isolateKeys(e: KeyboardEvent): void {
  if (shouldIsolateKey(e, env.platform)) e.stopPropagation();
}
