import { useEffect, useRef } from "preact/hooks";

import type { FolderInfo } from "../shared/protocol";

import { isolateKeys } from "./env";
import { useT } from "./i18n";
import { IconChevron, IconClose, IconCompact, IconDownload, IconHistory, IconPlus, IconRefresh, IconSearch, IconSidebar } from "./icons";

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
          Look inside the conversation, refresh it, compact it, take it out: one group. Starting a new one is
          the main action, so it stands apart at the end. */}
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
        <button
          type="button"
          class={`icon-button tooltip-host${props.syncing ? " syncing" : ""}`}
          data-tooltip={t("syncConversation")}
          aria-label={t("syncConversation")}
          aria-busy={props.syncing}
          disabled={props.syncing}
          onClick={props.onSync}
        >
          <IconRefresh />
        </button>
        <button
          type="button"
          class="icon-button tooltip-host"
          data-tooltip={props.busy ? t("compactBusy") : t("compactTooltip")}
          aria-label={t("compactConversation")}
          disabled={!props.canCompact}
          onClick={props.onCompact}
        >
          <IconCompact />
        </button>
        <button
          type="button"
          class="icon-button tooltip-host"
          data-tooltip={t("exportConversation")}
          aria-label={t("exportConversation")}
          onClick={props.onExport}
        >
          <IconDownload />
        </button>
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
              ? `${t("searchMatchPosition", props.activeMatch + 1, props.matchCount)} · ${t("searchResults", props.searchCount)}`
              : t("searchResults", props.searchCount)}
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
