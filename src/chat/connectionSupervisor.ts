import * as vscode from "vscode";
import { OpenCodeClient, type Connection } from "../client/http";
import { EventStream } from "../client/sse";
import type { ConnectionStatus, UiError, UiErrorKind } from "../shared/protocol";
import { STRINGS } from "../shared/strings";
import type { Generation } from "./generation";
import { describeError, type Log } from "../log/log";
import { ExternalServer, type ServerHandle, type ServerState } from "../server/server";

/** The registry surface the supervisor needs (the concrete class lives in the controller). */
interface RegistryLike {
  get(folder: vscode.WorkspaceFolder): ServerHandle;
  reset(): Promise<void>;
}

/** Everything the supervisor needs from the controller, kept explicit instead of reaching back into it. */
export interface SupervisorHooks {
  registry: RegistryLike;
  log: Log;
  getFolder: () => vscode.WorkspaceFolder | undefined;
  setFolder: (folder: vscode.WorkspaceFolder) => void;
  pickFolder: () => vscode.WorkspaceFolder | undefined;
  trustBlocked: () => boolean;
  postUntrusted: () => void;
  setStatus: (status: ConnectionStatus, error?: UiError) => void;
  getStatus: () => ConnectionStatus;
  generation: Generation;
  /** Install the connection (client, catalog, stream consumer, initial load) in the controller. */
  onReady: (conn: Connection, version: string | undefined, stale: () => boolean) => Promise<void>;
  onStreamReconnect: () => void;
  /** The event stream was closed or replaced: nothing more arrives about turns in progress. */
  onStreamClosed?: () => void;
  onDetached: () => void;
  toUiError: (err: unknown, fallback?: UiErrorKind) => UiError;
}

/**
 * Owns the host handle, the generated client and the event stream: who we are connected to and
 * when that connection is stale. The controller keeps the chat-state work (`useConnection`,
 * `loadAll`, resync) and reacts through hooks, so connection ownership stays separate from
 * state publication in the monolithic controller.
 */
export class ConnectionSupervisor {
  private server: ServerHandle | undefined;
  private serverSub: (() => void) | undefined;
  private client: OpenCodeClient | undefined;
  private stream: EventStream | undefined;
  private loadedConnection: Connection | undefined;
  private connecting: Promise<void> | undefined;
  private wasDisconnected = false;

  constructor(private readonly hooks: SupervisorHooks) {}

  get currentClient(): OpenCodeClient | undefined {
    return this.client;
  }

  get currentServer(): ServerHandle | undefined {
    return this.server;
  }

  get isExternal(): boolean {
    return this.server instanceof ExternalServer;
  }

  /** Installs a fresh client/stream for `conn`; the caller then runs the initial load. */
  openStream(
    conn: Connection,
    onEvent: (event: unknown) => void,
    onStreamStatus: (status: string, error?: unknown) => void,
  ): OpenCodeClient {
    this.closeStream();
    this.client = OpenCodeClient.create(conn);
    this.stream = new EventStream({
      subscribe: (onSdkEvent, onClose, signal) => this.client?.subscribe(onSdkEvent, onClose, signal),
      onEvent,
      onStatus: onStreamStatus,
    });
    this.stream.start();
    return this.client;
  }

  closeStream(): void {
    if (this.stream) this.hooks.onStreamClosed?.();
    this.stream?.close();
    this.stream = undefined;
    this.client = undefined;
    // The next stream comes with a full load of its own.
    this.wasDisconnected = false;
  }

  get isLoaded(): boolean {
    return this.loadedConnection !== undefined;
  }

  matches(conn: Connection): boolean {
    const loaded = this.loadedConnection;
    return !!loaded && this.client !== undefined && this.client.conn.key === conn.key && loaded.key === conn.key;
  }

  markLoaded(conn: Connection): void {
    this.loadedConnection = { ...conn };
  }

  clearLoaded(): void {
    this.loadedConnection = undefined;
  }

  isStale(token: number): boolean {
    return !this.hooks.generation.is(token);
  }

  /** Starts (or reuses) the server for the current folder and hands the connection to the controller. */
  connect(): Promise<void> {
    if (!this.connecting) {
      const pending = this.doConnect();
      this.connecting = pending;
      // Only clear our own entry: a newer connect started after an invalidation must survive the
      // completion of the one it replaced.
      const done = () => {
        if (this.connecting === pending) this.connecting = undefined;
      };
      void pending.then(done, done);
    }
    return this.connecting;
  }

