import * as vscode from "vscode";

import { loadBundle } from "./chat/viewProvider";
import { WHATS_NEW_SEEN_KEY } from "./chat/storageKeys";
import type { WhatsNewHostMessage, WhatsNewText, WhatsNewWebviewMessage } from "./shared/protocol";
import { isWhatsNewWebviewMessage } from "./shared/protocolGuards";
import { changelogUrl, isUpdate, releaseNotes } from "./shared/whatsNew";

/** Releases shown in "What's New". */
const RELEASES_SHOWN = 3;
const SETTING = "showWhatsNew";
export const WHATS_NEW_VIEW_TYPE = "opencode.whatsNew";

type PackageJson = { version?: string; repository?: { url?: string } };

/**
 * Host side of the What's New panel: the user-facing entries of the latest releases (from the
 * bundled CHANGELOG) and a checkbox bound to `opencode.showWhatsNew`, so the panel can be turned off
 * for the next update right where it appears. It is read-only otherwise.
 */
export class WhatsNewPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  /** Version installed before the update that opened the panel; unset when opened by hand. */
  private since: string | undefined;
  private subscriptions: vscode.Disposable[] = [];
  private readonly configWatcher: vscode.Disposable;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly log: (line: string) => void,
  ) {
    this.configWatcher = vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(`opencode.${SETTING}`)) this.post({ type: "showOnUpdate", value: showOnUpdate() });
    });
  }

  /** Opens the panel, or reveals it. `since` marks the releases newer than the previous install. */
  open(since?: string): void {
    this.since = since;
    if (this.panel) {
      this.panel.reveal();
      void this.sendInit();
      return;
    }
    const dist = vscode.Uri.joinPath(this.context.extensionUri, "dist");
    const panel = vscode.window.createWebviewPanel(WHATS_NEW_VIEW_TYPE, panelTitle(), vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [dist],
      retainContextWhenHidden: false,
    });
    this.attachPanel(panel);
  }

  /** Wires a new panel, or a tab restored after a VS Code reload, to this controller. */
  attachPanel(panel: vscode.WebviewPanel): void {
    this.panel = panel;
    panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, "media", "icon.png");
    loadBundle(panel.webview, this.context.extensionUri, "whatsNew", panelTitle());
    for (const sub of this.subscriptions) sub.dispose();
    this.subscriptions = [
      panel.webview.onDidReceiveMessage((msg: unknown) => {
        if (isWhatsNewWebviewMessage(msg)) void this.handle(msg);
        else this.log("[whatsNew] ignored an invalid webview message");
      }),
      panel.onDidDispose(() => {
        if (this.panel === panel) this.panel = undefined;
        this.since = undefined;
      }),
    ];
  }

  private post(msg: WhatsNewHostMessage): void {
    void this.panel?.webview.postMessage(msg).then(undefined, () => undefined);
  }

  private async handle(msg: WhatsNewWebviewMessage): Promise<void> {
    switch (msg.type) {
      case "ready":
        await this.sendInit();
        return;
      case "setShowOnUpdate":
        try {
          await vscode.workspace.getConfiguration("opencode").update(SETTING, msg.value, vscode.ConfigurationTarget.Global);
        } catch (err) {
          this.log(`[whatsNew] could not save opencode.${SETTING}: ${String(err)}`);
          // Put the checkbox back to what is really stored.
          this.post({ type: "showOnUpdate", value: showOnUpdate() });
        }
        return;
      case "openLink": {
        let uri: vscode.Uri;
        try {
          uri = vscode.Uri.parse(msg.href, true);
        } catch {
          return;
        }
        if (uri.scheme === "http" || uri.scheme === "https") await vscode.env.openExternal(uri);
        return;
      }
    }
  }

  private async sendInit(): Promise<void> {
    const pkg = this.context.extension.packageJSON as PackageJson;
    let changelog = "";
    try {
      const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(this.context.extensionUri, "CHANGELOG.md"));
      changelog = new TextDecoder().decode(bytes);
    } catch {
      // A missing CHANGELOG still opens the page, which then says there are no notes.
    }
    const url = changelogUrl(pkg);
    this.post({
      type: "init",
      text: panelText(pkg.version ?? "0.0.0"),
      releases: releaseNotes(changelog, RELEASES_SHOWN),
      ...(this.since ? { since: this.since } : {}),
      ...(url ? { changelogUrl: url } : {}),
      showOnUpdate: showOnUpdate(),
    });
  }

  dispose(): void {
    for (const sub of this.subscriptions) sub.dispose();
    this.configWatcher.dispose();
    this.panel?.dispose();
  }
}

function showOnUpdate(): boolean {
  return vscode.workspace.getConfiguration("opencode").get<boolean>(SETTING, true);
}

function panelTitle(): string {
  return vscode.l10n.t("OpenCode – What's New");
}

function panelText(version: string): WhatsNewText {
  return {
    title: vscode.l10n.t("What's new in Chat for OpenCode"),
    subtitle: vscode.l10n.t("You're on version {0}. The latest changes, newest first.", version),
    latest: vscode.l10n.t("Latest"),
    newSinceUpdate: vscode.l10n.t("New for you"),
    empty: vscode.l10n.t("No release notes are available."),
    fullChangelog: vscode.l10n.t("Full changelog on GitHub"),
    showOnUpdate: vscode.l10n.t("Show this page after the next update"),
    showOnUpdateHint: vscode.l10n.t("You can always reopen it from the … menu of the OpenCode view or with OpenCode: What's New."),
  };
}

/**
 * Opens "What's New" once after an update, unless `opencode.showWhatsNew` is off. Always records the
 * running version, so turning the setting back on does not replay an old update. `usedBefore` is
 * whether the extension had been activated before; a fresh install shows the walkthrough instead.
 */
export function showWhatsNewAfterUpdate(context: vscode.ExtensionContext, panel: WhatsNewPanel, usedBefore: boolean): void {
  const current = (context.extension.packageJSON as PackageJson).version ?? "0.0.0";
  const lastSeen = context.globalState.get<string>(WHATS_NEW_SEEN_KEY);
  const updated = isUpdate(lastSeen, current, usedBefore);
  if (lastSeen !== current) void context.globalState.update(WHATS_NEW_SEEN_KEY, current);
  if (!updated || !showOnUpdate()) return;
  panel.open(lastSeen);
}
