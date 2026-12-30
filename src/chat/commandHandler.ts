/**
 * Dispatches messages coming from the webview.
 *
 * This was a ~260-line switch inside `ChatController` with modal dialogs, destructive actions and
 * session/model mutations inline. The hooks below are the entire boundary to the host: the handler
 * decides *which* action a message means, the controller owns *how* that action is carried out. A
 * fake hooks object can exercise every command without an Extension Development Host.
 */
import type * as vscode from "vscode";
import type { FileDiff, ModelRef, SessionInfo } from "../shared/api";
import type {
  ActionId,
  ArchivedSession,
  Attachment,
  ContextItem,
  DroppedFile,
  HostMessage,
  SessionLayout,
  WebviewMessage,
} from "../shared/protocol";
import type { SupportPromptAction } from "../shared/supportPrompt";
import type { UndoableFile } from "./undoFile";
import { BROWSER_SERVER } from "../browser/browserConfig";
import type { OpenCodeClient } from "../client/http";
import type { BrowserInfo, McpServerInfo } from "../shared/workspaceTools";
import type { ExecutionStateService } from "./executionState";
import type { Generation } from "./generation";
import type { FileIconsResponse } from "./fileIconTheme";
import { compatibilityKey } from "../shared/compatibility";
import { COMPAT_DISMISSED_KEY, CONTRACT_DISMISSED_KEY } from "./storageKeys";
import { deleteDrafts } from "./services/draftActions";
import { describeError } from "../log/log";

/** OpenCode's built-in agent that edits files; `plan` hands its work over to it. */
const BUILD_AGENT = "build";
export const IMPLEMENT_PLAN_PROMPT = "Implement the plan above.";
/** It asks for a report, not for more edits: whoever clicked wants to know where things stand. */
export const VERIFY_CHANGES_PROMPT =
  "Check the changes you just made: run the tests, type checks or linters this project already has for them, and tell me what passed and what failed. Don't change any files: if something fails, explain why and propose a fix.";

export interface CommandHandlerHooks {
  getClient(): OpenCodeClient | undefined;
  getSessionId(): string | undefined;
  getFolder(): vscode.WorkspaceFolder | undefined;
  getStatus(): string;
  clearFailedPrompt(): void;
  post(msg: HostMessage): void;
  postInit(): void;
  postConnection(): void;
  postDrafts(): void;
  postLocalIdle(sid: string, generation: number): void;
  connect(): Promise<void>;
  loadAll(): Promise<void>;
  /** Re-read models, agents, skills and commands from the server. */
  refreshCatalog(): Promise<void>;
  loadSession(info: SessionInfo, stale?: () => boolean): Promise<void>;
  send(text: string, attachments: Attachment[], context: ContextItem[], delivery?: "steer" | "queue", sessionId?: string): Promise<boolean>;
  /** Fills a library prompt's `$variables` from the editor and workspace as they are now. */
  fillPromptVariables(text: string): Promise<string>;
  newSession(): Promise<void>;
  saveDraft(sid: string | undefined, text: string): Promise<void>;
  refreshSessions(): Promise<void>;
  loadMoreSessions(): Promise<void>;
  setSessionLayout(layout: SessionLayout): Promise<void>;
  setAutoApprove(enabled: boolean): Promise<void>;
  dropFiles(files: DroppedFile[]): Promise<void>;
  /** Withdraws a queued prompt; with `edit` its files go back to the composer. */
  cancelInbox(sid: string, inboxId: string, edit: boolean): Promise<void>;
  pickFiles(): Promise<void>;
  openFile(path: string): Promise<void>;
  openToolFile(path: string): Promise<void>;
  openAttachment(uri: string): Promise<void>;
  openImage(src: string, file?: string): Promise<void>;
  openLink(href: string): Promise<void>;
  runAction(id: ActionId): Promise<void>;
  switchFolder(folder: vscode.WorkspaceFolder | undefined): Promise<void>;
  refreshChanges(): Promise<FileDiff[]>;
  syncNow(): Promise<void>;
  compact(): Promise<void>;
  revertToTurn(sessionId: string, messageID: string, text: string, files: boolean): Promise<void>;
  forkConversation(): Promise<boolean>;
  regenerateTurn(sessionId: string, messageID: string, text: string, attachments: Attachment[]): Promise<void>;
  refreshInbox(sid: string): Promise<void>;
  deleteAllSessions(): Promise<void>;
  catalog: {
    selectedModel?: ModelRef;
    selectedAgent?: string;
    selectModel(model: ModelRef): void;
    selectAgent(agent: string): void;
  };
  sessionList: {
    forget(ids: Iterable<string>): void;
    rename(id: string, title: string): boolean;
    archived(): Promise<ArchivedSession[]>;
  };
  subagents: { snapshot(id: string): Promise<void> };
  execution: ExecutionStateService;
  generation: Generation;
  getFileIndex(): { search(query: string): Promise<Attachment[]> } | undefined;
  applyCode(text: string, path?: string): Promise<void>;
  undoFile(file: UndoableFile): Promise<boolean>;
  usePrompt(id: string): Promise<void>;
  fileIcons: { resolve(paths: string[]): Promise<FileIconsResponse> };
  diffs: {
    open(root: vscode.Uri, file: string, patch: string, applied: boolean): Promise<void>;
    openCombined(files: Array<{ file: string; patch: string }>, root?: vscode.Uri): Promise<void>;
  };
  workspaceState: vscode.Memento;
  globalState: vscode.Memento;
  /** Host-only services. The handler itself must stay importable without the VS Code runtime. */
  t(message: string, ...args: (string | number)[]): string;
  confirmDanger(opts: { title: string; detail: string; choices: string[] }): Promise<string | undefined>;
  copyToClipboard(text: string): Promise<void>;
  getWorkspaces(): readonly vscode.WorkspaceFolder[];
  log(line: string): void;
  /** Put text (and its files) back in the composer, e.g. when a local command was refused. */
  prefillDraft(text: string, attachments: Attachment[]): void;
  browser: {
    info(servers: McpServerInfo[] | null): BrowserInfo | null;
    /** What the user agrees to by turning it on. */
    detail(): string;
    /** Adds the browser again after OpenCode reloaded its configuration, which drops it. */
    apply(again?: boolean): Promise<void>;
    /** Saves the choice of the user and acts on it. */
    setEnabled(enabled: boolean): Promise<void>;
  };
  /** Records the answer to the support prompt and opens the chosen link. */
  supportPrompt(action: SupportPromptAction, never?: boolean): Promise<void>;
}

