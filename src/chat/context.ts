import * as path from "node:path";
import * as vscode from "vscode";
import { currentEditor, watchActiveEditor } from "./activeEditor";
import type { Attachment, ContextItem } from "../shared/protocol";

function fileUriWithRange(uri: vscode.Uri, start?: number, end?: number): string {
  const base = uri.with({ query: "", fragment: "" }).toString();
  return start !== undefined && end !== undefined ? `${base}?start=${start}&end=${end}` : base;
}

export function selectionAttachment(editor: vscode.TextEditor): Attachment | undefined {
  const sel = editor.selection;
  if (sel.isEmpty || editor.document.uri.scheme !== "file") return undefined;
  const start = sel.start.line + 1;
  // A selection ending at column 0 doesn't include that line.
  const end = sel.end.character === 0 && sel.end.line > sel.start.line ? sel.end.line : sel.end.line + 1;
  const name = path.basename(editor.document.uri.fsPath);
  return {
    uri: fileUriWithRange(editor.document.uri, start, end),
    name,
    kind: "selection",
    detail: start === end ? `${name}:${start}` : `${name}:${start}-${end}`,
  };
}

/** Tracks the active editor and selection and reports them as removable context chips. */
export class ContextTracker implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly onChange: (items: ContextItem[]) => void) {
    this.disposables.push(
      watchActiveEditor(),
      vscode.window.onDidChangeActiveTextEditor(() => this.schedule()),
      // Closing the file beside a focused chat tab changes no active editor.
      vscode.window.onDidChangeVisibleTextEditors(() => this.schedule()),
      vscode.window.onDidChangeTextEditorSelection(() => this.schedule()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("opencode.autoContext")) this.schedule();
      }),
    );
  }

  schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.onChange(this.current()), 150);
  }

  current(): ContextItem[] {
    if (!vscode.workspace.getConfiguration("opencode").get<boolean>("autoContext", true)) return [];
    const editor = currentEditor();
    if (!editor || editor.document.uri.scheme !== "file") return [];
    const uri = editor.document.uri;
    const rel = vscode.workspace.asRelativePath(uri, false);
    const items: ContextItem[] = [
      { id: fileUriWithRange(uri), kind: "file", uri: fileUriWithRange(uri), label: path.basename(uri.fsPath), detail: rel },
    ];
    const sel = selectionAttachment(editor);
    if (sel) items.push({ id: sel.uri, kind: "selection", uri: sel.uri, label: sel.detail ?? sel.name, detail: rel });
    return items;
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    for (const d of this.disposables) d.dispose();
  }
}

/**
 * Collects the glob patterns from VS Code's `search.exclude` / `files.exclude` settings. Each setting is
 * a map of glob -> enabled flag. Only enabled, non-empty string globs are kept, duplicates are removed,
 * and malformed values are ignored. Kept pure so it can be tested without a real VS Code host.
 */
export function excludeGlobs(...sources: unknown[]): string[] {
  const globs = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value === "string" && value.length > 0) globs.add(value);
  };
  for (const source of sources) {
    if (Array.isArray(source)) {
      for (const value of source) add(value);
    } else if (source && typeof source === "object") {
      for (const [glob, enabled] of Object.entries(source)) {
        if (enabled === true) add(glob);
      }
    }
  }
  return [...globs];
}

/** Converts a VS Code glob into a regex; a match on a directory also matches its descendants. */
function excludeToRegExp(glob: string): RegExp {
  let re = "^";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        // `**/` matches zero or more path segments.
        if (glob[i + 1] === "/") {
          i++;
          re += "(?:.*/)?";
        } else {
          re += ".*";
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`${re}(?:/.*)?$`);
}

/** `findFiles` takes a single glob, so combine several excludes with brace expansion. */
function asGlobPattern(exclude: readonly string[]): string | undefined {
  if (exclude.length === 0) return undefined;
  return exclude.length === 1 ? exclude[0] : `{${exclude.join(",")}}`;
}

interface IndexedFile {
  uri: vscode.Uri;
  /** Path inside its folder; `label` also names the folder when there is more than one. */
  rel: string;
  label: string;
  folder?: boolean;
}

/** The workspace file list with fuzzy search for `@` mentions, scanned on first use. */
export class FileIndex implements vscode.Disposable {
  private files: IndexedFile[] | undefined;
  private loading: Promise<IndexedFile[]> | undefined;
  /** Bumped on every invalidation/dispose so a stale in-flight scan cannot commit its result. */
  private generation = 0;
  private readonly watchers: vscode.FileSystemWatcher[];
  private readonly exclude: string[];

