import * as vscode from "vscode";
import type { CredentialSummary } from "../shared/api";
import { STATUS_COMMANDS, statusTooltip, type StatusTooltipData } from "./tooltip";
import { describeError } from "../log/log";

/** The one OpenCode status bar item: a fixed label and a hover listing the connected accounts and quick actions. */
export interface OpenCodeStatusBar {
  readonly item: vscode.StatusBarItem;
  setCredentials(credentials: CredentialSummary[]): void;
  /**
   * Forgets the accounts, e.g. when the connection they came from is closed or replaced. `pending`
   * shows the loading spinner instead of "No connected account" while a new connection starts.
   */
  clearCredentials(pending?: boolean): void;
  /** Shows the "could not load" hint after a credential read failed outside {@link loadCredentials}. */
  markLoadFailed(): void;
  refresh(): void;
  loadCredentials(): Promise<void>;
}

export function createStatusBar(logError: (line: string) => void, readCredentials: () => Promise<CredentialSummary[]>): OpenCodeStatusBar {
  const item = vscode.window.createStatusBarItem("opencode.status", vscode.StatusBarAlignment.Right, 100);
  item.name = vscode.l10n.t("OpenCode account");
  item.text = "$(account) OpenCode";
  let credentials: CredentialSummary[] | undefined;
  let loadFailed = false;
  let loading = false;
  // Every state change bumps this, so a slower, older read cannot overwrite newer accounts (or
  // repopulate the hover after the connection it came from was closed).
  let request = 0;

  const t = (message: string, ...args: (string | number)[]): string => vscode.l10n.t(message, ...args);

  const render = () => {
    const data: StatusTooltipData = { trusted: vscode.workspace.isTrusted, loading, loadFailed, credentials };
    const tooltip = new vscode.MarkdownString(statusTooltip(data, t), true);
    // Without `supportHtml` the renderer drops the styled account rows; the command links only run
    // the few commands the hover offers.
    tooltip.supportHtml = true;
    tooltip.isTrusted = { enabledCommands: [...STATUS_COMMANDS] };
    item.tooltip = tooltip;
    // The command gives the item its hover background and lets a click pin the same hover open.
    item.command = "opencode.status.pin";
    item.show();
  };

  const settle = (next: CredentialSummary[] | undefined, failed: boolean, pending = false) => {
    ++request;
    credentials = next;
    loadFailed = failed;
    loading = pending;
    render();
  };

  render();

  return {
    item,
    setCredentials(next) {
      settle(next, false);
    },
    clearCredentials(pending = false) {
      settle(undefined, false, pending);
    },
    markLoadFailed() {
      settle(undefined, true);
    },
    refresh: render,
    async loadCredentials() {
      if (!vscode.workspace.isTrusted) return;
      const token = ++request;
      loading = true;
      if (!credentials) render();
      let next: CredentialSummary[] | undefined;
      let failed = false;
      try {
        next = await readCredentials();
      } catch (err) {
        failed = true;
        logError(`[auth] failed to read OpenCode credentials: ${describeError(err)}`);
      }
      // A newer read, an explicit update or a reset happened meanwhile: it owns the state now.
      if (token !== request) return;
      settle(next, failed);
    },
  };
}
