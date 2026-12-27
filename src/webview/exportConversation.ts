import { toolOutputLabel } from "../shared/toolOutput";
import { chatReducer } from "../shared/chatReducer";

import { makeTranslator, STRINGS, type Strings } from "../shared/strings";

/** Turns the in-memory chat into a portable, readable Markdown transcript. */
export function conversationMarkdown(messages: ReturnType<typeof chatReducer>["messages"], title: string, strings: Strings): string {
  const text = makeTranslator(strings);
  const lines: string[] = [`# ${title || STRINGS.appName}`, ""];
  for (const m of messages) {
    if (m.kind === "user") {
      lines.push(`## ${text("you")}`, "", m.text, "");
      for (const f of m.files) lines.push(`- \`${f.name ?? f.uri}\``);
      if (m.files.length > 0) lines.push("");
      continue;
    }
    if (m.kind === "notice" && m.code === "shell") {
      const body = [`$ ${m.command ?? ""}`, ...(m.detail ? [m.detail] : [])].join("\n");
      // Longer than any run of backticks inside: printed Markdown would close the block early.
      const fence = "`".repeat(Math.max(3, ...Array.from(body.matchAll(/`+/g), (run) => run[0].length + 1)));
      lines.push(`${fence}sh`, body, fence, "");
      continue;
    }
    if (m.kind === "notice") {
      lines.push(`> **${m.level}:** ${m.text.replace(/\s*\n\s*/g, " ")}`, "");
      continue;
    }
    for (const p of m.parts) {
      if (p.kind === "tool") {
        lines.push(`> **${text("tool")}:** \`${p.name}\`${p.status === "error" ? ` (${text("failed")})` : ""}`);
        for (const l of p.inputText.split("\n")) lines.push(`> ${l}`);
        const output = p.output.map((c) => toolOutputLabel(c)).join("\n");
        for (const l of output.split("\n")) if (l) lines.push(`> ${l}`);
        lines.push("");
      } else if (p.kind === "text") {
        lines.push(p.text, "");
      } else if (p.text.trim()) {
        lines.push(`<details><summary>${text("thoughts")}</summary>`, "", p.text, "", "</details>", "");
      }
    }
    if (m.error?.message) lines.push(`> **${text("error")}:** ${m.error.message}`, "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
