import { realpathSync } from "node:fs";

/** A Windows 8.3 short name in a path, e.g. `C:\Users\RUNNER~1\project`. */
const SHORT_NAME = /~\d/;

/**
 * The folder path given to OpenCode. Opened through a Windows short name, a folder reports its changes
 * under its long name and Node aborts the whole process when it watches one: expand it first. Any other
 * path, links included, stays as the user opened it.
 */
export function longPath(
  dir: string,
  platform: NodeJS.Platform = process.platform,
  expand: (dir: string) => string = realpathSync.native,
): string {
  if (platform !== "win32" || !SHORT_NAME.test(dir)) return dir;
  try {
    return expand(dir);
  } catch {
    // Not reachable right now: OpenCode reports the missing folder better than this could.
    return dir;
  }
}

/** Path of a workspace folder as OpenCode knows it: every request and comparison must use the same one. */
export function folderPath(folder: { uri: { fsPath: string } }): string {
  return longPath(folder.uri.fsPath);
}