/** Local slash commands handled here; `/fork`, `/compact` and `/btw` live with prompt delivery. */
const LOCAL_COMMAND = /^\/(new|rename|undo|sponsor)(?:\s+([\s\S]*))?$/;

export class ChatCommandHandler {
  private toolsShown = false;

  constructor(private readonly hooks: CommandHandlerHooks) {}

  /** An MCP server changed state: a panel that was opened shows it without being reopened. */
  async refreshToolsPanel(): Promise<void> {
    if (this.toolsShown) await this.postToolsPanel();
  }

  async handle(msg: WebviewMessage): Promise<void> {
    const h = this.hooks;
    switch (msg.type) {
      case "ready":
        h.postInit();
        h.postConnection();
        h.postDrafts();
        if (h.getClient() && h.getStatus() !== "error") await h.loadAll();
        else await h.connect();
        return;
      case "send":
        // `/new`, `/rename` and `/undo` act on the main chat only: a subagent's modal sends to its child.
        if (!msg.sessionId && (await this.localCommand(msg))) return;
        await h.send(await this.fill(msg, msg.text), msg.attachments, msg.context, msg.delivery, msg.sessionId);
        return;
      case "abort": {
        // A child session can be stopped from its conversation modal. It has no main composer to
        // unlock, so its local-idle fallback goes on the subagent channel instead.
        const sid = msg.sessionId ?? h.getSessionId();
        const generation = h.execution.generation.current();
        if (h.getClient() && sid) {
          try {
            await h.getClient()!.interrupt(sid);
          } finally {
            // A second interrupt on an idle session emits no terminal event; a failed one (500)
            // must not leave the composer stuck either, so clear busy locally on both paths.
            if (sid === h.getSessionId()) {
              h.postLocalIdle(sid, generation);
            } else {
              h.post({
                type: "subagentEvent",
                sessionId: sid,
                event: { type: "session.status", data: { sessionID: sid, status: { type: "idle", local: true } } },
              });
            }
          }
        }
        return;
      }
      case "newSession":
        return h.newSession();
      case "selectSession": {
        if (!h.getClient()) return;
        h.clearFailedPrompt();
        const generation = h.generation.bump();
        const info = await h.getClient()!.getSession(msg.id);
        if (!h.generation.is(generation)) return;
        return h.loadSession(info, () => !h.generation.is(generation));
      }
      case "deleteSession":
        if (!h.getClient()) return;
        await h.getClient()!.deleteSession(msg.id);
        h.sessionList.forget([msg.id]);
        await this.deleteDraft(msg.id);
        if (msg.id === h.getSessionId()) await h.newSession();
        else await h.refreshSessions();
        return;
      case "deleteAllSessions": {
        const answer = await h.confirmDanger({
          title: h.t("Delete all sessions?"),
          detail: h.t("Every session in this workspace will be permanently removed. This cannot be undone."),
          choices: [h.t("Delete all")],
        });
        if (answer !== h.t("Delete all")) return;
        return h.deleteAllSessions();
      }
      case "renameSession": {
        if (!h.getClient()) return;
        const title = msg.title.trim();
        if (!title) return;
        await h.getClient()!.renameSession(msg.id, title);
        // Optimistic update: the header/list react even when the live event is missed.
        h.sessionList.rename(msg.id, title);
        if (msg.id === h.getSessionId())
          // Both fields come from the already-validated webview message; the shape matches ServerEvent.
          h.post({ type: "event", event: { type: "session.renamed", data: { sessionID: msg.id, title } } });
        return;
      }
      case "archiveSession": {
        if (!h.getClient()) return;
        await h.getClient()!.archiveSession(msg.id, msg.archived);
        if (msg.archived) {
          // Leave the main list at once; an archived open session is replaced like a deleted one.
          h.sessionList.forget([msg.id]);
          if (msg.id === h.getSessionId()) await h.newSession();
          else await h.refreshSessions();
        } else {
          await h.refreshSessions();
        }
        h.post({ type: "archivedSessions", items: await h.sessionList.archived() });
        return;
      }
      case "listArchivedSessions":
        if (!h.getClient()) return;
        h.post({ type: "archivedSessions", items: await h.sessionList.archived() });
        return;
      case "refreshSessions":
        return h.refreshSessions();
      case "loadMoreSessions":
        return h.loadMoreSessions();
      case "setSessionLayout":
        return h.setSessionLayout(msg.layout);
      case "setModel": {
        const previous = h.catalog.selectedModel;
        try {
          // The server owns the session's model: commit the UI only after it accepted the switch.
          if (h.getClient() && h.getSessionId()) await h.getClient()!.switchModel(h.getSessionId()!, msg.model);
          h.catalog.selectModel(msg.model);
        } catch (err) {
          if (previous) h.catalog.selectModel(previous);
          throw err;
        }
        return;
      }
      case "setAgent": {
        const previous = h.catalog.selectedAgent;
        try {
          if (h.getClient() && h.getSessionId()) await h.getClient()!.switchAgent(h.getSessionId()!, msg.agent);
          h.catalog.selectAgent(msg.agent);
        } catch (err) {
          if (previous) h.catalog.selectAgent(previous);
          throw err;
        }
        return;
      }
      case "implementPlan": {
        const sid = h.getSessionId();
        if (!h.getClient() || !sid) return;
        // The prompt goes to the model, so it stays in English like OpenCode's own instructions.
        await h.getClient()!.switchAgent(sid, BUILD_AGENT);
        h.catalog.selectAgent(BUILD_AGENT);
        await h.send(IMPLEMENT_PLAN_PROMPT, [], []);
        return;
      }
      case "verifyChanges": {
        if (!h.getClient() || !h.getSessionId()) return;
        await h.send(VERIFY_CHANGES_PROMPT, [], []);
        return;
      }
      case "usageStats": {
        if (!h.getClient()) return;
        const to = Date.now();
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        try {
          const data = await h.getClient()!.sessionStats(to - msg.days * 86_400_000, to, timezone);
          h.post({ type: "usageStats", days: msg.days, data });
        } catch (err) {
          h.log(`[usage] stats unavailable: ${describeError(err)}`);
          h.post({ type: "usageStats", days: msg.days, data: null });
        }
        return;
      }
      case "toolsPanel":
        this.toolsShown = true;
        return this.postToolsPanel();
      case "removeSavedPermission":
        if (!h.getClient()) return;
        await h.getClient()!.removeSavedPermission(msg.id);
        return this.postToolsPanel();
      case "setMcpConnected":
        if (!h.getClient()) return;
        try {
          await h.getClient()!.setMcpConnected(msg.server, msg.connected);
        } finally {
          // A failed connect still changes the server's status (failed / needs auth): show it.
          await this.postToolsPanel();
        }
        return;
      case "setBrowser": {
        if (msg.enabled) {
          const turnOn = h.t("Turn On");
          const answer = await h.confirmDanger({
            title: h.t("Turn on the headless browser?"),
            detail: h.browser.detail(),
            choices: [turnOn],
          });
          if (answer !== turnOn) return;
        }
        await h.browser.setEnabled(msg.enabled);
        return;
      }
      case "reloadConfig": {
        const client = h.getClient();
        if (!client) return;
        // The server cancels pending permissions and forms on reload: say so before doing it.
        const pending = await client.pendingInputSessions().catch(() => undefined);
        if (pending && pending.permissions.size + pending.forms.size > 0) {
          const reload = h.t("Reload");
          const answer = await h.confirmDanger({
            title: h.t("Reload OpenCode configuration?"),
            detail: h.t("Pending permission requests and questions will be cancelled. Running conversations continue at their next step."),
            choices: [reload],
          });
          if (answer !== reload) return;
        }
        await client.reloadConfig();
        await h.browser.apply(true);
        h.post({ type: "configChanged", changed: false });
        await h.refreshCatalog().catch((err) => h.log(`[config] catalog refresh after reload failed: ${describeError(err)}`));
        return this.postToolsPanel();
      }
      case "checkPlugins":
        if (!h.getClient()) return;
        try {
          await h.getClient()!.checkPlugins();
        } finally {
          // The refresh is also what enables the panel's buttons again.
          await this.postToolsPanel();
        }
        return;
      case "updatePlugins":
        if (!h.getClient() || msg.targets.length === 0) return;
        try {
          await h.getClient()!.updatePlugins(msg.targets);
        } finally {
          // A failed update still changes plugin states (failed / still outdated): show them.
          await this.postToolsPanel();
        }
        return;
      case "cancelJob":
        if (!h.getClient()) return;
        await h.getClient()!.cancelJob(msg.id);
        return;
      case "stopShell":
        await h.getClient()?.stopShell(msg.id);
        return;
      case "usageLimits": {
        if (!h.getClient()) return;
        try {
          h.post({ type: "usageLimits", data: await h.getClient()!.usageLimits() });
        } catch (err) {
          h.log(`[usage] limits unavailable: ${describeError(err)}`);
          h.post({ type: "usageLimits", data: null, error: true });
        }
        return;
      }
      case "setAutoApprove":
        return h.setAutoApprove(msg.enabled);
      case "saveDraft":
        return h.saveDraft(msg.sessionId, msg.text);
      case "permissionReply": {
        const sid = msg.sessionId;
        const generation = h.execution.generation.current();
        try {
          await h.getClient()?.replyPermission(sid, msg.requestId, msg.decision);
          // Rejecting a tool call ends the turn: stop its generation too, or the model keeps
          // answering and the composer stays on "stop" with no card left to act on.
          if (msg.decision === "reject" && h.getClient() && sid) {
            try {
              await h.getClient()!.interrupt(sid);
            } catch (err) {
              h.log(`[chat] interrupt after permission reject failed: ${describeError(err)}`);
            }
          }
        } finally {
          if (msg.decision === "reject") h.postLocalIdle(sid, generation);
        }
        return;
      }
      case "formReply":
        await h.getClient()?.replyForm(msg.sessionId, msg.formId, msg.answer);
        return;
      case "formCancel": {
        const sid = msg.sessionId;
        const generation = h.execution.generation.current();
        try {
          await h.getClient()?.cancelForm(sid, msg.formId);
          if (h.getClient() && sid) {
            try {
              await h.getClient()!.interrupt(sid);
            } catch (err) {
              h.log(`[chat] interrupt after form cancel failed: ${describeError(err)}`);
            }
          }
        } finally {
          // The server may answer with only `form.cancelled` and no terminal execution event.
          h.postLocalIdle(sid, generation);
        }
        return;
      }
      case "searchFiles": {
        const items = (await h.getFileIndex()?.search(msg.query)) ?? [];
        h.post({ type: "fileResults", query: msg.query, items });
        return;
      }
      case "applyCode": {
        await h.applyCode(msg.text, msg.path);
        return;
      }
      case "usePrompt": {
        await h.usePrompt(msg.id);
        return;
      }
      case "fileIcons": {
        try {
          h.post({ type: "fileIcons", ...(await h.fileIcons.resolve(msg.paths)) });
        } catch (err) {
          h.log(`[chat] file icon theme: ${describeError(err)}`);
          // A broken theme must not make the webview retry forever: answer with explicit misses and
          // reset so fonts registered by the previous theme are not kept around.
          h.post({ type: "fileIcons", reset: true, icons: Object.fromEntries(msg.paths.map((p) => [p, null])), fonts: {} });
        }
        return;
      }
      case "dropFiles":
        return h.dropFiles(msg.files);
      case "pickFiles":
        return h.pickFiles();
      case "openDiff":
        if (h.getFolder()) await h.diffs.open(h.getFolder()!.uri, msg.file, msg.patch, msg.applied);
        return;
      case "openDiffs":
        // Native per-file diffs when a folder is available; hunk-only patch view otherwise.
        await h.diffs.openCombined(msg.files, h.getFolder()?.uri);
        return;
      case "undoFile": {
        // The agent may be editing the same file: the panel offers this only while it is idle.
        if (msg.sessionId !== h.getSessionId() || h.execution.turnOpen) return;
        if (await h.undoFile(msg)) h.post({ type: "fileUndone", sessionId: msg.sessionId, file: msg.file, patch: msg.patch });
        return;
      }
      case "openFile":
        return h.openFile(msg.path);
      case "openToolFile":
        return h.openToolFile(msg.path);
      case "openAttachment":
        return h.openAttachment(msg.uri);
      case "openImage":
        return h.openImage(msg.src, msg.file);
      case "openLink":
        return h.openLink(msg.href);
      case "copy":
        await h.copyToClipboard(msg.text);
        return;
      case "action":
        return h.runAction(msg.id);
      case "selectFolder":
        return h.switchFolder(h.getWorkspaces().find((f) => f.uri.toString() === msg.uri));
      case "refreshChanges":
        return void (await h.refreshChanges());
      case "sync":
        return h.syncNow();
      case "refreshSubagent":
        // The card was expanded but its live events may have been missed; fetch the child history.
        return void (await h.subagents.snapshot(msg.sessionId));
      case "compact":
        return h.compact();
      case "revertTo": {
        if (!h.getClient() || !h.getSessionId() || msg.sessionId !== h.getSessionId()) return;
        const rollback = h.t("Roll back");
        const messagesOnly = h.t("Messages only");
        const choice = await h.confirmDanger({
          title: h.t("Roll back to this turn?"),
          detail: h.t(
            "The selected prompt, its reply and every later turn will be removed from the conversation. 'Roll back' also restores file changes made after that point; 'Messages only' keeps the current files. The prompt returns to the composer so you can edit and resend it.",
          ),
          choices: [rollback, messagesOnly, h.t("Cancel")],
        });
        if (choice !== rollback && choice !== messagesOnly) return;
        return h.revertToTurn(msg.sessionId, msg.messageID, msg.text, choice === rollback);
      }
      case "fork":
        await h.forkConversation();
        return;
      case "regenerate": {
        if (!h.getClient() || !h.getSessionId() || msg.sessionId !== h.getSessionId()) return;
        const regenerate = h.t("Regenerate");
        const choice = await h.confirmDanger({
          title: h.t("Regenerate this response?"),
          detail: h.t(
            "The reply and every later turn will be removed and your prompt sent again. Your files stay untouched. Use Roll back if you want to restore files too.",
          ),
          choices: [regenerate, h.t("Cancel")],
        });
        if (choice !== regenerate) return;
        return h.regenerateTurn(msg.sessionId, msg.messageID, msg.text, msg.attachments);
      }
      case "setInboxDelivery": {
        if (!h.getClient() || msg.sessionId !== h.getSessionId()) return;
        await h.getClient()!.setInboxDelivery(msg.sessionId, msg.inboxId, msg.delivery);
        return h.refreshInbox(msg.sessionId);
      }
      case "cancelInbox": {
        if (!h.getClient() || msg.sessionId !== h.getSessionId()) return;
        await h.cancelInbox(msg.sessionId, msg.inboxId, !!msg.edit);
        return h.refreshInbox(msg.sessionId);
      }
      case "dismissCompatibility":
        await h.globalState.update(COMPAT_DISMISSED_KEY, compatibilityKey(msg.version) ?? msg.version);
        return;
      case "dismissContract":
        await h.globalState.update(CONTRACT_DISMISSED_KEY, msg.signature);
        h.postConnection();
        return;
      case "supportPrompt":
        await h.supportPrompt(msg.action, msg.never);
        return;
    }
  }

