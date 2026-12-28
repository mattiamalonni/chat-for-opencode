import { isImeKey } from "../shared/keys";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";

import type { ArchivedSession, SessionLayout, SessionSummary } from "../shared/protocol";
import { groupSessions, type SessionGroupId } from "../shared/sessionGroups";
import type { Strings } from "../shared/strings";

import { isolateKeys } from "./env";
import { useT } from "./i18n";
import {
  IconArchive,
  IconChevron,
  IconEdit,
  IconMenu,
  IconPlus,
  IconRestore,
  IconSearch,
  IconSidebar,
  IconTrash,
  IconWarning,
} from "./icons";

import { post } from "./vscode";
import { jobKey } from "./jobs";

/** Pages a filter without a match reads by itself; the button at the end of the list goes further. */
const MAX_FILTER_PAGES = 10;

let relativeFormatter: Intl.RelativeTimeFormat | undefined;
let relativeFormatterLang: string | undefined;
function relativeTime(ts: number): string {
  const diff = Date.now() - ts;
  // Intl formatter construction is expensive; building one per session row per render is waste.
  const lang = document.documentElement.lang || undefined;
  if (!relativeFormatter || relativeFormatterLang !== lang) {
    relativeFormatter = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
    relativeFormatterLang = lang;
  }
  const rtf = relativeFormatter;
  const mins = Math.round(diff / 60_000);
  if (mins < 60) return rtf.format(-mins, "minute");
  const hours = Math.round(mins / 60);
  if (hours < 24) return rtf.format(-hours, "hour");
  return rtf.format(-Math.round(hours / 24), "day");
}

const TIME_FORMATS: Partial<Record<SessionGroupId, Intl.DateTimeFormatOptions>> = {
  yesterday: { hour: "numeric", minute: "2-digit" },
  week: { weekday: "short", hour: "numeric", minute: "2-digit" },
  older: { day: "numeric", month: "short", year: "numeric" },
};
const timeFormatters = new Map<string, Intl.DateTimeFormat>();
/** The heading already says "Yesterday": a row under it adds the detail, not the same word again. */
function groupTime(ts: number, group: SessionGroupId): string {
  const options = TIME_FORMATS[group];
  if (!options) return relativeTime(ts);
  const lang = document.documentElement.lang || undefined;
  const key = `${lang}:${group}`;
  let formatter = timeFormatters.get(key);
  if (!formatter) timeFormatters.set(key, (formatter = new Intl.DateTimeFormat(lang, options)));
  return formatter.format(ts);
}

const GROUP_LABELS: Record<SessionGroupId, keyof Strings> = {
  active: "sessionsActive",
  today: "sessionsToday",
  yesterday: "sessionsYesterday",
  week: "sessionsWeek",
  older: "sessionsOlder",
};

/**
 * `menu` is the drop-down under the header, with one-line rows. `side` (a column) and `drawer` (its
 * narrow-view form) share the vertical look with two-line rows. All have the search on top, rows
 * grouped by date and the commands in a footer.
 */
export type SessionListVariant = "menu" | "side" | "drawer";

