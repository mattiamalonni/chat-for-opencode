/**
 * When the chat may ask for support (a GitHub star, a review or a sponsorship). The extension is
 * and stays free: this only asks, and never gates anything.
 *
 * It asks after 50 completed replies, then at most once every 30 days and only after 50 more: often
 * enough to be seen by who uses the chat, too rarely to become a reason to leave it. Only "Don't ask
 * again" ends it for good: opening a link proves nothing (a click on Star does not mean the
 * repository was starred), so the actions leave the schedule as it is.
 */

export const SUPPORT_PROMPT = {
  /** Completed replies since the last ask before the next one. */
  replies: 50,
  /** Least time between two asks. */
  interval: 30 * 24 * 60 * 60 * 1000,
} as const;

export interface SupportPromptState {
  /** Completed replies since the last ask. */
  replies: number;
  /** When the chat last asked. */
  askedAt?: number;
  /** The user asked not to be asked again. */
  done: boolean;
}

export type SupportPromptAction = "star" | "sponsor" | "review" | "later" | "never";

export function initialSupportPromptState(): SupportPromptState {
  return { replies: 0, done: false };
}

/** The saved state. Up to 0.8.1 it counted the replies and the asks of one `day` (`YYYY-MM-DD`). */
export function readSupportPromptState(saved: unknown): SupportPromptState {
  if (!saved || typeof saved !== "object") return initialSupportPromptState();
  const { replies, askedAt, done, day, asks } = saved as Record<string, unknown>;
  const asked = typeof askedAt === "number" ? askedAt : typeof asks === "number" && asks > 0 ? Date.parse(String(day)) : NaN;
  return {
    replies: typeof replies === "number" ? replies : 0,
    ...(Number.isFinite(asked) ? { askedAt: asked } : {}),
    done: done === true,
  };
}

export function recordReply(state: SupportPromptState): SupportPromptState {
  return { ...state, replies: state.replies + 1 };
}

export function shouldAsk(state: SupportPromptState, now: number): boolean {
  if (state.done || state.replies < SUPPORT_PROMPT.replies) return false;
  return state.askedAt === undefined || now - state.askedAt >= SUPPORT_PROMPT.interval;
}

export function markAsked(state: SupportPromptState, now: number): SupportPromptState {
  return { ...state, replies: 0, askedAt: now };
}

/** Only "don't ask again" (the `never` action, or its box ticked when answering) ends it for good. */
export function applyAction(state: SupportPromptState, action: SupportPromptAction, never = false): SupportPromptState {
  return action === "never" || never ? { ...state, done: true } : state;
}
