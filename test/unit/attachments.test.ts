import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { inlineMime, localPathFromUri, looksLikeText, mustInline, resolveAttachment, sliceLines } from "../../src/chat/attachments";

const mimeFor = (name: string): string => (name.endsWith(".txt") ? "text/plain" : "application/octet-stream");

describe("attachment inline policy", () => {
  it("inlines local file URIs only for external servers", () => {
    expect(mustInline("file:///work/a.ts", true)).toBe(true);
    expect(mustInline("file:///work/a.ts", false)).toBe(false);
    expect(mustInline("data:text/plain;base64,QQ==", true)).toBe(false);
    expect(mustInline("https://example.com/a.ts", true)).toBe(false);
  });

  it("decodes file URIs and drops the range query", () => {
    // Build a native absolute path: on Windows a POSIX-looking absolute path is
    // reinterpreted as drive-relative by pathToFileURL, so a hardcoded "/tmp/…"
    // expectation would never match what fileURLToPath returns there.
    const filePath = path.join(path.parse(process.cwd()).root, "tmp", "spazi à", "file con spazio.txt");
    const uri = pathToFileURL(filePath).toString() + "?start=2&end=4";
    expect(localPathFromUri(uri)).toBe(filePath);
    expect(localPathFromUri("https://example.com/x")).toBeUndefined();
    expect(localPathFromUri("not a uri")).toBeUndefined();
  });

  it("slices a 1-based inclusive line range like OpenCode does", () => {
    const bytes = Buffer.from("one\ntwo\nthree\nfour\n");
    expect(sliceLines(bytes, "file:///x.txt?start=2&end=3").toString()).toBe("two\nthree");
    expect(sliceLines(bytes, "file:///x.txt?start=2").toString()).toBe("two\nthree\nfour\n");
    expect(sliceLines(bytes, "file:///x.txt").toString()).toBe("one\ntwo\nthree\nfour\n");
  });
});

describe("resolveAttachment", () => {
  it("passes URIs through for a managed server", async () => {
    const result = await resolveAttachment({ uri: "file:///work/missing.ts", name: "missing.ts" }, false, mimeFor);
    expect(result).toEqual({ status: "ok", attachment: { uri: "file:///work/missing.ts", name: "missing.ts" } });
  });

  it("reads a local file inline for an external server, honouring the range", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "oc-attachments-"));
    const file = path.join(dir, "note.txt");
    await writeFile(file, "one\ntwo\nthree\n");
    const uri = pathToFileURL(file).toString() + "?start=2&end=2";

    const result = await resolveAttachment({ uri, name: "note.txt" }, true, mimeFor);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.attachment.uri).toBe(`data:text/plain;base64,${Buffer.from("two").toString("base64")}`);
    expect(result.attachment.name).toBe("note.txt");
  });

  it("reports a missing file instead of sending an unreadable URI", async () => {
    const result = await resolveAttachment({ uri: "file:///definitely/not/here.txt", name: "here.txt" }, true, mimeFor);
    expect(result.status).toBe("unreadable");
  });

  it("rejects files above the size limit", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "oc-attachments-"));
    const file = path.join(dir, "big.txt");
    await writeFile(file, "x".repeat(64));
    const result = await resolveAttachment({ uri: pathToFileURL(file).toString(), name: "big.txt" }, true, mimeFor, 32);
    expect(result).toEqual({ status: "tooLarge", name: "big.txt" });
  });

  it("sends a source file with an unknown extension as text, not as a binary", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "oc-attachments-"));
    const file = path.join(dir, "app.ts");
    await writeFile(file, "export const café = 1;\n");
    const result = await resolveAttachment({ uri: pathToFileURL(file).toString(), name: "app.ts" }, true, mimeFor);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.attachment.uri.startsWith("data:text/plain;base64,")).toBe(true);
  });
});

describe("inline MIME type", () => {
  it("keeps a known type and a binary payload as they are", () => {
    expect(inlineMime("image/png", Buffer.from("text"))).toBe("image/png");
    expect(inlineMime("application/octet-stream", Buffer.from([0x89, 0x50, 0x00, 0x47]))).toBe("application/octet-stream");
    expect(inlineMime("application/octet-stream", Buffer.from([0xff, 0xfe, 0x41]))).toBe("application/octet-stream");
  });

  it("recognises UTF-8 text without NUL bytes", () => {
    expect(looksLikeText(Buffer.from("fn main() {}\n"))).toBe(true);
    expect(looksLikeText(Buffer.from("a\u0000b"))).toBe(false);
    expect(inlineMime("application/octet-stream", Buffer.from(""))).toBe("text/plain");
  });
});
