import * as vscode from "vscode";

import { WHATS_NEW_SEEN_KEY } from "./chat/storageKeys";
import { changelogUrl, isUpdate, releaseNotes, whatsNewMarkdown } from "./shared/whatsNew";

/** Releases shown in "What's New". */
const RELEASES_SHOWN = 3;

type PackageJson = { version?: string; repository?: { url?: string } };

/**
 * Writes the "What's New" document (user-facing entries of the latest releases, from the bundled
 * CHANGELOG) to the extension's global storage and opens it in VS Code's Markdown preview. It is
 * read-only by design: the preview only explains what changed.
 */
export async function showWhatsNew(context: vscode.ExtensionContext): Promise<void> {
  const pkg = context.extension.packageJSON as PackageJson;
  let changelog = "";
  try {
    changelog = new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(context.extensionUri, "CHANGELOG.md")));
  } catch {
    // A missing CHANGELOG still opens the page, which then says there are no notes.
  }
  const url = changelogUrl(pkg);
  const markdown = whatsNewMarkdown(releaseNotes(changelog, RELEASES_SHOWN), {
    title: vscode.l10n.t("What's new in Chat for OpenCode"),
    intro: vscode.l10n.t("The latest changes, newest first. Reopen this page from the … menu of the OpenCode view."),
    empty: vscode.l10n.t("No release notes are available."),
    ...(url ? { changelog: { label: vscode.l10n.t("Full changelog on GitHub"), url } } : {}),
  });
  await vscode.workspace.fs.createDirectory(context.globalStorageUri);
  const file = vscode.Uri.joinPath(context.globalStorageUri, "whats-new.md");
  await vscode.workspace.fs.writeFile(file, new TextEncoder().encode(markdown));
  await vscode.commands.executeCommand("markdown.showPreview", file);
}

/**
 * Opens "What's New" once after an update, unless `opencode.showWhatsNew` is off. Always records the
 * running version, so turning the setting back on does not replay an old update. `usedBefore` is
 * whether the extension had been activated before; a fresh install shows the walkthrough instead.
 */
export function showWhatsNewAfterUpdate(context: vscode.ExtensionContext, usedBefore: boolean, log: (line: string) => void): void {
  const current = (context.extension.packageJSON as PackageJson).version ?? "0.0.0";
  const lastSeen = context.globalState.get<string>(WHATS_NEW_SEEN_KEY);
  const updated = isUpdate(lastSeen, current, usedBefore);
  if (lastSeen !== current) void context.globalState.update(WHATS_NEW_SEEN_KEY, current);
  if (!updated || !vscode.workspace.getConfiguration("opencode").get<boolean>("showWhatsNew", true)) return;
  showWhatsNew(context).catch((err) => log(`[whatsNew] could not open: ${String(err)}`));
}
