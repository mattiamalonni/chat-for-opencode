import { folderPath } from "../folderPath";
import { hasPromptVariables } from "../../shared/promptVariables";
import { resolveAgentMentions } from "../../shared/agentMentions";
import * as vscode from "vscode";
import type { OpenCodeClient, PermissionRule } from "../../client/http";
import { ExternalServer } from "../../server/server";
import type { FileAttachment, PromptFile, SessionInfo } from "../../shared/api";
import { DEFAULT_SESSION_PERMISSIONS } from "../permissions";
import type { Attachment, ContextItem, HostMessage } from "../../shared/protocol";
import { MAX_ATTACHMENT_BYTES, resolveAttachment } from "../attachments";
import { mimeFromName } from "../attachmentService";
import type { CatalogService } from "../catalogService";
import type { ControllerState } from "./controllerState";
import { translatedStrings } from "./controllerSupport";
import type { ChatDraftActions } from "./draftActions";
import type { ChatFileActions } from "./fileActions";
import type { ExecutionStateService } from "../executionState";
import type { ChatLifecycle } from "../lifecycle";
import type { PromptLibraryService } from "../promptLibrary";
import type { ChatSessionService } from "./sessionService";
import type { SessionListService } from "../sessionListService";
import type { ServerHandle } from "../../server/server";
import { describeError, type Log } from "../../log/log";
import type { TurnLog } from "../../log/turnLog";

export interface PromptActionDeps {
  state: ControllerState;
  execution: ExecutionStateService;
  lifecycle: ChatLifecycle;
  catalog: CatalogService;
  sessionList: SessionListService;
  prompts: PromptLibraryService;
  fileActions: ChatFileActions;
  draftActions: ChatDraftActions;
  sessionService: ChatSessionService;
  output: Log;
  turns: TurnLog;
  learnSession(info: SessionInfo): void;
  getClient(): OpenCodeClient | undefined;
  getServer(): ServerHandle | undefined;
  connect(): Promise<void>;
  prefillDraft(text: string, attachments: Attachment[], template?: boolean): void;
  /** Offers to turn the headless browser on for a prompt that needs it, and waits for it; false gives the prompt back. */
  offerBrowser(text: string, wait: boolean): Promise<boolean>;
  /** Lets the headless browser set its permission rules on the session. */
  beforePrompt(client: OpenCodeClient, sessionId: string): Promise<void>;
  /** The text of a file open with unsaved edits; undefined when the disk has the same. */
  unsavedText(uri: string): string | undefined;
  post(msg: HostMessage): void;
}

/** Prompt delivery and the history-mutating turn actions (revert, fork, regenerate). */
export class ChatPromptActions {
  constructor(private readonly d: PromptActionDeps) {}

  async usePrompt(id: string): Promise<void> {
    if (!id) return;
    // The composer gets the prompt as written; its variables are filled when it is sent.
    const text = this.d.prompts.template(id);
    if (text === undefined) {
      this.d.output.warn(`[chat] unknown prompt: ${id}`);
      return;
    }
    this.d.prefillDraft(text, [], hasPromptVariables(text));
  }

