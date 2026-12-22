import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import type { TokenUsage } from "../shared/api";
import { formatTokens } from "../shared/format";
import type { UsageLimits, UsageMeter, UsageStats } from "../shared/usage";

import { isolateKeys } from "./env";
import { useT } from "./i18n";
import { post } from "./vscode";

/** What the usage panel shows besides the context window, collected by the app. */
export interface UsageData {
  /** Server totals for the open session. */
  session?: { cost: number; tokens: TokenUsage };
  /** Sum over the sessions currently loaded in the session list. */
  listed: { cost: number; count: number };
  limits: { state: "idle" | "loading" | "ready" | "error"; data: UsageLimits | null };
  /** Local activity for the last `days` days; `data` is null when the server cannot report it. */
  stats?: { days: number; data: UsageStats | null };
}

/** Periods offered by the activity section. */
const STATS_DAYS = [7, 30] as const;

const usd = (value: number) => `$${value.toFixed(2)}`;

let relative: Intl.RelativeTimeFormat | undefined;
function resetsIn(ts: number): string {
  relative ??= new Intl.RelativeTimeFormat(document.documentElement.lang || undefined, { numeric: "auto" });
  const mins = Math.round((ts - Date.now()) / 60_000);
  if (Math.abs(mins) < 60) return relative.format(mins, "minute");
  const hours = Math.round(mins / 60);
  if (Math.abs(hours) < 48) return relative.format(hours, "hour");
  return relative.format(Math.round(hours / 24), "day");
}

function Bar({ label, percent, detail, limited }: { label: string; percent: number; detail: string; limited?: boolean }) {
  const level = limited || percent >= 90 ? "critical" : percent >= 75 ? "high" : "normal";
  return (
    <div class={`usage-bar ${level}`}>
      <div class="usage-bar-label">
        <span>{label}</span>
        <span class="usage-bar-value">{detail}</span>
      </div>
      <div
        class="usage-bar-track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
      >
        <div class="usage-bar-fill" style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
      </div>
    </div>
  );
}

