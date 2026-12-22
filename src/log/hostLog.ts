/** Brings the embedded OpenCode host's own log, silent by default, into the extension's channel. */
import type { OpenCode } from "@opencode/sdk";
import { clip, describeError, type Log, type LogLevel } from "./log";

export type HostLogEntry = OpenCode.LogEntry;

/** OpenCode's `info` is mostly file watchers starting and stopping: useful when digging, noise otherwise. */
const LEVELS: Record<OpenCode.LogLevel, LogLevel> = {
  fatal: "error",
  error: "error",
  warn: "warn",
  info: "debug",
  debug: "trace",
  trace: "trace",
};

export function hostLogWriter(log: Log): (entry: HostLogEntry) => void {
  return (entry) => {
    const level = LEVELS[entry.level] ?? "debug";
    // `event` repeats the event stream, payload included; the extension logs those events itself.
    if (entry.message === "event" || !log.enabled(level)) return;
    // Arguments of the processes it starts include the chat's own shell commands.
    const { args: _args, ...shown } = entry.attributes ?? {};
    const attributes = Object.keys(shown).length > 0 ? ` ${clip(JSON.stringify(shown), 400)}` : "";
    const cause = entry.cause === undefined ? "" : `: ${describeError(entry.cause)}`;
    log[level](`[opencode] ${clip(entry.message)}${attributes}${cause}`);
  };
}
