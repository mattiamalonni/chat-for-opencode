import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import type { PromptFile } from "../shared/api";
import type { Attachment, DroppedFile } from "../shared/protocol";
import { localPathFromUri, MAX_ATTACHMENT_BYTES } from "./attachments";
import { attachmentFileName, evictOldestAttachments, isWithinDirectory, normalizePathKey } from "./tempAttachments";
import { isWithinDirectoryReal } from "./pathSafety";
import { describeError } from "../log/log";

const ATTACHMENT_MIME: Record<string, string> = {
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".json": "application/json",
  ".jsonc": "application/json",
  ".yaml": "text/plain",
  ".yml": "text/plain",
  ".csv": "text/csv",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
};

export function mimeFromName(name: string): string {
  return ATTACHMENT_MIME[path.extname(name).toLowerCase()] ?? "application/octet-stream";
}

/**
 * Owns everything about attachments: OS drops, the native picker, inline byte staging and the
 * allowlist that decides which `file:` URIs from the webview may be opened. The controller keeps
 * only the thin command delegates, and `send()` still uses `resolveAttachment` to build payloads.
 */
export class AttachmentService {
  private readonly tempAttachments = new Set<string>();
  private static readonly MAX_TEMP_ATTACHMENTS = 50;

  constructor(
    private readonly onAttachment: (item: Attachment) => void,
    private readonly notice: (kind: "tooLarge" | "unreadable", name: string, detail: string) => void,
    private readonly log: (line: string) => void,
    private readonly revealLine: (editor: vscode.TextEditor, line: number) => void,
    /** Where the headless browser saves what it makes. */
    private readonly screenshotsDir?: string,
  ) {}

  private get tempDir(): string {
    // OS temp is cleared by the system on reboot, so staged copies never linger indefinitely.
    return path.join(os.tmpdir(), "chat-for-opencode-attachments");
  }

  private tooLarge(name: string): void {
    this.notice("tooLarge", name, "");
  }

  private unreadable(name: string, detail: string): void {
    this.notice("unreadable", name, detail);
  }

  /** Persists inline bytes to an extension-owned temp file so its chip can be opened in an editor. */
  private async attachInline(name: string, base64: string, mime: string | undefined, detail?: string): Promise<void> {
    const item = await this.stage(name, base64, mime, detail);
    if (item) this.onAttachment(item);
  }

  private async stage(name: string, base64: string, mime: string | undefined, detail?: string): Promise<Attachment | undefined> {
    const bytes = Buffer.from(base64, "base64");
    if (bytes.length > MAX_ATTACHMENT_BYTES) {
      this.tooLarge(name);
      return undefined;
    }
    try {
      const file = await this.writeTemp(`${randomUUID()}-${attachmentFileName(name, mime)}`, bytes);
      return { uri: vscode.Uri.file(file).toString(), name, kind: "file", detail };
    } catch (err) {
      this.unreadable(name, err instanceof Error ? err.message : String(err));
      return undefined;
    }
  }

  private async isScreenshot(file: string): Promise<boolean> {
    if (!this.screenshotsDir || !/\.(?:png|jpe?g|webp)$/i.test(file) || !path.isAbsolute(file)) return false;
    const stat = await fs.stat(file).catch(() => undefined);
    return !!stat?.isFile() && (await isWithinDirectoryReal(file, this.screenshotsDir));
  }

  private async writeTemp(name: string, bytes: Buffer): Promise<string> {
    await fs.mkdir(this.tempDir, { recursive: true });
    const file = path.join(this.tempDir, name);
    await fs.writeFile(file, bytes);
    this.tempAttachments.add(normalizePathKey(file));
    // Evict after a successful write, so a failed write cannot drop a still-usable old copy.
    evictOldestAttachments(this.tempAttachments, AttachmentService.MAX_TEMP_ATTACHMENTS, (oldest) => {
      void fs.unlink(oldest).catch(() => undefined);
    });
    return file;
  }

