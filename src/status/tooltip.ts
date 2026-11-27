/**
 * Hover content for the OpenCode status bar item: the connected accounts plus a few quick actions.
 * Kept free of `vscode` so the layout is unit-testable; the caller wraps the returned markdown in a
 * `MarkdownString` with `supportHtml`, theme icons and the {@link STATUS_COMMANDS} enabled. Without
 * `supportHtml` VS Code strips every tag from an untrusted hover, so the rows would lose their style.
 * The renderer only keeps a small subset of inline style on spans, in this order: `color`,
 * `background-color`, `display:inline-block`, `border-radius` — enough for compact, rounded account
 * rows that follow the active theme.
 */
import type { CredentialSummary } from "../shared/api";

export interface StatusTooltipData {
  readonly trusted: boolean;
  /** A credential read is in flight and nothing has been loaded yet. */
  readonly loading?: boolean;
  readonly loadFailed: boolean;
  readonly credentials: CredentialSummary[] | undefined;
}

type Translate = (message: string, ...args: (string | number)[]) => string;

/** The only commands the hover's links may run; passed to `MarkdownString.isTrusted`. */
export const STATUS_COMMANDS = ["opencode.connect", "opencode.openSettings", "opencode.showLogs", "workbench.trust.manage"] as const;

type StatusCommand = (typeof STATUS_COMMANDS)[number];

/** Neutralises markdown and HTML in a provider label so it renders as plain text. */
function escape(value: string): string {
  return value
    .replace(/\r?\n/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]()#|~!]/g, (char) => `\\${char}`);
}

function link(icon: string, label: string, command: StatusCommand, title: string): string {
  return `[$(${icon})&nbsp;${label}](command:${command} "${title.replace(/"/g, "'")}")`;
}

function hint(icon: string, message: string, action?: string): string {
  return action ? `> $(${icon}) ${message}\n>\n> ${action}` : `> $(${icon}) ${message}`;
}

function accountRows(credentials: CredentialSummary[]): string[] {
  const maxLength = Math.max(...credentials.map((credential) => credential.label.length));
  // The active account first, then the rest in the server's order.
  const ordered = [...credentials].sort((a, b) => Number(b.active) - Number(a.active));
  return ordered.flatMap((credential) => {
    const style = credential.active
      ? "background-color:var(--vscode-list-activeSelectionBackground);"
      : "color:var(--vscode-descriptionForeground);background-color:var(--vscode-list-hoverBackground);";
    const icon = credential.active ? "$(pass-filled)" : "$(account)";
    const name = escape(credential.label);
    const content = credential.active ? `${icon}&nbsp;<strong>${name}</strong>` : `${icon}&nbsp;${name}`;
    // Pad shorter names so the rounded rows end at roughly the same column.
    const padding = "&nbsp;".repeat(Math.max(0, maxLength - credential.label.length));
    return [`<span style="${style}display:inline-block;border-radius:4px;">&nbsp;${content}&nbsp;${padding}&nbsp;</span>`, ""];
  });
}

export function statusTooltip(data: StatusTooltipData, t: Translate): string {
  const lines = [`**<span style="color:var(--vscode-foreground);">$(account) ${t("OpenCode")}</span>**`, "", "---", ""];
  const signIn = link("sign-in", t("Sign in"), "opencode.connect", t("Open the provider sign-in panel"));
  const footer: string[] = [];

  if (!data.trusted) {
    lines.push(
      hint(
        "shield",
        t("Trust this workspace to use OpenCode"),
        link("shield", t("Manage workspace trust"), "workbench.trust.manage", t("Manage workspace trust")),
      ),
    );
  } else if (data.loadFailed) {
    lines.push(hint("alert", t("Could not load OpenCode login information")));
    footer.push(link("output", t("Logs"), "opencode.showLogs", t("Show the OpenCode output log")));
  } else if (data.loading && !data.credentials) {
    lines.push(`$(loading~spin) ${t("Loading accounts…")}`);
  } else if (!data.credentials?.length) {
    lines.push(hint("info", t("No connected account"), signIn));
  } else {
    lines.push(...accountRows(data.credentials));
    footer.push(link("add", t("Add account"), "opencode.connect", t("Sign in or add an OpenCode login")));
  }

  if (data.trusted) footer.push(link("gear", t("Settings"), "opencode.openSettings", t("Open the OpenCode settings")));
  if (footer.length) lines.push("", "---", "", footer.join("&nbsp;&nbsp;&nbsp;"));

  return lines.join("\n").trimEnd();
}