  /** Answers `question` from the session's context and posts it as an aside card, outside the history. */
  async askAside(sessionId: string, question: string): Promise<boolean> {
    const id = `aside-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.d.post({ type: "aside", aside: { id, sessionId, question, state: "loading" } });
    try {
      if (!this.d.getClient()) await this.d.connect();
      const client = this.d.getClient();
      if (!client) throw new Error("not connected");
      const answer = await client.askAside(sessionId, question);
      this.d.post({ type: "aside", aside: { id, sessionId, question, state: "done", text: answer.text, cost: answer.cost } });
      return true;
    } catch (err) {
      this.d.output.warn(`[chat] side question failed: ${describeError(err)}`);
      this.d.post({ type: "aside", aside: { id, sessionId, question, state: "error" } });
      return false;
    }
  }

  /** Compact the open session; returns false when it was refused or the server rejected it. */
  async compact(): Promise<boolean> {
    const s = translatedStrings();
    const sid = this.d.state.sessionId;
    const client = this.d.getClient();
    if (!sid || !client) {
      this.d.post({ type: "notice", error: { kind: "requestFailed", message: s["error.compactFailed"], actions: [] } });
      return false;
    }
    if (this.d.execution.turnOpen) {
      this.d.post({ type: "notice", error: { kind: "requestFailed", message: s.compactBusy, actions: [] } });
      return false;
    }
    try {
      await client.compact(sid);
      this.d.output.info(`[chat] ${sid} compaction requested`);
      return true;
    } catch (err) {
      this.d.post({
        type: "notice",
        error: {
          kind: "requestFailed",
          message: s["error.compactFailed"],
          detail: err instanceof Error ? err.message : String(err),
          actions: ["showLogs"],
        },
      });
      return false;
    }
  }

  /**
   * Roll a session back to the turn opened by `messageID`. OpenCode stages a boundary (optionally
   * restoring files), then `commit` drops the boundary message and everything after it. Public so
   * tests can exercise the flow without the native confirmation dialog.
   */
  async revertToTurn(sessionId: string, messageID: string, text: string, files: boolean): Promise<void> {
    const attachments = await this.promptFiles(sessionId, messageID);
    if (!(await this.revertBoundary(sessionId, messageID, files))) return;
    this.d.post({ type: "reverted", sessionId, text, ...(attachments?.length ? { attachments } : {}) });
  }

  /** The files of a prompt about to leave the history; `undefined` when they cannot be read. */
  private async promptFiles(sessionId: string, messageID: string): Promise<Attachment[] | undefined> {
    const client = this.d.getClient();
    if (!client) return undefined;
    try {
      const files = await client.promptFiles(sessionId, messageID);
      return await this.d.fileActions.restoreFiles(files);
    } catch (err) {
      this.d.output.warn(`[chat] could not read the files of ${messageID}: ${describeError(err)}`);
      return undefined;
    }
  }

  /**
   * Shared boundary stage/commit/reload, used by both rollback and regenerate. True once the messages
   * are gone, also when another chat was opened meanwhile: the caller then holds the only copy of the prompt.
   */
  async revertBoundary(sessionId: string, messageID: string, files: boolean): Promise<boolean> {
    const client = this.d.getClient();
    if (!client || sessionId !== this.d.state.sessionId) return false;
    this.d.execution.generation.bump();
    const generation = this.d.lifecycle.generations.load.bump();
    try {
      // Staging is rejected while the agent loop runs, and an interrupt can acknowledge before
      // execution settles; wait for idle just like OpenCode's own rewind does.
      await client.interrupt(sessionId).catch(() => false);
      await client.waitIdle(sessionId).catch(() => undefined);
      await client.revertStage(sessionId, messageID, files);
      try {
        await client.revertCommit(sessionId);
      } catch (err) {
        // `stage` already restored the files: undo that side effect if the commit did not land.
        await client.revertClear(sessionId).catch(() => undefined);
        throw err;
      }
    } catch (err) {
      const s = translatedStrings();
      throw new Error(`${s["error.revertFailed"]} ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
    const stale = () => !this.d.lifecycle.generations.load.is(generation) || sessionId !== this.d.state.sessionId;
    try {
      if (stale()) return true;
      const info = await client.getSession(sessionId);
      // A commit deletes messages, so a tail resync cannot detect it: rebuild from history.
      if (!stale()) await this.d.sessionService.loadSession(info, stale);
    } catch (err) {
      // The rollback itself went through, and its live event removes the messages too.
      this.d.output.warn(`[chat] could not reload ${sessionId} after a rollback: ${describeError(err)}`);
    }
    return true;
  }

  async cancelInbox(sessionId: string, inboxId: string, edit: boolean): Promise<void> {
    const client = this.d.getClient();
    if (!client) return;
    // Read before cancelling: the server forgets the prompt, and its files with it.
    const item = edit ? (await client.inbox(sessionId).catch(() => [])).find((i) => i.id === inboxId) : undefined;
    await client.cancelInbox(sessionId, inboxId);
    const files = Array.isArray(item?.payload.files) ? (item.payload.files as PromptFile[]) : [];
    const attachments = await this.d.fileActions.restoreFiles(files);
    if (attachments.length > 0) this.d.post({ type: "prefillDraft", sessionId, text: "", attachments });
  }

  /**
   * Drop the reply after `messageID` without touching files, then resend the original prompt.
   * The model/agent selection stays as the user left it, so the retry uses the current settings.
   */
  async regenerateTurn(sessionId: string, messageID: string, text: string, attachments: Attachment[]): Promise<void> {
    // The chat only knows where a file came from, and nothing at all of one sent inline.
    const files = (await this.promptFiles(sessionId, messageID)) ?? attachments;
    if (!(await this.revertBoundary(sessionId, messageID, false))) return;
    // To the chat it came from, even if another one was opened meanwhile.
    const left = sessionId !== this.d.state.sessionId;
    if ((await this.send(text, files, [], undefined, sessionId)) || !left) return;
    await this.d.draftActions.save(sessionId, text).catch(() => undefined);
    this.d.post({ type: "draftRestored", sessionId, text, ...(files.length > 0 ? { attachments: files } : {}) });
  }

