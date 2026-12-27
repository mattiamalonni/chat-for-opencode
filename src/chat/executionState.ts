/**
 * The single owner of "is a turn running?" on the host side.
 *
 * A single `ExecutionStateService` owns `executionState`, the local-idle override and the execution
 * generation side by side, with each async path responsible for updating all three. That produced
 * status bars stuck on "running" and composers that re-locked after a resync. Everything about a
 * turn's lifecycle lives here: the status, the invalidation token, the local-idle grace period
 * and the listener fan-out. Both the status bar (`onDidChange`) and the controller's reconciler read
 * this one source of truth.
 */
import { Generation } from "./generation";

export type ExecutionStatus = "idle" | "running" | "needsInput" | "succeeded" | "failed" | "interrupted";

export interface ExecutionState {
  status: ExecutionStatus;
  sessionId?: string;
}

export type TerminalStatus = Extract<ExecutionStatus, "succeeded" | "failed" | "interrupted">;

export interface ExecutionSubscription {
  dispose(): void;
}

const TERMINAL_EVENTS: Record<string, TerminalStatus> = {
  "session.execution.succeeded": "succeeded",
  "session.execution.failed": "failed",
  "session.execution.interrupted": "interrupted",
};

export class ExecutionStateService {
  /** Turn token, also used by the controller to guard reconciliation and deferred replies. */
  readonly generation = new Generation();

  private status: ExecutionStatus = "idle";
  private sessionId: string | undefined;
  /** Permission requests and questions of the open turn still waiting for an answer. */
  private readonly pending = new Set<string>();
  /** When a turn was started here, until the server confirms it: an older "idle" says nothing about it. */
  private unconfirmedSince: number | undefined;
  private revision = 0;
  private localIdle: { sid: string; generation: number } | undefined;
  private readonly listeners = new Set<(state: ExecutionState) => void>();

  onDidChange(listener: (state: ExecutionState) => void): ExecutionSubscription {
    this.listeners.add(listener);
    listener(this.state);
    return { dispose: () => this.listeners.delete(listener) };
  }

  get state(): ExecutionState {
    return { status: this.status, sessionId: this.sessionId };
  }

  /** A turn is in progress, whether the agent is working or waiting for the user. */
  get turnOpen(): boolean {
    return this.status === "running" || this.status === "needsInput";
  }

  publish(status: ExecutionStatus, sid: string | undefined = this.sessionId): void {
    this.revision++;
    if (status !== "running" && status !== "needsInput") {
      this.pending.clear();
      this.unconfirmedSince = undefined;
    }
    this.status = status;
    this.sessionId = sid;
    const state = this.state;
    for (const listener of this.listeners) listener(state);
  }

  is(token: number): boolean {
    return this.generation.is(token);
  }

  current(): number {
    return this.generation.current();
  }

  /** Start an optimistic turn: invalidate older work and publish "running". */
  start(sid?: string): number {
    const token = this.generation.bump();
    this.localIdle = undefined;
    this.pending.clear();
    this.unconfirmedSince = Date.now();
    this.publish("running", sid);
    return token;
  }

  /** Take it before reading a session from the server, and pass it to `sync` with what was read. */
  mark(): number {
    return this.revision;
  }

  /**
   * Align with a session read from the server. The event stream has no replay, so a turn that was
   * already running when the chat opened, or that started or ended while the stream was down, is only
   * visible here. Whatever happened after `mark` is newer than the snapshot and wins.
   * Returns true when it closed a turn whose end was missed.
   */
  sync(sid: string, mark: number, snapshot: { busy: boolean; idleAt?: number; requests: readonly string[] }): boolean {
    if (sid !== this.sessionId || mark !== this.revision) return false;
    if (snapshot.busy) {
      this.unconfirmedSince = undefined;
      this.pending.clear();
      for (const id of snapshot.requests) this.pending.add(id);
      const status = this.pending.size > 0 ? "needsInput" : "running";
      if (status !== this.status) this.publish(status, sid);
      return false;
    }
    if (!this.turnOpen) return false;
    // The prompt may not have reached the server yet (attachments are read first).
    if (this.unconfirmedSince !== undefined && (snapshot.idleAt ?? 0) < this.unconfirmedSince) return false;
    this.publish("idle", sid);
    return true;
  }

  /**
   * Apply a normalized server event for the open session. Returns the terminal status when this
   * event ends a turn, so the caller can schedule reconciliation and notifications exactly once.
   * `requestId` identifies a permission request or question, so several can be open at once.
   */
  observe(type: string, sid: string | undefined, openSessionId: string | undefined, requestId?: string): TerminalStatus | undefined {
    if (!sid || sid !== openSessionId) return undefined;
    if (type === "session.inbox.enqueued") {
      // A queued prompt opens a turn later; only invalidate the previous turn's deferred work.
      this.generation.bump();
      this.localIdle = undefined;
      return undefined;
    }
    if (type === "session.execution.started") {
      this.generation.bump();
      this.localIdle = undefined;
      this.unconfirmedSince = undefined;
      this.pending.clear();
      this.publish("running", sid);
      return undefined;
    }
    // A pending approval/question is not "working": the status bar must say it is waiting on the
    // user, and clicking it must jump to the request instead of stopping the turn.
    if (type === "permission.asked" || type === "form.created") {
      if (!this.turnOpen) return undefined;
      if (requestId) this.pending.add(requestId);
      this.publish("needsInput", sid);
      return undefined;
    }
    if (type === "permission.replied" || type === "form.replied" || type === "form.cancelled") {
      if (requestId && this.pending.delete(requestId)) this.revision++;
      if (this.status === "needsInput" && this.pending.size === 0) this.publish("running", sid);
      return undefined;
    }
    const terminal = TERMINAL_EVENTS[type];
    if (!terminal) return undefined;
    this.publish(terminal, sid);
    return terminal;
  }

  /** Close a turn that never reached the server; a newer turn must not be overwritten. */
  fail(sid: string | undefined, token: number | undefined): void {
    if (token !== undefined && this.is(token)) this.publish("failed", sid);
  }

  /**
   * Record a locally-posted idle (interrupt/cancel/dismissed question) and remember its token so a
   * resync does not re-lock the composer with stale server timestamps.
   */
  markLocalIdle(sid: string, token: number): boolean {
    if (!this.is(token)) return false;
    this.localIdle = { sid, generation: token };
    this.publish("idle", sid);
    return true;
  }

  isLocallyIdle(sid: string): boolean {
    return this.localIdle?.sid === sid && this.is(this.localIdle.generation);
  }

  /**
   * The open session changed. A turn belonging to the previous session cannot be closed by
   * its terminal events (they are filtered by session id), so end it here rather than leaving the
   * status bar spinning forever. No-op for a same-session resync.
   */
  ensureSession(sid?: string): void {
    if (this.sessionId === sid) return;
    this.generation.bump();
    this.localIdle = undefined;
    this.sessionId = sid;
    this.publish("idle", sid);
  }

  /** Folder switch / dispose: invalidate in-flight work and always close a stale running badge. */
  reset(sid?: string): void {
    this.generation.bump();
    this.localIdle = undefined;
    this.sessionId = sid;
    this.publish("idle", sid);
  }
}
