import { useEffect, useRef } from "preact/hooks";

import type { FolderInfo } from "../shared/protocol";

import { isolateKeys } from "./env";
import { useT } from "./i18n";
import { IconChevron, IconClose, IconCompact, IconDownload, IconHistory, IconPlus, IconRefresh, IconSearch, IconSidebar } from "./icons";

import { MoreMenu } from "./moreMenu";
import { Picker } from "./picker";
import { post } from "./vscode";

export function Header(props: {
  title: string;
  folders: { list: FolderInfo[]; active?: string };
  showSessions: boolean;
  /** The session list is a column: the trigger shows and hides it instead of opening a menu. */
  sideSessions: boolean;
  onToggleSessions: () => void;
  onExport: () => void;
  onSync: () => void;
  /** Ask the server to compact the open session. */
  onCompact: () => void;
  /** A session is loaded, idle and connected, so it can be compacted. */
  canCompact: boolean;
  /** The session is running; the compact button explains why it is disabled. */
  busy: boolean;
  onNewSession: () => void;
  syncing: boolean;
  searchOpen: boolean;
  onToggleSearch: () => void;
  onCloseSearch: () => void;
  searchFocusToken: number;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  searchCount: number;
  activeMatch: number;
  matchCount: number;
  onNavigateMatch: (direction: number) => void;
}) {
  const t = useT();
  const results = props.searchCount === 1 ? t("searchResultsOne") : t("searchResults", props.searchCount);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (props.searchOpen) searchRef.current?.focus();
  }, [props.searchOpen]);
  // Cmd/Ctrl+F re-focuses and selects the query even when the search was already open.
  useEffect(() => {
    if (props.searchOpen && props.searchFocusToken > 0) {
      searchRef.current?.focus();
      searchRef.current?.select();
    }
  }, [props.searchFocusToken]);
  return (
    <header class="header">
      <button
        type="button"
        class={`session-button session-toggle${props.sideSessions ? " side" : ""}`}
        aria-haspopup={props.sideSessions ? undefined : "true"}
        aria-expanded={props.showSessions}
        aria-label={`${t("sessions")}: ${props.title}`}
        onClick={props.onToggleSessions}
      >
        {props.sideSessions ? <IconSidebar /> : <IconHistory />}
        {/* Lit only while a reply is running: at rest the title says enough. */}
        {props.busy && <span class="session-current-dot" aria-hidden="true" />}
        <span class="session-title">{props.title}</span>
        {!props.sideSessions && <IconChevron class={`session-caret${props.showSessions ? " open" : ""}`} />}
      </button>
      {props.folders.list.length > 1 && (
        <Picker
          label={t("folder")}
          class="folder"
          placement="bottom"
          items={props.folders.list.map((f) => ({ value: f.uri, label: f.name }))}
          value={props.folders.active}
          onChange={(uri) => post({ type: "selectFolder", uri })}
        />
      )}
      {/* Session actions only; extension-wide ones (tools, providers, settings) are in the view's title bar.
          Search is used all the time; syncing, compacting and exporting are not, so they share a menu and
          leave the room to the title. Starting a new session is the main action and stands apart. */}
      <div class="header-actions">
        <button
          type="button"
          class={`icon-button tooltip-host${props.searchOpen ? " active" : ""}`}
          data-tooltip={t("searchMessages")}
          aria-label={t("searchMessages")}
          aria-expanded={props.searchOpen}
          onClick={props.onToggleSearch}
        >
          <IconSearch />
        </button>
        <MoreMenu
          syncing={props.syncing}
          items={[
            { label: t("syncConversation"), Icon: IconRefresh, disabled: props.syncing, run: props.onSync },
            {
              label: t("compactConversation"),
              detail: props.busy ? t("compactBusy") : t("compactTooltip"),
              Icon: IconCompact,
              disabled: !props.canCompact,
              run: props.onCompact,
            },
            { label: t("exportConversation"), Icon: IconDownload, run: props.onExport },
          ]}
        />
      </div>
      <button
        type="button"
        class="icon-button tooltip-host new-session"
        data-tooltip={t("newSession")}
        aria-label={t("newSession")}
        onClick={props.onNewSession}
      >
        <IconPlus />
      </button>
      {props.searchOpen && (
        <div class="header-search">
          <IconSearch />
          <input
            ref={searchRef}
            type="search"
            class="search-input"
            aria-label={t("searchMessages")}
            placeholder={t("searchMessagesPlaceholder")}
            value={props.searchQuery}
            onInput={(e) => props.onSearchChange((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                props.onCloseSearch();
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                props.onNavigateMatch(e.shiftKey ? -1 : 1);
                return;
              }
              isolateKeys(e);
            }}
          />
          <span class="search-count">
            {props.searchQuery.trim() && props.matchCount > 0
              ? `${t("searchMatchPosition", props.activeMatch + 1, props.matchCount)} · ${results}`
              : results}
          </span>
          <button
            type="button"
            class="icon-button"
            aria-label={t("previousMatch")}
            data-tooltip={t("previousMatch")}
            onClick={() => props.onNavigateMatch(-1)}
          >
            ↑
          </button>
          <button
            type="button"
            class="icon-button"
            aria-label={t("nextMatch")}
            data-tooltip={t("nextMatch")}
            onClick={() => props.onNavigateMatch(1)}
          >
            ↓
          </button>
          <button type="button" class="icon-button" aria-label={t("dismiss")} onClick={props.onCloseSearch}>
            <IconClose />
          </button>
        </div>
      )}
    </header>
  );
}