  /**
   * Copy the whole conversation into a new sibling session and open it. The original keeps its
   * history and files, so unlike a rollback this is a non-destructive "what if" from the current
   * point. A turn in flight is refused: the fork must snapshot a settled history.
   */
  async forkConversation(): Promise<boolean> {
    const s = translatedStrings();
    const client = this.d.getClient();
    const sid = this.d.state.sessionId;
    if (!client || !sid) {
      this.d.post({ type: "notice", error: { kind: "requestFailed", message: s["error.forkFailed"], actions: [] } });
      return false;
    }
    if (this.d.execution.turnOpen) {
      this.d.post({ type: "notice", error: { kind: "requestFailed", message: s.forkBusy, actions: [] } });
      return false;
    }
    const generation = this.d.lifecycle.generations.load.bump();
    try {
      const info = await client.forkSession(sid);
      if (!this.d.lifecycle.generations.load.is(generation) || client !== this.d.getClient()) return false;
      this.d.sessionList.addFork(info.id);
      await this.d.sessionService.loadSession(
        info,
        () => !this.d.lifecycle.generations.load.is(generation) || client !== this.d.getClient(),
      );
      if (client !== this.d.getClient()) return false;
      // A pending retry belongs to the session we just left: never replay it into the branch.
      this.d.state.failedPrompt = undefined;
      this.d.post({ type: "forked", sessionId: info.id, title: info.title });
      return true;
    } catch (err) {
      this.d.post({
        type: "notice",
        error: {
          kind: "requestFailed",
          message: s["error.forkFailed"],
          detail: err instanceof Error ? err.message : String(err),
          actions: ["showLogs"],
        },
      });
      return false;
    }
  }

  async restoreFailedPrompt(
    text: string,
    attachments: Attachment[],
    context: ContextItem[],
    delivery: "steer" | "queue" | undefined,
    sid: string | undefined,
    detail: string,
    generation?: number,
  ): Promise<void> {
    // Retry sends to the open session: once the user has moved on, the draft kept in the prompt's own
    // session is the only safe way back.
    const moved = sid !== this.d.state.sessionId;
    if (!moved) this.d.state.failedPrompt = { text, attachments, context, delivery, sessionId: sid };
    if (sid) await this.d.draftActions.save(sid, text).catch(() => undefined);
    this.d.execution.fail(sid, generation);
    this.d.post({ type: "draftRestored", sessionId: sid, text, ...(attachments.length > 0 ? { attachments } : {}) });
    const s = translatedStrings();
    this.d.post({
      type: "notice",
      error: {
        kind: "promptFailed",
        message: s["error.promptFailed"],
        detail,
        actions: moved ? ["showLogs"] : ["retry", "reconnect", "showLogs"],
      },
    });
  }

  /** A failed child prompt is reported as a notice: the main composer still owns its own draft. */
  private failChild(detail: string): boolean {
    const s = translatedStrings();
    this.d.post({
      type: "notice",
      error: { kind: "requestFailed", message: s["error.promptFailed"], detail, actions: ["showLogs"] },
    });
    return false;
  }

  /**
   * Create a session in the connected folder with the user's permission defaults and open it.
   * Returns its id, also when another chat was opened meanwhile: the prompt was written for this one.
   */
  private async createSession(client: OpenCodeClient): Promise<string | undefined> {
    const folder = this.d.state.folder;
    if (!folder) return undefined;
    const permissions = vscode.workspace
      .getConfiguration("opencode", folder.uri)
      .get<PermissionRule[]>("sessionPermissions", DEFAULT_SESSION_PERMISSIONS);
    const loadGeneration = this.d.lifecycle.generations.load.bump();
    const info = await client.createSession({
      directory: folderPath(folder),
      agent: this.d.catalog.selectedAgent,
      model: this.d.catalog.selectedModel,
      permissions,
    });
    // Register before the server emits events for it: the shared stream has no directory.
    this.d.learnSession(info);
    await this.d.sessionService.loadSession(info, () => !this.d.lifecycle.generations.load.is(loadGeneration), undefined, true);
    return info.id;
  }