  private async doConnect(): Promise<void> {
    const token = this.hooks.generation.current();
    const stale = () => this.isStale(token);
    if (this.hooks.trustBlocked()) {
      this.hooks.postUntrusted();
      return;
    }
    if (!this.hooks.getFolder()) this.hooks.setFolder(this.hooks.pickFolder() as vscode.WorkspaceFolder);
    const folder = this.hooks.getFolder();
    if (!folder) {
      this.hooks.setStatus("error", {
        kind: "noWorkspace",
        message: vscode.l10n.t(STRINGS["error.noWorkspace"]),
        actions: ["openFolder"],
      });
      return;
    }
    const server = this.hooks.registry.get(folder);
    if (server !== this.server) {
      this.serverSub?.();
      this.server = server;
      this.serverSub = server.onDidChange((state) => this.onServerState(state, server));
    }
    this.hooks.setStatus("starting");
    try {
      const conn = await server.ensure();
      // A folder switch / reset / reconnect may have happened while `ensure()` was starting the
      // server. Installing that connection would bind the chat to the wrong (or disposed) server.
      if (stale()) return;
      await this.hooks.onReady(conn, server.state.status === "running" ? server.state.version : undefined, stale);
    } catch (err) {
      if (stale()) return;
      this.hooks.log.error(`[server] connection failed: ${describeError(err)}`);
      this.hooks.setStatus("error", this.hooks.toUiError(err, "startFailed"));
    }
  }

  /** Restart the managed server and reload, invalidating the previous connection first. */
  async reconnect(): Promise<void> {
    this.hooks.generation.bump();
    this.connecting = undefined;
    const token = this.hooks.generation.current();
    const stale = () => this.isStale(token);
    if (!this.server) return this.connect();
    this.hooks.setStatus("starting");
    this.closeStream();
    this.clearLoaded();
    try {
      const conn = await this.server.restart();
      if (stale()) return;
      await this.hooks.onReady(conn, this.server.state.status === "running" ? this.server.state.version : undefined, stale);
    } catch (err) {
      if (stale()) return;
      this.hooks.log.error(`[server] reconnection failed: ${describeError(err)}`);
      this.hooks.setStatus("error", this.hooks.toUiError(err, "startFailed"));
    }
  }

  private clearConnection(): void {
    this.connecting = undefined;
    this.closeStream();
    this.clearLoaded();
    this.serverSub?.();
    this.serverSub = undefined;
    this.server = undefined;
  }

  /** Unsubscribe from a folder's server without disposing the registry (used when switching folders). */
  detachServerOnly(): void {
    // A connect() in flight from the previous folder must not be reused by the next one. Its
    // generation is bumped by the caller, so the stale onReady guard still applies.
    this.clearConnection();
  }

  /** Tear down the server/stream/client without binding a new connection. */
  async detach(): Promise<void> {
    this.hooks.generation.bump();
    this.clearConnection();
    await this.hooks.registry.reset();
    this.hooks.onDetached();
  }

  onServerState(state: ServerState, server?: ServerHandle): void {
    // A folder switch or reset can leave an in-flight notification from the previous server.
    if (server && server !== this.server) return;
    const token = this.hooks.generation.current();
    const stale = () => this.isStale(token);
    if (state.status === "starting" && this.hooks.getStatus() === "connected") {
      this.hooks.setStatus("reconnecting");
    } else if (state.status === "running" && this.client && this.client.conn.key !== state.conn.key) {
      // A restarted host (or a changed endpoint) gets a new connection identity; the previous
      // client must be replaced instead of being reused.
      void this.hooks.onReady(state.conn, state.version, stale).then(
        () => {
          if (!stale()) this.hooks.log.info("[server] reconnected to the restarted server");
        },
        (err: unknown) => {
          if (stale()) return;
          this.hooks.log.error(`[server] reconnection failed: ${describeError(err)}`);
          this.hooks.setStatus("error", this.hooks.toUiError(err));
        },
      );
    } else if (state.status === "failed") {
      this.closeStream();
      this.hooks.setStatus("error", this.hooks.toUiError(state.error, "startFailed"));
    }
  }

  onStreamStatus(status: string, error?: unknown): void {
    if (status === "reconnecting") {
      this.hooks.log.warn(`[server] event stream lost, reconnecting: ${error === undefined ? "it ended" : describeError(error)}`);
      if (this.hooks.getStatus() === "connected") this.hooks.setStatus("reconnecting");
      this.wasDisconnected = true;
      if (this.isExternal) {
        const client = this.client;
        void client?.info().catch((err: unknown) => {
          // This answer can come late: by then the stream may be back, or the connection closed or replaced.
          if (client === this.client && this.hooks.getStatus() === "reconnecting") {
            this.hooks.setStatus("reconnecting", {
              kind: "connectionLost",
              message: vscode.l10n.t(STRINGS["error.connectionLost"]),
              detail: String(err),
              actions: ["reconnect", "showLogs"],
            });
          }
        });
      }
    } else if (status === "connected" && this.wasDisconnected) {
      this.wasDisconnected = false;
      this.hooks.log.info("[server] event stream back, reloading the chat");
      this.hooks.onStreamReconnect();
    }
  }
}
