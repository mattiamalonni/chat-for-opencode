import type { PromptDefinition } from "../shared/protocol";
import { PROMPT_VARIABLE_RE, type PromptVariable } from "../shared/promptVariables";

/**
 * A small, reusable prompt library: curated prompts ship with the extension and users can add their
 * own in `opencode.promptLibrary`. Selecting one prefills the composer with the prompt as written;
 * its `$variables` are filled from the current editor, working-tree diff and diagnostics when the
 * message is sent (see `fill`) — it never sends on its own.
 */

export { PROMPT_VARIABLES, type PromptVariable } from "../shared/promptVariables";

/** Pure and deterministic: an unknown or empty variable resolves to an empty string. */
export function resolvePromptVariables(text: string, values: Partial<Record<PromptVariable, string>>): string {
  return text.replace(PROMPT_VARIABLE_RE, (_match, name: PromptVariable) => values[name] ?? "");
}

/** English source strings; the host runs each through `vscode.l10n.t`. */
const CURATED: ReadonlyArray<{ id: string; title: string; description: string; text: string }> = [
  {
    id: "explain",
    title: "Explain this file",
    description: "Summarise what the active file does and call out non-obvious logic",
    text: "Explain `$file` in detail. Describe its responsibilities, the main data flow and anything non-obvious a new contributor should know.",
  },
  {
    id: "tests",
    title: "Write tests",
    description: "Create unit tests for the active file, including edge cases",
    text: "Write thorough unit tests for `$file`. Cover the happy path, edge cases and error handling, following the testing conventions already used in this project.",
  },
  {
    id: "bugs",
    title: "Find bugs in the selection",
    description: "Review the selected code for concrete defects",
    text: "Review this code for bugs and report concrete issues with a line reference and a suggested fix for each:\n\n$selection",
  },
  {
    id: "optimize",
    title: "Optimize the selection",
    description: "Improve readability and performance of the selected code",
    text: "Optimize the following code for readability and performance without changing its behaviour. Explain every change:\n\n$selection",
  },
  {
    id: "document",
    title: "Document this file",
    description: "Add concise comments and docstrings where they help",
    text: "Add concise documentation to `$file`, focusing on public APIs and non-obvious decisions. Do not restate what the code already says clearly.",
  },
  {
    id: "review",
    title: "Review uncommitted changes",
    description: "Review the working-tree diff for bugs and risks",
    text: "Review these uncommitted changes for bugs, regressions and security issues. Report findings with file and line references:\n\n$diff",
  },
  {
    id: "problems",
    title: "Fix diagnostics",
    description: "Fix the errors and warnings reported by the editor",
    text: "Fix these diagnostics in the workspace and explain each fix:\n\n$problems",
  },
  {
    id: "commit",
    title: "Write a commit message",
    description: "Draft a Conventional Commit message from the working-tree diff",
    text: "Write a single Conventional Commit message for these changes (type, optional scope, short imperative subject). Return only the message line:\n\n$diff",
  },
];

/** Drops malformed settings entries before they can reach the webview protocol. */
function normalizeUserPrompts(
  items: ReadonlyArray<{ id?: unknown; title?: unknown; description?: unknown; text?: unknown }>,
): Array<{ id: string; title: string; description?: string; text: string }> {
  return items
    .filter(
      (p): p is { id: string; title: string; description?: string; text: string } =>
        typeof p.id === "string" && !!p.id && typeof p.title === "string" && typeof p.text === "string",
    )
    .map((p) => ({
      id: p.id,
      title: p.title,
      description: typeof p.description === "string" ? p.description : undefined,
      text: p.text,
    }));
}

export interface PromptLibraryHooks {
  t(text: string): string;
  userPrompts(): ReadonlyArray<{ id?: unknown; title?: unknown; description?: unknown; text?: unknown }>;
  selection(): string;
  filePath(): string | undefined;
  diff(): Promise<string>;
  problems(): Promise<string>;
}

export class PromptLibraryService {
  constructor(private readonly hooks: PromptLibraryHooks) {}

  catalog(): PromptDefinition[] {
    const t = this.hooks.t;
    return [
      ...CURATED.map((prompt) => ({
        id: prompt.id,
        title: t(prompt.title),
        description: t(prompt.description),
        text: t(prompt.text),
      })),
      ...normalizeUserPrompts(this.hooks.userPrompts()).map((prompt) => ({
        id: prompt.id,
        title: prompt.title,
        description: prompt.description ?? t("Custom prompt"),
        text: prompt.text,
      })),
    ];
  }

  /** The prompt as written, with its `$variables` still in place. */
  template(id: string): string | undefined {
    return this.catalog().find((item) => item.id === id)?.text;
  }

  async resolve(id: string): Promise<string | undefined> {
    const text = this.template(id);
    return text === undefined ? undefined : this.fill(text);
  }

  /** Fills `$variables` from the editor and workspace as they are right now. */
  async fill(text: string): Promise<string> {
    const h = this.hooks;
    // Only what the prompt asks for: a diff runs git, which can take seconds in a large repository.
    const read = async (name: PromptVariable, value: () => Promise<string>): Promise<string> => {
      if (!text.includes(`$${name}`)) return "";
      try {
        return await value();
      } catch (err) {
        // The composer is already empty: failing here would lose the prompt.
        return `(could not read $${name}: ${err instanceof Error ? err.message : String(err)})`;
      }
    };
    const [diff, problems] = await Promise.all([read("diff", () => h.diff()), read("problems", () => h.problems())]);
    return resolvePromptVariables(text, {
      selection: h.selection(),
      file: h.filePath() ?? "",
      diff,
      problems,
    });
  }
}
