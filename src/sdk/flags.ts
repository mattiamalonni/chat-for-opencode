/**
 * OpenCode feature flags for the embedded host.
 *
 * The SDK reads `OPENCODE_FLAGS` once per process (an Effect `Context.Reference` whose default is
 * memoised), so the value must be in place before the first host is created and a change needs a
 * window reload. `OPENCODE_FLAGS` is used instead of an inline `experimental` config block because
 * OpenCode reads `experimental` from the single highest-priority document that sets it: injecting
 * one would hide the user's own `experimental` settings, while the environment list only touches the
 * flags it names.
 */

/** The opt-in flag behind OpenCode's `todowrite` tool. */
export const TODO_FLAG = "todo";

/**
 * Returns `OPENCODE_FLAGS` with `flag` turned on, keeping every other entry the user set. An existing
 * `flag` or `-flag` entry is replaced, so the extension's choice wins over an inherited one.
 * When `enabled` is false the value is returned untouched.
 */
export function withFlag(current: string | undefined, flag: string, enabled: boolean): string | undefined {
  if (!enabled) return current;
  const entries = (current ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item && item !== flag && item !== `-${flag}`);
  return [...entries, flag].join(",");
}
