/**
 * Logs every call to OpenCode's API in one place. Many callers deliberately ignore a failed read
 * and show less instead of an error, so logging at the call sites left those failures invisible.
 */
import { describeError, formatDuration, warnIfPending, type Log } from "./log";

const SLOW_MS = 3000;
/** Resolves when a turn ends: waiting is its job. */
const LONG_CALLS = new Set(["session.wait"]);

/** Wraps the generated client: same groups and methods, each promise timed and its failure logged. */
export function logApiCalls<T extends object>(api: T, log: Log): T {
  /** Methods whose last call failed, by message: a poll repeats the same failure every few seconds. */
  const failing = new Map<string, string>();

  const watch = (name: string, promise: Promise<unknown>, signal: AbortSignal | undefined): void => {
    const start = Date.now();
    if (!LONG_CALLS.has(name)) warnIfPending(promise, `[api] ${name}`, log);
    promise.then(
      () => {
        const ms = Date.now() - start;
        if (failing.delete(name)) log.info(`[api] ${name} works again`);
        if (ms >= SLOW_MS && !LONG_CALLS.has(name)) log.debug(`[api] ${name} was slow: ${formatDuration(ms)}`);
        else log.trace(`[api] ${name} ${formatDuration(ms)}`);
      },
      (err: unknown) => {
        const took = formatDuration(Date.now() - start);
        // Cancelled by us (session or folder switch), not a failure.
        if (signal?.aborted) return log.trace(`[api] ${name} cancelled after ${took}`);
        const reason = describeError(err);
        const repeated = failing.get(name) === reason;
        failing.set(name, reason);
        log[repeated ? "debug" : "warn"](`[api] ${name} failed after ${took}: ${reason}`);
      },
    );
  };

  const wrap = (value: object, path: string): object => {
    const children = new Map<string | symbol, unknown>();
    // The proxy target is a stand-in, so frozen properties of the client cannot violate its invariants.
    return new Proxy(typeof value === "function" ? function () {} : {}, {
      get(_target, key) {
        if (children.has(key)) return children.get(key);
        const child = (value as Record<string | symbol, unknown>)[key];
        if (typeof key === "symbol" || child === null || (typeof child !== "object" && typeof child !== "function")) return child;
        const name = path ? `${path}.${key}` : key;
        const wrapped = wrap(typeof child === "function" ? bindKeepingProps(child, value) : child, name);
        children.set(key, wrapped);
        return wrapped;
      },
      apply(_target, _self, args: unknown[]) {
        const result = (value as (...args: unknown[]) => unknown)(...args);
        if (result instanceof Promise) watch(path, result, (args.at(-1) as { signal?: AbortSignal } | undefined)?.signal);
        return result;
      },
    });
  };
  return wrap(api, "") as T;
}

/** `bind` drops own properties, and `plugin` is a function that also carries `list`, `check` and `update`. */
function bindKeepingProps(fn: object, self: object): object {
  return Object.assign((fn as (...args: unknown[]) => unknown).bind(self), fn);
}
