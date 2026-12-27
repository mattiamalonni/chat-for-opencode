import * as vscode from "vscode";

/**
 * Opens a web or mail address exactly as written. Given a `Uri`, VS Code decodes the address and encodes
 * it again without its `%26`, `%2B` or `%23`, so a search for "a&b" or a sign-in link opened another page.
 * It accepts a string too, although the typings only name `Uri`.
 */
export async function openUrl(url: string): Promise<boolean> {
  if (!URL.canParse(url)) return false;
  // `URL` encodes spaces and accents, which the system would refuse, and leaves existing escapes alone.
  return await vscode.env.openExternal(new URL(url).href as unknown as vscode.Uri);
}
