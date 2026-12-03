import * as vscode from "vscode";

import { loadBundle } from "./chat/viewProvider";
import { WHATS_NEW_SEEN_KEY } from "./chat/storageKeys";
import type { AboutInfo, WhatsNewHostMessage, WhatsNewTab, WhatsNewText, WhatsNewWebviewMessage } from "./shared/protocol";
import { isWhatsNewWebviewMessage } from "./shared/protocolGuards";
import { changelogUrl, isUpdate, releaseNotes } from "./shared/whatsNew";

/** Releases shown in "What's New". */
const RELEASES_SHOWN = 3;
const SETTING = "showWhatsNew";
export const WHATS_NEW_VIEW_TYPE = "opencode.whatsNew";

type PackageJson = {
  name?: string;
  publisher?: string;
  version?: string;
  repository?: { url?: string };
  bugs?: { url?: string };
  sponsor?: { url?: string };
  dependencies?: Record<string, string>;
};

/**
 * Host side of the extension's own page, with two tabs:
 * - What's New: the user-facing entries of the latest releases (from the bundled CHANGELOG) and a
 *   checkbox bound to `opencode.showWhatsNew`, so the page can be turned off for the next update
 *   right where it appears;
 * - About: versions (extension, bundled OpenCode, editor, platform), project links and a button that
 *   copies the details for a bug report.
 */
