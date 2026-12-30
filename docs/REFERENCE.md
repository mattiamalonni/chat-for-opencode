# Reference

Commands and settings are generated from `package.json` + `package.nls.json` by `npm run gen:docs`.
Do not edit the generated blocks by hand; change the manifest and regenerate.

## Commands

<!-- BEGIN GENERATED: commands -->

| Command                                                | Default key          | Notes                                                                        |
| ------------------------------------------------------ | -------------------- | ---------------------------------------------------------------------------- |
| OpenCode: New Session                                  | –                    |                                                                              |
| Add to OpenCode Chat                                   | Cmd/Ctrl+Alt+Shift+O | editor context menu; the selected lines, or the whole file                   |
| Add to OpenCode Chat                                   | –                    | Explorer context menu, one or more files or folders                          |
| Add to OpenCode Chat                                   | –                    | terminal context menu, with some text selected                               |
| OpenCode: Open Extension Settings                      | –                    | toolbar gear icon                                                            |
| OpenCode: Restart Server…                              | –                    | **…** menu → _Troubleshooting_, with confirmation                            |
| OpenCode: Compact Conversation                         | –                    | header and usage panel; in the command palette when idle                     |
| OpenCode: Search All Session Conversations             | Cmd/Ctrl+Alt+Shift+F | searches titles and message bodies across every session                      |
| OpenCode: Stop Current Response                        | –                    | in the command palette while a response runs                                 |
| OpenCode: Open Chat in Editor                          | –                    |                                                                              |
| OpenCode: Account                                      | –                    | view saved logins or sign in                                                 |
| OpenCode: Connect Provider…                            | –                    |                                                                              |
| OpenCode: Show Logs                                    | –                    | **…** menu → _Troubleshooting_                                               |
| OpenCode: Set Server Password…                         | –                    | external server only                                                         |
| OpenCode: Tools & Permissions                          | –                    |                                                                              |
| OpenCode: Reload Configuration                         | –                    |                                                                              |
| OpenCode: What's New                                   | –                    |                                                                              |
| OpenCode: About                                        | –                    |                                                                              |
| OpenCode: Stop Server                                  | –                    |                                                                              |
| OpenCode: Move Chat View… (left/right side bar, panel) | –                    | left/right side bar or panel                                                 |
| OpenCode: Check Setup…                                 | –                    | show the bundled-SDK setup help, open settings or logs, retry the connection |

<!-- END GENERATED: commands -->

## Settings

<!-- BEGIN GENERATED: settings -->

