/**
 * OpenCode Console usage limits (`GET /api/experimental/usage/limits`), reduced to what the usage
 * panel shows. The endpoint is experimental, so the host normalises the raw payload here and the
 * webview only ever sees this shape.
 */

export interface UsageMeter {
  /** 0–100. */
  percent: number;
  limited: boolean;
  /** Milliseconds since the Unix epoch. */
  resetsAt: number;
}

export interface UsageBudget {
  id: string;
  /** US dollars. */
  limit: number;
  spent: number;
  resetsAt: number;
  /** Model names the budget is limited to; empty when it covers every model. */
  models: string[];
}

export interface UsageLimits {
  workspace: { name?: string; usageURL?: string };
  /** OpenCode Go allowance; absent for workspaces without a Go subscription. */
  go?: { rolling: UsageMeter; weekly: UsageMeter; monthly: UsageMeter };
  budgets: UsageBudget[];
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const text = (value: unknown, max = 200): string | undefined => (typeof value === "string" && value ? value.slice(0, max) : undefined);

function meter(raw: unknown): UsageMeter | undefined {
  const m = record(raw);
  const percent = num(m?.percent);
  const resetsAt = num(m?.resetsAt);
  if (!m || percent === undefined || resetsAt === undefined) return undefined;
  return { percent: Math.min(100, Math.max(0, percent)), limited: m.limited === true, resetsAt };
}

function budget(raw: unknown): UsageBudget | undefined {
  const b = record(raw);
  const id = text(b?.id);
  const limit = num(b?.limit);
  const spent = num(b?.spent);
  const resetsAt = num(b?.resetsAt);
  if (!b || !id || limit === undefined || spent === undefined || resetsAt === undefined) return undefined;
  const models = Array.isArray(b.models)
    ? b.models.flatMap((model) => {
        const name = text(record(model)?.name) ?? text(record(model)?.modelID);
        return name ? [name] : [];
      })
    : [];
  return { id, limit, spent, resetsAt, models: models.slice(0, 20) };
}

/** `null` when the location is not signed in to OpenCode Console (or the payload is unusable). */
export function normalizeUsageLimits(raw: unknown): UsageLimits | null {
  const info = record(raw);
  const workspace = record(info?.workspace);
  if (!info || !workspace) return null;
  const usageURL = text(workspace.usageURL, 2048);
  const go = record(info.go);
  const rolling = meter(go?.rolling);
  const weekly = meter(go?.weekly);
  const monthly = meter(go?.monthly);
  return {
    workspace: {
      ...(text(workspace.name) ? { name: text(workspace.name) } : {}),
      ...(usageURL && /^https:\/\//i.test(usageURL) ? { usageURL } : {}),
    },
    ...(rolling && weekly && monthly ? { go: { rolling, weekly, monthly } } : {}),
    budgets: Array.isArray(info.budgets) ? info.budgets.flatMap((b) => budget(b) ?? []).slice(0, 20) : [],
  };
}

/** Local activity over a period (`GET /api/experimental/session/stats`), across every project. */
export interface UsageStats {
  from: number;
  to: number;
  sessions: number;
  prompts: number;
  steps: number;
  cost: number;
  tokens: { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number };
  activeDays: number;
  /** Tool calls in the period and how many of them failed. */
  tools?: { calls: number; failed: number };
  /** Most expensive models first, at most five. */
  models: Array<{ name: string; cost: number; steps: number }>;
}

const count = (value: unknown): number => {
  const n = num(value);
  return n !== undefined && n > 0 ? n : 0;
};

/** `null` when the payload is not usable. */
export function normalizeUsageStats(raw: unknown): UsageStats | null {
  const info = record(raw);
  const range = record(info?.range);
  const from = num(range?.from);
  const to = num(range?.to);
  if (!info || from === undefined || to === undefined) return null;
  const tokens = record(info.tokens);
  const cache = record(tokens?.cache);
  const totals = record(record(info.tools)?.totals);
  const models = Array.isArray(info.models)
    ? info.models.flatMap((m) => {
        const usage = record(m);
        const ref = record(usage?.model);
        const name = text(ref?.id) ?? text(ref?.modelID);
        if (!usage || !name) return [];
        const provider = text(ref?.providerID);
        return [{ name: provider ? `${provider}/${name}` : name, cost: count(usage.cost), steps: count(usage.steps) }];
      })
    : [];
  return {
    from,
    to,
    sessions: count(info.sessions),
    prompts: count(info.prompts),
    steps: count(info.steps),
    cost: count(info.cost),
    tokens: {
      input: count(tokens?.input),
      output: count(tokens?.output),
      reasoning: count(tokens?.reasoning),
      cacheRead: count(cache?.read),
      cacheWrite: count(cache?.write),
    },
    activeDays: count(info.activeDays),
    ...(totals ? { tools: { calls: count(totals.calls), failed: count(totals.failed) } } : {}),
    models: models.sort((a, b) => b.cost - a.cost || b.steps - a.steps).slice(0, 5),
  };
}
