import { useEffect, useRef } from "preact/hooks";

import type { McpServerInfo, SavedPermission } from "../shared/workspaceTools";

import { isolateKeys } from "./env";
import { useT } from "./i18n";
import { IconClose, IconTrash } from "./icons";
import { post } from "./vscode";

/** `undefined` while loading; `null` when this server cannot list them. */
export interface ToolsData {
  mcp?: McpServerInfo[] | null;
  permissions?: SavedPermission[] | null;
}

const STATUS_KEY = {
  connected: "mcpConnected",
  pending: "mcpPending",
  disabled: "mcpDisabled",
  failed: "mcpFailed",
  needs_auth: "mcpNeedsAuth",
} as const;

/**
 * Header dialog for the connected folder's MCP servers (with their connection state) and the
 * permission rules saved by **Always allow**, which can be revoked here.
 */
export function ToolsPanel(props: { data: ToolsData; onClose: () => void }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    post({ type: "toolsPanel" });
    const outside = (e: MouseEvent) => {
      const target = e.target as Element;
      if (ref.current?.contains(target) || target.closest?.(".tools-trigger")) return;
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
  const { mcp, permissions } = props.data;
  return (
    <div
      class="tools-panel"
      ref={ref}
      role="dialog"
      tabIndex={-1}
      aria-label={t("toolsPanel")}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          props.onClose();
          return;
        }
        isolateKeys(e);
      }}
    >
      <div class="tools-panel-header">
        <strong>{t("toolsPanel")}</strong>
        <button type="button" class="icon-button" aria-label={t("close")} onClick={props.onClose}>
          <IconClose />
        </button>
      </div>
      <section aria-label={t("mcpServers")}>
        <h3>{t("mcpServers")}</h3>
        {mcp === undefined ? (
          <p class="usage-note">{t("toolsLoading")}</p>
        ) : mcp === null ? (
          <p class="usage-note">{t("mcpUnavailable")}</p>
        ) : mcp.length === 0 ? (
          <p class="usage-note">{t("mcpNone")}</p>
        ) : (
          <ul class="tools-list">
            {mcp.map((server) => {
              const connected = server.status === "connected";
              return (
                <li key={server.name} class={`mcp-${server.status}`}>
                  <span class={`mcp-dot ${server.status}`} aria-hidden="true" />
                  <div class="tools-row-text">
                    <span class="tools-row-title">{server.title ?? server.name}</span>
                    <span class="tools-row-detail" title={server.error}>
                      {t(STATUS_KEY[server.status])}
                      {server.error ? ` · ${server.error}` : ""}
                    </span>
                  </div>
                  <button
                    type="button"
                    class="secondary compact"
                    disabled={server.status === "pending"}
                    aria-label={`${t(connected ? "mcpDisconnect" : "mcpConnect")}: ${server.title ?? server.name}`}
                    onClick={() => post({ type: "setMcpConnected", server: server.name, connected: !connected })}
                  >
                    {t(connected ? "mcpDisconnect" : "mcpConnect")}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p class="usage-note tools-hint">{t("mcpHint")}</p>
      </section>
      <section aria-label={t("savedPermissions")}>
        <h3>{t("savedPermissions")}</h3>
        {permissions === undefined ? (
          <p class="usage-note">{t("toolsLoading")}</p>
        ) : permissions === null ? (
          <p class="usage-note">{t("savedPermissionsUnavailable")}</p>
        ) : permissions.length === 0 ? (
          <p class="usage-note">{t("savedPermissionsNone")}</p>
        ) : (
          <ul class="tools-list">
            {permissions.map((rule) => (
              <li key={rule.id}>
                <div class="tools-row-text">
                  <span class="tools-row-title">{rule.action}</span>
                  <code class="tools-row-detail" title={rule.resource}>
                    {rule.resource || "*"}
                  </code>
                </div>
                <button
                  type="button"
                  class="icon-button tooltip-host tooltip-above"
                  data-tooltip={t("revokePermission")}
                  aria-label={`${t("revokePermission")}: ${rule.action} ${rule.resource || "*"}`}
                  onClick={() => post({ type: "removeSavedPermission", id: rule.id })}
                >
                  <IconTrash />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
