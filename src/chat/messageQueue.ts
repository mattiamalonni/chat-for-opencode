import type { ActionId, WebviewMessage } from "../shared/protocol";

/**
 * Messages that open, copy or look something up for the user, manage plugins and MCP servers or stop a
 * background command, and never touch chat state.
 * They skip the queue, so a link or a file opens at once even while a connect or a session load
 * is still running.
 *
 * Everything else stays strictly ordered. That ordering is deliberate: a "stop" queued after a
 * "send" must interrupt the turn that send started, not an idle session before the prompt was
 * accepted. `searchFiles` answers must arrive in request order too, because the composer shows the
 * latest one it received, but only among themselves: they have a queue of their own.
 */
export const CONCURRENT_MESSAGE_TYPES: ReadonlySet<WebviewMessage["type"]> = new Set<WebviewMessage["type"]>([
  // Waits on a diff review and an Accept/Reject notification for as long as the user takes. Queued,
  // it held back every later send, stop and permission reply until that notification was answered.
  "applyCode",
  "undoFile",
  // The registry and package installs can take minutes; Stop must not wait for them.
  "checkPlugins",
  "updatePlugins",
  // An MCP server can take half a minute to start, and a provider to report its limits.
  "setMcpConnected",
  "setBrowser",
  "toolsPanel",
  "usageLimits",
  "usageStats",
  "cancelJob",
  "stopShell",
  "copy",
  "fileIcons",
  "openAttachment",
  "openImage",
  "openDiff",
  "openDiffs",
  "openFile",
  "openLink",
  "openToolFile",
]);

/** Actions that only show something, or wait in an input box that leaves the chat usable. */
const CONCURRENT_ACTIONS: ReadonlySet<ActionId> = new Set<ActionId>(["openSettings", "setPassword", "showLogs"]);

/** Runs webview messages one at a time, except the {@link CONCURRENT_MESSAGE_TYPES}. */
export class WebviewMessageQueue {
  private readonly tails = { chat: Promise.resolve() as Promise<unknown>, files: Promise.resolve() as Promise<unknown> };

  run(msg: WebviewMessage, handle: (msg: WebviewMessage) => Promise<void>): Promise<void> {
    if (CONCURRENT_MESSAGE_TYPES.has(msg.type) || (msg.type === "action" && CONCURRENT_ACTIONS.has(msg.id))) return handle(msg);
    const lane = msg.type === "searchFiles" ? "files" : "chat";
    const run = this.tails[lane].then(() => handle(msg));
    // Keep the chain alive after a failed message so later ones are still processed.
    this.tails[lane] = run.catch(() => undefined);
    return run;
  }
}
