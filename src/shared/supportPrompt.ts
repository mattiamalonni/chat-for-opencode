/**
 * When the chat may ask for support (a GitHub star, a review or a sponsorship). The extension is
 * and stays free: this only asks, and never gates anything.
 *
 * It counts completed replies over the whole install, not per day, so light users are reached too,
 * just later. An ask needs enough replies since the previous one (or since the count started) and a
 * few hours since the previous ask. There is no cap: any action, or "don't ask again", ends it for
 * good, and that choice is always one click away.
 */

export const SUPPORT_PROMPT = {
  /** Completed replies before the first ask, and between two asks. */
  replies: 40,
  /** Hours between two asks. */
  cooldownHours: 4,
} as const;

const HOUR = 60 * 60 * 1000;

export interface SupportPromptState {
  /** Completed replies since the count started. */
  replies: number;
  /** How many times the prompt was shown. */
  asks: number;
  lastAskAt?: number;
  /** `replies` when it was last shown. */
  repliesAtLastAsk?: number;
  /** The user acted on it or asked not to be asked again. */
  done: boolean;
}

export type SupportPromptAction = "star" | "sponsor" | "review" | "later" | "never";

export function initialSupportPromptState(): SupportPromptState {
  return { replies: 0, asks: 0, done: false };
}

export function recordReply(state: SupportPromptState): SupportPromptState {
  return { ...state, replies: state.replies + 1 };
}

export function shouldAsk(state: SupportPromptState, now: number, rules = SUPPORT_PROMPT): boolean {
  if (state.done) return false;
  if (state.replies - (state.repliesAtLastAsk ?? 0) < rules.replies) return false;
  return state.lastAskAt === undefined || now - state.lastAskAt >= rules.cooldownHours * HOUR;
}

export function markAsked(state: SupportPromptState, now: number): SupportPromptState {
  return { ...state, asks: state.asks + 1, lastAskAt: now, repliesAtLastAsk: state.replies };
}

/** "Later" keeps the schedule; anything else (an action or "don't ask again") ends it. */
export function applyAction(state: SupportPromptState, action: SupportPromptAction): SupportPromptState {
  return action === "later" ? state : { ...state, done: true };
}
