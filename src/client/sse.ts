import type { ServerEvent } from "../shared/api";
import { jitteredDelay } from "../shared/constants";

export type StreamStatus = "connecting" | "connected" | "reconnecting" | "closed";

export type EventSubscriber = (onEvent: (event: ServerEvent) => void, onClose: (error?: unknown) => void, signal: AbortSignal) => void;

export interface EventStreamOptions {
  subscribe: EventSubscriber;
  onEvent: (event: ServerEvent) => void;
  onStatus?: (status: StreamStatus, error?: unknown) => void;
  minBackoffMs?: number;
  maxBackoffMs?: number;
}

/**
 * Keeps a live SDK event subscription alive. The SDK stream has no replay, so a reconnect is
 * always followed by a resync from history (driven by the controller via `onStatus`).
 */
export class EventStream {
  private controller: AbortController | undefined;
  private closed = false;
  private started = false;
  private generation = 0;
  private attempt = 0;
  private retryTimer: NodeJS.Timeout | undefined;
  private status: StreamStatus = "connecting";

  constructor(private readonly opts: EventStreamOptions) {}

  start(): void {
    if (this.started && !this.closed) return;
    this.started = true;
    this.closed = false;
    // A restart after close() is a new stream: it must not inherit the old backoff or "closed".
    this.attempt = 0;
    this.setStatus("connecting");
    ++this.generation;
    this.connect(this.generation);
  }

  close(): void {
    this.closed = true;
    ++this.generation;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.controller?.abort();
    this.setStatus("closed");
  }

  private setStatus(status: StreamStatus, error?: unknown): void {
    if (this.status === status && error === undefined) return;
    this.status = status;
    this.opts.onStatus?.(status, error);
  }

  private connect(generation: number): void {
    if (this.closed || generation !== this.generation) return;
    const controller = new AbortController();
    this.controller = controller;
    // "connected" waits for the first event (the SDK always opens with `server.connected`): marking
    // every retry connected made an unreachable server flap connected/reconnecting, and each flap
    // triggered a full resync against a server that was not there.
    let delivered = false;
    let ended = false;
    const onClose = (error?: unknown) => {
      if (ended || this.closed || generation !== this.generation) return;
      ended = true;
      this.setStatus("reconnecting", error);
      const min = this.opts.minBackoffMs ?? 500;
      const max = this.opts.maxBackoffMs ?? 10_000;
      const delay = jitteredDelay(Math.min(max, min * 2 ** this.attempt));
      this.attempt++;
      this.retryTimer = setTimeout(() => {
        this.retryTimer = undefined;
        this.connect(generation);
      }, delay);
    };
    const onEvent = (event: ServerEvent) => {
      // Only a subscription that actually delivers proves the server healthy. Resetting the
      // backoff on every (re)subscribe kept an unreachable server on a fixed ~500 ms retry loop.
      if (ended || generation !== this.generation) return;
      this.attempt = 0;
      if (!delivered) {
        delivered = true;
        this.setStatus("connected");
      }
      this.opts.onEvent(event);
    };
    try {
      this.opts.subscribe(onEvent, onClose, controller.signal);
    } catch (err) {
      // A subscriber that throws synchronously (e.g. a disposed client) would otherwise escape
      // from the retry timer as an uncaught exception and stop the reconnect loop for good.
      onClose(err);
    }
  }
}
