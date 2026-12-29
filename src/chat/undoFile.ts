import type { FileDiff } from "../shared/api";
import { applyPatch, parseHunks } from "../shared/patch";

/**
 * Takes one file of the _Changed files_ panel back to how it was before the conversation, by reversing
 * the session's patch on the file as it is now. Host-free like `applyCode.ts`: VS Code comes in as hooks.
 */
export interface UndoFileHooks<TUri = unknown> {
  t(text: string, ...args: (string | number)[]): string;
  /** Resolves and validates a path inside the folder; returns nothing when it escapes. */
  resolve(targetPath: string): Promise<{ uri: TUri; path: string } | undefined>;
  read(uri: TUri): Promise<string | undefined>;
  confirm(message: string, detail: string, action: string): Promise<boolean>;
  write(uri: TUri, content: string): Promise<boolean>;
  /** Moves the file to the trash. */
  remove(uri: TUri): Promise<boolean>;
  warn(message: string): void;
}

export type UndoableFile = Pick<FileDiff, "file" | "patch" | "status">;

/** What the file must become: its old text, or `null` when it did not exist. `undefined`: cannot tell. */
export function undoneContent(current: string | undefined, { patch, status }: UndoableFile): string | null | undefined {
  // Without hunks (a binary file, a rename) `applyPatch` has nothing to reverse and returns the file as it is.
  if (parseHunks(patch).length === 0) return undefined;
  // A deleted file that is there again was written by someone else since.
  if (status === "deleted" ? current !== undefined : current === undefined) return undefined;
  const before = applyPatch(current ?? "", patch, { reverse: true });
  // Lines added to a new file after the agent stay: only a file left empty goes.
  return status === "added" && before === "" ? null : before;
}

export class UndoFileService<TUri = unknown> {
  constructor(private readonly h: UndoFileHooks<TUri>) {}

  /** True once the file is back to its state before the conversation. */
  async undo(file: UndoableFile): Promise<boolean> {
    const h = this.h;
    const target = await h.resolve(file.file);
    if (!target) {
      h.warn(h.t("The file is outside the workspace, so it cannot be changed from the chat."));
      return false;
    }
    const current = await h.read(target.uri);
    const before = undoneContent(current, file);
    if (before === undefined) {
      h.warn(h.t("{0} has changed since, so its changes cannot be undone automatically. Open the diff to do it by hand.", target.path));
      return false;
    }
    const detail =
      before === null
        ? h.t("The file did not exist before this conversation: it is moved to the trash.")
        : h.t(
            "The file goes back to how it was before this conversation. Edits you made to it between one reply and the next are undone too.",
          );
    if (!(await h.confirm(h.t("Undo the changes to {0}?", target.path), detail, h.t("Undo changes")))) return false;
    // The agent or the user may have written it while the question was open.
    if ((await h.read(target.uri)) !== current) {
      h.warn(h.t("{0} changed in the meantime, so nothing was undone. Try again.", target.path));
      return false;
    }
    const done = before === null ? await h.remove(target.uri) : await h.write(target.uri, before);
    if (!done) h.warn(h.t("The change could not be applied to {0}", target.path));
    return done;
  }
}
