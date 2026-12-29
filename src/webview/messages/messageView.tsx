import { type ChatState, type UiMessage, type UiNotice, type UiUserMessage } from "../../shared/chatReducer";

import { useContext } from "preact/hooks";
import { anotherModelMayHelp } from "../../shared/freeModels";
import type { ActionId } from "../../shared/protocol";
import { FileTypeIcon } from "../fileIcons";
import { useT } from "../i18n";
import { IconError, IconInfo, IconStop, IconRefresh, IconRevert, IconSelection, IconWarning } from "../icons";

import { OpenModelsContext } from "../subagents";
import { post } from "../vscode";

export function MessageView({
  message,
  state,
  grouped,
  showStatus = true,
  searchQuery = "",
  filteredOut = false,
}: {
  message: UiMessage;
  state: ChatState;
  grouped: boolean;
  showStatus?: boolean;
  searchQuery?: string;
  filteredOut?: boolean;
}) {
  const t = useT();
  const hidden = filteredOut ? " filtered-out" : "";
  if (message.kind === "user") {
    const sessionId = state.sessionId;
    return (
      <article class={`msg user${hidden}`} aria-label={t("you")} data-message-id={message.id}>
        <div class="turn-actions">
          <CopyButton class="copy-prompt" label={t("copyPrompt")} text={() => message.text} />
          <button
            type="button"
            class="icon-button regenerate-turn tooltip-host"
            data-tooltip={state.busy ? t("regenerateTurnBusy") : t("regenerateTurn")}
            aria-label={t("regenerateTurn")}
            disabled={!sessionId || state.busy}
            onClick={() => regenerate(sessionId, message)}
          >
            <IconRefresh />
          </button>
          <button
            type="button"
            class="icon-button revert-turn tooltip-host"
            data-tooltip={state.busy ? t("revertTurnBusy") : t("revertTurn")}
            aria-label={t("revertTurn")}
            disabled={!sessionId || state.busy}
            onClick={() => sessionId && post({ type: "revertTo", sessionId, messageID: message.id, text: message.text })}
          >
            <IconRevert />
          </button>
        </div>
        <div class="bubble">
          <div class="user-text">
            <Highlight text={message.text} query={searchQuery} />
          </div>
          {message.files.length > 0 && (
            <ul class="chips" aria-label={t("context")}>
              {message.files.map((f) => {
                // Older/foreign payloads may lack a location; render the chip instead of crashing.
                const uri = f.uri ?? "";
                const name = f.name ?? (uri ? fileNameOf(uri) : "");
                // Only project files carry a `file:` location that the host can open; inline
                // attachments from history have no on-disk copy and stay plain text.
                const openable = uri.startsWith("file:");
                const open = () => {
                  if (openable) post({ type: "openAttachment", uri });
                };
                return (
                  <li class="chip readonly" key={uri || name} title={uri || name}>
                    <span
                      class="chip-open"
                      data-openable={openable ? "true" : "false"}
                      role={openable ? "button" : undefined}
                      tabIndex={openable ? 0 : undefined}
                      aria-label={openable ? `${t("openFile")}: ${name}` : undefined}
                      onClick={open}
                      onKeyDown={(e) => {
                        if (openable && e.key === "Enter") {
                          e.preventDefault();
                          open();
                        }
                      }}
                    >
                      {uri.includes("?start=") ? <IconSelection /> : <FileTypeIcon path={name || uri} />}
                      <span>{name}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </article>
    );
  }
  if (message.kind === "notice") return <NoticeView notice={message} state={state} filteredOut={filteredOut} />;
  return (
    <AssistantView
      message={message}
      state={state}
      grouped={grouped}
      showStatus={showStatus}
      searchQuery={searchQuery}
      filteredOut={filteredOut}
    />
  );
}

/** "Shell exited with 0", "Shell timed out"…: how a finished `!command` ended. */
function shellEnding(notice: UiNotice, t: ReturnType<typeof useT>): string {
  if (notice.backgroundState === "timeout") return t("shellTimedOut");
  if (notice.backgroundState === "killed") return t("shellKilled");
  return /^-?\d+$/.test(notice.text) ? t("shellExited", notice.text) : t("userShell");
}

/** Ask the same thing again: the turn is removed from the history and its prompt sent once more. */
function regenerate(sessionId: string | null, message: UiUserMessage): void {
  if (!sessionId) return;
  post({
    type: "regenerate",
    sessionId,
    messageID: message.id,
    text: message.text,
    attachments: message.files
      .filter((f) => !!f.uri)
      .map((f) => ({ uri: f.uri, name: f.name ?? fileNameOf(f.uri), kind: "file" as const })),
  });
}

/** The prompt a failed or interrupted reply belongs to, while it is still the last one. */
function promptToRetry(state: ChatState, notice: UiNotice): UiUserMessage | undefined {
  if (state.busy || !state.sessionId || (notice.code !== "failed" && notice.code !== "interrupted")) return undefined;
  const last = state.messages.filter((m): m is UiUserMessage => m.kind === "user").at(-1);
  return last && state.messages.indexOf(last) < state.messages.indexOf(notice) ? last : undefined;
}

/** Points where something changed for the rest of the chat: a rule with their name, not a message. */
const MARKERS = new Set<UiNotice["code"]>(["compaction", "compacting", "agent", "model"]);

function NoticeView({ notice, state, filteredOut = false }: { notice: UiNotice; state: ChatState; filteredOut?: boolean }) {
  const t = useT();
  const openModels = useContext(OpenModelsContext);
  const retry = promptToRetry(state, notice);
  let text = notice.text;
  if (notice.code === "interrupted") text = t("interrupted");
  else if (notice.code === "failed") text = `${t("failedResponse")}${notice.text ? `: ${notice.text}` : "."}`;
  else if (notice.code === "agent") text = t("agentSwitched", notice.text);
  else if (notice.code === "model") text = t("modelSwitched", notice.text);
  else if (notice.code === "compaction") text = t("compacted");
  else if (notice.code === "compacting") text = t("compacting");
  else if (notice.code === "compactionFailed") text = `${t("compactionFailed")}${notice.text ? `: ${notice.text}` : "."}`;
  else if (notice.code === "userShell") text = `${t("userShell")}: ${notice.text}`;
  else if (notice.code === "shell") text = shellEnding(notice, t);
  else if (notice.code === "backgroundResult") text = t(notice.level === "error" ? "backgroundResultFailed" : "backgroundResult");
  else if (notice.code === "syntheticNotice") text = t(notice.autoResume ? "syntheticAutoResume" : "syntheticNotice");
  const Icon =
    notice.code === "interrupted" ? IconStop : notice.level === "error" ? IconError : notice.level === "warning" ? IconWarning : IconInfo;
  const providerHint = notice.code === "failed" && /api key|auth|credential|provider|unauthori|401/i.test(notice.text);
  return (
    <div
      class={`notice ${notice.level}${MARKERS.has(notice.code) ? " marker" : ""}${notice.code === "interrupted" ? " quiet" : ""}${filteredOut ? " filtered-out" : ""}`}
      role={notice.level === "error" ? "alert" : "status"}
    >
      {!MARKERS.has(notice.code) && <Icon />}
      <span>{text}</span>
      {notice.code === "backgroundResult" && (
        <span class="notice-detail">
          {notice.command && <code title={notice.command}>{notice.command}</code>}
          {notice.text && <span>{notice.text}</span>}
          {notice.detail && (
            <details>
              <summary>{t("details")}</summary>
              <pre>{notice.detail}</pre>
            </details>
          )}
        </span>
      )}
      {notice.code === "userShell" && notice.shellId && (
        <span class="notice-actions">
          <button
            type="button"
            class="link-button"
            aria-label={`${t("cancelJob")}: ${notice.text}`}
            onClick={() => post({ type: "stopShell", id: notice.shellId! })}
          >
            {t("cancelJob")}
          </button>
        </span>
      )}
      {notice.code === "shell" && (
        <span class="notice-detail">
          {notice.command && <code title={notice.command}>{notice.command}</code>}
          {notice.detail && (
            <details>
              <summary>{t("shellOutput")}</summary>
              <pre>{notice.detail}</pre>
            </details>
          )}
        </span>
      )}
      {notice.code === "syntheticNotice" && (
        <span class="notice-detail">
          <span>{notice.text}</span>
          {notice.detail && (
            <details>
              <summary>{t("details")}</summary>
              <pre>{notice.detail}</pre>
            </details>
          )}
        </span>
      )}
      {(notice.code === "failed" || retry) && (
        <span class="notice-actions">
          {retry && (
            <button type="button" class="link-button" title={t("regenerateTurn")} onClick={() => regenerate(state.sessionId, retry)}>
              {t("action.retry")}
            </button>
          )}
          {notice.code === "failed" && providerHint && <ActionButton id="login" />}
          {notice.code === "failed" && openModels && anotherModelMayHelp(notice.text) && (
            <button type="button" class="link-button" onClick={openModels}>
              {t("action.changeModel")}
            </button>
          )}
          {notice.code === "failed" && <ActionButton id="showLogs" />}
        </span>
      )}
    </div>
  );
}

export function ActionButton({ id }: { id: ActionId }) {
  const t = useT();
  return (
    <button type="button" class="link-button" onClick={() => post({ type: "action", id })}>
      {t(`action.${id}`)}
    </button>
  );
}

import { AssistantView } from "./assistant";
import { CopyButton } from "./copyButton";

import { fileNameOf, Highlight } from "./text";