  /**
   * Opens a picture of the chat in the editor, which has the room and the zoom that the chat has not.
   * `file` is where the browser saved it in full size; any other place is not opened.
   */
  async openImage(src: string, file?: string): Promise<void> {
    if (file && (await this.isScreenshot(file))) {
      try {
        await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(file));
      } catch (err) {
        this.unreadable(path.basename(file), describeError(err));
      }
      return;
    }
    const match = /^data:image\/(png|jpeg|gif|webp);base64,/i.exec(src);
    if (!match) return;
    const bytes = Buffer.from(src.slice(match[0].length), "base64");
    // Named after its content: a second click goes back to the same tab.
    const name = `image-${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}.${match[1].toLowerCase()}`;
    try {
      await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(await this.writeTemp(name, bytes)));
    } catch (err) {
      this.unreadable(name, describeError(err));
    }
  }

  /**
   * The files of a prompt already sent, ready to be sent again: the original where it still exists,
   * otherwise a new copy of the bytes the server kept.
   */
  async restore(files: PromptFile[]): Promise<Attachment[]> {
    const items: Attachment[] = [];
    for (const file of files) {
      const uri = file.uri ?? file.source?.uri;
      const target = uri?.startsWith("file:") ? localPathFromUri(uri) : undefined;
      const name = file.name || (target ? path.basename(target) : "attachment");
      const stat = target ? await fs.stat(target).catch(() => undefined) : undefined;
      if (uri && stat) items.push({ uri, name, kind: stat.isDirectory() ? "folder" : "file" });
      else if (file.data !== undefined) {
        const item = await this.stage(name, file.data, file.mime);
        if (item) items.push(item);
      } else this.unreadable(name, uri ?? "");
    }
    return items;
  }

  private async attachUri(uri: vscode.Uri, name?: string): Promise<void> {
    const item = await this.fromUri(uri, name);
    if (item) this.onAttachment(item);
  }

  private async fromUri(uri: vscode.Uri, name?: string): Promise<Attachment | undefined> {
    if (uri.scheme !== "file") return undefined;
    const label = name || path.basename(uri.fsPath);
    const detail = vscode.workspace.asRelativePath(uri, false);
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (folder && (await isWithinDirectoryReal(uri.fsPath, folder.uri.fsPath))) {
      // The server can read project files itself, preserving line ranges on @-mentions. A link that
      // resolves outside the folder is staged inline instead of being treated as a project file.
      const isFolder = (await fs.stat(uri.fsPath)).isDirectory();
      return { uri: uri.toString(), name: label, kind: isFolder ? "folder" : "file", detail };
    }
    // Outside the workspace: send the content inline so the model actually receives it.
    const stat = await fs.stat(uri.fsPath);
    if (stat.isDirectory()) {
      this.unreadable(label, vscode.l10n.t("Only folders of the open project can be added."));
      return undefined;
    }
    if (stat.size > MAX_ATTACHMENT_BYTES) {
      this.tooLarge(label);
      return undefined;
    }
    const bytes = await fs.readFile(uri.fsPath);
    return this.stage(label, bytes.toString("base64"), mimeFromName(label), detail);
  }

  /** Text that comes from no file, as an attachment. */
  prepareText(name: string, text: string): Promise<Attachment | undefined> {
    const lines = text.trimEnd().split("\n").length;
    const detail = vscode.l10n.t("{0} lines", lines);
    return this.stage(`${name}.txt`, Buffer.from(text).toString("base64"), "text/plain", detail);
  }

  /** The files and folders as attachments, for a caller that delivers them itself. */
  async prepare(uris: readonly vscode.Uri[]): Promise<Attachment[]> {
    const items: Attachment[] = [];
    for (const uri of uris) {
      try {
        const item = await this.fromUri(uri);
        if (item) items.push(item);
      } catch (err) {
        this.unreadable(path.basename(uri.fsPath), describeError(err));
      }
    }
    return items;
  }

  async addFile(uri: vscode.Uri): Promise<void> {
    if (uri.scheme !== "file") return;
    try {
      await this.attachUri(uri);
    } catch (err) {
      this.unreadable(path.basename(uri.fsPath), err instanceof Error ? err.message : String(err));
    }
  }

  /** Files dropped into the webview, which cannot expose a path for OS drags. */
  async dropFiles(files: DroppedFile[]): Promise<void> {
    for (const file of files) {
      try {
        if (file.base64 !== undefined) {
          await this.attachInline(file.name, file.base64, file.mime, file.name);
          continue;
        }
        const uri = file.uri
          ? (() => {
              const parsed = vscode.Uri.parse(file.uri);
              return parsed.scheme === "file" ? parsed : undefined;
            })()
          : file.path
            ? vscode.Uri.file(file.path)
            : undefined;
        if (uri) await this.attachUri(uri, file.name);
      } catch (err) {
        this.unreadable(file.name, describeError(err));
      }
    }
  }

  /** Native file picker: a reliable alternative to drag & drop, which VS Code gates behind Shift. */
  async pickFiles(): Promise<void> {
    const uris = await vscode.window.showOpenDialog({
      canSelectMany: true,
      title: vscode.l10n.t("Attach files to the chat"),
      openLabel: vscode.l10n.t("Attach"),
    });
    if (!uris) return;
    for (const uri of uris) {
      await this.addFile(uri);
    }
  }

  /** True for an inline copy this service staged itself — the only temp paths the webview may open. */
  private isTempCopy(target: vscode.Uri): boolean {
    return this.tempAttachments.has(normalizePathKey(target.fsPath)) && isWithinDirectory(target.fsPath, this.tempDir);
  }

  /**
   * Opens an attachment chip: a temp copy or a project file. Both are real paths; the URI arrives
   * from the webview, so nothing outside the workspace/temp allowlist may be opened.
   */
  async open(uri: string): Promise<void> {
    let parsed: vscode.Uri;
    try {
      parsed = vscode.Uri.parse(uri);
    } catch {
      return;
    }
    if (parsed.scheme !== "file") return;
    const target = parsed.with({ query: "", fragment: "" });
    const file = normalizePathKey(target.fsPath);
    const folder = vscode.workspace.getWorkspaceFolder(target);
    const tempCopy = this.isTempCopy(target) && (await isWithinDirectoryReal(target.fsPath, this.tempDir));
    const projectFile = !!folder && (await isWithinDirectoryReal(target.fsPath, folder.uri.fsPath));
    if (!tempCopy && !projectFile) {
      this.log(`[chat] blocked an attempt to open an attachment outside the workspace: ${file}`);
      return;
    }
    // @-mentions of a selection carry a 1-based `?start=&end=` range: jump to its first line.
    let line: number | undefined;
    try {
      const start = Number(new URLSearchParams(parsed.query).get("start"));
      if (Number.isInteger(start) && start > 0) line = start - 1;
    } catch {
      // A malformed range simply opens the file at the top.
    }
    if (line === undefined) {
      if (
        await fs.stat(target.fsPath).then(
          (s) => s.isDirectory(),
          () => false,
        )
      ) {
        await vscode.commands.executeCommand("revealInExplorer", target);
        return;
      }
      // Preserve `vscode.open`: it is the only way to show images/PDFs, not just text documents.
      await vscode.commands.executeCommand("vscode.open", target);
      return;
    }
    const doc = await vscode.workspace.openTextDocument(target);
    const editor = await vscode.window.showTextDocument(doc, { preview: true });
    this.revealLine(editor, line);
  }

  async dispose(): Promise<void> {
    for (const file of this.tempAttachments) {
      try {
        await fs.unlink(file);
      } catch {
        // Best effort: the OS may already have removed the temp file.
      }
    }
    this.tempAttachments.clear();
  }
}
