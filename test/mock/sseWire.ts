/**
 * SSE wire-format parser for the recorded fixtures in `test/fixtures/*.jsonl`. The extension itself
 * never parses SSE: runtime events arrive as typed objects from the SDK (see `src/client/sse.ts`).
 */
import type { ServerEvent } from "../../src/shared/api";

export interface SseMessage {
  event?: string;
  data: string;
  id?: string;
}

/** Thrown when a stream sends an incomplete line or event larger than the configured cap. */
export class SseOverflowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SseOverflowError";
  }
}

export interface SseParserOptions {
  maxUnfinishedBytes?: number;
  maxEventBytes?: number;
}

const DEFAULT_MAX_UNFINISHED_BYTES = 512 * 1024;
const DEFAULT_MAX_EVENT_BYTES = 2 * 1024 * 1024;

export class SseParser {
  private buffer = "";
  private data: string[] = [];
  private event: string | undefined;
  private id: string | undefined;
  private sawCR = false;
  private dataBytes = 0;

  constructor(
    private readonly onMessage: (msg: SseMessage) => void,
    private readonly onComment: (text: string) => void = () => {},
    private readonly opts: SseParserOptions = {},
  ) {}

  feed(chunk: string): void {
    if (this.sawCR && chunk.startsWith("\n")) chunk = chunk.slice(1);
    this.sawCR = chunk.endsWith("\r");
    this.buffer += chunk;
    if (this.buffer.length > (this.opts.maxUnfinishedBytes ?? DEFAULT_MAX_UNFINISHED_BYTES)) {
      throw new SseOverflowError("SSE line exceeded the size limit");
    }
    const lines = this.buffer.split(/\r\n|\r|\n/);
    this.buffer = lines.pop() ?? "";
    for (const line of lines) this.line(line);
  }

  end(): void {
    if (this.buffer) this.line(this.buffer);
    this.buffer = "";
    this.dispatch();
  }

  private line(line: string): void {
    if (line === "") {
      this.dispatch();
      return;
    }
    if (line.startsWith(":")) {
      this.onComment(line.slice(1).trimStart());
      return;
    }
    const idx = line.indexOf(":");
    const field = idx === -1 ? line : line.slice(0, idx);
    let value = idx === -1 ? "" : line.slice(idx + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    switch (field) {
      case "data":
        this.dataBytes += value.length;
        if (this.dataBytes > (this.opts.maxEventBytes ?? DEFAULT_MAX_EVENT_BYTES)) {
          throw new SseOverflowError("SSE event exceeded the size limit");
        }
        this.data.push(value);
        break;
      case "event":
        this.event = value;
        break;
      case "id":
        if (!value.includes("\0")) this.id = value;
        break;
      default:
        break;
    }
  }

  private dispatch(): void {
    if (this.data.length === 0) {
      this.event = undefined;
      return;
    }
    const msg: SseMessage = { data: this.data.join("\n") };
    if (this.event !== undefined) msg.event = this.event;
    if (this.id !== undefined) msg.id = this.id;
    this.data = [];
    this.dataBytes = 0;
    this.event = undefined;
    this.onMessage(msg);
  }
}

export function parseServerEvent(msg: SseMessage): ServerEvent | undefined {
  try {
    const parsed: unknown = JSON.parse(msg.data);
    if (parsed && typeof parsed === "object" && typeof (parsed as { type?: unknown }).type === "string") {
      const data = (parsed as { data?: unknown }).data;
      if (data !== undefined && (!data || typeof data !== "object" || Array.isArray(data))) return undefined;
      return parsed as ServerEvent;
    }
  } catch {
    // ignore malformed payloads
  }
  return undefined;
}
