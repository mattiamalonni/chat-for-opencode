import type * as Sdk from "@opencode/client";
import type { SdkHost } from "../sdk/bridge";
import type {
  AgentInfo,
  AttemptStatus,
  CommandInfo,
  ConnectAttempt,
  CredentialSummary,
  FileAttachment,
  FileDiff,
  FormRequest,
  FormValue,
  IntegrationInfo,
  InboxDelivery,
  InboxItem,
  ModelInfo,
  ModelRef,
  PermissionDecision,
  PermissionRequest,
  PromptFile,
  SkillInfo,
  ServerInfo,
  SessionInfo,
  SessionMessage,
} from "../shared/api";
import type { ServerEvent } from "../shared/api";
import type { AgentMention } from "../shared/agentMentions";
import { normalizeUsageLimits, normalizeUsageStats, type UsageLimits, type UsageStats } from "../shared/usage";
import type { LocalMcpConfig } from "../browser/browserConfig";
import {
  normalizeMcpServers,
  normalizePlugins,
  normalizeSavedPermissions,
  type McpServerInfo,
  type PluginInfo,
  type SavedPermission,
} from "../shared/workspaceTools";

/**
 * A connection is either the embedded SDK host or a generated client pointed at the user's own
 * endpoint. `key` identifies it for staleness checks; no URL/password/HTTP state lives here in the
 * embedded case.
 */
export interface Connection {
  key: string;
  embedded: boolean;
  baseUrl: string;
  password?: string;
  directory?: string;
  api: SdkHost;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly tag?: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ApiError";
  }
}

export interface PermissionRule {
  action: string;
  resource: string;
  effect: "allow" | "deny" | "ask";
}

export interface CreateSessionInput {
  directory?: string;
  agent?: string;
  model?: ModelRef;
  permissions?: PermissionRule[];
}

/** The generated client rejects with plain objects; keep one error type for the rest of the extension. */
export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  if (err instanceof Error) return new ApiError(err.message, 0, undefined, { cause: err });
  const o = err && typeof err === "object" ? (err as Record<string, unknown>) : {};
  const status = typeof o.status === "number" ? o.status : 0;
  const tag = typeof o._tag === "string" ? o._tag : undefined;
  const message = typeof o.message === "string" ? o.message : String(err);
  return new ApiError(message, status, tag);
}

/**
 * Typed facade over OpenCode's generated client. Every call goes straight to the SDK groups,
 * in memory for the embedded host.
 * The public surface is deliberately unchanged so the chat controller, Connect panel and tests keep
 * working against the same interface.
 */
export class OpenCodeClient {
  private constructor(readonly conn: Connection) {}

  static create(conn: Connection): OpenCodeClient {
    return new OpenCodeClient(conn);
  }

  private get api(): SdkHost {
    return this.conn.api;
  }

  /** `undefined` means "use the connection's own directory". */
  private location(directory?: string): { directory?: string } | undefined {
    const dir = directory ?? this.conn.directory;
    return dir ? { directory: dir } : undefined;
  }

