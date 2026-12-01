import { formatTokens } from "../shared/format";
import { useT } from "./i18n";

const R = 7;
const C = 2 * Math.PI * R;

/** Ring showing how much of the selected model's context window the conversation uses. */
export function ContextMeter({
  used,
  limit,
  cost,
  estimated,
  expanded,
  onToggle,
}: {
  used?: number;
  limit: number;
  cost?: number;
  estimated?: boolean;
  /** Whether the usage panel it opens is showing. */
  expanded?: boolean;
  onToggle?: () => void;
}) {
  const t = useT();
  // A limit of 0 (or a non-finite value from an older server) would render "Infinity%"; treat it
  // as unknown instead so the ring and the label stay coherent.
  const known = used !== undefined && Number.isFinite(used) && Number.isFinite(limit) && limit > 0;
  const ratio = known ? Math.min(1, used / limit) : 0;
  const percent = known ? Math.round((used / limit) * 100) : 0;
  const level = !known ? "unknown" : ratio >= 0.9 ? "critical" : ratio >= 0.75 ? "high" : "normal";
  const usage = known
    ? t("contextUsage", `${estimated ? "~" : ""}${formatTokens(used)}`, formatTokens(limit), percent)
    : t("contextUsageUnknown", formatTokens(limit));
  const label = cost === undefined ? usage : `${usage} · ${t("sessionCost", `$${cost.toFixed(2)}`)}`;
  return (
    <button
      type="button"
      class={`context-meter usage-trigger ${level} tooltip-host tooltip-above`}
      aria-label={`${label} · ${t("showUsage")}`}
      aria-expanded={!!expanded}
      aria-haspopup="dialog"
      data-tooltip={label}
      onClick={onToggle}
    >
      <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true">
        <circle class="track" cx="9" cy="9" r={R} />
        <circle class="fill" cx="9" cy="9" r={R} stroke-dasharray={`${C * ratio} ${C}`} transform="rotate(-90 9 9)" />
      </svg>
      {known && (
        <span class="context-percent" aria-hidden="true">
          {percent}%
        </span>
      )}
    </button>
  );
}
