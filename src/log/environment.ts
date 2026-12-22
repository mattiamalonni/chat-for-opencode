/** What a log reader needs to know first, and what only the environment can explain. */
import { url as inspectorUrl } from "node:inspector";
import * as vscode from "vscode";
import type { Log } from "./log";

export function logEnvironment(context: vscode.ExtensionContext, log: Log): void {
  const { version } = context.extension.packageJSON as { version?: string };
  const mode =
    { [vscode.ExtensionMode.Development]: "development", [vscode.ExtensionMode.Test]: "test" }[context.extensionMode as number] ??
    "installed";
  const debugged = inspectorUrl() ? ", debugger attached" : "";
  log.info(
    `[start] Chat for OpenCode ${version ?? "unknown"} (${mode}${debugged}), ` +
      `VS Code ${vscode.version}, Node ${process.versions.node}, ${process.platform} ${process.arch}${vscode.env.remoteName ? `, remote ${vscode.env.remoteName}` : ""}`,
  );
  const folders = vscode.workspace.workspaceFolders?.length ?? 0;
  log.info(`[start] ${folders} workspace folder${folders === 1 ? "" : "s"}, ${vscode.workspace.isTrusted ? "trusted" : "not trusted"}`);
  if (!log.enabled("debug")) {
    log.info("[start] for more detail, set this channel's level to Debug (actions, tools) or Trace (requests, events)");
  }
}

/** A debugged window can block every HTTPS request without an error (CONTRIBUTING.md): say so when it fits. */
export function quietModelHint(): string | undefined {
  if (process.platform !== "darwin" || !inspectorUrl()) return undefined;
  if (vscode.workspace.getConfiguration("http").get<boolean>("systemCertificatesNode") === false) return undefined;
  return 'This window runs under the debugger, which can block its network: add "http.systemCertificatesNode": false to your user settings and restart it';
}