  /**
   * `!command`: run one shell command in the session's folder, as OpenCode's TUI does. The command
   * and its output join the conversation (and the model's context) without starting a turn.
   */
  async runShell(command: string, original: string, attachments: Attachment[]): Promise<boolean> {
    const s = translatedStrings();
    if (!this.d.getClient()) await this.d.connect();
    const client = this.d.getClient();
    const giveBack = (detail?: string) => {
      this.d.prefillDraft(original, attachments);
      this.d.post({ type: "notice", error: { kind: "requestFailed", message: s["error.shellFailed"], detail, actions: [] } });
      return false;
    };
    if (!client || !this.d.state.folder) return giveBack(s["error.connectionLost"]);
    try {
      const sid = this.d.state.sessionId ?? (await this.createSession(client));
      if (!sid) return giveBack();
      const shells = async () => {
        const messages = await client.messages(sid, 50).catch(() => []);
        return messages.filter((m) => m.type === "shell" && m.command === command).map((m) => m.id);
      };
      const known = new Set(await shells());
      const ran = async () => (await shells()).some((id) => !known.has(id));
      // Started here but not awaited: the request lasts as long as the command, and webview messages run
      // one at a time, so `!npm run dev` held back Stop, permission replies and every later prompt.
      void this.followShell(client.shell(sid, command), ran, sid, original, attachments);
      this.d.output.info(`[chat] ${sid} shell command started`);
      return true;
    } catch (err) {
      return giveBack(err instanceof Error ? err.message : String(err));
    }
  }

  /** Waits for a `!command` in the background and gives its text back only when it never ran. */
  private async followShell(
    running: Promise<void>,
    ran: () => Promise<boolean>,
    sid: string,
    original: string,
    attachments: Attachment[],
  ): Promise<void> {
    try {
      await running;
    } catch (err) {
      const detail = describeError(err);
      // A dropped connection ends the request, not the command: do not invite the user to run it twice.
      if (await ran()) {
        this.d.output.warn(`[chat] ${sid} lost track of a shell command: ${detail}`);
        return;
      }
      if (sid === this.d.state.sessionId) this.d.prefillDraft(original, attachments);
      else {
        await this.d.draftActions.save(sid, original).catch(() => undefined);
        this.d.post({ type: "draftRestored", sessionId: sid, text: original, ...(attachments.length > 0 ? { attachments } : {}) });
      }
      const message = translatedStrings()["error.shellFailed"];
      this.d.post({ type: "notice", error: { kind: "requestFailed", message, detail, actions: [] } });
    }
  }

  /** Sends what followed a local command; with nothing to send, its files return to the composer. */
  private async continueWith(
    rest: string | undefined,
    attachments: Attachment[],
    context: ContextItem[],
    delivery?: "steer" | "queue",
  ): Promise<boolean> {
    const text = (rest ?? "").trim();
    if (text) return await this.send(text, attachments, context, delivery);
    if (attachments.length > 0) this.d.prefillDraft("", attachments);
    return true;
  }

