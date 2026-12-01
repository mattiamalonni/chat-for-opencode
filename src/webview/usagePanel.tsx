import { useEffect, useRef } from "preact/hooks";

import type { TokenUsage } from "../shared/api";
import { formatTokens } from "../shared/format";
import type { UsageLimits, UsageMeter } from "../shared/usage";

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
}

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

/**
 * Popover opened from the context meter: context window, the open session's totals, the cost of the
 * sessions in the list and the OpenCode Console limits (requested from the host on open).
 */
export function UsagePanel(props: {
  contextUsed?: number;
  contextLimit?: number;
  estimated?: boolean;
  usage: UsageData;
  onClose: () => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    post({ type: "usageLimits" });
    const outside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || (target as Element).closest?.(".usage-trigger")) return;
      props.onClose();
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, []);
  const { session, listed, limits } = props.usage;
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
        <h3>{t("usageContext")}</h3>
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
          <dl class="usage-grid">
            <dt>{t("usageCost")}</dt>
            <dd>{usd(session.cost)}</dd>
            <dt>{t("usageInput")}</dt>
            <dd>{formatTokens(session.tokens.input)}</dd>
            <dt>{t("usageOutput")}</dt>
            <dd>{formatTokens(session.tokens.output)}</dd>
            {session.tokens.reasoning > 0 && (
              <>
                <dt>{t("usageReasoning")}</dt>
                <dd>{formatTokens(session.tokens.reasoning)}</dd>
              </>
            )}
            <dt>{t("usageCache")}</dt>
            <dd>{t("usageCacheDetail", formatTokens(session.tokens.cache.read), formatTokens(session.tokens.cache.write))}</dd>
          </dl>
        ) : (
          <p class="usage-note">{t("usageNoSession")}</p>
        )}
        {listed.count > 0 && <p class="usage-note usage-listed">{t("usageListedSessions", usd(listed.cost), listed.count)}</p>}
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