export class WhatsNewPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private tab: WhatsNewTab = "whatsNew";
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

  /** Opens the panel on `tab`, or reveals it there. `since` marks the releases newer than the previous install. */
  open(tab: WhatsNewTab = "whatsNew", since?: string): void {
    this.tab = tab;
    this.since = since;
    if (this.panel) {
      this.panel.reveal();
      void this.sendInit();
      return;
    }
    const panel = vscode.window.createWebviewPanel(WHATS_NEW_VIEW_TYPE, panelTitle(), vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: this.roots(),
      retainContextWhenHidden: false,
    });
    this.attachPanel(panel);
  }

  /** Wires a new panel, or a tab restored after a VS Code reload, to this controller. */
  attachPanel(panel: vscode.WebviewPanel): void {
    this.panel = panel;
    panel.title = panelTitle();
    panel.iconPath = this.icon();
    const [, media] = this.roots();
    loadBundle(panel.webview, this.context.extensionUri, "whatsNew", panelTitle(), [media]);
    for (const sub of this.subscriptions) sub.dispose();
    this.subscriptions = [
      panel.webview.onDidReceiveMessage((msg: unknown) => {
        if (isWhatsNewWebviewMessage(msg)) void this.handle(msg);
        else this.log("[whatsNew] ignored an invalid webview message");
      }),
      panel.onDidDispose(() => {
        if (this.panel === panel) this.panel = undefined;
        this.since = undefined;
        this.tab = "whatsNew";
      }),
    ];
  }

  private roots(): [vscode.Uri, vscode.Uri] {
    return [vscode.Uri.joinPath(this.context.extensionUri, "dist"), vscode.Uri.joinPath(this.context.extensionUri, "media")];
  }

  private icon(): vscode.Uri {
    return vscode.Uri.joinPath(this.context.extensionUri, "media", "icon.png");
  }

  private post(msg: WhatsNewHostMessage): void {
    void this.panel?.webview.postMessage(msg).then(undefined, () => undefined);
  }

  private async handle(msg: WhatsNewWebviewMessage): Promise<void> {
    switch (msg.type) {
      case "ready":
        await this.sendInit();
        return;
      case "tab":
        this.tab = msg.tab;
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
      case "copyAbout":
        await vscode.env.clipboard.writeText(
          aboutDetails(this.pkg)
            .map((row) => `${row.label}: ${row.value}`)
            .join("\n"),
        );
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

  private get pkg(): PackageJson {
    return this.context.extension.packageJSON as PackageJson;
  }

  private async sendInit(): Promise<void> {
    const pkg = this.pkg;
    let changelog = "";
    try {
      const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(this.context.extensionUri, "CHANGELOG.md"));
      changelog = new TextDecoder().decode(bytes);
    } catch {
      // A missing CHANGELOG still opens the page, which then says there are no notes.
    }
    const url = changelogUrl(pkg);
    const icon = this.panel?.webview.asWebviewUri(this.icon()).toString();
    this.post({
      type: "init",
      tab: this.tab,
      text: panelText(pkg.version ?? "0.0.0"),
      releases: releaseNotes(changelog, RELEASES_SHOWN),
      ...(this.since ? { since: this.since } : {}),
      ...(url ? { changelogUrl: url } : {}),
      showOnUpdate: showOnUpdate(),
      about: { ...aboutInfo(pkg), ...(icon ? { icon } : {}) },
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
  return "Chat for OpenCode";
}

function panelText(version: string): WhatsNewText {
  return {
    title: "Chat for OpenCode",
    subtitle: vscode.l10n.t("Version {0}", version),
    tabWhatsNew: vscode.l10n.t("What's New"),
    tabAbout: vscode.l10n.t("About"),
    whatsNewIntro: vscode.l10n.t("The latest changes, newest first."),
    latest: vscode.l10n.t("Latest"),
    newSinceUpdate: vscode.l10n.t("New for you"),
    empty: vscode.l10n.t("No release notes are available."),
    fullChangelog: vscode.l10n.t("Full changelog on GitHub"),
    showOnUpdate: vscode.l10n.t("Show this page after the next update"),
    showOnUpdateHint: vscode.l10n.t("You can always reopen it from the … menu of the OpenCode view or with OpenCode: What's New."),
    aboutDetails: vscode.l10n.t("Details"),
    aboutLinks: vscode.l10n.t("Links"),
    copyDetails: vscode.l10n.t("Copy details"),
    copied: vscode.l10n.t("Copied"),
  };
}

const PLATFORMS: Record<string, string> = { darwin: "macOS", win32: "Windows", linux: "Linux" };

/** The rows of the About tab, also copied as plain text for a bug report. */
function aboutDetails(pkg: PackageJson): AboutInfo["details"] {
  const remote = vscode.env.remoteName;
  return [
    { label: vscode.l10n.t("Version"), value: pkg.version ?? "?" },
    { label: vscode.l10n.t("Bundled OpenCode"), value: pkg.dependencies?.["@opencode/sdk"]?.replace(/^[\^~]/, "") ?? "?" },
    { label: vscode.l10n.t("Editor"), value: `${vscode.env.appName} ${vscode.version}` },
    {
      label: vscode.l10n.t("Platform"),
      value: `${PLATFORMS[process.platform] ?? process.platform} ${process.arch}${remote ? ` (${remote})` : ""}`,
    },
    { label: vscode.l10n.t("Display language"), value: vscode.env.language },
  ];
}

function aboutInfo(pkg: PackageJson): AboutInfo {
  const repo = pkg.repository?.url?.replace(/^git\+/, "").replace(/\.git$/, "");
  const github = repo && /^https:\/\/github\.com\//.test(repo) ? repo : undefined;
  const marketplace =
    pkg.publisher && pkg.name ? `https://marketplace.visualstudio.com/items?itemName=${pkg.publisher}.${pkg.name}` : undefined;
  const links: AboutInfo["links"] = [];
  if (marketplace) links.push({ label: vscode.l10n.t("VS Code Marketplace"), url: marketplace });
  if (github) {
    links.push({ label: vscode.l10n.t("Source code on GitHub"), url: github });
    links.push({ label: vscode.l10n.t("Report an issue"), url: pkg.bugs?.url ?? `${github}/issues` });
    links.push({ label: vscode.l10n.t("MIT License"), url: `${github}/blob/main/LICENSE` });
    links.push({ label: vscode.l10n.t("Third-party notices"), url: `${github}/blob/main/THIRD_PARTY_NOTICES.md` });
  }
  links.push({ label: vscode.l10n.t("OpenCode"), url: "https://opencode.ai" });
  // The same `sponsor.url` drives VS Code's own Sponsor button on the extension page.
  const actions: AboutInfo["support"]["actions"] = [];
  if (pkg.sponsor?.url) actions.push({ label: vscode.l10n.t("Sponsor on GitHub"), url: pkg.sponsor.url, primary: true });
  if (marketplace) actions.push({ label: vscode.l10n.t("Leave a review"), url: `${marketplace}&ssr=false#review-details` });
  if (github) actions.push({ label: vscode.l10n.t("Star on GitHub"), url: github });
  return {
    description: vscode.l10n.t(
      "Unofficial chat for the open-source OpenCode coding agent: any model, zero setup, no telemetry. Native diffs, Allow/Reject on every edit, Plan → Build and subagents.",
    ),
    details: aboutDetails(pkg),
    links,
    support: {
      title: vscode.l10n.t("Support the project"),
      text: vscode.l10n.t(
        "Chat for OpenCode is free and open source, built in my spare time. If it saves you time, a sponsorship helps keep it going; a review or a star helps too.",
      ),
      actions,
    },
    notice: vscode.l10n.t("Not affiliated with or endorsed by the OpenCode team. MIT licensed, made by Mattia Malonni."),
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
  panel.open("whatsNew", lastSeen);
}