  /**
   * `/new [prompt]` opens a new session (and sends the prompt there), `/rename <title>` renames the
   * open one, `/undo` rolls back its last turn through the usual confirmation and `/sponsor` opens the
   * support prompt on demand (outside its schedule). Returns false when
   * the text is not one of them, so it is sent as a normal prompt.
   */
  private async localCommand(msg: Extract<WebviewMessage, { type: "send" }>): Promise<boolean> {
    const h = this.hooks;
    const { text, attachments, context, delivery } = msg;
    const match = LOCAL_COMMAND.exec(text.trim());
    if (!match) return false;
    const [, name, rest = ""] = match;
    const arg = rest.trim();
    const sid = h.getSessionId();
    const refuse = (message: string) => {
      h.prefillDraft(text, attachments);
      h.post({ type: "notice", error: { kind: "requestFailed", message, actions: [] } });
      return true;
    };
    switch (name) {
      case "new": {
        const prompt = arg && (await this.fill(msg, arg));
        await h.newSession();
        if (prompt) await h.send(prompt, attachments, context, delivery);
        else if (attachments.length) h.prefillDraft("", attachments);
        return true;
      }
      case "sponsor":
        h.post({ type: "supportPrompt" });
        if (attachments.length) h.prefillDraft("", attachments);
        return true;
      case "rename":
        if (!sid) return refuse(h.t("There is no conversation to rename yet."));
        if (!arg) return refuse(h.t("Type the new title after /rename."));
        if (attachments.length) h.prefillDraft("", attachments);
        await this.handle({ type: "renameSession", id: sid, title: arg });
        return true;
      default: {
        if (!sid || !h.getClient()) return refuse(h.t("There is no turn to undo."));
        if (h.execution.turnOpen) return refuse(h.t("Wait for the current response to finish before undoing a turn."));
        const lastPrompt = async (max?: number) => (await h.getClient()!.messages(sid, max)).reverse().find((m) => m.type === "user");
        // A turn of many steps can fill the latest messages on its own.
        const last = (await lastPrompt(200)) ?? (await lastPrompt());
        if (!last || last.type !== "user") return refuse(h.t("There is no turn to undo."));
        if (attachments.length) h.prefillDraft("", attachments);
        // A typed `/undo` leaves the composer empty: the rollback puts the undone prompt there.
        await this.handle({ type: "revertTo", sessionId: sid, messageID: last.id, text: last.text });
        return true;
      }
    }
  }

