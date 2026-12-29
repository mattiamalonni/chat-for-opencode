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
 * VS Code up to 1.134 at least keeps the inner editors of a closed multi-file diff (_View all changes_)
 * among the visible ones, one of them as the active one: the chat then offered a file closed long before.
 * Such leftovers have no column and come in pairs (the two sides), while a peek view adds a single one.
 */
function leftoverEditors(): Set<vscode.TextEditor> {
  const embedded = vscode.window.visibleTextEditors.filter((e) => e.viewColumn === undefined);
  if (embedded.length < 2) return new Set();
  // An input VS Code does not describe may be the multi-file diff itself, still open.
  const diffOpen = vscode.window.tabGroups.all.some((g) => g.activeTab && !isSingleEditorTab(g.activeTab.input));
  return new Set(diffOpen ? [] : embedded);
}

function isSingleEditorTab(input: unknown): boolean {
  return (
    input instanceof vscode.TabInputText ||
    input instanceof vscode.TabInputTextDiff ||
    input instanceof vscode.TabInputWebview ||
    input instanceof vscode.TabInputCustom ||
    input instanceof vscode.TabInputTerminal
  );
}

/**
 * The editor the user is working in. VS Code reports none while a webview has the focus, so with the chat
 * open in a tab the file beside it was never the "active" one: use the last one while it is still on screen.
 */
export function currentEditor(): vscode.TextEditor | undefined {
  const leftovers = leftoverEditors();
  const active = vscode.window.activeTextEditor;
  if (active && !leftovers.has(active)) return active;
  const visible = vscode.window.visibleTextEditors.filter((e) => !leftovers.has(e));
  if (leftovers.size > 0) {
    const column = vscode.window.tabGroups.activeTabGroup.viewColumn;
    const shown = visible.find((e) => e.viewColumn === column) ?? visible.find((e) => e.viewColumn !== undefined);
    if (shown) return shown;
  }
  return last && visible.includes(last) ? last : undefined;
}
