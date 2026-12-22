import * as vscode from "vscode";
import { registerCommands } from "./commands";
import { ChatController, ServerRegistry } from "./chat/controller";
import { DIFF_SCHEME, DiffService } from "./chat/diff";
import { ChatViewProvider } from "./chat/viewProvider";
import { TODO_FLAG, withFlag } from "./sdk/flags";
import { setSdkBridgeModule } from "./sdk/loader";
import { ConnectController } from "./connect/controller";
import { logEnvironment } from "./log/environment";
import { createLog } from "./log/log";
import { createStatusBar } from "./status/bar";
import { showWhatsNewAfterUpdate, WHATS_NEW_VIEW_TYPE, WhatsNewPanel } from "./whatsNew";

let registry: ServerRegistry | undefined;
let controller: ChatController | undefined;

export interface ExtensionApi {
  controller: ChatController;
}

export function activate(context: vscode.ExtensionContext): ExtensionApi {
  // The SDK lives in its own bundle and is imported on first connect, not at activation.
  setSdkBridgeModule(context.asAbsolutePath("dist/sdk.mjs"));
  // The embedded host reads OPENCODE_FLAGS once per process: set it before any host exists.
  const todoList = vscode.workspace.getConfiguration("opencode").get<boolean>("todoList", false);
  const flags = withFlag(process.env.OPENCODE_FLAGS, TODO_FLAG, todoList);
  if (flags !== undefined) process.env.OPENCODE_FLAGS = flags;
  const channel = vscode.window.createOutputChannel("OpenCode", { log: true });
  const output = createLog(channel);
  const logError = (line: string) => output.error(line);
  logEnvironment(context, output);
  // OpenCode runs in this process through the bundled SDK; there is no child server process.
  registry = new ServerRegistry(context.secrets, output);
  const diffs = new DiffService((line) => output.warn(line));
  controller = new ChatController(context, registry, diffs, output);
  const chat = controller;

  const focusView = () => vscode.commands.executeCommand(`${ChatViewProvider.viewId}.focus`);
  const statusBar = createStatusBar(logError, () => chat.credentials());
  const connect = new ConnectController(context.extensionUri, {
    getClient: () => chat.apiClient,
    ensureClient: async () => {
      await chat.connect();
      return chat.apiClient;
    },
    getFolder: () => chat.folderUri,
    onChanged: async () => {
      await chat.refreshCatalog();
      statusBar.loadCredentials();
    },
    output,
  });
  const whatsNew = new WhatsNewPanel(context, (line) => output.warn(line));

  // Context keys for `when` clauses in package.json: the command palette only offers Stop and
  // Compact when they can act.
  const setContextKey = (key: string, value: boolean) => void vscode.commands.executeCommand("setContext", key, value);
  setContextKey("opencode.connected", false);

  context.subscriptions.push(
    statusBar.item,
    chat.onDidChangeExecution((state) => setContextKey("opencode.busy", state.status === "running" || state.status === "needsInput")),
    chat.onDidPost((msg) => {
      if (msg.type === "connection") setContextKey("opencode.connected", msg.status === "connected");
    }),
    chat.onDidPost((msg) => {
      // The account hover uses the same server API as the Connect panel. Refresh it once the chat
      // has a live client, without creating a host just to populate a status bar.
      if (msg.type !== "connection") return;
      if (msg.status === "connected") void statusBar.loadCredentials();
      // A stopped or failed server, a folder switch or a new endpoint: the listed accounts belonged
      // to the previous connection. "connected" reloads them from the new one; until then a start
      // shows the spinner, and a failed start must not leave it spinning.
      else if (msg.status === "starting") statusBar.clearCredentials(true);
      else if (msg.status === "idle" || msg.status === "error") statusBar.clearCredentials();
    }),
    channel,
    vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, diffs),
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewId, new ChatViewProvider(context.extensionUri, chat)),
    vscode.window.registerWebviewPanelSerializer("opencode.chat", {
      async deserializeWebviewPanel(panel: vscode.WebviewPanel): Promise<void> {
        chat.attachPanel(panel);
      },
    }),
    vscode.window.registerWebviewPanelSerializer("opencode.connect", {
      async deserializeWebviewPanel(panel: vscode.WebviewPanel): Promise<void> {
        connect.attachPanel(panel);
      },
    }),
    connect,
    vscode.window.registerWebviewPanelSerializer(WHATS_NEW_VIEW_TYPE, {
      async deserializeWebviewPanel(panel: vscode.WebviewPanel): Promise<void> {
        whatsNew.attachPanel(panel);
      },
    }),
    whatsNew,
    // VS Code exposes only the "granted" event: untrusting a workspace requires a window reload, so
    // there is nothing to react to there. Reconnect/prompt paths re-check `isTrusted` themselves.
    vscode.workspace.onDidGrantWorkspaceTrust(() => {
      // Drop the "trust this workspace" hint at once; the accounts follow on the next connection.
      statusBar.refresh();
      void chat.onWorkspaceTrustChanged(true);
    }),
    ...registerCommands({ chat, statusBar, connect, output, logError }),
    vscode.commands.registerCommand("opencode.whatsNew", () => whatsNew.open("whatsNew")),
    vscode.commands.registerCommand("opencode.about", () => whatsNew.open("about")),
    vscode.workspace.onDidChangeConfiguration(async (e) => {
      if (!e.affectsConfiguration("opencode.todoList")) return;
      const reload = vscode.l10n.t("Reload Window");
      const choice = await vscode.window.showInformationMessage(
        vscode.l10n.t("Reload the window to apply the OpenCode todo list setting."),
        reload,
      );
      if (choice === reload) await vscode.commands.executeCommand("workbench.action.reloadWindow");
    }),
  );

  // `loadCredentials()` runs on the first "connected" event above; at activation there is no client yet.

  const REVEALED_KEY = "opencode.revealedOnce";
  // Read before it is set below: a first activation is a fresh install, introduced by the walkthrough.
  showWhatsNewAfterUpdate(context, whatsNew, !!context.globalState.get<boolean>(REVEALED_KEY));
  if (!context.globalState.get<boolean>(REVEALED_KEY)) {
    void context.globalState.update(REVEALED_KEY, true);
    void focusView();
  }

  return { controller: chat };
}

export async function deactivate(): Promise<void> {
  await controller?.dispose();
  await registry?.dispose();
  controller = undefined;
  registry = undefined;
}
