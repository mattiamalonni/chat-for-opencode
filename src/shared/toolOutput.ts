import type { ToolContent } from "./api";

/** Plain-text rendering of one tool output item, used by the chat, export and search. */
export function toolOutputLabel(content: ToolContent): string {
  if (content.type === "text") return content.text;
  // An inlined file is megabytes of base64: never text to read, search or export.
  const name = content.name ?? (content.uri.startsWith("data:") ? "" : content.uri);
  return `[${content.mime}]${name ? ` ${name}` : ""}`;
}

/** The file a screenshot was saved to: a tall page comes back too small to be read, the file is in full size. */
export function toolImageFile(output: ToolContent[]): string | undefined {
  for (const content of output) {
    const file = content.type === "text" && /^- \[Screenshot of [^\]\n]*\]\((.+\.(?:png|jpe?g|webp))\)$/m.exec(content.text)?.[1];
    if (file) return file;
  }
  return undefined;
}

/** The address of a picture the chat can show: inlined by the tool, in a format every browser draws. */
export function toolImage(content: ToolContent): string | undefined {
  return content.type === "file" && /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(content.uri) ? content.uri : undefined;
}