/** The figures that matter most in a section, side by side. */
function Tiles({ items }: { items: Array<[label: string, value: string]> }) {
  return (
    <dl class="usage-tiles">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Popover opened from the context meter: context window, the open session's totals, the cost of the
 * sessions in the list and the OpenCode Console limits (requested from the host on open).
 */
export function UsagePanel(props: {
  contextUsed?: number;
  contextLimit?: number;
  estimated?: boolean;
  usage: UsageData;
  /** A session is loaded, idle and connected, so it can be compacted from the context section. */
  canCompact: boolean;
  /** The session is running; the compact button explains why it is disabled. */
  busy: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [days, setDays] = useState<number>(STATS_DAYS[0]);
  useEffect(() => {
    post({ type: "usageStats", days });
  }, [days]);
  // Layout effect: focus and the Escape listener must be in place before the first paint, or an
  // Escape pressed right after opening is lost.
  useLayoutEffect(() => {
    ref.current?.focus();
    post({ type: "usageLimits" });
    const outside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || (target as Element).closest?.(".usage-trigger")) return;
      props.onClose();
    };
    // Escape closes the panel even when focus left it (a revoked row takes its button with it). The
    // capture phase keeps it from also reaching the chat's own Escape (stop the reply).
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.stopPropagation();
      props.onClose();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, []);
  const { session, listed, limits } = props.usage;
  // A reply for another period (or none yet) is still loading for the one selected now.
  const stats = props.usage.stats?.days === days ? props.usage.stats : undefined;
  const topCost = Math.max(...(stats?.data?.models ?? []).map((m) => m.cost), 0.01);
  const contextKnown = props.contextUsed !== undefined && !!props.contextLimit;
  const meter = (label: string, m: UsageMeter) => (
    <Bar
      key={label}
      label={label}
      percent={m.percent}
      limited={m.limited}
      detail={`${Math.round(m.percent)}% · ${t(m.limited ? "usageLimited" : "usageResets", resetsIn(m.resetsAt))}`}
    />
  );
  return (
    <div
      class="usage-panel"
      ref={ref}
      role="dialog"
      tabIndex={-1}
      aria-label={t("usageTitle")}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          props.onClose();
          return;
        }
        isolateKeys(e);
      }}
    >
      <section>
        <div class="usage-section-header">
          <h3>{t("usageContext")}</h3>
          <button
            type="button"
            class="usage-period usage-compact tooltip-host"
            data-tooltip={props.busy ? t("compactBusy") : t("compactTooltip")}
            // Before the first reply there is nothing in the context to summarise.
            disabled={!props.canCompact || !contextKnown}
            onClick={() => {
              post({ type: "compact" });
              props.onClose();
            }}
          >
            {t("usageCompact")}
          </button>
        </div>
        {contextKnown ? (
          <Bar
            label={t("usageContextWindow")}
            percent={(props.contextUsed! / props.contextLimit!) * 100}
            detail={`${props.estimated ? "~" : ""}${formatTokens(props.contextUsed!)} / ${formatTokens(props.contextLimit!)}`}
          />
        ) : (
          <p class="usage-note">{t("usageContextUnknown")}</p>
        )}
      </section>
      <section>
        <h3>{t("usageThisSession")}</h3>
        {session ? (
          <>
            <Tiles
              items={[
                [t("usageCost"), usd(session.cost)],
                [t("usageInput"), formatTokens(session.tokens.input)],
                [t("usageOutput"), formatTokens(session.tokens.output)],
              ]}
            />
            <dl class="usage-grid">
              {session.tokens.reasoning > 0 && (
                <>
                  <dt>{t("usageReasoning")}</dt>
                  <dd>{formatTokens(session.tokens.reasoning)}</dd>
                </>
              )}
              <dt>{t("usageCache")}</dt>
              <dd>{t("usageCacheDetail", formatTokens(session.tokens.cache.read), formatTokens(session.tokens.cache.write))}</dd>
            </dl>
          </>
        ) : (
          <p class="usage-note">{t("usageNoSession")}</p>
        )}
        {listed.count > 0 && (
          <p class="usage-note usage-listed">
            {listed.count === 1 ? t("usageListedSessionsOne", usd(listed.cost)) : t("usageListedSessions", usd(listed.cost), listed.count)}
          </p>
        )}
      </section>
      <section>
        <div class="usage-section-header">
          <h3>{t("usageActivity")}</h3>
          <div class="usage-periods" role="group" aria-label={t("usageActivity")}>
            {STATS_DAYS.map((n) => (
              <button type="button" key={n} class="usage-period" aria-pressed={days === n} onClick={() => setDays(n)}>
                {t("usageDays", n)}
              </button>
            ))}
          </div>
        </div>
        {!stats ? (
          <p class="usage-note">{t("toolsLoading")}</p>
        ) : !stats.data ? (
          <p class="usage-note">{t("usageStatsUnavailable")}</p>
        ) : (
          <>
            <Tiles
              items={[
                [t("usageCost"), usd(stats.data.cost)],
                [t("usageSessionsPrompts"), t("usageSessionsPromptsDetail", stats.data.sessions, stats.data.prompts)],
                [t("usageActiveDays"), String(stats.data.activeDays)],
              ]}
            />
            <dl class="usage-grid">
              <dt>{t("usageTokens")}</dt>
              <dd>{t("usageTokensDetail", formatTokens(stats.data.tokens.input), formatTokens(stats.data.tokens.output))}</dd>
              {stats.data.tools && stats.data.tools.calls > 0 && (
                <>
                  <dt>{t("usageToolCalls")}</dt>
                  <dd>
                    {t(
                      "usageToolCallsDetail",
                      stats.data.tools.calls,
                      Math.round((stats.data.tools.failed / stats.data.tools.calls) * 100),
                    )}
                  </dd>
                </>
              )}
            </dl>
            {stats.data.models.length > 0 && (
              <ul class="usage-models" aria-label={t("usageTopModels")}>
                {stats.data.models.map((m) => (
                  <li key={m.name}>
                    {/* Length relative to the most expensive one; the amount is written beside it. */}
                    <span class="usage-model-bar" aria-hidden="true" style={{ width: `${(m.cost / topCost) * 100}%` }} />
                    <span title={m.name}>{m.name}</span>
                    <span class="usage-bar-value">{usd(m.cost)}</span>
                  </li>
                ))}
              </ul>
            )}
            <p class="usage-note tools-hint">{t("usageActivityScope")}</p>
          </>
        )}
      </section>
      <section>
        <h3>{t("usageAccount")}</h3>
        {limits.state === "loading" || limits.state === "idle" ? (
          <p class="usage-note">{t("usageLoading")}</p>
        ) : limits.state === "error" ? (
          <p class="usage-note">{t("usageUnavailable")}</p>
        ) : !limits.data ? (
          <p class="usage-note">{t("usageNotSignedIn")}</p>
        ) : (
          <>
            {limits.data.workspace.name && <p class="usage-note">{limits.data.workspace.name}</p>}
            {limits.data.go && (
              <>
                {meter(t("usageGoRolling"), limits.data.go.rolling)}
                {meter(t("usageGoWeekly"), limits.data.go.weekly)}
                {meter(t("usageGoMonthly"), limits.data.go.monthly)}
              </>
            )}
            {limits.data.budgets.map((b) => (
              <Bar
                key={b.id}
                label={b.models.length > 0 ? t("usageBudgetFor", b.models.join(", ")) : t("usageBudget")}
                percent={b.limit > 0 ? (b.spent / b.limit) * 100 : 0}
                detail={`${usd(b.spent)} / ${usd(b.limit)} · ${t("usageResets", resetsIn(b.resetsAt))}`}
              />
            ))}
            {!limits.data.go && limits.data.budgets.length === 0 && <p class="usage-note">{t("usageNoLimits")}</p>}
            {limits.data.workspace.usageURL && (
              <button type="button" class="link-button" onClick={() => post({ type: "openLink", href: limits.data!.workspace.usageURL! })}>
                {t("usageOpenConsole")}
              </button>
            )}
          </>
        )}
      </section>
    </div>
  );
}
