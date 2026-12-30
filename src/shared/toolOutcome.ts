import type { ToolPart } from "./chatReducer";
import { toolObject } from "./subagents";

/** The separate commands of a shell line; quotes are not parsed, which at worst adds a harmless piece. */
const pieces = (command: string) =>
  command
    .split(/&&|\|\||[;|\n]/)
    .map((piece) => piece.trim())
    .filter(Boolean);

/** Programs whose exit code 1 is an answer ("nothing found", "they differ"), not a failure. */
const ANSWERS_WITH_ONE = /^(?:grep|egrep|fgrep|rg|ag|diff|cmp|test|\[|which|type|pgrep|command -v|git (?:diff|grep))(?:\s|$)/;

export function shellCommand(part: ToolPart): string | undefined {
  if (part.name !== "shell" && part.name !== "bash") return undefined;
  const command = toolObject(part).command;
  return typeof command === "string" ? command.trim() : undefined;
}

/**
 * Whether a call went wrong. OpenCode reports a command that ran to its end as a success whatever it
 * returned, so its exit code decides.
 */
export function toolFailed(part: ToolPart): boolean {
  if (part.status === "error") return true;
  if (part.status !== "completed") return false;
  const command = shellCommand(part);
  if (command === undefined) return false;
  const { exit, status } = part.metadata ?? {};
  if (status === "timeout" || status === "killed") return true;
  if (typeof exit !== "number" || exit === 0) return false;
  return !(exit === 1 && ANSWERS_WITH_ONE.test(pieces(command).at(-1) ?? ""));
}

/** The call left a command running in the background: its outcome is not known yet. */
export const stillRunning = (part: ToolPart) =>
  part.status === "running" || part.status === "streaming" || part.metadata?.status === "running";

/** What only starts the real program: variables, wrappers, package runners. */
const PREFIX =
  /^(?:\w+=\S*|sudo|time|env|timeout\s+\S+|npx(?:\s+(?:-y|--yes|--no-install))*|bunx|uvx|(?:uv|poetry|pipenv|pdm|hatch) run|(?:pnpm|yarn|npm) (?:exec|dlx)(?:\s+--)?|bundle exec|php|python[\d.]* -m)\s+/;
const CHECKERS =
  /^(?:vitest|jest|mocha|ava|tap|pytest|unittest|tox|nox|phpunit|pest|phpstan|psalm|rspec|rubocop|tsc|vue-tsc|svelte-check|eslint|oxlint|biome|stylelint|ruff|mypy|pyright|flake8|pylint|playwright|cypress|ctest|golangci-lint|swiftlint|ktlint|shellcheck)$/;
const WITH_TASKS =
  /^(?:npm|pnpm|yarn|bun|deno|make|just|task|rake|composer|mvnw?|gradlew?|go|cargo|dotnet|swift|xcodebuild|flutter|dart|mix|rails|bazel|turbo|nx|artisan)$/;
const NOT_A_TASK = /^(?:i|install|add|remove|uninstall|ci|init|create|publish|get|new|update|upgrade)$/;
const CHECK_WORDS = new Set(
  "t test tests spec e2e unit integration check checks typecheck types tsc lint clippy vet analyze verify build nextest".split(" "),
);

/** A browser tool, ours or of another Playwright MCP server, that shows how the page turned out. */
export function isBrowserLook(name: string): boolean {
  return /(?:^|_)browser_(?:snapshot|take_screenshot|console_messages|evaluate|find)$/.test(name);
}

/** Tests, type checks, linters and builds: what tells whether a change holds. */
export function isCheck(command: string): boolean {
  return pieces(command).some((piece) => {
    let rest = piece;
    while (PREFIX.test(rest)) rest = rest.replace(PREFIX, "");
    const [first = "", ...args] = rest.split(/\s+/);
    if (args.some((arg) => arg === "--version" || arg === "--help")) return false;
    const program = first.split("/").pop() ?? "";
    if (CHECKERS.test(program)) return true;
    if (program === "node") return args.includes("--test");
    if (!WITH_TASKS.test(program)) return false;
    const words = args.filter((arg) => !arg.startsWith("-") && arg !== "run" && arg !== "exec");
    // The second word too: `pnpm --filter web test`, `mvn clean verify`.
    return (
      !NOT_A_TASK.test(words[0] ?? "") &&
      words.slice(0, 2).some((word) => word.split(/[:._-]/).some((w) => CHECK_WORDS.has(w.toLowerCase())))
    );
  });
}