export function SessionList(props: {
  variant: SessionListVariant;
  onLayoutChange: (layout: SessionLayout) => void;
  sessions: SessionSummary[];
  /** Archived sessions, filled by the host when the archive view asks for them. */
  archived?: ArchivedSession[];
  currentId: string | null;
  hasMore: boolean;
  onLoadMore: () => void;
  onClose: () => void;
  /** A chat was picked or started: the menu or drawer closes and the composer gets the focus. */
  onSelect?: (id?: string) => void;
}) {
  const t = useT();
  const vertical = props.variant !== "menu";
  const [confirm, setConfirm] = useState<string | undefined>();
  const [renaming, setRenaming] = useState<string | undefined>();
  const [draft, setDraft] = useState("");
  const [filter, setFilter] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef(new Map<string, HTMLButtonElement>());
  const filterTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The dialog opens with focus in the filter, so arrow keys must work from there too. Track whether
  // a row has already been focused: the first Down from the filter highlights the first row.
  const rowFocused = useRef(false);
  const [archiveView, setArchiveView] = useState(false);
  // Restored or deleted archive rows disappear at once; the host's next list is authoritative.
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setRemoved(new Set()), [props.archived]);
  const archivedRows = useMemo(() => (props.archived ?? []).filter((s) => !removed.has(s.id)), [props.archived, removed]);
  // The column stays open for hours: refresh its relative times and date sections by itself.
  const [minute, setMinute] = useState(0);
  useEffect(() => {
    if (!vertical) return;
    const timer = setInterval(() => setMinute((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, [vertical]);
  const groups = useMemo((): Array<{ id: SessionGroupId; items: Array<SessionSummary | ArchivedSession> }> => {
    const needle = filter.trim().toLowerCase();
    const rows: Array<SessionSummary | ArchivedSession> = archiveView ? archivedRows : props.sessions;
    const matches = rows.filter((s) =>
      `${s.title || t("untitled")} ${"folder" in s ? (s.folder ?? "") : ""}`.toLowerCase().includes(needle),
    );
    return groupSessions(matches);
  }, [archiveView, archivedRows, props.sessions, filter, t, minute]);
  // Rows in display order, so the arrow keys follow what is on screen.
  const visible = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const filterPages = useRef(0);
  useEffect(() => {
    if (archiveView || !filter.trim() || visible.length > 0 || !props.hasMore || filterPages.current >= MAX_FILTER_PAGES) return;
    filterPages.current++;
    props.onLoadMore();
    // Only a new page asks for the next one: typing has its own timer.
  }, [props.sessions]);
  const toggleArchiveView = () => {
    const next = !archiveView;
    setArchiveView(next);
    setConfirm(undefined);
    setRenaming(undefined);
    setActiveIndex(0);
    if (next) post({ type: "listArchivedSessions" });
    filterRef.current?.focus();
  };
  const dropArchived = (id: string) => setRemoved((prev) => new Set(prev).add(id));
  const focusRow = (index: number) => {
    if (visible.length === 0) return;
    const next = Math.min(visible.length - 1, Math.max(0, index));
    setActiveIndex(next);
    const id = visible[next]?.id;
    if (id) itemRefs.current.get(id)?.focus();
  };
  // Focus synchronously: a shortcut can reopen the list immediately after the composer took focus,
  // and a deferred effect would let Escape land in the composer instead of the filter.
  useLayoutEffect(() => {
    // The column is part of the page, not something the user just opened: the app moves focus there.
    if (props.variant !== "side") filterRef.current?.focus();
    return () => {
      if (filterTimer.current) clearTimeout(filterTimer.current);
    };
  }, []);
  // Keep the open chat in view in the column, e.g. after switching from the palette search.
  useEffect(() => {
    if (vertical && props.currentId) itemRefs.current.get(props.currentId)?.scrollIntoView({ block: "nearest" });
  }, [props.currentId, vertical]);
  // Inline forms replace their focused button; return focus to the dialog so Escape keeps working.
  const closeInline = () => {
    setRenaming(undefined);
    setConfirm(undefined);
    ref.current?.focus();
  };
  const saveRename = () => {
    if (!renaming) return;
    const title = draft.trim();
    if (title) post({ type: "renameSession", id: renaming, title });
    closeInline();
  };
  const layoutLabel = t(vertical ? "sessionsToMenu" : "sessionsToSide");
  // The rows scroll: a CSS tooltip inside them would be cut off, so they use the native one.
  const rowAction = (label: string) => ({ class: "icon-button", title: label });
  const renderRow = (s: SessionSummary | ArchivedSession, i: number, group: SessionGroupId) => (
    <li key={s.id} class={s.id === props.currentId ? "current" : ""}>
      {renaming === s.id ? (
        <div class="rename" role="group" aria-label={t("renameSession")}>
          <div class="inline-message">
            <IconEdit class="inline-icon" />
            <span class="inline-question">{t("renameSession")}</span>
          </div>
          <input
            type="text"
            class="rename-input"
            aria-label={t("sessionTitle")}
            value={draft}
            autoFocus
            onInput={(e) => setDraft((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => {
              isolateKeys(e);
              // Enter and Escape belong to the input method while it composes a word.
              if (isImeKey(e)) return;
              if (e.key === "Enter") {
                e.preventDefault();
                saveRename();
              } else if (e.key === "Escape") {
                e.preventDefault();
                // The list is drawn again before the key reaches it: it would find nothing open and close.
                e.stopPropagation();
                closeInline();
              }
            }}
          />
          <div class="inline-actions">
            <button type="button" class="primary compact" onClick={saveRename}>
              {t("save")}
            </button>
            <button type="button" class="secondary compact" onClick={closeInline}>
              {t("cancel")}
            </button>
          </div>
        </div>
      ) : confirm === s.id ? (
        <div class="confirm" role="group" aria-label={`${t("confirmDelete")}: ${s.title || t("untitled")}`}>
          <div class="inline-message">
            <IconWarning class="inline-icon" />
            <div class="inline-text">
              <span class="inline-question">{t("confirmDelete")}</span>
              <span class="inline-session" title={s.title || t("untitled")}>
                {s.title || t("untitled")}
              </span>
            </div>
          </div>
          <div class="inline-actions">
            <button
              type="button"
              class="primary danger compact"
              onClick={() => {
                post({ type: "deleteSession", id: s.id });
                if (archiveView) dropArchived(s.id);
                closeInline();
              }}
            >
              {t("deleteSession")}
            </button>
            <button type="button" class="secondary compact" onClick={closeInline} autoFocus>
              {t("cancel")}
            </button>
          </div>
        </div>
      ) : (
        <>
          <button
            type="button"
            ref={(el) => {
              if (el) itemRefs.current.set(s.id, el);
              else itemRefs.current.delete(s.id);
            }}
            class="session-item"
            title={`${s.title || t("untitled")}\n${new Date(s.updated).toLocaleString()}`}
            aria-current={s.id === props.currentId}
            onFocus={() => {
              rowFocused.current = true;
              setActiveIndex(i);
            }}
            onClick={() => {
              post({ type: "selectSession", id: s.id });
              props.onSelect?.(s.id);
            }}
          >
            {"busy" in s && (s.busy || s.waiting || s.needsInput || s.error) && (
              <span
                class={`status-dot session-busy ${s.needsInput || s.waiting ? "waiting" : s.error ? "error" : "running"}`}
                aria-hidden="true"
              />
            )}
            <span class="session-name">
              {s.title || t("untitled")}
              {"folder" in s && s.folder && <span class="session-folder">{s.folder}</span>}
            </span>
            <span class="session-time">
              {!("busy" in s)
                ? groupTime(s.updated, group)
                : s.needsInput
                  ? t("needsInput")
                  : s.error
                    ? t(s.error === "interrupted" ? "interrupted" : "failed")
                    : s.busy
                      ? t("running")
                      : s.waiting
                        ? t(s.waitingJob ? jobKey(s.waitingJob) : "waitingForShell")
                        : groupTime(s.updated, group)}
            </span>
          </button>
          <span class="session-actions">
            {archiveView ? (
              <button
                type="button"
                {...rowAction(t("restoreSession"))}
                aria-label={`${t("restoreSession")}: ${s.title || t("untitled")}`}
                onClick={() => {
                  post({ type: "archiveSession", id: s.id, archived: false });
                  dropArchived(s.id);
                }}
              >
                <IconRestore />
              </button>
            ) : (
              <button
                type="button"
                {...rowAction(t("archiveSession"))}
                aria-label={`${t("archiveSession")}: ${s.title || t("untitled")}`}
                onClick={() => post({ type: "archiveSession", id: s.id, archived: true })}
              >
                <IconArchive />
              </button>
            )}
            {!archiveView && (
              <button
                type="button"
                {...rowAction(t("renameSession"))}
                aria-label={`${t("renameSession")}: ${s.title || t("untitled")}`}
                onClick={() => {
                  setConfirm(undefined);
                  setDraft(s.title);
                  setRenaming(s.id);
                }}
              >
                <IconEdit />
              </button>
            )}
            <button
              type="button"
              {...rowAction(t("deleteSession"))}
              aria-label={`${t("deleteSession")}: ${s.title || t("untitled")}`}
              onClick={() => setConfirm(s.id)}
            >
              <IconTrash />
            </button>
          </span>
        </>
      )}
    </li>
  );
  // The rarely used commands sit in a footer at the bottom, so their tooltips open upwards.
  const command = "icon-button tooltip-host tooltip-above";
  const layoutButton = (
    <button
      type="button"
      class={`${command} session-layout-toggle`}
      data-tooltip={layoutLabel}
      aria-label={layoutLabel}
      onClick={() => props.onLayoutChange(vertical ? "menu" : "side")}
    >
      {vertical ? <IconMenu /> : <IconSidebar />}
    </button>
  );
  const deleteAllButton = props.sessions.length > 0 && (
    <button
      type="button"
      class={`${command} session-delete-all`}
      data-tooltip={t("deleteAllSessions")}
      aria-label={t("deleteAllSessions")}
      onClick={() => post({ type: "deleteAllSessions" })}
    >
      <IconTrash />
    </button>
  );
  const filterInput = (
    <input
      ref={filterRef}
      type="search"
      class="session-filter"
      aria-label={t("filterSessions")}
      placeholder={t("filterSessions")}
      value={filter}
      onInput={(e) => {
        const value = (e.currentTarget as HTMLInputElement).value;
        setFilter(value);
        setActiveIndex(0);
        filterPages.current = 0;
        if (filterTimer.current) clearTimeout(filterTimer.current);
        // Read another page, then keep going until a match appears; the loaded titles are filtered locally.
        if (value.trim()) filterTimer.current = setTimeout(() => props.onLoadMore(), 250);
      }}
      onFocus={() => {
        rowFocused.current = false;
        setActiveIndex(0);
      }}
      onKeyDown={(e) => {
        // `isolateKeys` would swallow ↑/↓ here and the dialog handler would never see them.
        if (!isImeKey(e) && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
          e.preventDefault();
          e.stopPropagation();
          focusRow(rowFocused.current ? activeIndex + (e.key === "ArrowDown" ? 1 : -1) : activeIndex);
          return;
        }
        isolateKeys(e);
      }}
    />
  );
  let index = 0;
  return (
    <div
      class={`session-list ${props.variant}`}
      ref={ref}
      role={props.variant === "side" ? "complementary" : "dialog"}
      tabIndex={-1}
      aria-label={t("sessions")}
      onKeyDown={(e) => {
        if (isImeKey(e)) return;
        if (e.key === "Escape") {
          e.stopPropagation();
          if (renaming || confirm) closeInline();
          // The column does not close, so Escape first undoes the filter, then leaves the list.
          else if (props.variant === "side" && filter) setFilter("");
          else props.onClose();
          return;
        }
        // Roving focus: ↑/↓ walk the filtered rows, Enter activates the focused button.
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          focusRow(activeIndex + (e.key === "ArrowDown" ? 1 : -1));
        }
      }}
    >
      <div class="session-header">
        {archiveView ? (
          <button type="button" class="session-new session-back" onClick={toggleArchiveView}>
            <IconChevron class="flip" /> {t("archivedSessions")}
          </button>
        ) : (
          // The menu opens right under the header, which already has this button.
          vertical && (
            <button
              type="button"
              class="session-new"
              onClick={() => {
                post({ type: "newSession" });
                props.onSelect?.();
              }}
            >
              <IconPlus /> {t("newSession")}
            </button>
          )
        )}
        <label class="session-search">
          <IconSearch />
          {filterInput}
        </label>
      </div>
      <div class="session-scroll">
        {visible.length === 0 && (
          <div class="empty">
            {archiveView && !props.archived
              ? t("toolsLoading")
              : filter.trim()
                ? t("noSessionMatch", filter.trim())
                : t(archiveView ? "noArchivedSessions" : "noSessions")}
          </div>
        )}
        {groups.map((group) => (
          <section key={group.id} class="session-group">
            <h3 class="session-group-title" id={`session-group-${group.id}`}>
              {t(GROUP_LABELS[group.id])}
            </h3>
            <ul aria-labelledby={`session-group-${group.id}`}>{group.items.map((s) => renderRow(s, index++, group.id))}</ul>
          </section>
        ))}
        {!archiveView && props.hasMore && (
          <button type="button" class="session-more" onClick={props.onLoadMore}>
            {t("loadMoreSessions")}
          </button>
        )}
      </div>
      {!archiveView && (
        <div class="session-footer">
          <button type="button" class="session-archive-open" aria-label={t("showArchivedSessions")} onClick={toggleArchiveView}>
            <IconArchive /> {t("archivedSessions")}
          </button>
          {layoutButton}
          {deleteAllButton}
        </div>
      )}
    </div>
  );
}
