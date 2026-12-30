/**
 * MCP servers and saved permission rules, as shown in the chat's "Tools & permissions" panel. The
 * host normalises the server payloads here, so the webview only sees these bounded shapes.
 */

export type McpStatus = "connected" | "pending" | "disabled" | "failed" | "needs_auth";

export interface McpServerInfo {
  name: string;
  title?: string;
  status: McpStatus;
  /** Why a server failed or needs authentication. */
  error?: string;
}

/** The optional headless browser, as the panel shows it. */
export interface BrowserInfo {
  enabled: boolean;
  /** Sites it may reach besides this computer; `*` is every site. */
  hosts: string[];
  /** Only while it is turned on. */
  status?: McpStatus;
  error?: string;
}

export interface PluginInfo {
  /** Package name (the update target) or local path. */
  name: string;
  kind: "package" | "local";
  version?: string;
  /** A newer version is available (set after a check). */
  outdated?: boolean;
  updating?: boolean;
  status: "active" | "failed";
  error?: string;
}

export interface SavedPermission {
  id: string;
  action: string;
  resource: string;
  /** Milliseconds since the Unix epoch. */
  created: number;
}

const MCP_STATUSES: readonly McpStatus[] = ["connected", "pending", "disabled", "failed", "needs_auth"];
const MAX_ITEMS = 200;

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
const text = (value: unknown, max: number): string | undefined => (typeof value === "string" && value ? value.slice(0, max) : undefined);

export function normalizeMcpServers(raw: unknown): McpServerInfo[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_ITEMS).flatMap((item): McpServerInfo[] => {
    const server = record(item);
    const name = text(server?.name, 200);
    const state = record(server?.status);
    const status = MCP_STATUSES.find((s) => s === state?.status);
    if (!name || !status) return [];
    const title = text(server?.title, 200);
    const error = text(state?.error, 2000);
    return [{ name, status, ...(title && title !== name ? { title } : {}), ...(error ? { error } : {}) }];
  });
}

/** Built-in and SDK plugins are part of OpenCode itself and are not listed. */
export function normalizePlugins(raw: unknown): PluginInfo[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_ITEMS).flatMap((item): PluginInfo[] => {
    const plugin = record(item);
    const source = record(plugin?.source);
    const state = record(plugin?.state);
    const status = state?.status === "active" || state?.status === "failed" ? state.status : undefined;
    if (!status) return [];
    const error = status === "failed" ? text(state?.error, 2000) : undefined;
    if (source?.type === "package") {
      const name = text(source.target, 300);
      if (!name) return [];
      const version = text(source.version, 100);
      return [
        {
          name,
          kind: "package",
          status,
          ...(version ? { version } : {}),
          ...(source.outdated === true ? { outdated: true } : {}),
          ...(source.updating === true ? { updating: true } : {}),
          ...(error ? { error } : {}),
        },
      ];
    }
    if (source?.type === "local") {
      const name = text(source.path, 1000);
      return name ? [{ name, kind: "local", status, ...(error ? { error } : {}) }] : [];
    }
    return [];
  });
}

export function normalizeSavedPermissions(raw: unknown): SavedPermission[] {
  const list = Array.isArray(raw) ? raw : record(raw)?.data;
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_ITEMS).flatMap((item): SavedPermission[] => {
    const rule = record(item);
    const id = text(rule?.id, 200);
    const action = text(rule?.action, 200);
    const resource = typeof rule?.resource === "string" ? rule.resource.slice(0, 2000) : undefined;
    const created = record(rule?.time)?.created;
    if (!id || !action || resource === undefined) return [];
    return [{ id, action, resource, created: typeof created === "number" && Number.isFinite(created) ? created : 0 }];
  });
}
