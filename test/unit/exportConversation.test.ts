import { describe, expect, it } from "vitest";
import { STRINGS, type Strings } from "../../src/shared/strings";
import { conversationMarkdown } from "../../src/webview/exportConversation";

type Messages = Parameters<typeof conversationMarkdown>[0];

const render = (messages: unknown[], title = "Chat", strings: Strings = STRINGS) =>
  conversationMarkdown(messages as Messages, title, strings);

const assistant = (parts: unknown[], extra: object = {}) => ({
  kind: "assistant",
  id: "a1",
  created: 2,
  agent: "build",
  parts,
  done: true,
  ...extra,
});

describe("conversationMarkdown", () => {
  it("keeps a command's output in one block even when it prints a code fence", () => {
    const shell = {
      kind: "notice",
      id: "n1",
      created: 1,
      level: "info",
      code: "shell",
      text: "0",
      command: "cat a.md",
      detail: "```js\n1\n```",
    };
    expect(render([shell])).toContain("````sh\n$ cat a.md\n```js\n1\n```\n````\n");
  });

  it("falls back to the app name when the session has no title", () => {
    expect(render([], "")).toBe(`# ${STRINGS.appName}\n`);
  });

  it("writes the user's text and attachments, then the reply", () => {
    const user = {
      kind: "user",
      id: "u1",
      created: 1,
      text: "Hi",
      files: [{ uri: "file:///a.ts", name: "a.ts" }, { uri: "file:///b.ts" }],
    };
    expect(render([user, assistant([{ kind: "text", text: "Hello" }])])).toBe(
      `# Chat\n\n## ${STRINGS.you}\n\nHi\n\n- \`a.ts\`\n- \`file:///b.ts\`\n\nHello\n`,
    );
  });

  it("labels reasoning in the display language and skips empty reasoning", () => {
    const strings = { ...STRINGS, thoughts: "Ragionamenti" } as Strings;
    const parts = [
      { kind: "reasoning", text: "  " },
      { kind: "reasoning", text: "Because" },
    ];
    expect(render([assistant(parts)], "Chat", strings)).toBe(
      "# Chat\n\n<details><summary>Ragionamenti</summary>\n\nBecause\n\n</details>\n",
    );
  });

  it("quotes a failed tool call with its input and output", () => {
    const tool = { kind: "tool", name: "shell", status: "error", inputText: "line 1\nline 2", output: [{ type: "text", text: "boom" }] };
    expect(render([assistant([tool])])).toBe(
      `# Chat\n\n> **${STRINGS.tool}:** \`shell\` (${STRINGS.failed})\n> line 1\n> line 2\n> boom\n`,
    );
  });

  it("writes shell notices, other notices and the error of a turn", () => {
    const markdown = render([
      { kind: "notice", id: "n1", created: 1, level: "info", code: "shell", text: "", command: "ls", detail: "a.ts" },
      { kind: "notice", id: "n2", created: 2, level: "warning", text: "one\n  two" },
      assistant([], { error: { message: "rate limited" } }),
    ]);
    expect(markdown).toBe(`# Chat\n\n\`\`\`sh\n$ ls\na.ts\n\`\`\`\n\n> **warning:** one two\n\n> **${STRINGS.error}:** rate limited\n`);
  });
});
