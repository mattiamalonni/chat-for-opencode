/** Sections of the vertical session list, in display order. */
export const SESSION_GROUPS = ["active", "today", "yesterday", "week", "older"] as const;
export type SessionGroupId = (typeof SESSION_GROUPS)[number];

/** The fields grouping needs; archived rows have no live state and are only grouped by date. */
export interface GroupableSession {
  updated: number;
  busy?: boolean;
  waiting?: boolean;
  needsInput?: boolean;
}

export interface SessionGroup<T> {
  id: SessionGroupId;
  items: T[];
}

/** Local midnight `days` days before `now`. Calendar arithmetic, so a DST change does not shift it. */
function startOfDay(now: number, days = 0): number {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - days).getTime();
}

/**
 * Splits the sessions into "active" (running or waiting for something) and date sections. Empty
 * sections are dropped and each one keeps the incoming order, except that sessions blocked on the
 * user come first among the active ones.
 */
export function groupSessions<T extends GroupableSession>(sessions: readonly T[], now = Date.now()): SessionGroup<T>[] {
  const today = startOfDay(now);
  const yesterday = startOfDay(now, 1);
  const week = startOfDay(now, 7);
  const buckets: Record<SessionGroupId, T[]> = { active: [], today: [], yesterday: [], week: [], older: [] };
  for (const s of sessions) {
    if (s.busy || s.waiting || s.needsInput) buckets.active.push(s);
    else if (s.updated >= today) buckets.today.push(s);
    else if (s.updated >= yesterday) buckets.yesterday.push(s);
    else if (s.updated >= week) buckets.week.push(s);
    else buckets.older.push(s);
  }
  buckets.active.sort((a, b) => Number(!!b.needsInput) - Number(!!a.needsInput));
  return SESSION_GROUPS.filter((id) => buckets[id].length > 0).map((id) => ({ id, items: buckets[id] }));
}
