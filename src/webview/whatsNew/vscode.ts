import type { WhatsNewHostMessage, WhatsNewWebviewMessage } from "../../shared/protocol";
import { isWhatsNewHostMessage } from "../../shared/protocolGuards";

interface VsCodeApi {
  postMessage(msg: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const api: VsCodeApi =
  typeof acquireVsCodeApi === "function"
    ? acquireVsCodeApi()
    : {
        // Standalone (tests / browser preview): record instead of posting.
        postMessage: (msg) => (window as unknown as { __posted?: unknown[] }).__posted?.push(msg),
      };

export function post(msg: WhatsNewWebviewMessage): void {
  api.postMessage(msg);
}

export function onHostMessage(handler: (msg: WhatsNewHostMessage) => void): () => void {
  const listener = (e: MessageEvent) => {
    if (isWhatsNewHostMessage(e.data)) handler(e.data);
    else console.warn("[whatsNew] ignored an invalid host message", e.data);
  };
  window.addEventListener("message", listener);
  return () => window.removeEventListener("message", listener);
}
