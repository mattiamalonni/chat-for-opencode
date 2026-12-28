import { homedir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";

/** Workspace files OpenCode reads its configuration from: project config, agents, commands, skills, plugins. */
export const WORKSPACE_CONFIG_GLOB = "{**/opencode.json,**/opencode.jsonc,**/.opencode/**}";

/** OpenCode's global configuration folder (`$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode`). */
export function globalConfigDir(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  return join(env.XDG_CONFIG_HOME || join(home, ".config"), "opencode");
}

/**
 * Calls `onChange` (debounced) when an OpenCode configuration file is created, changed or deleted
 * in the workspace or in the global config folder. OpenCode itself does not pick these up until
 * the configuration is reloaded, so the chat offers that.
 */
export function watchOpenCodeConfig(onChange: () => void, delayMs = 800): vscode.Disposable {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const fire = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(onChange, delayMs);
  };
  // OpenCode creates its global folder, empty, the first time it runs: a folder configures nothing.
  const fireForFile = async (uri: vscode.Uri) => {
    const type = await vscode.workspace.fs.stat(uri).then(
      (stat) => stat.type,
      () => vscode.FileType.Unknown,
    );
    if (!disposed && !(type & vscode.FileType.Directory)) fire();
  };
  const watchers = [
    vscode.workspace.createFileSystemWatcher(WORKSPACE_CONFIG_GLOB),
    vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(globalConfigDir()), "**/*")),
  ];
  const subscriptions = watchers.flatMap((w) => [w.onDidCreate(fireForFile), w.onDidChange(fireForFile), w.onDidDelete(fire)]);
  return new vscode.Disposable(() => {
    disposed = true;
    if (timer) clearTimeout(timer);
    for (const d of [...subscriptions, ...watchers]) d.dispose();
  });
}
