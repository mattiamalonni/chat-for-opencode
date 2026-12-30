import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import type { BrowserInfo, McpServerInfo, PluginInfo, SavedPermission } from "../shared/workspaceTools";

import { isolateKeys } from "./env";
import { useT } from "./i18n";
import { IconClose, IconRefresh, IconTrash } from "./icons";
import { post } from "./vscode";

/** `undefined` while loading; `null` when this server cannot list them. */
export interface ToolsData {
  mcp?: McpServerInfo[] | null;
  permissions?: SavedPermission[] | null;
  plugins?: PluginInfo[] | null;
  /** `null` with a server the user runs: the browser needs the bundled OpenCode. */
  browser?: BrowserInfo | null;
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
  // Layout effect: focus and the Escape listener must be in place before the first paint, or an
  // Escape pressed right after opening is lost.
  useLayoutEffect(() => {
    ref.current?.focus();
    post({ type: "toolsPanel" });
    const outside = (e: MouseEvent) => {
      const target = e.target as Element;
      if (ref.current?.contains(target)) return;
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
  const { mcp, permissions, plugins, browser } = props.data;
  // Plugin checks and updates can take a while; the next panel refresh from the host ends them.
  const [pluginsBusy, setPluginsBusy] = useState(false);
  useEffect(() => setPluginsBusy(false), [plugins]);
  const outdated = (plugins ?? []).filter((p) => p.kind === "package" && p.outdated && !p.updating).map((p) => p.name);
  const updatePlugins = (targets: string[]) => {
    setPluginsBusy(true);
    post({ type: "updatePlugins", targets });
  };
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
        <span class="tools-panel-actions">
          <button
            type="button"
            class="icon-button tooltip-host"
            data-tooltip={t("reloadConfig")}
            aria-label={t("reloadConfig")}
            onClick={() => post({ type: "reloadConfig" })}
          >
            <IconRefresh />
          </button>
          <button type="button" class="icon-button" aria-label={t("close")} onClick={props.onClose}>
            <IconClose />
          </button>
        </span>
      </div>
      <div class="tools-scroll">
        <section aria-label={t("mcpServers")}>
          <h3>
            {t("mcpServers")}
            <Count of={mcp} />
          </h3>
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
                      class={`quiet-button${connected ? "" : " accent"}`}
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
          {/* About the buttons of the rows: without rows there is nothing to explain. */}
          {mcp && mcp.length > 0 && <p class="usage-note tools-hint">{t("mcpHint")}</p>}
        </section>
        {browser && <BrowserSection browser={browser} />}
        <section aria-label={t("plugins")}>
          <div class="usage-section-header">
            <h3>
              {t("plugins")}
              <Count of={plugins} />
            </h3>
            {plugins && plugins.some((p) => p.kind === "package") && (
              <span class="tools-panel-actions">
                {outdated.length > 1 && (
                  <button type="button" class="quiet-button accent" disabled={pluginsBusy} onClick={() => updatePlugins(outdated)}>
                    {t("updateAllPlugins")}
                  </button>
                )}
                <button
                  type="button"
                  class="quiet-button"
                  disabled={pluginsBusy}
                  onClick={() => {
                    setPluginsBusy(true);
                    post({ type: "checkPlugins" });
                  }}
                >
                  {pluginsBusy ? t("toolsLoading") : t("checkPluginUpdates")}
                </button>
              </span>
            )}
          </div>
          {plugins === undefined ? (
            <p class="usage-note">{t("toolsLoading")}</p>
          ) : plugins === null ? (
            <p class="usage-note">{t("pluginsUnavailable")}</p>
          ) : plugins.length === 0 ? (
            <p class="usage-note">{t("pluginsNone")}</p>
          ) : (
            <ul class="tools-list">
              {plugins.map((plugin) => (
                <li key={`${plugin.kind}:${plugin.name}`}>
                  <span class={`mcp-dot ${plugin.status === "active" ? "connected" : "failed"}`} aria-hidden="true" />
                  <div class="tools-row-text">
                    <span class="tools-row-title" title={plugin.name}>
                      {plugin.name}
                      {plugin.version && <span class="tools-row-detail"> {plugin.version}</span>}
                    </span>
                    <span class="tools-row-detail" title={plugin.error}>
                      {plugin.updating
                        ? t("pluginUpdating")
                        : plugin.outdated
                          ? t("pluginOutdated")
                          : t(plugin.status === "active" ? "pluginActive" : "pluginFailed")}
                      {plugin.kind === "local" ? ` · ${t("pluginLocal")}` : ""}
                      {plugin.error ? ` · ${plugin.error}` : ""}
                    </span>
                  </div>
                  {plugin.kind === "package" && plugin.outdated && !plugin.updating && (
                    <button
                      type="button"
                      class="quiet-button accent"
                      disabled={pluginsBusy}
                      aria-label={`${t("updatePlugin")}: ${plugin.name}`}
                      onClick={() => updatePlugins([plugin.name])}
                    >
                      {t("updatePlugin")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-label={t("savedPermissions")}>
          <h3>
            {t("savedPermissions")}
            <Count of={permissions} />
          </h3>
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
    </div>
  );
}

function BrowserSection({ browser }: { browser: BrowserInfo }) {
  const t = useT();
  const { enabled, hosts, status, error } = browser;
  const reach = hosts.includes("*") ? t("browserAnySite") : hosts.length > 0 ? ["localhost", ...hosts].join(", ") : t("browserLocalOnly");
  const detail = !enabled
    ? t("browserOff")
    : status === "connected"
      ? `${t("browserReady")} · ${reach}`
      : status === "pending"
        ? t("browserStarting")
        : `${t("mcpFailed")}${error ? ` · ${error}` : ""}`;
  return (
    <section aria-label={t("browser")}>
      <h3>{t("browser")}</h3>
      <ul class="tools-list">
        <li>
          <span class={`mcp-dot ${enabled ? (status ?? "pending") : "disabled"}`} aria-hidden="true" />
          <div class="tools-row-text">
            <span class="tools-row-detail browser-detail" role="status">
              {detail}
            </span>
          </div>
          <button
            type="button"
            class={`quiet-button${enabled ? "" : " accent"}`}
            aria-label={`${t(enabled ? "browserTurnOff" : "browserTurnOn")}: ${t("browser")}`}
            onClick={() => post({ type: "setBrowser", enabled: !enabled })}
          >
            {t(enabled ? "browserTurnOff" : "browserTurnOn")}
          </button>
        </li>
      </ul>
    </section>
  );
}

/** How many rows a section has, beside its title. */
function Count({ of }: { of?: unknown[] | null }) {
  return of && of.length > 0 ? <span class="tools-count">{of.length}</span> : null;
}