  /** Request options for the generated client: cancels the call when `signal` aborts. */
  private req(signal?: AbortSignal): { signal: AbortSignal } | undefined {
    return signal ? { signal } : undefined;
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      throw toApiError(err);
    }
  }

  async info(signal?: AbortSignal): Promise<ServerInfo> {
    return await this.call(() => this.api.server.info(this.req(signal)));
  }

  /** `archived: false` leaves archived sessions out of the page; by default it holds both kinds. */
  async listSessionsPage(
    directory?: string,
    limit = 50,
    cursor?: string,
    signal?: AbortSignal,
    archived?: boolean,
  ): Promise<{ items: SessionInfo[]; next?: string }> {
    const res = await this.call(() =>
      this.api.session.list(
        {
          directory,
          limit,
          cursor,
          order: cursor ? undefined : "desc",
          parentID: cursor ? undefined : null,
          // The cursor carries the filters of the first page.
          ...(archived === undefined || cursor ? {} : { archived }),
        },
        this.req(signal),
      ),
    );
    return { items: res.data, next: res.cursor?.next ?? undefined };
  }

  async listSessions(directory?: string, limit = 50): Promise<SessionInfo[]> {
    return (await this.listSessionsPage(directory, limit)).items;
  }

  async listChildSessions(parentID: string, directory?: string, limit = 100): Promise<SessionInfo[]> {
    const res = await this.call(() => this.api.session.list({ parentID, directory, limit, order: "desc" }));
    return res.data;
  }

  async createSession(input: CreateSessionInput): Promise<SessionInfo> {
    const directory = input.directory ?? this.conn.directory;
    return await this.call(() =>
      this.api.session.create({
        location: directory ? { directory } : undefined,
        agent: input.agent,
        model: input.model,
        permissions: input.permissions?.length ? input.permissions : undefined,
      }),
    );
  }

  async getSession(id: string, signal?: AbortSignal): Promise<SessionInfo> {
    return await this.call(() => this.api.session.get({ sessionID: id }, this.req(signal)));
  }

  async deleteSession(id: string): Promise<void> {
    await this.call(() => this.api.session.remove({ sessionID: id }));
  }

  async renameSession(id: string, title: string): Promise<void> {
    await this.call(() => this.api.session.update({ sessionID: id, title }));
  }

  /** Archives (`true`) or restores (`false`) a session; archiving keeps its history on the server. */
  async archiveSession(id: string, archived: boolean): Promise<void> {
    await this.call(() => this.api.session.update({ sessionID: id, archived }));
  }

  /** Archived top-level sessions of `directory`, newest first. */
  async listArchivedSessions(directory?: string, limit = 100, signal?: AbortSignal): Promise<SessionInfo[]> {
    const res = await this.call(() =>
      this.api.session.list({ directory, limit, order: "desc", parentID: null, archived: true }, this.req(signal)),
    );
    return res.data;
  }

  /**
   * The newest `max` messages of a session, in chronological order. Pages are read newest first:
   * reading in ascending order kept the *oldest* `max` messages, so a long session showed its
   * beginning and the live poll's "last known message" was never the real tail.
   */
  async messages(id: string, max = 2000, signal?: AbortSignal): Promise<SessionMessage[]> {
    const out: SessionMessage[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.call(() =>
        this.api.message.list(
          { sessionID: id, limit: Math.min(200, max - out.length), order: cursor ? undefined : "desc", cursor },
          this.req(signal),
        ),
      );
      out.push(...res.data);
      cursor = res.data.length > 0 ? (res.cursor?.next ?? undefined) : undefined;
    } while (cursor && out.length < max);
    return out.slice(0, max).reverse();
  }

  /** The files a prompt was sent with, bytes included: an inline one exists nowhere else. */
  async promptFiles(id: string, messageID: string): Promise<PromptFile[]> {
    const message = await this.call(() => this.api.session.message.get({ sessionID: id, messageID }));
    return message.type === "user" ? (message.files ?? []) : [];
  }

  /** Messages added after `lastId`; `undefined` means the overlap was compacted away. */
  async messagesNewerThan(id: string, lastId: string, limit = 200, signal?: AbortSignal): Promise<SessionMessage[] | undefined> {
    const res = await this.call(() => this.api.message.list({ sessionID: id, order: "desc", limit }, this.req(signal)));
    const page = res.data;
    const index = page.findIndex((m) => !!m && typeof m === "object" && m.id === lastId);
    return index < 0 ? undefined : page.slice(0, index).reverse();
  }

  /** `agents` names the agents `@`-mentioned in `text` (see `resolveAgentMentions`). */
  async prompt(
    id: string,
    text: string,
    files: FileAttachment[] = [],
    delivery?: "steer" | "queue",
    agents: AgentMention[] = [],
  ): Promise<{ id: string }> {
    const res = await this.call(() =>
      this.api.session.prompt({ sessionID: id, text, files, delivery, ...(agents.length > 0 ? { agents } : {}) }),
    );
    return { id: String(res.id) };
  }

  async command(id: string, name: string, text: string, files: FileAttachment[] = [], delivery?: "steer" | "queue"): Promise<void> {
    await this.call(() => this.api.session.command({ sessionID: id, name, text, files, delivery }));
  }

  /** Omitting `before` copies the whole history; an id copies everything before that message. */
  async forkSession(id: string, before?: string): Promise<SessionInfo> {
    return await this.call(() => this.api.session.fork({ sessionID: id, ...(before ? { before } : {}) }));
  }

  async inbox(id: string, signal?: AbortSignal): Promise<InboxItem[]> {
    return await this.call(() => this.api.session.inbox.list({ sessionID: id }, this.req(signal)));
  }

  async setInboxDelivery(id: string, inboxId: string, delivery: InboxDelivery): Promise<void> {
    await this.call(() => this.api.session.inbox.update({ sessionID: id, inboxID: inboxId, delivery }));
  }

  async cancelInbox(id: string, inboxId: string): Promise<void> {
    await this.call(() => this.api.session.inbox.cancel({ sessionID: id, inboxID: inboxId }));
  }

  /** Run one shell command in the session's folder; its start and end arrive as session events. */
  async shell(id: string, command: string): Promise<void> {
    await this.call(() => this.api.session.shell({ sessionID: id, command }));
  }

  /** Stops a `!command` that is still running; interrupting its session does not. */
  async stopShell(id: string): Promise<void> {
    await this.call(() => this.api.shell.remove({ id, location: this.location() }));
  }

  async compact(id: string): Promise<void> {
    await this.call(() => this.api.session.compact({ sessionID: id }));
  }

  async revertStage(id: string, messageID: string, files?: boolean): Promise<void> {
    await this.call(() => this.api.session.revert.stage({ sessionID: id, messageID, files }));
  }

  async revertCommit(id: string): Promise<void> {
    await this.call(() => this.api.session.revert.commit({ sessionID: id }));
  }

  async revertClear(id: string): Promise<void> {
    await this.call(() => this.api.session.revert.clear({ sessionID: id }));
  }

  async waitIdle(id: string): Promise<void> {
    await this.call(() => this.api.session.wait({ sessionID: id }));
  }

  async interrupt(id: string): Promise<boolean> {
    const res = await this.call(() => this.api.session.interrupt({ sessionID: id }));
    return res.interrupted;
  }

  async switchAgent(id: string, agent: string): Promise<void> {
    await this.call(() => this.api.session.switchAgent({ sessionID: id, agent }));
  }

  async switchModel(id: string, model: ModelRef): Promise<void> {
    await this.call(() => this.api.session.switchModel({ sessionID: id, model }));
  }

  async permissions(id: string, signal?: AbortSignal): Promise<PermissionRequest[]> {
    return await this.call(() => this.api.permission.list({ sessionID: id }, this.req(signal)));
  }

  /** Every permission request and form waiting for an answer in this location. */
  async pendingRequests(signal?: AbortSignal): Promise<{ permissions: readonly unknown[]; forms: readonly unknown[] }> {
    const location = this.location();
    const [permissions, forms] = await Promise.all([
      this.call(() => this.api.permission.request.list({ location }, this.req(signal))),
      this.call(() => this.api.form.list({ location }, this.req(signal))),
    ]);
    return { permissions: permissions.data ?? [], forms: forms.data ?? [] };
  }

  /**
   * Sessions with a pending permission request or form in this location, from the location-wide
   * lists. One call each replaces a per-session probe, so the session list can mark every waiting
   * row, including the ones whose timestamps look settled.
   */
  async pendingInputSessions(signal?: AbortSignal): Promise<{ permissions: Set<string>; forms: Set<string> }> {
    const { permissions, forms } = await this.pendingRequests(signal);
    const ids = (items: readonly unknown[]): Set<string> =>
      new Set(
        (items as readonly { sessionID?: unknown }[]).flatMap((item) => (typeof item.sessionID === "string" ? [item.sessionID] : [])),
      );
    return { permissions: ids(permissions), forms: ids(forms) };
  }

  async replyPermission(sessionId: string, requestId: string, decision: PermissionDecision): Promise<void> {
    await this.call(() => this.api.permission.reply({ sessionID: sessionId, requestID: requestId, decision }));
  }

  async forms(id: string, signal?: AbortSignal): Promise<FormRequest[]> {
    return await this.call(() => this.api.session.form.list({ sessionID: id }, this.req(signal)));
  }

  async replyForm(sessionId: string, formId: string, answer: Record<string, FormValue>): Promise<void> {
    await this.call(() => this.api.session.form.reply({ sessionID: sessionId, formID: formId, answer }));
  }

  async cancelForm(sessionId: string, formId: string): Promise<void> {
    await this.call(() => this.api.session.form.cancel({ sessionID: sessionId, formID: formId }));
  }

  /** Project of the connected location; saved permissions are scoped to it. */
  async projectId(signal?: AbortSignal): Promise<string | undefined> {
    const res = await this.call(() => this.api.location.get({ location: this.location() }, this.req(signal)));
    const id = (res as { project?: { id?: unknown } }).project?.id;
    return typeof id === "string" ? id : undefined;
  }

  /** "Always allow" rules saved for a project. */
  async savedPermissions(projectID: string, signal?: AbortSignal): Promise<SavedPermission[]> {
    const res = await this.call(() => this.api.permission.saved.list({ projectID }, this.req(signal)));
    return normalizeSavedPermissions(res);
  }

  async removeSavedPermission(id: string): Promise<void> {
    await this.call(() => this.api.permission.saved.remove({ id }));
  }

  /** Configured MCP servers of the connected location and their connection state. */
  async mcpServers(signal?: AbortSignal): Promise<McpServerInfo[]> {
    const res = await this.call(() => this.api.mcp.list({ location: this.location() }, this.req(signal)));
    return normalizeMcpServers((res as { data?: unknown }).data);
  }

  /** Connects or disconnects an MCP server until the host restarts. */
  async setMcpConnected(server: string, connected: boolean): Promise<void> {
    const location = this.location() ?? {};
    await this.call(() =>
      connected ? this.api.experimental.mcp.connect({ server, location }) : this.api.experimental.mcp.disconnect({ server, location }),
    );
  }

  /** Adds an MCP server to the connected location, or replaces it, until OpenCode reloads its configuration. */
  async addMcpServer(server: string, config: LocalMcpConfig): Promise<void> {
    const location = this.location() ?? {};
    await this.call(() => this.api.experimental.mcp.add({ server, location, config }));
  }

  async removeMcpServer(server: string): Promise<void> {
    const location = this.location() ?? {};
    await this.call(() => this.api.experimental.mcp.remove({ server, location }));
  }

  /** Replaces the permission rules of a session. */
  async setSessionPermissions(id: string, permissions: PermissionRule[]): Promise<void> {
    await this.call(() => this.api.session.update({ sessionID: id, permissions }));
  }

  /**
   * Rebuilds every loaded location from its configuration (opencode.json, .opencode/, global config).
   * The server cancels pending permissions and forms; running sessions continue at the next step.
   */
  async reloadConfig(): Promise<void> {
    await this.call(() => this.api.location.reload());
  }

  /** Package and local plugins of the connected location (built-in ones are left out). */
  async plugins(signal?: AbortSignal): Promise<PluginInfo[]> {
    const res = await this.call(() => this.api.plugin.list({ location: this.location() }, this.req(signal)));
    return normalizePlugins((res as { data?: unknown }).data);
  }

  /** Asks the registry for newer versions; outdated plugins come back flagged. */
  async checkPlugins(): Promise<PluginInfo[]> {
    const res = await this.call(() => this.api.plugin.check({ location: this.location() }));
    return normalizePlugins((res as { data?: unknown }).data);
  }

  /** Updates package plugins and reloads them in every active location. */
  async updatePlugins(targets: string[]): Promise<void> {
    await this.call(() => this.api.plugin.update({ location: this.location(), targets }));
  }

  /** Answers from the session's context without adding anything to its history. */
  async askAside(sessionID: string, prompt: string): Promise<{ text: string; cost: number }> {
    const res = (await this.call(() => this.api.session.generate({ sessionID, prompt }))) as { text?: unknown; cost?: unknown };
    return {
      text: typeof res?.text === "string" ? res.text : "",
      cost: typeof res?.cost === "number" && Number.isFinite(res.cost) ? res.cost : 0,
    };
  }

  /** Cancels a running background job; a job that already finished is left alone by the server. */
  async cancelJob(id: string): Promise<void> {
    await this.call(() => this.api.experimental.job.cancel({ id }));
  }

  /** Local activity and usage between `from` and `to` (epoch ms), across every project. */
  async sessionStats(from: number, to: number, timezone?: string, signal?: AbortSignal): Promise<UsageStats | null> {
    const res = await this.call(() => this.api.experimental.session.stats({ from, to, timezone, tools: "summary" }, this.req(signal)));
    return normalizeUsageStats(res);
  }

  /** OpenCode Console limits for the connected location; `null` when it is not signed in. */
  async usageLimits(signal?: AbortSignal): Promise<UsageLimits | null> {
    const res = await this.call(() => this.api.experimental.usage.limits({ location: this.location() }, this.req(signal)));
    return normalizeUsageLimits((res as { data?: unknown }).data);
  }

  /** Jobs still running on the server (all sessions); raw shapes, parsed by `parseJobInfo`. */
  async runningJobs(signal?: AbortSignal): Promise<unknown[]> {
    return await this.call(() => this.api.experimental.job.list({ status: "running" }, this.req(signal)));
  }

  /**
   * What the whole session changed. Without a range the server answers with the turn of the newest
   * prompt alone. `context` is short because its default is the full file, which stops matching the
   * one on disk as soon as any other line of it is edited.
   */
  async diff(id: string): Promise<FileDiff[]> {
    const [from, to] = await Promise.all([this.edgePrompt(id, "asc"), this.edgePrompt(id, "desc")]);
    if (!from || !to) return [];
    try {
      return await this.call(() => this.api.session.diff({ sessionID: id, from, to, context: 3 }));
    } catch {
      // The range is refused when the session moved to another folder on the way.
      return await this.call(() => this.api.session.diff({ sessionID: id, context: 3 }));
    }
  }

  /** The first (`asc`) or newest (`desc`) message the user sent in a session. */
  private async edgePrompt(id: string, order: "asc" | "desc"): Promise<string | undefined> {
    let cursor: string | undefined;
    do {
      const res = await this.call(() =>
        this.api.message.list({ sessionID: id, limit: order === "asc" ? 10 : 50, order: cursor ? undefined : order, cursor }),
      );
      const found = res.data.find((m) => m.type === "user");
      if (found) return found.id;
      cursor = res.data.length > 0 ? (res.cursor?.next ?? undefined) : undefined;
    } while (cursor);
    return undefined;
  }

  async models(signal?: AbortSignal): Promise<ModelInfo[]> {
    const res = await this.call(() => this.api.model.list({ types: ["chat"], location: this.location() }, this.req(signal)));
    return res.data;
  }

  async defaultModel(signal?: AbortSignal): Promise<ModelInfo | null> {
    const res = await this.call(() => this.api.model.default({ location: this.location() }, this.req(signal)));
    return res.data;
  }

  async agents(signal?: AbortSignal): Promise<AgentInfo[]> {
    const res = await this.call(() => this.api.agent.list({ location: this.location() }, this.req(signal)));
    return res.data;
  }

  async skills(): Promise<SkillInfo[]> {
    const res = await this.call(() => this.api.skill.list({ location: this.location() }));
    return res.data;
  }

  async commands(): Promise<CommandInfo[]> {
    const res = await this.call(() => this.api.command.list({ location: this.location() }));
    return res.data;
  }

  // ---- integrations / credentials (Connect panel) -----------------------------------------

  async integrations(directory?: string, signal?: AbortSignal): Promise<IntegrationInfo[]> {
    const res = await this.call(() => this.api.integration.list({ location: this.location(directory) }, this.req(signal)));
    return res.data;
  }

  async integration(id: string, directory?: string, signal?: AbortSignal): Promise<IntegrationInfo> {
    const res = await this.call(() =>
      this.api.integration.get({ integrationID: id, location: this.location(directory) }, this.req(signal)),
    );
    return res.data;
  }

  /** A key goes straight to the SDK router; the extension never stores or logs it. */
  async connectKey(
    id: string,
    key: string,
    answer?: Record<string, FormValue>,
    label?: string,
    directory?: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.call(() =>
      this.api.integration.connect.key({ integrationID: id, location: this.location(directory), key, answer, label }, this.req(signal)),
    );
  }

  async connectExternal(
    id: string,
    methodID: string,
    answer?: Record<string, FormValue>,
    label?: string,
    directory?: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.call(() =>
      this.api.integration.connect.external(
        {
          integrationID: id,
          location: this.location(directory),
          methodID,
          answer,
          label,
        },
        this.req(signal),
      ),
    );
  }

  async startOAuth(
    id: string,
    methodID: string,
    answer?: Record<string, FormValue>,
    label?: string,
    directory?: string,
    signal?: AbortSignal,
  ): Promise<ConnectAttempt> {
    const res = await this.call(() =>
      this.api.integration.oauth.connect(
        { integrationID: id, location: this.location(directory), methodID, answer, label },
        this.req(signal),
      ),
    );
    return res.data;
  }

  async oauthStatus(id: string, attemptID: string, directory?: string, signal?: AbortSignal): Promise<AttemptStatus> {
    const res = await this.call(() =>
      this.api.integration.oauth.status({ integrationID: id, attemptID, location: this.location(directory) }, this.req(signal)),
    );
    return res.data;
  }

  async completeOAuth(id: string, attemptID: string, code: string, directory?: string, signal?: AbortSignal): Promise<void> {
    await this.call(() =>
      this.api.integration.oauth.complete({ integrationID: id, attemptID, code, location: this.location(directory) }, this.req(signal)),
    );
  }

  async cancelOAuth(id: string, attemptID: string, directory?: string, signal?: AbortSignal): Promise<void> {
    await this.call(() =>
      this.api.integration.oauth.cancel({ integrationID: id, attemptID, location: this.location(directory) }, this.req(signal)),
    );
  }

  async startCommand(id: string, methodID: string, label?: string, directory?: string, signal?: AbortSignal): Promise<ConnectAttempt> {
    const res = await this.call(() =>
      this.api.integration.command.connect({ integrationID: id, location: this.location(directory), methodID, label }, this.req(signal)),
    );
    return res.data;
  }

  async commandStatus(id: string, attemptID: string, directory?: string, signal?: AbortSignal): Promise<AttemptStatus> {
    const res = await this.call(() =>
      this.api.integration.command.status({ integrationID: id, attemptID, location: this.location(directory) }, this.req(signal)),
    );
    return res.data;
  }

  async cancelCommand(id: string, attemptID: string, directory?: string, signal?: AbortSignal): Promise<void> {
    await this.call(() =>
      this.api.integration.command.cancel({ integrationID: id, attemptID, location: this.location(directory) }, this.req(signal)),
    );
  }

  /** Raw credentials include secrets; callers must project them before crossing the webview boundary. */
  async credentials(signal?: AbortSignal): Promise<CredentialSummary[]> {
    const raw = await this.call(() => this.api.credential.list(this.req(signal)));
    return raw.flatMap((item): CredentialSummary[] => {
      const type = item.value.type;
      if (type !== "key" && type !== "oauth" && type !== "external") return [];
      return [{ id: item.id, integrationID: item.integrationID, label: item.label, active: item.active, type }];
    });
  }

  async renameCredential(id: string, label: string, signal?: AbortSignal): Promise<void> {
    await this.call(() => this.api.credential.update({ credentialID: id, label }, this.req(signal)));
  }

  async deleteCredential(id: string, signal?: AbortSignal): Promise<void> {
    await this.call(() => this.api.credential.remove({ credentialID: id }, this.req(signal)));
  }

  async activateCredential(id: string, signal?: AbortSignal): Promise<void> {
    await this.call(() => this.api.credential.activate({ credentialID: id }, this.req(signal)));
  }

  /** Live events from the SDK: typed objects, still live-only. */
  subscribe(onEvent: (event: ServerEvent) => void, onClose: (error?: unknown) => void, signal: AbortSignal): void {
    const subscription = this.api.event.subscribe({ signal }) as AsyncIterable<Sdk.V2Event>;
    void (async () => {
      let failure: unknown;
      try {
        for await (const event of subscription) onEvent(event);
      } catch (err) {
        failure = err;
      } finally {
        onClose(failure);
      }
    })();
  }
}