| Setting                                | Default                                    | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `opencode.endpoint`                    | `""`                                       | URL of an OpenCode server you run yourself (e.g. `http://127.0.0.1:4096`). When unset, the bundled SDK hosts OpenCode inside VS Code. Use **OpenCode: Set Server Password…** to store the server password in the OS keychain.                                                                                                                                                                                                                                                                                                                  |
| `opencode.autoContext`                 | `true`                                     | Show the active file and selection as context chips. Selections are attached automatically; add the active file to a message with one click.                                                                                                                                                                                                                                                                                                                                                                                                   |
| `opencode.dropzone`                    | `true`                                     | Enable drag & drop of files into the chat to attach them to the message. Enabled by default; disable it if drag & drop interferes with VS Code (which normally opens dropped files in an editor unless Shift is held).                                                                                                                                                                                                                                                                                                                         |
| `opencode.sessionPermissions`          | ask before edits, shell and external files | Permission rules (`action`, `resource`, `effect`) added to new sessions. By default the extension asks before edits, shell commands and access outside the workspace; set `[]` to restore OpenCode's permissive defaults. User or Remote settings only: a workspace's own settings cannot change them. See https://opencode.ai/docs/permissions/.                                                                                                                                                                                              |
| `opencode.autoApprovePermissions`      | `false`                                    | Default for the Auto-approve toggle in workspaces where it was never switched. User or Remote settings only: a workspace's own settings cannot enable it. Automatically approve every permission request (edits, shell commands, access outside the workspace) without showing the approval panel above the composer. Requests are granted once, so saved rules are untouched. Off by default: enable it only if you trust the agent with unattended changes.                                                                                  |
| `opencode.notifyOnComplete`            | `false`                                    | Show a notification when a turn finishes while the chat is hidden, with an action to open it. Off by default to avoid noise on long sessions.                                                                                                                                                                                                                                                                                                                                                                                                  |
| `opencode.notifyOnFailure`             | `true`                                     | Show a notification when a turn fails while the chat is hidden, with an action to open it.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `opencode.sessionPageSize`             | `10`                                       | Number of sessions shown per page in the session list. Use **Load more sessions** to fetch the next page.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `opencode.sessionListLayout`           | `"menu"`                                   | Where the chat shows its sessions: `menu` opens them from the header, `side` keeps them in a column beside the conversation, grouped by date. When the view is too narrow for a column, `side` opens the same list as a drawer. The button in the session list switches between the two.                                                                                                                                                                                                                                                       |
| `opencode.showWhatsNew`                | `true`                                     | Open **What's New** (the user-facing changes of the latest releases) in its own editor tab after the extension is updated. The page has a checkbox for this same setting. It can always be reopened from the **…** menu of the OpenCode view or with _OpenCode: What's New_.                                                                                                                                                                                                                                                                   |
| `opencode.todoList`                    | `false`                                    | Enable OpenCode's experimental `todowrite` tool in the embedded host, so the agent can keep a todo list that the chat shows as a panel. Off by default because it adds a tool to every session. Takes effect after a window reload; it has no effect on a server reached through `#opencode.endpoint#`, which reads its own `experimental.todo` setting.                                                                                                                                                                                       |
| `opencode.collapseFinishedTurns`       | `true`                                     | From the third step of a turn on, gather its steps and comments in one line above the latest one, then above the answer. Click the line to read them. Disable it to keep every step in sight.                                                                                                                                                                                                                                                                                                                                                  |
| `opencode.toolOutputLimit`             | `4000`                                     | Characters of a tool's output shown inline before the **Show all output** button. Raise it to review long command output without expanding every card.                                                                                                                                                                                                                                                                                                                                                                                         |
| `opencode.headlessBrowser`             | `false`                                    | Let the agent use a hidden Chrome or Edge to open your local app, take screenshots and read the console. It runs [Playwright MCP](https://github.com/microsoft/playwright-mcp), which `npx` downloads from npm the first time, so Node.js is needed. VS Code asks you to confirm before it is turned on, whoever changes this setting. The browser starts with an empty profile and asks before opening a page; `#opencode.headlessBrowserAllowedHosts#` limits the sites it can reach. Bundled OpenCode only, not with `#opencode.endpoint#`. |
| `opencode.headlessBrowserAllowedHosts` | `["*"]`                                    | Sites the headless browser may reach; `*`, the default, is every site. To limit it, list the hosts, for example `fonts.gstatic.com` or `*.example.com`, or leave the list empty for this computer only, which is always allowed. The limit also covers what your own pages load, such as fonts and remote APIs.                                                                                                                                                                                                                                |
| `opencode.promptLibrary`               | `[]`                                       | Reusable prompts offered by `/` in the chat. Each entry needs a unique `id`, a `title` and the `text` to insert; `description` is optional. The text may contain `$selection`, `$file`, `$diff` and `$problems`, which are filled from the editor and workspace when the message is sent. Built-in prompts (explain, tests, bugs, optimize, document, review, problems, commit) are always available.                                                                                                                                          |

<!-- END GENERATED: settings -->

## Keys inside the chat

`Cmd/Ctrl+F` searches messages (`F3`/`Shift+F3` for next/previous, `Esc` closes and clears),
`Cmd/Ctrl+R` re-syncs the current session, `Cmd/Ctrl+L` toggles the session list, `Cmd/Ctrl+M` opens
the model picker, `Cmd/Ctrl+G` opens the session timeline and `Cmd/Ctrl+N` starts a new session
when the chat has focus. In the session list,
`↑`/`↓` walk the filtered sessions, `Enter` selects one and returns focus to the composer
(`Esc`/`Cmd/Ctrl+L` closes it). With the list in a side column, `Cmd/Ctrl+L` moves the focus into it
and back to the composer, and `Esc` clears the filter, then returns to the composer. Selecting a model also returns focus to the composer.
`Enter` in the composer, like the send button, sends or queues while the agent runs, `Ctrl/Cmd+Enter` interrupts and sends
now, and `Shift+Enter` adds a new line. `↑` recalls the prompts sent in this session, newest first,
and `↓` walks forward until it restores the draft you were typing. In a multi-line prompt the arrows
first move between lines: `↑` recalls only from the first line and `↓` only from the last.

## Slash commands handled in chat

The composer resolves these locally before sending anything to OpenCode and lists them alongside
server commands and skills under `/`:

- `/fork [prompt]` copies the full history into a new sibling session, opens it, then sends the
  optional prompt (with attachments and context) in the new branch.
- `/compact [prompt]` compacts the open session, then sends the optional prompt in the same
  conversation.

Both need an idle session: while a turn runs the command is refused and the text stays in the
composer. They shadow a server command with the same name, so their behaviour is always the one
described here.

## Session timeline

`Cmd/Ctrl+G` while the chat has focus opens a searchable picker of this session's turns, newest
first. `↑`/`↓` walk the list, typing filters prompts, `Enter` jumps to the selected prompt and
highlights it, and `Esc` closes the picker. Focus returns to the composer after a jump.
