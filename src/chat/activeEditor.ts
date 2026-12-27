import * as vscode from "vscode";

let last: vscode.TextEditor | undefined;

/** Remembers the last text editor that had the focus, for {@link currentEditor}. */
export function watchActiveEditor(): vscode.Disposable {
  last = vscode.window.activeTextEditor;
  return vscode.window.onDidChangeActiveTextEditor((editor) => {
    if (editor) last = editor;
  });
}

/**
 * The editor the user is working in. VS Code reports none while a webview has the focus, so with the chat
 * open in a tab the file beside it was never the "active" one: use the last one while it is still on screen.
 */
export function currentEditor(): vscode.TextEditor | undefined {
  return vscode.window.activeTextEditor ?? (last && vscode.window.visibleTextEditors.includes(last) ? last : undefined);
}