  constructor(private readonly folders: readonly vscode.WorkspaceFolder[]) {
    const config = vscode.workspace.getConfiguration(undefined, folders[0]?.uri);
    this.exclude = excludeGlobs(config.get("search.exclude"), config.get("files.exclude"));
    // `createFileSystemWatcher` has no `exclude` argument, so skip events for excluded paths here.
    // Compiled once: an install or a build fires thousands of events.
    const excluded = this.exclude.map(excludeToRegExp);
    const invalidate = (uri: vscode.Uri): void => {
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      const rel = folder && path.relative(folder.uri.fsPath, uri.fsPath).replace(/\\/g, "/");
      if (rel !== undefined && excluded.some((glob) => glob.test(rel))) return;
      this.files = undefined;
      // Disqualifies any scan already in flight: its result is already out of date.
      this.generation++;
    };
    this.watchers = folders.map((folder) => {
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, "**/*"), false, true, false);
      watcher.onDidCreate(invalidate);
      watcher.onDidDelete(invalidate);
      return watcher;
    });
  }

  private async scan(): Promise<IndexedFile[]> {
    const pages = await Promise.all(
      this.folders.map((folder) =>
        vscode.workspace.findFiles(new vscode.RelativePattern(folder, "**/*"), asGlobPattern(this.exclude), 20_000),
      ),
    );
    const files = new Map<string, IndexedFile>();
    for (const uri of pages.flat()) {
      // `asRelativePath` is relative to the containing folder, which keeps results readable in
      // multi-root; prefix the folder name when there is more than one to disambiguate duplicates.
      const rel = vscode.workspace.asRelativePath(uri, false).replace(/\\/g, "/");
      const owner = this.folders.length > 1 ? vscode.workspace.getWorkspaceFolder(uri) : undefined;
      files.set(uri.toString(), { uri, rel, label: owner ? `${owner.name}/${rel}` : rel });
      // Folders come from the paths of their files: VS Code has no search for them.
      const root = vscode.workspace.getWorkspaceFolder(uri);
      for (let dir = path.posix.dirname(rel); root && dir !== "." && dir !== "/" && !path.isAbsolute(dir); dir = path.posix.dirname(dir)) {
        const folder = vscode.Uri.joinPath(root.uri, dir);
        const key = folder.toString();
        if (files.has(key)) break;
        files.set(key, { uri: folder, rel: dir, label: owner ? `${owner.name}/${dir}` : dir, folder: true });
      }
    }
    return [...files.values()];
  }

  private async list(): Promise<IndexedFile[]> {
    if (this.files) return this.files;
    if (!this.loading) {
      const generation = this.generation;
      this.loading = this.scan()
        .then((files) => {
          // Only commit if nothing invalidated the index while the scan was running.
          if (generation === this.generation) this.files = files;
          return files;
        })
        // Also after a failure: keeping the rejected scan would break every later search.
        .finally(() => {
          this.loading = undefined;
        });
    }
    return this.loading;
  }

  async search(query: string, limit = 30): Promise<Attachment[]> {
    const scored: { file: IndexedFile; score: number }[] = [];
    for (const file of await this.list()) {
      const own = fuzzyScore(query, file.rel);
      const score = file.label === file.rel ? own : Math.max(own, fuzzyScore(query, file.label));
      if (score > 0) scored.push({ file, score });
    }
    // A folder never comes before a file that matches as well.
    const isFolder = (s: { file: IndexedFile }) => Number(s.file.folder ?? false);
    scored.sort(
      (a, b) =>
        b.score - a.score ||
        isFolder(a) - isFolder(b) ||
        a.file.label.length - b.file.label.length ||
        a.file.label.localeCompare(b.file.label),
    );
    return scored.slice(0, limit).map(({ file }) => ({
      uri: file.uri.toString(),
      name: path.basename(file.label),
      kind: file.folder ? ("folder" as const) : ("file" as const),
      detail: file.folder ? `${file.label}/` : file.label,
    }));
  }

  dispose(): void {
    // Invalidate so a scan resolving after disposal cannot commit its files.
    this.generation++;
    this.files = undefined;
    for (const watcher of this.watchers) watcher.dispose();
  }
}

/** Subsequence match; rewards basename hits, contiguous runs and prefix matches. 0 = no match. */
function fuzzyScore(query: string, candidate: string): number {
  if (!query) return 1;
  const q = query.toLowerCase();
  const c = candidate.toLowerCase();
  const base = c.slice(c.lastIndexOf("/") + 1);
  let score = 0;
  if (base.startsWith(q)) score += 100;
  else if (base.includes(q)) score += 60;
  else if (c.includes(q)) score += 30;
  let qi = 0;
  let run = 0;
  for (let i = 0; i < c.length && qi < q.length; i++) {
    if (c[i] === q[qi]) {
      qi++;
      run++;
      score += 1 + run;
    } else {
      run = 0;
    }
  }
  return qi === q.length ? score : 0;
}
