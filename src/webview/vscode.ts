import type { AsideAnswer, Attachment, HostMessage, WebviewMessage } from "../shared/protocol";
import { isHostMessage } from "../shared/protocolGuards";

interface VsCodeApi {
  postMessage(msg: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const api: VsCodeApi =
  typeof acquireVsCodeApi === "function"
    ? acquireVsCodeApi()
    : {
        // Standalone (tests / browser preview): log instead of posting.
        postMessage: (msg) => (window as unknown as { __posted?: unknown[] }).__posted?.push(msg),
        getState: () => undefined,
        setState: () => {},
      };

export function post(msg: WebviewMessage): void {
  api.postMessage(msg);
}

export function onHostMessage(handler: (msg: HostMessage) => void): () => void {
  const listener = (e: MessageEvent) => {
    // The host is the trusted producer, but a stale bundle or a mismatched payload must not reach
    // the reducer: validate the message shape before handing it to the app.
    if (isHostMessage(e.data)) handler(e.data);
    else console.warn("[webview] ignored an invalid host message", e.data);
  };
  window.addEventListener("message", listener);
  return () => window.removeEventListener("message", listener);
}

/** Where the user had scrolled to: the first visible message and its offset from the top. */
export interface ScrollAnchor {
  sessionId: string;
  messageId: string;
  offset: number;
}

interface PersistedState {
  /** Global draft for the "no session" case and saved state without a session id. */
  draft?: string;
  /** Drafts keyed by session id. */
  drafts?: Record<string, string>;
  /** Files attached to prompts not sent yet, by session id; "" is the chat with no session. */
  attachments?: Record<string, Attachment[]>;
  /** Chats whose draft is a library prompt with `$variables` still to fill; "" is the chat with no session. */
  templates?: string[];
  /** Absent while the view follows the latest message. */
  scroll?: ScrollAnchor;
  /** Answered `/btw` side questions, so a reload does not lose them. */
  asides?: AsideAnswer[];
  /** Steps the user opened or folded in the open session, as `[step key, expanded]` pairs. */
  folds?: { sessionId: string; overrides: [string, boolean][] };
  /** The session column of this view: its width in pixels, and whether the user closed it. */
  sessionSide?: { width?: number; hidden?: boolean };
}

function getPersisted(): PersistedState {
  return (api.getState() as PersistedState | undefined) ?? {};
}

function setPersisted(state: PersistedState): void {
  api.setState(state);
}

/** Read the composer draft for a session; without a session id, use the global field. */
export function getDraft(sessionId?: string): string {
  const state = getPersisted();
  return sessionId === undefined ? (state.draft ?? "") : (state.drafts?.[sessionId] ?? "");
}

/** Persist a composer draft for a session, preserving the rest of the saved state. */
export function setDraft(text: string, sessionId?: string): void {
  const state = getPersisted();
  if (sessionId === undefined) setPersisted({ ...state, draft: text });
  else setPersisted({ ...state, drafts: { ...state.drafts, [sessionId]: text } });
}

/** Files attached before the webview was rebuilt: VS Code discards a chat view each time it is hidden. */
export function getAttachments(): Map<string, Attachment[]> {
  return new Map(Object.entries(getPersisted().attachments ?? {}).filter(([, files]) => Array.isArray(files)));
}

/** Most chats whose waiting files are remembered; the oldest are dropped. */
const MAX_SAVED_ATTACHMENTS = 50;

export function setSavedAttachments(drafts: Map<string, Attachment[]>): void {
  const waiting = [...drafts]
    // A file held as its own bytes would bloat the saved state.
    .map(([sid, files]) => [sid, files.filter((f) => f.uri.startsWith("file:"))] as const)
    .filter(([, files]) => files.length > 0)
    .slice(-MAX_SAVED_ATTACHMENTS);
  const state = getPersisted();
  if (!waiting.length && !state.attachments) return;
  setPersisted({ ...state, attachments: waiting.length ? Object.fromEntries(waiting) : undefined });
}

export function getTemplates(): ReadonlySet<string> {
  const { templates } = getPersisted();
  return new Set(Array.isArray(templates) ? templates : []);
}

export function setSavedTemplates(templates: ReadonlySet<string>): void {
  const state = getPersisted();
  if (!templates.size && !state.templates) return;
  setPersisted({ ...state, templates: templates.size ? [...templates] : undefined });
}

/** The scroll position saved before the webview was rebuilt (reload, or a hidden view shown again). */
export function getScrollAnchor(): ScrollAnchor | undefined {
  return getPersisted().scroll;
}

export function setScrollAnchor(anchor: ScrollAnchor | undefined): void {
  const state = getPersisted();
  if (state.scroll?.messageId === anchor?.messageId && state.scroll?.offset === anchor?.offset) return;
  setPersisted({ ...state, scroll: anchor });
}

/** The session column's saved size and visibility; each chat view (side bar, editor tab) has its own. */
export function getSessionSide(): { width?: number; hidden?: boolean } {
  const { width, hidden } = getPersisted().sessionSide ?? {};
  return { width: typeof width === "number" && Number.isFinite(width) ? width : undefined, hidden: hidden === true };
}

export function setSessionSide(change: { width?: number; hidden?: boolean }): void {
  const state = getPersisted();
  setPersisted({ ...state, sessionSide: { ...state.sessionSide, ...change } });
}

/** Merge drafts restored by the host into the fast local state (kept across view rebuilds). */
export function hydrateDrafts(drafts: Record<string, string>, globalDraft?: string): void {
  const state = getPersisted();
  setPersisted({
    ...state,
    drafts: { ...drafts, ...state.drafts },
    draft: state.draft ?? globalDraft,
  });
}

/** Side-question cards saved before the webview was rebuilt. */
export function getAsides(): AsideAnswer[] {
  const asides = getPersisted().asides;
  return Array.isArray(asides) ? asides : [];
}

/**
 * Persist the side-question cards. A question still loading is left out: its answer is delivered to
 * this webview instance only, so after a rebuild it would spin forever.
 */
export function setAsides(asides: AsideAnswer[]): void {
  const settled = asides.filter((a) => a.state !== "loading");
  const state = getPersisted();
  if (!settled.length && !state.asides?.length) return;
  setPersisted({ ...state, asides: settled.length ? settled : undefined });
}

/** Most step overrides kept: a long session folded by hand must not bloat the saved state. */
const MAX_SAVED_FOLDS = 500;

/** The step folds the user chose in `sessionId` before the webview was rebuilt. */
export function getStepFolds(sessionId: string | null | undefined): Map<string, boolean> {
  const folds = getPersisted().folds;
  if (!sessionId || folds?.sessionId !== sessionId || !Array.isArray(folds.overrides)) return new Map();
  return new Map(folds.overrides.filter(([key, open]) => typeof key === "string" && typeof open === "boolean"));
}

/** Remember the step folds of the open session; only one session is kept, the one on screen. */
export function setStepFolds(sessionId: string | null | undefined, overrides: Map<string, boolean>): void {
  // No session yet (the webview is still loading one): keep what was saved for it.
  if (!sessionId) return;
  const state = getPersisted();
  if (!overrides.size) {
    if (state.folds?.sessionId === sessionId) setPersisted({ ...state, folds: undefined });
    return;
  }
  setPersisted({ ...state, folds: { sessionId, overrides: [...overrides].slice(-MAX_SAVED_FOLDS) } });
}