  /** Fills the `$variables` of a library prompt; any other text is sent as it was written. */
  private async fill(msg: Extract<WebviewMessage, { type: "send" }>, text: string): Promise<string> {
    return msg.resolveVariables ? this.hooks.fillPromptVariables(text) : text;
  }

  /** MCP servers, saved permissions and plugins of the connected folder; a list the server cannot give is `null`. */
  private async postToolsPanel(): Promise<void> {
    const h = this.hooks;
    const client = h.getClient();
    if (!client) return;
    const log = (what: string) => (err: unknown) => {
      h.log(`[tools] ${what} unavailable: ${describeError(err)}`);
      return null;
    };
    const [mcp, permissions, plugins] = await Promise.all([
      client.mcpServers().catch(log("MCP servers")),
      client
        .projectId()
        .then((project) => (project ? client.savedPermissions(project) : []))
        .catch(log("saved permissions")),
      client.plugins().catch(log("plugins")),
    ]);
    const browser = h.browser.info(mcp);
    // The browser has a row of its own.
    const servers = browser?.enabled ? (mcp?.filter((server) => server.name !== BROWSER_SERVER) ?? null) : mcp;
    h.post({ type: "toolsPanel", mcp: servers, permissions, plugins, browser });
  }

  private async deleteDraft(id: string): Promise<void> {
    const h = this.hooks;
    const folder = h.getFolder();
    if (!folder) return;
    await deleteDrafts(h.workspaceState, folder.uri, [id]);
  }
}