  /**
   * Returns false when the prompt never reached the server (no notice is posted for stale loads).
   * `targetSessionId` addresses a subagent from its conversation modal: that prompt must not start a
   * turn, load a session or restore a draft in the main chat.
   */
  async send(
    text: string,
    attachments: Attachment[],
    context: ContextItem[],
    delivery?: "steer" | "queue",
    targetSessionId?: string,
  ): Promise<boolean> {
    const child = !!targetSessionId && targetSessionId !== this.d.state.sessionId;
    // Local `/fork`: snapshot the current session first, then deliver the rest of the prompt to the
    // branch. Intercepted before catalog commands so a server-provided `/fork` cannot shadow it.
    const forkCommand = child ? undefined : /^\/fork(?:\s+([\s\S]*))?$/.exec(text);
    if (forkCommand) {
      if (!(await this.forkConversation())) {
        // A refused fork must not eat what the user typed (including its files).
        this.d.prefillDraft(text, attachments);
        return false;
      }
      return await this.continueWith(forkCommand[1], attachments, context, delivery);
    }
    // Local `/compact`: compact the open session first, then deliver the rest of the prompt.
    // Intercepted before catalog commands so a server-provided `/compact` cannot shadow it.
    const compactCommand = child ? undefined : /^\/compact(?:\s+([\s\S]*))?$/.exec(text);
    if (compactCommand) {
      if (!(await this.compact())) {
        // A refused compaction must not eat what the user typed (including its files).
        this.d.prefillDraft(text, attachments);
        return false;
      }
      return await this.continueWith(compactCommand[1], attachments, context, delivery);
    }
    // Local `/btw`: a side question answered from the session's context, never added to its history.
    const asideCommand = child ? undefined : /^\/btw(?:\s+([\s\S]*))?$/.exec(text);
    if (asideCommand) {
      const question = (asideCommand[1] ?? "").trim();
      if (!question || !this.d.state.sessionId) {
        // Nothing to ask, or no conversation to ask about: give the text back instead of dropping it.
        this.d.prefillDraft(text, attachments);
        return false;
      }
      // A side question takes no files: leave them in the composer.
      if (attachments.length > 0) this.d.prefillDraft("", attachments);
      // Not awaited: the answer can take as long as a turn, and webview messages run one at a time,
      // so waiting here held back Stop, permission replies and every later prompt.
      void this.askAside(this.d.state.sessionId, question);
      return true;
    }
    // Local `!command`: a shell command run in the session, not a prompt. Attachments make no sense
    // for it, so they stay in the composer with the text when it is refused.
    const shellCommand = child ? undefined : /^!\s*(\S[\s\S]*)$/.exec(text);
    if (shellCommand) return await this.runShell(shellCommand[1].trim(), text, attachments);
    if (!child && !(await this.d.offerBrowser(text, delivery !== "queue"))) {
      this.d.prefillDraft(text, attachments);
      return false;
    }
    // A queued message starts no turn yet: leave the current turn's reconcile generation alone.
    const turn = {
      generation: delivery === "queue" || child ? undefined : this.d.execution.start(this.d.state.sessionId),
    };
    if (delivery !== "queue" && !child) this.d.lifecycle.cancel("reconcile");
    if (!this.d.getClient()) await this.d.connect();
    const client = this.d.getClient();
    if (!client || (!child && !this.d.state.folder)) {
      if (child) return this.failChild(translatedStrings()["error.connectionLost"]);
      await this.restoreFailedPrompt(
        text,
        attachments,
        context,
        delivery,
        this.d.state.sessionId,
        translatedStrings()["error.connectionLost"],
        turn.generation,
      );
      return false;
    }
    // Fixed from here on: the title-bar commands can open another session while files are read or the
    // request is in flight, and neither the prompt nor its failed draft may follow that switch.
    let sid = child ? targetSessionId : this.d.state.sessionId;
    const files: FileAttachment[] = [];
    const seen = new Set<string>();
    // An external server cannot stat our local `file:` URIs, so those attachments are sent inline.
    const externalServer = this.d.getServer() instanceof ExternalServer;
    for (const item of [...context, ...attachments]) {
      if (seen.has(item.uri)) continue;
      seen.add(item.uri);
      const resolved = await resolveAttachment(item, externalServer, mimeFromName, MAX_ATTACHMENT_BYTES, (uri) => this.d.unsavedText(uri));
      if (resolved.status === "tooLarge") {
        this.d.fileActions.noticeTooLarge(resolved.name);
        continue;
      }
      if (resolved.status === "unreadable") {
        this.d.fileActions.noticeUnreadable(resolved.name, resolved.detail);
        continue;
      }
      files.push(resolved.attachment);
    }
    try {
      if (!sid) {
        sid = await this.createSession(client);
        // Loading the freshly created session changes `sessionId`, which correctly closes the
        // previous session's turn. This prompt is still in flight, so re-arm it for the new id.
        if (sid && sid === this.d.state.sessionId && turn.generation !== undefined && !this.d.execution.is(turn.generation)) {
          turn.generation = this.d.execution.start(sid);
        }
      }
      if (!sid) {
        this.d.execution.fail(this.d.state.sessionId, turn.generation);
        return false;
      }
      const slash = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text);
      const command = slash && this.d.catalog.commands.find((c) => c.name === slash[1]);
      // A steer replaces the current answer: interrupt first, then send with the server's
      // steering delivery so OpenCode skips the rest of the old turn.
      const model = this.d.catalog.selectedModel;
      this.d.turns.promptSent(sid, {
        // A subagent keeps its own model and agent, whatever the main chat has selected.
        ...(child ? {} : { model: model && `${model.providerID}/${model.id}`, agent: this.d.catalog.selectedAgent }),
        files: files.length,
        delivery,
        command: command?.name,
      });
      await this.d.beforePrompt(client, sid);
      if (delivery === "steer") await client.interrupt(sid).catch(() => false);
      if (command && slash) {
        await client.command(sid, command.name, (slash[2] ?? "").trim(), files, delivery);
      } else {
        // `#agent` in the composer is OpenCode's `@agent`: rewrite it and name the agents it mentions.
        const mentioned = resolveAgentMentions(text, new Set(this.d.catalog.mentionAgents.map((a) => a.id)));
        await client.prompt(sid, mentioned.text, files, delivery, mentioned.agents);
      }
      if (child) return true;
      this.d.state.failedPrompt = undefined;
      return true;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      if (sid) this.d.turns.promptFailed(sid);
      if (child) return this.failChild(detail);
      await this.restoreFailedPrompt(text, attachments, context, delivery, sid, detail, turn.generation);
      return false;
    }
  }
}
