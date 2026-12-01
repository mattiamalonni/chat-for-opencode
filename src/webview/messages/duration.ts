import type { StringKey } from "../../shared/strings";

type Translate = (key: StringKey, ...args: (string | number)[]) => string;

/**
 * "9.4s" / "1m 12s" / "2h 5m". A finished turn keeps a tenth of a second under a minute; a live counter
 * (`precise` false) ticks in whole seconds so the label does not flicker.
 */
export function formatDuration(ms: number, t: Translate, precise = false): string {
  const seconds = precise ? Math.round(Math.max(0, ms) / 100) / 10 : Math.floor(Math.max(0, ms) / 1000);
  if (seconds < 60) return t("turnDuration", precise ? seconds.toFixed(1) : String(seconds));
  let minutes = Math.floor(seconds / 60);
  let rest = Math.round(seconds - minutes * 60);
  if (rest === 60) {
    minutes += 1;
    rest = 0;
  }
  // Past an hour, seconds are noise and "125m 3s" is hard to read: switch to hours and minutes.
  if (minutes >= 60) return t("turnDurationHours", Math.floor(minutes / 60), minutes % 60);
  return t("turnDurationMinutes", minutes, rest);
}
