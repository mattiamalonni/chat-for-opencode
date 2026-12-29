import type { ModelInfo } from "../../shared/api";
import { type TurnStats } from "../../shared/chatReducer";
import { formatTokens } from "../../shared/format";

import { useEffect, useState } from "preact/hooks";
import { useT } from "../i18n";

import { post } from "../vscode";
import { formatDuration } from "./duration";

export { formatDuration };

let clockFormatter: Intl.DateTimeFormat | undefined;
let clockFormatterLang: string | undefined;
/** HH:mm in the webview locale; the host passes VS Code's language as `document.documentElement.lang`. */
function formatClock(ts: number): string {
  const lang = document.documentElement.lang || undefined;
  if (!clockFormatter || clockFormatterLang !== lang) {
    clockFormatter = new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    clockFormatterLang = lang;
  }
  return clockFormatter.format(new Date(ts));
}

/** Re-renders every second while `active`, for live elapsed-time labels. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

/** "Running npm test · 12s"; the time is left out when it is not known since when, or not worth reading. */
export function LiveActivity({ activity, since }: { activity: string; since?: number }) {
  const t = useT();
  const now = useNow(since !== undefined);
  const elapsed = since === undefined ? 0 : now - since;
  return (
    <>
      <span class="live-activity">{activity}</span>
      {elapsed >= 3000 && <span class="live-elapsed">{` · ${formatDuration(elapsed, t)}`}</span>}
    </>
  );
}

/** The footer of a turn that is still running: what is going on now and how long the turn has taken so far. */
export function LiveTurnRow({
  stats,
  activity,
  since,
  inSight = false,
}: {
  stats: TurnStats;
  activity: string;
  since?: number;
  /** The call going on is the row right above: only its time is left to say. */
  inSight?: boolean;
}) {
  const t = useT();
  const now = useNow(true);
  const elapsed = formatDuration(now - stats.started, t);
  const startedAt = formatClock(stats.started);
  const steps = stats.steps && stats.steps > 0 ? (stats.steps === 1 ? t("stepCountOne") : t("stepCount", stats.steps)) : undefined;
  const text = [t("running"), activity, elapsed, steps].filter(Boolean).join(" · ");
  return (
    <div class="turn-live" role="status" aria-label={`${t("turnStatsStarted", startedAt)} · ${text}`}>
      <span class="turn-stats-time" aria-hidden="true">
        {startedAt}
      </span>
      <span class="turn-stats-line" aria-hidden="true" />
      <span class="turn-stats-text" aria-hidden="true">
        <LiveActivity activity={inSight ? t("running") : activity} since={since} />
      </span>
      <span class="turn-stats-line" aria-hidden="true" />
      <span class="turn-stats-time" aria-hidden="true">
        {elapsed}
      </span>
      <span class="turn-stats-spinner" aria-hidden="true" />
    </div>
  );
}

/** Wall-clock time and total usage for a whole user turn, from input to the last step. */
export function TurnStatsRow({ stats, models }: { stats: TurnStats; models: ModelInfo[] }) {
  if (stats.ended === undefined) return null;
  return <StatsRow stats={stats} ended={stats.ended} models={models} />;
}

/** Has to be a component: `useT` is a hook. The guard above keeps unfinished turns invisible. */
function StatsRow({ stats, ended, models }: { stats: TurnStats; ended: number; models: ModelInfo[] }) {
  const t = useT();
  const total =
    stats.tokens && stats.tokens.input + stats.tokens.output + stats.tokens.reasoning + stats.tokens.cache.read + stats.tokens.cache.write;
  const elapsed = Math.max(0, ended - stats.started);

  const duration = formatDuration(elapsed, t, true);
  const startedAt = formatClock(stats.started);
  const endedAt = formatClock(ended);
  const usedModel = stats.model;
  const modelName =
    usedModel && usedModel.id && usedModel.providerID
      ? (models.find((m) => m.id === usedModel.id && m.providerID === usedModel.providerID)?.name ??
        `${usedModel.providerID}/${usedModel.id}`)
      : undefined;
  const steps = stats.steps && stats.steps > 0 ? (stats.steps === 1 ? t("stepCountOne") : t("stepCount", stats.steps)) : undefined;
  const tokens = total && total > 0 ? t("tokens", formatTokens(total)) : undefined;
  const cost = stats.cost !== undefined && stats.cost > 0 ? `$${stats.cost.toFixed(stats.cost < 0.01 ? 4 : 2)}` : undefined;
  const shown = [duration, cost].filter((x): x is string => x !== undefined);
  // Looked up now and then, so one click away instead of on every turn.
  const details = [modelName, steps, tokens].filter((x): x is string => x !== undefined);
  const [open, setOpen] = useState(false);
  const additions = stats.additions ?? 0;
  const deletions = stats.deletions ?? 0;
  const hasChanges = additions > 0 || deletions > 0;
  const openable = (stats.files ?? []).filter((f) => f.patch);
  // No visual tooltip on this bar; the label is only for screen readers.
  const summaryLabel = [
    t("turnStatsStarted", startedAt),
    t("turnStatsEnded", endedAt),
    modelName ? t("turnStatsModel", modelName) : undefined,
    t("turnStatsTooltip", duration, tokens ?? t("turnStatsUnknown"), cost ?? t("turnStatsUnknown"), steps ?? t("turnStatsUnknown")),
    hasChanges ? t("turnStatsChanges", additions, deletions) : undefined,
    openable.length > 0 ? t("turnStatsOpenDiff") : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  const counts = (
    <>
      {additions > 0 && <span class="adds">+{additions}</span>}
      {additions > 0 && deletions > 0 ? " " : ""}
      {deletions > 0 && <span class="dels">-{deletions}</span>}
    </>
  );
  return (
    <>
      <div class="turn-stats" role="group" aria-label={summaryLabel}>
        <span class="turn-stats-time" aria-hidden="true">
          {startedAt}
        </span>
        <span class="turn-stats-line" aria-hidden="true" />
        <span class="turn-stats-text">
          {details.length > 0 ? (
            <button
              type="button"
              class="turn-stats-figures"
              aria-expanded={open}
              aria-label={`${shown.join(" · ")} · ${t("turnStatsDetails")}`}
              onClick={() => setOpen(!open)}
            >
              {shown.join(" · ")}
            </button>
          ) : (
            <span class="turn-stats-figures">{shown.join(" · ")}</span>
          )}
          {hasChanges && (
            <span class="turn-stats-changes">
              {" · "}
              {openable.length > 0 ? (
                <button
                  type="button"
                  class="change-counts"
                  aria-label={t("openDiff")}
                  onClick={() => post({ type: "openDiffs", files: openable.map((f) => ({ file: f.file, patch: f.patch })) })}
                >
                  {counts}
                </button>
              ) : (
                counts
              )}
            </span>
          )}
        </span>
        <span class="turn-stats-line" aria-hidden="true" />
        <span class="turn-stats-time" aria-hidden="true">
          {endedAt}
        </span>
      </div>
      {open && <div class="turn-stats-details">{details.join(" · ")}</div>}
    </>
  );
}
