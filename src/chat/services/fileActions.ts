import * as fs from "node:fs/promises";
import * as vscode from "vscode";
import type { Attachment, DroppedFile, HostMessage } from "../../shared/protocol";
import { openUrl } from "../../openUrl";
import type { PromptFile } from "../../shared/api";
import type { AttachmentService } from "../attachmentService";
import { siteUrl } from "../../shared/fileRef";
import { translatedStrings } from "./controllerSupport";
import type { ControllerState } from "./controllerState";

/** Attachment pickup, notices and opening untrusted file/link references from chat content. */
export interface FileActionDeps {
  state: ControllerState;
  attachments: AttachmentService;
  post(msg: HostMessage): void;
  logWarn(line: string): void;
  isWithinWorkspace(path: string): Promise<boolean>;
}

const exists = (path: string) =>
  fs.stat(path).then(
    () => true,
    () => false,
  );

export class ChatFileActions {
  constructor(private readonly d: FileActionDeps) {}

  addAttachment(item: Attachment): void {
    this.d.post({ type: "addAttachment", item });
  }

  noticeTooLarge(name: string): void {
    const s = translatedStrings();
    this.d.post({ type: "notice", error: { kind: "requestFailed", message: s["error.attachmentTooLarge"], detail: name, actions: [] } });
  }

  noticeUnreadable(name: string, detail: string): void {
    const s = translatedStrings();
    this.d.post({
      type: "notice",
      error: { kind: "requestFailed", message: s["error.attachmentUnreadable"], detail, actions: ["showLogs"] },
    });
    this.d.logWarn(`[chat] skipped unreadable attachment ${name}: ${detail}`);
  }

  async dropFiles(files: DroppedFile[]): Promise<void> {
    await this.d.attachments.dropFiles(files);
  }

  restoreFiles(files: PromptFile[]): Promise<Attachment[]> {
    return this.d.attachments.restore(files);
  }

  async pickFiles(): Promise<void> {
    await this.d.attachments.pickFiles();
  }

  /** Parses a chat file reference into a URI and an optional zero-based line. */
  private fileTarget(p: string): { uri: vscode.Uri; line?: number } | undefined {
    const folder = this.d.state.folder;
    if (!folder) return undefined;
    const m = /^(.*?)(?::(\d+)(?::(\d+))?)?$/.exec(p);
    const file = m?.[1] ?? p;
    // References are 1-based; `file.ts:0` from a reply must not become an invalid line -1.
    const line = m?.[2] ? Math.max(0, Number(m[2]) - 1) : undefined;
    const uri = file.startsWith("file:")
      ? vscode.Uri.parse(file)
      : /^([a-zA-Z]:[\\/]|\/)/.test(file)
        ? vscode.Uri.file(file)
        : vscode.Uri.joinPath(folder.uri, file);
    return { uri, line };
  }

  async openFile(p: string): Promise<void> {
    const target = this.fileTarget(p);
    // `example.com` in a reply looks like a file name: it is a site unless the project has that file.
    const site = siteUrl(p);
    if (site && !(target && (await exists(target.uri.fsPath)))) {
      await openUrl(site);
      return;
    }
    if (!target) return;
    const d = this.d;
    // Rendered chat content is untrusted model output. Never open a path outside any opened folder,
    // even through `../` or a symlink that lexically points inside but resolves elsewhere.
    if (!(await d.isWithinWorkspace(target.uri.fsPath))) {
      d.logWarn(`[chat] blocked an attempt to open a file outside the workspace: ${target.uri.fsPath}`);
      return;
    }
    await this.show(target);
  }

  private async show(target: { uri: vscode.Uri; line?: number }): Promise<void> {
    const uri = target.uri.with({ query: "" });
    let doc: vscode.TextDocument;
    try {
      doc = await vscode.workspace.openTextDocument(uri);
    } catch (err) {
      // An image, a PDF or another binary file is no text document, but VS Code has an editor for it.
      if (
        !(await fs.stat(uri.fsPath).then(
          (s) => s.isFile(),
          () => false,
        ))
      )
        throw err;
      await vscode.commands.executeCommand("vscode.open", uri);
      return;
    }
    const editor = await vscode.window.showTextDocument(doc, { preview: true });
    if (target.line !== undefined) this.revealLine(editor, target.line);
  }

  /**
   * A file tool reported this path and the user clicked its name. The click is the explicit consent
   * that untrusted prose never gives, so this is the one file-open path allowed outside the folders.
   */
  async openToolFile(p: string): Promise<void> {
    const target = this.fileTarget(p);
    if (target) await this.show(target);
  }

  revealLine(editor: vscode.TextEditor, line: number): void {
    const pos = new vscode.Position(line, 0);
    editor.selection = new vscode.Selection(pos, pos);
    editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
  }

  async openAttachment(uri: string): Promise<void> {
    await this.d.attachments.open(uri);
  }

  async openImage(src: string, file?: string): Promise<void> {
    await this.d.attachments.openImage(src, file);
  }

  async openLink(href: string): Promise<void> {
    if (/^https?:\/\//i.test(href) || href.startsWith("mailto:")) {
      await openUrl(href);
      return;
    }
    // A link in a reply is a URL: spaces and accents are encoded, and a fragment is not part of the path.
    let file = href
      .replace(/^\.\//, "")
      .replace(/#L(\d+).*$/, ":$1")
      .replace(/#.*$/, "");
    if (!file) return;
    try {
      // `file:` URIs are decoded when they are parsed.
      if (!file.startsWith("file:")) file = decodeURIComponent(file);
    } catch {
      // A stray `%` is part of the name.
    }
    await this.openFile(file);
  }
}
