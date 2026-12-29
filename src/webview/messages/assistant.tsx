import { createContext } from "preact";
import { useContext } from "preact/hooks";

import { type ChatState, type TextPart, type UiAssistantMessage } from "../../shared/chatReducer";

import { useT } from "../i18n";
import { IconChevron, IconError, IconWarning } from "../icons";

export function AssistantView({
  message,
  state,
  grouped,
  showStatus = true,
  searchQuery = "",
  filteredOut = false,
}: {
  message: UiAssistantMessage;
  state: ChatState;
  grouped: boolean;
  showStatus?: boolean;
  searchQuery?: string;
  filteredOut?: boolean;
}) {
  const t = useT();
  return (
    <article
      class={`msg assistant${grouped ? " grouped" : ""}${filteredOut ? " filtered-out" : ""}`}
      aria-label={t("assistant")}
      aria-busy={!message.done}
      data-message-id={message.id}
    >
      {message.parts.map((p) =>
        p.kind === "tool" ? (
          <ToolCard key={p.key} part={p} state={state} searchQuery={searchQuery} />
        ) : p.kind === "reasoning" ? (
          <Reasoning key={p.key} part={p} searchQuery={searchQuery} />
        ) : (
          <SearchableMarkdown key={p.key} text={p.text} query={searchQuery} />
        ),
      )}
      {showStatus && <AssistantStatus message={message} typing={message.parts.length === 0} />}
      <div class="turn-actions assistant-actions">
        <CopyButton
          class="copy-response"
          label={t("copyResponse")}
          disabled={!message.done || message.parts.length === 0}
          text={() => visibleResponseText(message)}
        />
      </div>
    </article>
  );
}

/** Retry/error feedback and the waiting indicator, shared by whole and split assistant messages. */
export function AssistantStatus({
  message,
  typing,
  filteredOut = false,
}: {
  message: UiAssistantMessage;
  typing?: boolean;
  filteredOut?: boolean;
}) {
  const t = useT();
  const hidden = filteredOut ? " filtered-out" : "";
  return (
    <>
      {typing && !message.done && (
        <div class={`typing${hidden}`} aria-label={t("thinking")}>
          <span />
          <span />
          <span />
        </div>
      )}
      {message.retry && (
        <div class={`notice warning${hidden}`} role="status">
          <IconWarning />
          {t("retrying", message.retry.attempt, message.retry.message)}
        </div>
      )}
      {message.error && (
        <div class={`notice error${hidden}`} role="alert">
          <IconError />
          <span>{message.error.message}</span>
        </div>
      )}
    </>
  );
}

/** True inside a step that holds nothing but thoughts: opening it already asked for them. */
export const ThoughtsOpenContext = createContext(false);

export function Reasoning({ part, searchQuery = "" }: { part: TextPart; searchQuery?: string }) {
  const t = useT();
  const open = useContext(ThoughtsOpenContext);
  const matches = !!searchQuery && part.text.toLowerCase().includes(searchQuery);
  if (!part.text.trim() && part.done) return null;
  const title = part.done ? thoughtTitle(part.text) : undefined;
  // A thought of one sentence is all in its title: there is nothing to open.
  if (title && part.text.trim().replace(/[.:。：]+$/, "") === title)
    return (
      <div class="reasoning whole">
        <SearchableMarkdown text={part.text} query={searchQuery} />
      </div>
    );
  return (
    <details class="reasoning" open={matches || (open && part.done)}>
      <summary>
        {part.done ? (
          <>
            {/* Open, the text right below starts with its title. */}
            <span class="reasoning-title" title={title}>
              {title ?? t("thoughts")}
            </span>
            <span class="reasoning-open">{t("thoughts")}</span>
          </>
        ) : (
          <span class="shimmer">{t("thinking")}…</span>
        )}
        <IconChevron class="chevron" />
      </summary>
      <SearchableMarkdown text={part.text} query={searchQuery} />
    </details>
  );
}

import { thoughtTitle } from "../work";
import { CopyButton } from "./copyButton";
import { SearchableMarkdown, visibleResponseText } from "./text";
import { ToolCard } from "./tools";
