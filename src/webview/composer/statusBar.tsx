import type { ModelInfo } from "../../shared/api";
import { useEffect, useState } from "preact/hooks";

import { ContextMeter } from "../contextMeter";
import { UsagePanel, type UsageData } from "../usagePanel";
import { useT } from "../i18n";
import { IconCompact, IconFolder, IconFork, IconShield } from "../icons";
import { post } from "../vscode";

export function StatusBar(props: {
  busy: boolean;
  /** A background shell is still running; say so instead of showing the idle drop hint. */
  waitingShell?: boolean;
  disabled: boolean;
  text: string;
  autoApprove: boolean;
  onToggleAutoApprove: (enabled: boolean) => void;
  /** A session is loaded and idle, so session-level actions (fork, compact) can be requested. */
  canActOnSession: boolean;
  contextTokens?: number;
  contextEstimated?: boolean;
  cost?: number;
  currentModel?: ModelInfo;
  usage?: UsageData;
  /** Bumped to open the usage panel from elsewhere (the "What's new" card). */
  openUsageToken?: number;
}) {
  const { text, currentModel } = props;
  const t = useT();
  const [usageOpen, setUsageOpen] = useState(false);
  const toggleUsage = props.usage ? () => setUsageOpen((open) => !open) : undefined;
  useEffect(() => {
    if (props.openUsageToken && props.usage) setUsageOpen(true);
  }, [props.openUsageToken]);
  return (
    <div class="drop-hint">
      <button
        type="button"
        class="icon-button tooltip-host tooltip-above"
        data-tooltip={t("pickFiles")}
        aria-label={t("pickFiles")}
        disabled={props.disabled}
        onClick={() => post({ type: "pickFiles" })}
      >
        <IconFolder />
      </button>
      <span class={props.waitingShell ? "drop-hint-waiting" : undefined} role={props.waitingShell ? "status" : undefined}>
        {props.waitingShell ? t("waitingForShellHint") : props.busy && text.trim() ? t("queueHint") : t("dropFilesHint")}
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
        <button
          type="button"
          class="icon-button compact tooltip-host tooltip-above"
          data-tooltip={props.busy ? t("compactBusy") : t("compactTooltip")}
          aria-label={t("compactConversation")}
          disabled={props.disabled || !props.canActOnSession}
          onClick={() => post({ type: "compact" })}
        >
          <IconCompact />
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
            onClose={() => setUsageOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
