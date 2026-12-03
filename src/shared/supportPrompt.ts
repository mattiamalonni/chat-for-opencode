/**
 * When the chat may ask for support (a GitHub star, a review or a sponsorship). The extension is
 * and stays free: this only asks, and never gates anything.
 *
 * Completed replies are counted per calendar day (local time). Each day the prompt appears at most
 * three times, when that day's count reaches each threshold in turn; the next day starts again from
 * zero. Only "Don't ask again" ends it for good: opening a link proves nothing (a click on Star does
 * not mean the repository was starred), so the actions leave the schedule as it is.
 */

export const SUPPORT_PROMPT = {
  /** Completed replies in a day at which that day's first, second and third ask appear. */
  thresholds: [50, 150, 300],
} as const;

export interface SupportPromptState {
  /** Local calendar day the counters below belong to (`YYYY-MM-DD`). */
  day?: string;
  /** Completed replies on `day`. */
  replies: number;
  /** Thresholds already used up on `day` (shown, or passed while the chat was hidden). */
  asks: number;
  /** The user asked not to be asked again. */
  done: boolean;
}

export type SupportPromptAction = "star" | "sponsor" | "review" | "later" | "never";

export function initialSupportPromptState(): SupportPromptState {
  return { replies: 0, asks: 0, done: false };
}

/** Local calendar day of `now`, so the count restarts at the user's midnight. */
export function dayKey(now: number): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The state as of `now`: a new day starts the counters from zero (the `done` choice stays). */
export function forDay(state: SupportPromptState, now: number): SupportPromptState {
  const day = dayKey(now);
  return state.day === day ? state : { day, replies: 0, asks: 0, done: state.done };
}

export function recordReply(state: SupportPromptState, now: number): SupportPromptState {
  const today = forDay(state, now);
  return { ...today, replies: today.replies + 1 };
}

/** True once today's count reaches the threshold of today's next ask; false after the last one. */
export function shouldAsk(state: SupportPromptState, now: number, rules: { thresholds: readonly number[] } = SUPPORT_PROMPT): boolean {
  if (state.done) return false;
  const today = forDay(state, now);
  const next = rules.thresholds[today.asks];
  return next !== undefined && today.replies >= next;
}

/**
 * Records an ask. Every threshold the count has already reached is used up, so a chat that stayed
 * hidden past two thresholds shows the prompt once, not on two replies in a row.
 */
export function markAsked(
  state: SupportPromptState,
  now: number,
  rules: { thresholds: readonly number[] } = SUPPORT_PROMPT,
): SupportPromptState {
  const today = forDay(state, now);
  const reached = rules.thresholds.filter((threshold) => today.replies >= threshold).length;
  return { ...today, asks: Math.max(today.asks + 1, reached) };
}

/** Only "don't ask again" (the `never` action, or its box ticked when answering) ends it for good. */
export function applyAction(state: SupportPromptState, action: SupportPromptAction, never = false): SupportPromptState {
  return action === "never" || never ? { ...state, done: true } : state;
}
