/** Reports unexpected webview errors to the host, whose log the user can open; the console they cannot. */
import { MAX_CLIENT_ERROR } from "../shared/protocolGuards";
import { post } from "./vscode";

/** A component that throws on every render must not flood the log. */
const MAX_REPORTS = 20;
let reports = 0;

export function reportClientError(what: string, error?: unknown): void {
  if (reports >= MAX_REPORTS) return;
  reports++;
  const detail = error === undefined ? "" : `: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`;
  const stack = error instanceof Error ? error.stack?.slice(0, MAX_CLIENT_ERROR) : undefined;
  post({ type: "clientError", message: `${what}${detail}`.slice(0, MAX_CLIENT_ERROR), ...(stack ? { stack } : {}) });
}

export function watchClientErrors(): void {
  window.addEventListener("error", (e) => {
    // Browsers report a delayed resize notification as an error; nothing is wrong.
    if (e.message.startsWith("ResizeObserver loop")) return;
    reportClientError("uncaught error", e.error ?? e.message);
  });
  window.addEventListener("unhandledrejection", (e) => reportClientError("unhandled rejection", e.reason));
}
