import { describe, expect, it, vi } from "vitest";

const openCommand = vi.hoisted(() => vi.fn());
vi.mock("vscode", () => ({
  l10n: { t: (s: string) => s },
  Uri: {
    parse: (value: string) => {
      const withQuery = new URL(value);
      return {
        scheme: withQuery.protocol.replace(":", ""),
        fsPath: decodeURIComponent(withQuery.pathname),
        query: withQuery.search.replace(/^\?/, ""),
        with: (_changes: unknown) => ({
          scheme: "file",
          fsPath: decodeURIComponent(withQuery.pathname),
          toString: () => value.split("?")[0],
        }),
        toString: () => value,
      };
    },
    file: (p: string) => ({ scheme: "file", fsPath: p, toString: () => `file://${p}` }),
  },
  workspace: {
    getWorkspaceFolder: (uri: { fsPath: string }) => (uri.fsPath.startsWith("/work/") ? { uri } : undefined),
    asRelativePath: (uri: { fsPath: string }) => uri.fsPath,
  },
  commands: { executeCommand: openCommand },
  window: { showOpenDialog: vi.fn(), showTextDocument: vi.fn() },
}));

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { Uri, window } from "vscode";
import { AttachmentService } from "../../src/chat/attachmentService";

function service() {
  return new AttachmentService(vi.fn(), vi.fn(), vi.fn(), vi.fn());
}

describe("AttachmentService.openImage", () => {
  it("opens a picture in the editor, the same file for the same picture", async () => {
    openCommand.mockClear();
    const s = service();
    await s.openImage("data:image/png;base64,AAAA");
    await s.openImage("data:image/png;base64,AAAA");
    const [first, second] = openCommand.mock.calls.map(([command, uri]) => [command, uri.fsPath]);
    expect(first).toEqual(["vscode.open", expect.stringMatching(/image-[0-9a-f]{12}\.png$/)]);
    expect(second).toEqual(first);
    expect(await fs.readFile(first[1])).toEqual(Buffer.from("AAAA", "base64"));
    await s.dispose();
  });

  it("opens the full size file of a screenshot, and only from the browser's folder", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "oc-shots-"));
    const runs = path.join(dir, "runs");
    await fs.mkdir(runs);
    const [shot, outside, text] = [path.join(runs, "page.png"), path.join(dir, "other.png"), path.join(runs, "page.yml")];
    for (const file of [shot, outside, text]) await fs.writeFile(file, "x");
    // Links need elevated rights on Windows; without one the path is just a missing file.
    if (process.platform !== "win32") await fs.symlink(outside, path.join(runs, "link.png"));
    const s = new AttachmentService(vi.fn(), vi.fn(), vi.fn(), vi.fn(), runs);
    const opened = async (file: string) => {
      openCommand.mockClear();
      await s.openImage("data:image/png;base64,AAAA", file);
      return openCommand.mock.calls[0][1].fsPath as string;
    };
    expect(await opened(shot)).toBe(shot);
    for (const file of [outside, text, path.join(runs, "link.png"), path.join(runs, "gone.png"), path.join(runs, "../other.png")])
      expect(await opened(file), file).toMatch(/image-[0-9a-f]{12}\.png$/);
    await s.dispose();
    await fs.rm(dir, { recursive: true });
  });

  it("opens nothing but a picture", async () => {
    openCommand.mockClear();
    for (const src of ["data:text/html;base64,AAAA", "data:image/svg+xml;base64,AAAA", "file:///etc/passwd", "https://example.com/a.png"]) {
      await service().openImage(src);
    }
    expect(openCommand).not.toHaveBeenCalled();
  });
});

describe("AttachmentService path allowlist", () => {
  it("opens a file inside the workspace", async () => {
    openCommand.mockClear();
    await service().open("file:///work/src/app.ts");
    expect(openCommand).toHaveBeenCalledWith("vscode.open", expect.objectContaining({ fsPath: "/work/src/app.ts" }));
  });

  it("refuses a file outside both the workspace and its own temp copies", async () => {
    openCommand.mockClear();
    const log = vi.fn();
    const s = new AttachmentService(vi.fn(), vi.fn(), log, vi.fn());
    await s.open("file:///etc/passwd");
    expect(openCommand).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("outside the workspace"));
  });

  it("refuses non-file schemes", async () => {
    openCommand.mockClear();
    await service().open("https://example.com/a.ts");
    expect(openCommand).not.toHaveBeenCalled();
  });
});

describe("AttachmentService.restore", () => {
  it("reuses a file that still exists and rewrites the others from the bytes the server kept", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "restore-"));
    try {
      const kept = path.join(dir, "kept.txt");
      const keptUri = `${pathToFileURL(kept)}?start=1&end=2`;
      await fs.writeFile(kept, "on disk");
      const notice = vi.fn();
      const s = new AttachmentService(vi.fn(), notice, vi.fn(), vi.fn());
      const data = Buffer.from("from the server").toString("base64");
      const items = await s.restore([
        { name: "kept.txt", source: { type: "uri", uri: keptUri }, data, mime: "text/plain" },
        { source: { type: "uri", uri: pathToFileURL(path.join(dir, "gone.txt")).toString() }, data, mime: "text/plain" },
        { name: "pasted.png", source: { type: "inline" }, data, mime: "image/png" },
        { name: "lost.txt", source: { type: "inline" } },
      ]);
      expect(items.map((i) => i.name)).toEqual(["kept.txt", "gone.txt", "pasted.png"]);
      expect(items[0].uri).toBe(keptUri);
      for (const item of items.slice(1)) {
        const copy = item.uri.replace("file://", "");
        expect(await fs.readFile(copy, "utf8")).toBe("from the server");
        await fs.unlink(copy);
      }
      expect(notice).toHaveBeenCalledWith("unreadable", "lost.txt", "");
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("AttachmentService: files that cannot be attached", () => {
  it("says so for a dropped or picked file, instead of doing nothing", async () => {
    const notice = vi.fn();
    const s = new AttachmentService(vi.fn(), notice, vi.fn(), vi.fn());
    const missing = path.join(os.tmpdir(), "no-such-file.txt");
    await s.dropFiles([{ name: "no-such-file.txt", path: missing }]);
    expect(notice).toHaveBeenCalledWith("unreadable", "no-such-file.txt", expect.stringContaining("ENOENT"));
    notice.mockClear();
    vi.mocked(window.showOpenDialog).mockResolvedValueOnce([Uri.file(missing)]);
    await s.pickFiles();
    expect(notice).toHaveBeenCalledWith("unreadable", "no-such-file.txt", expect.stringContaining("ENOENT"));
  });
});
