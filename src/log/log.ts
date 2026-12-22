/**
 * The extension's log: one sink for everything written to the "OpenCode" output channel.
 *
 * Levels tell a story at three depths. `info` is what happened (start-up, connection, turns,
 * permissions), `debug` adds what the user did in the chat, tools and OpenCode's own messages, and
 * `trace` adds every request and event. `warn` and `error` always say what failed and why. Prompt
 * text, replies, tool input and credentials are never written; {@link redact} is the safety net for
 * secrets that reach us inside someone else's error message.
 */
import { homedir } from "node:os";
import type * as vscode from "vscode";

export type LogLevel = "trace" | "debug" | "info" | "warn" | "error";

export interface Log {
  trace(line: string): void;
  debug(line: string): void;
  info(line: string): void;
  warn(line: string): void;
  error(line: string): void;
  /** Whether `level` is written at all: check it before building an expensive line. */
  enabled(level: LogLevel): boolean;
}

/** The output channel as the rest of the extension sees it. */
export interface OutputLog extends Log {
  show(preserveFocus?: boolean): void;
}

/** Same values as `vscode.LogLevel`, where 0 is "Off". */
const RANK: Record<LogLevel, number> = { trace: 1, debug: 2, info: 3, warn: 4, error: 5 };

export function createLog(channel: vscode.LogOutputChannel): OutputLog {
  const enabled = (level: LogLevel) => channel.logLevel !== 0 && RANK[level] >= channel.logLevel;
  const write = (level: LogLevel) => (line: string) => {
    if (!enabled(level)) return;
    try {
      channel[level](redact(line));
    } catch {
      // The channel is closed while the window shuts down: a log line must never break the caller.
    }
  };
  return {
    trace: write("trace"),
    debug: write("debug"),
    info: write("info"),
    warn: write("warn"),
    error: write("error"),
    enabled,
    show: (preserveFocus) => channel.show(preserveFocus),
  };
}

const SECRET_NAME = String.raw`(?:[\w-]*(?:api[_-]?key|token|secret|password|passwd|authorization)|key)`;
const REDACTIONS: [RegExp, string][] = [
  // https://user:password@host
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@"']+@/gi, "$1***@"],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, "$1 ***"],
  // ?key=…  apiKey: "…"  "x-api-key":"…"
  [
    new RegExp(String.raw`([?&]|\b)(${SECRET_NAME})(["']?\s*[:=]\s*["']?)(?!\*{3}|(?:Bearer|Basic)\b)[^\s"',;&}\])]{4,}`, "gi"),
    "$1$2$3***",
  ],
  // Keys recognizable on their own, whatever surrounds them.
  [/\b(?:sk|pk|rk|gsk|xai|ghp|gho|github_pat|AIza)[-_]?[A-Za-z0-9_-]{16,}/g, "***"],
];

/** Hides credentials, and shortens the home folder to `~` so a pasted log does not carry a user name. */
export function redact(text: string, home = homedir()): string {
  let out = text;
  for (const [pattern, replacement] of REDACTIONS) out = out.replace(pattern, replacement);
  return home.length > 1 ? out.replaceAll(`${home}/`, "~/").replaceAll(`${home}\\`, "~\\") : out;
}

export function clip(text: string, max = 500): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** One line for any thrown value: HTTP status, name, message, and the causes `String(err)` hides. */
export function describeError(err: unknown): string {
  if (err === undefined || err === null) return "no details";
  const parts: string[] = [];
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth++) {
    const { text, message } = describeOne(current);
    // A wrapper often repeats the message of what it wraps.
    if (!parts.some((part) => part.includes(message || text))) parts.push(text);
    const source = current as { cause?: unknown; errors?: unknown; logDetail?: unknown };
    if (typeof source !== "object") break;
    if (typeof source.logDetail === "string" && !parts.some((part) => part.includes(source.logDetail as string)))
      parts.push(source.logDetail);
    current = source.cause ?? (Array.isArray(source.errors) ? source.errors[0] : undefined);
  }
  return clip(parts.join("; cause: ") || String(err), 1000);
}

function describeOne(err: unknown): { text: string; message: string } {
  if (typeof err !== "object" || err === null) return { text: String(err), message: String(err) };
  const o = err as Record<string, unknown>;
  const str = (value: unknown) => (typeof value === "string" ? value : "");
  const message = str(o.message);
  const tag = str(o.tag) || str(o._tag) || str(o.type);
  if (typeof o.status === "number" && o.status > 0)
    return { text: `HTTP ${o.status}${tag ? ` (${tag})` : ""}${message ? `: ${message}` : ""}`, message };
  const code = str(o.code);
  const suffix = code && !message.includes(code) ? ` (${code})` : "";
  // "Error" and "ApiError" only say that something failed, which every line about one already does.
  const name = tag || (err instanceof Error && !["Error", "ApiError"].includes(err.name) ? err.name : "");
  if (name || message) return { text: `${[name, message].filter(Boolean).join(": ")}${suffix}`, message };
  try {
    return { text: JSON.stringify(err), message: "" };
  } catch {
    return { text: String(err), message: "" };
  }
}

/** The stack of an unexpected error; expected failures (HTTP, server state) are clear without one. */
export function stackOf(err: unknown): string {
  if (!(err instanceof Error) || !err.stack || err.name === "ApiError" || err.name === "ServerError") return "";
  return `\n${err.stack.split("\n").slice(1, 9).join("\n")}`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** Warns once when `promise` is still pending after `afterMs`: a hang is otherwise invisible. */
export function warnIfPending(promise: Promise<unknown>, what: string, log: Log, afterMs = 15_000): void {
  const timer = setTimeout(() => log.warn(`${what}: still waiting after ${formatDuration(afterMs)}`), afterMs);
  timer.unref?.();
  const done = () => clearTimeout(timer);
  promise.then(done, done);
}
