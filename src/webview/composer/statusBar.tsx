import type { ModelInfo } from "../../shared/api";
import { useState } from "preact/hooks";

import { ContextMeter } from "../contextMeter";
import { UsagePanel, type UsageData } from "../usagePanel";
import { chord } from "../env";
import { useT } from "../i18n";
import { IconFork, IconShield } from "../icons";
import { post } from "../vscode";

/** A `!command` for the shell; the `!` alone is not one yet. */
export const isShellCommand = (text: string) => /^!\s*\S/.test(text);

export function StatusBar(props: {
  busy: boolean;
  /** A background shell is still running; say so instead of showing the idle drop hint. */
  waitingShell?: boolean;
  disabled: boolean;
  text: string;
  autoApprove: boolean;
  onToggleAutoApprove: (enabled: boolean) => void;
  /** A session is loaded and idle, so it can be forked or compacted. */
  canActOnSession: boolean;
  contextTokens?: number;
  contextEstimated?: boolean;
  cost?: number;
  currentModel?: ModelInfo;
  usage?: UsageData;
}) {
  const { text, currentModel } = props;
  const t = useT();
  const [usageOpen, setUsageOpen] = useState(false);
  // Everything but the resting tip matters now, so it stays in a narrow view too.
  const hint = props.waitingShell
    ? t("waitingForShellHint")
    : props.disabled && text.trim()
      ? t("notReadyHint")
      : isShellCommand(text)
        ? t("shellHint")
        : props.busy && text.trim()
          ? t("queueHint", chord(""))
          : undefined;
  const toggleUsage = props.usage ? () => setUsageOpen((open) => !open) : undefined;
  return (
    <div class="drop-hint">
      <span
        class={props.waitingShell ? "drop-hint-waiting" : hint ? undefined : "drop-hint-idle"}
        role={props.waitingShell ? "status" : undefined}
      >
        {hint ?? t("dropFilesHint")}
      </span>
      <div class="drop-hint-tools">
        <button
          type="button"
          class={`auto-approve tooltip-host tooltip-above ${props.autoApprove ? "on" : ""}`}
          data-tooltip={props.autoApprove ? t("autoApproveOn") : t("autoApproveOff")}
          aria-label={t("autoApprove")}
          aria-pressed={props.autoApprove}
          onClick={() => props.onToggleAutoApprove(!props.autoApprove)}
        >
          <IconShield />
          <span>{t("autoApprove")}</span>
        </button>
        <button
          type="button"
          class="icon-button fork tooltip-host tooltip-above"
          data-tooltip={props.busy ? t("forkBusy") : t("forkTooltip")}
          aria-label={t("forkConversation")}
          disabled={props.disabled || !props.canActOnSession}
          onClick={() => post({ type: "fork" })}
        >
          <IconFork />
        </button>
        {currentModel?.limit?.context ? (
          <ContextMeter
            used={props.contextTokens}
            estimated={props.contextEstimated}
            limit={currentModel.limit.context}
            cost={props.cost}
            expanded={usageOpen}
            onToggle={toggleUsage}
          />
        ) : props.cost !== undefined ? (
          <button
            type="button"
            class="context-meter usage-trigger cost-only tooltip-host tooltip-above"
            aria-label={`${t("sessionCost", `$${props.cost.toFixed(2)}`)} · ${t("showUsage")}`}
            aria-expanded={usageOpen}
            aria-haspopup="dialog"
            data-tooltip={t("sessionCost", `$${props.cost.toFixed(2)}`)}
            onClick={toggleUsage}
          >
            ${props.cost.toFixed(2)}
          </button>
        ) : props.usage ? (
          <button
            type="button"
            class="context-meter usage-trigger cost-only tooltip-host tooltip-above"
            aria-label={t("showUsage")}
            aria-expanded={usageOpen}
            aria-haspopup="dialog"
            data-tooltip={t("showUsage")}
            onClick={toggleUsage}
          >
            $
          </button>
        ) : null}
        {usageOpen && props.usage && (
          <UsagePanel
            contextUsed={props.contextTokens}
            contextLimit={currentModel?.limit?.context}
            estimated={props.contextEstimated}
            usage={props.usage}
            canCompact={!props.disabled && props.canActOnSession}
            busy={props.busy}
            onClose={() => setUsageOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
