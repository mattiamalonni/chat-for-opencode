import { applyPatch, parseHunks } from "../shared/patch";

/**
 * Turns a code block from a reply into a reviewable file proposal.
 *
 * The module is DOM- and host-free: every VS Code capability is injected as a hook, so the whole
 * preview → confirm → write flow is unit-testable. The host owns path containment and the actual
 * edit; the webview only sends the block text and the nearest file reference it found in the reply.
 */

export interface CodeProposal {
  mode: "file" | "patch";
  content: string;
}

/** A header alone also counts, so a patch with broken hunks is refused instead of replacing the file. */
const PATCH_HEADER = /^\s*(?:diff --git |@@ )|^--- .*\r?\n\+\+\+ /m;

/** One `--- ` line is not enough: Markdown rules and SQL comments start like that too. */
export function looksLikePatch(text: string): boolean {
  return PATCH_HEADER.test(text) || parseHunks(text).length > 0;
}

/** Full-file blocks are written as they are; unified diffs are applied to the current file. */
export function buildProposal(current: string, text: string): CodeProposal | undefined {
  if (looksLikePatch(text)) {
    const applied = parseHunks(text).length > 0 ? applyPatch(current, text) : undefined;
    return applied === undefined ? undefined : { mode: "patch", content: applied };
  }
  // A code block comes without its last line break, which a text file needs.
  return { mode: "file", content: text === "" || text.endsWith("\n") ? text : `${text}\n` };
}

export interface ApplyCodeHooks<TUri = unknown> {
  t(text: string, ...args: (string | number)[]): string;
  /** Workspace folder of the connected chat, or undefined when there is none. */
  folder(): string | undefined;
  /** Active editor path, offered first in the picker. */
  activePath(): string | undefined;
  /** Resolves and validates a path inside the folder; returns nothing when it escapes. */
  resolve(targetPath: string): Promise<{ uri: TUri; path: string } | undefined>;
  pickPath(candidates: string[]): Promise<string | undefined>;
  read(uri: TUri): Promise<string | undefined>;
  /** Opens a native diff between the real file and the proposed content. */
  preview(uri: TUri, current: string, proposed: string): Promise<void>;
  confirm(): Promise<boolean>;
  /** Applies and saves the content; `false` when the edit was refused or could not be saved. */
  write(uri: TUri, content: string): Promise<boolean>;
  warn(message: string): void;
  info(message: string): void;
}

export class ApplyCodeService<TUri = unknown> {
  constructor(private readonly hooks: ApplyCodeHooks<TUri>) {}

  async apply(text: string, suggested?: string): Promise<void> {
    const h = this.hooks;
    const root = h.folder();
    if (!root) {
      h.warn(h.t("Open a workspace folder before applying code from a reply."));
      return;
    }
    const targetPath = await this.choosePath(suggested);
    if (!targetPath) return;
    const target = await h.resolve(targetPath);
    if (!target) {
      h.warn(h.t("The file is outside the workspace, so it cannot be changed from the chat."));
      return;
    }
    const current = (await h.read(target.uri)) ?? "";
    const proposal = buildProposal(current, text);
    if (!proposal) {
      h.warn(h.t("This code block is not a valid patch for the selected file"));
      return;
    }
    await h.preview(target.uri, current, proposal.content);
    if (!(await h.confirm())) return;
    // The agent (or the user) may have edited the file while the preview was open: writing the
    // proposal now would silently discard that change, which the reviewed diff never showed.
    if (((await h.read(target.uri)) ?? "") !== current) {
      h.warn(h.t("{0} changed while the preview was open. Apply the code again to review the new version.", target.path));
      return;
    }
    // OpenCode reads files from disk: an edit left unsaved in the editor is invisible to the agent.
    if (!(await h.write(target.uri, proposal.content))) {
      h.warn(h.t("The change could not be applied to {0}", target.path));
      return;
    }
    h.info(h.t("Change applied to {0}", target.path));
  }

  private async choosePath(suggested?: string): Promise<string | undefined> {
    const h = this.hooks;
    // The suggested path is untrusted chat content: offer it, but never write without validation.
    const candidates = [...new Set([h.activePath(), suggested].filter((value): value is string => !!value))];
    const picked = candidates.length === 1 ? candidates[0] : await h.pickPath(candidates);
    return picked;
  }
}
