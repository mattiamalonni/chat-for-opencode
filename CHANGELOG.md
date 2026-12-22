# Changelog

Legend: **`User — …`** entries change something you can see or use. **`Internal — …`** entries are
build, CI or architecture work, condensed to one line; the reasoning lives in
[DECISIONS.md](docs/DECISIONS.md) and [SPEC.md](SPEC.md).

## 0.7.0 — 2026-12-22

- **User — Sessions in a side column:** the session list can now stay open beside the conversation.
  The new button in the list switches between menu and column (setting `opencode.sessionListLayout`).
  The column groups chats by date with the running ones and those waiting for you on top, can be
  resized, and hides from the header; in a narrow view the same list opens as a drawer.
- **User — New look:** the chat, _Accounts & providers_ and _What's New_ are redrawn around your VS
  Code theme: surfaces, borders and highlights are all derived from its colours, with one set of
  shapes and spacing everywhere. The header shows the chat's title (a dot marks a running reply) with
  search, a **…** menu (sync, compact, export) and _New session_ on the right, and attaching files moved to a paperclip
  inside the composer. The session menu groups chats by date, shows row actions only on the row in
  use and keeps its other commands at the bottom. High contrast themes keep a border around every element.
- **User — Changes shown in place:** a permission request to edit files now shows the changed lines
  right in the card, in your theme's diff colours, so you can decide without opening another editor;
  a long diff starts folded and Allow / Reject stay in view while you scroll it. Edit steps unfold
  to the same diff, with the raw tool input one click away.
- **User — Tidier panels:** _Tools & permissions_ counts the entries of each section and keeps its
  title in view while scrolling; _Usage_ leads each section with its main figures and draws the
  models' costs as bars.
- **User — Session timeline and subagent reply:** the timeline (`Ctrl+G` / `Cmd+G`) shows each turn's
  figures under its prompt, so long prompts stay readable in a narrow view; the reply box of a subagent
  grows with the text and has the same Stop and Send buttons as the main one.
- **User — No false compatibility warning:** opening a folder without a chat no longer says that
  _Conversation history_ does not match the extension's contract.
- **User — Nothing you write gets lost:** a permission request that appears while you type no longer
  takes the keyboard, so a "1" or a "3" of your text cannot approve or reject it. Starter prompts,
  library prompts, a queued message you edit and a prompt that comes back after a roll back are added
  to what is already written instead of replacing it. Attached files stay with their chat, and come back
  with the text when a message could not be sent. You can also start writing while OpenCode is starting.
- **User — Clearer answers from the chat:** a failed or interrupted reply has a **Retry** link, your own
  messages can be copied, a chat that is loading fades until it is ready, and search says _No
  results_, or which match you are on. The session filter and `@` tell "nothing found" from "still
  searching", `/` lists the closest name first, and `!command` says what Enter will do.
- **User — Easier to find:** the **…** menu includes the session timeline and shows the shortcuts, the
  permission buttons show their `1` / `2` / `3` keys, and starters about the active file or the selection
  send it along. In _Accounts & providers_ the keyboard follows each sign-in step.
- **User — Logs that say what happens:** the _OpenCode_ output channel now tells start-up, connection,
  each turn with its duration, tokens and cost, permissions, and the cause of every error the chat shows.
  It also warns when a model has not answered for 20 seconds. _Debug_ and _Trace_ levels add actions,
  requests and OpenCode's own messages. Prompts, replies and keys are never written.
- **Internal — Design tokens:** the three webviews share `src/webview/theme.css`.

## 0.6.6 — 2026-12-22

- **User — OpenCode 2.6.7:** the bundled OpenCode is now 2.6.7 (was 2.4.4). Claude models are capped
  at 432k tokens of context, subagents can nest two levels deep by default, and with a restrictive
  `plugin.use` policy a plugin from Git or a URL now needs a rule naming that exact source. A server
  older than 2.6 reached through `opencode.endpoint` now shows the untested-version warning.
- **Internal — OpenAPI snapshot 2.6.7:** the contract snapshot and generated types follow the bundled
  SDK; compared with 2.4.4 it only adds experimental routes, and no route or method is removed.
- **Internal — Audit fixes:** `cross-spawn` and `ws` are overridden to patched releases.

## 0.6.5 — 2026-12-03

- **User — Reasoning effort inside the model picker:** hover a model (or press `→`) to pick
  _Default_, _High_, … from a side menu, which also shows what the model accepts
  (e.g. _Text, Image, Tools_); clicking the model itself uses its default effort. The
  separate effort dropdown is gone: the closed model picker shows the context window and the effort
  after the name (e.g. _Hy4 flash Free 1M · High_).
- **User — Mention agents with `#`:** type `#` in the composer to pick a subagent such as
  `#explore` or `#general` and suggest the model hand work to it; `@` stays for files. The prompt
  reaches OpenCode as its usual `@agent` mention, without switching the session's agent.
- **User — OpenCode 2.4.4:** the bundled OpenCode is now 2.4.4 (was 2.4.3), with more accurate
  token counts after compaction, MCP tool calls retried across reconnects, and usage-limit reset
  times in local time; sending a prompt or a `!` command to an archived session no longer
  unarchives it.
- **Internal — OpenAPI snapshot 2.4.4:** the contract snapshot and generated types follow the bundled
  SDK; for the shapes the extension uses, 2.4.4 only adds a 409 on session shell and a 503 on
  `/api/shell`, both handled as a failed shell command.

## 0.6.4 — 2026-12-03

- **User — A real What's New page:** after an update, the release notes open in their own editor
  tab instead of a Markdown preview, with each change titled, the releases added since your previous
  version marked _New for you_, and a _Show this page after the next update_ checkbox to stop it
  opening (the same `opencode.showWhatsNew` setting).
- **User — About page:** _OpenCode: About_ (also in the **…** menu) opens the same page on its
  About tab: extension and bundled OpenCode versions, editor and platform, a **Copy details** button
  for bug reports, and links to the Marketplace, source code, issues and licenses.
- **User — Support the project:** the About tab has a small card to sponsor the extension on
  GitHub Sponsors, leave a review or star the repository; the extension page in VS Code and on the
  Marketplace shows a **Sponsor** button.
- **User — An invitation to support:** each day, after 50, 150 and 300 completed replies (at
  most three times a day), a small dialog over the chat suggests a star, a review or a sponsorship,
  only once a reply has finished. Only _Don't ask again_ ends it for good (its buttons just open
  the link), and `/sponsor` opens it on demand. Everything stays free.

## 0.6.3 — 2026-12-02

- **User — Compact from the header and the usage panel:** the compact button moved from the
  composer to the header, next to the other session actions, and the usage panel's Context section
  has **Compact now**. Both work only with an open, idle session; the panel's button waits for the
  first reply, since there is nothing to summarise before it.
- **User — Apply to file never loses an edit:** when the file changes while the preview is open
  (the agent kept working, or you edited it), applying stops and asks you to apply the code again
  instead of overwriting the change.
- **User — Warning for passwords over plain http:** with `opencode.endpoint` on plain `http://` to
  another machine, the password travels unencrypted; the extension now warns once and suggests https
  or an SSH tunnel on localhost.
- **User — Tidier command palette:** _Stop current response_ appears only while a response runs,
  _Compact Conversation_ only when the session is idle, and _Set Server Password_ only with an
  external endpoint.
- **Internal — Server stop race:** a connection requested while the server was stopping now waits
  for a fresh host instead of receiving the one being closed. dompurify 3.5.1, marked 18.4.0 and
  mermaid 12.4.1.
- **User — OpenCode 2.4.3:** the bundled OpenCode is now 2.4.3 (was 2.4.1), with its fixes to
  built-in tools, MCP sign-in and providers; sending to an archived session now unarchives it.
- **Internal — OpenAPI snapshot 2.4.3:** the contract snapshot and generated types follow the bundled
  SDK; for the shapes the extension uses, 2.4.3 only adds optional fields.

## 0.6.2 — 2026-12-02

- **User — Shell commands with `!`:** `!npm test` in the composer runs the command in the session's
  folder, as in OpenCode's TUI, without starting a turn. The card shows the exit code when it ends,
  in red when the command failed, with its output behind **Output**; the agent sees both on the next
  prompt.
- **User — `/new`, `/rename` and `/undo`:** open a new session (and send the rest of the prompt
  there), rename the open one, or roll back its last turn with the usual confirmation, without
  leaving the keyboard.
- **User — Italian translation:** the chat, the Accounts & providers panel, notifications, commands,
  settings and the walkthrough are in Italian when VS Code is; other languages stay in English.
- **User — Side questions survive a reload:** answered `/btw` cards stay under their conversation
  after a window reload, until you dismiss them.
- **User — Steps stay as you left them:** steps you opened or folded by hand keep that state after a
  window reload.
- **User — Finished shell commands stay readable:** a shell command run from another client (such as
  the TUI) no longer vanishes from the chat when it ends; its card keeps the command, exit code and
  output.
- **User — Up/Down in a wrapped prompt:** in a long prompt that wraps onto several lines without line
  breaks, Up and Down now move the caret between the wrapped lines; the previous prompt is recalled
  only from the first line (Up) or the last line (Down), as with line breaks.
- **User — New README:** the Marketplace and GitHub page is now a short landing page with install,
  download and star buttons, a 60-second quick start and a feature table with custom line icons; the
  `.vsix` install and architecture notes moved to the contributor docs.
- **Internal — README icons:** `npm run readme:icons` renders the icons to PNG (the Marketplace
  refuses SVG in a README) from glyphs kept in `scripts/readme-icons.mjs`.
- **Internal — Translations check:** `npm run verify:l10n` (also in CI) fails when a translation
  bundle misses, keeps or garbles a string; `--report` prints the strings for a new language.
- **Internal — Release preparation:** `npm run release:prepare -- X.Y.Z` bumps the version, dates the
  Unreleased section and retires the changelog sections older than the last released minor (X.Y.0)
  in the release commit itself, replacing the clean-up that had to follow the release workflow.

## 0.6.1 — 2026-12-01

- **User — Reasoning effort picker never blank:** OpenCode reports a model's default effort as
  `"default"`, which the picker did not know, so it showed an empty box. That is now the _Default_
  entry; any other variant the model does not list is shown by name, and a saved choice the model no
  longer offers falls back to _Default_.
- **User — Chat polish:** in a wide view (the chat in an editor tab) the conversation, docked panels
  and composer keep a centred, readable column, and the session list and tools panel no longer span
  the whole width. Requests waiting for you get an amber accent and a quieter header; error banners
  use the theme's surface with a red accent instead of a solid red block; running times past an hour
  read "2h 5m"; the file hint ("Browse or Shift+drag") stays visible in a normal side bar.
- **User — Accounts & providers, redesigned:** the Connect panel is now a responsive _Accounts &
  providers_ tab. Accounts list their provider and sign-in type, with **Use**, rename and remove as
  compact controls that move under the name in a narrow column; provider cards count accounts
  correctly and say which variable an environment-only provider needs; sign-in runs as numbered
  steps with one primary action, and asks for a code only when the provider expects one. Notices can
  be dismissed.
- **User — Buttons by scope:** the view's title bar now holds the extension's actions — Tools &
  permissions, Connect provider, Open chat in editor and Settings, with reload, restart, stop, logs,
  setup, layout and What's New grouped in the **…** menu (also on the chat's editor tab). The chat
  header keeps the session's: search, sync, export and, set apart, New session. _Compact_ left the
  title bar; it stays in the composer and the command palette.
- **User — What's New in the editor:** after an update, the user-facing changes of the latest three
  releases open once in a Markdown preview instead of a card in the chat. Reopen it from the **…**
  menu of the OpenCode view, or turn off `opencode.showWhatsNew` to stop it opening after updates.

## 0.6.0 — 2026-12-01

- **User — Waiting sessions stay amber after a reload:** a session paused on a permission or question
  is marked amber in the session list even when its timestamps look settled. The list now reads the
  server's location-wide pending requests, one call for permissions and one for questions, instead of
  probing only the sessions that look busy.
- **User — Todo list setting:** `opencode.todoList` enables OpenCode's experimental `todowrite` tool in
  the embedded host, so the agent's todo list shows in the chat without editing your OpenCode config.
  Changing it offers a window reload.
- **User — Archive sessions:** each row in the session list can be archived instead of deleted, and the
  list header opens the archive, where sessions can be opened, restored or deleted.
- **User — Implement this plan:** after a turn of the _Plan_ agent, a card offers to switch to _Build_
  and carry the plan out in one click.
- **User — Mermaid diagrams:** `mermaid` code blocks in replies are drawn as diagrams, with **Source**
  to see the code. The diagram library is a separate bundle loaded only when a reply needs it.
- **User — What's new:** after an update, a card above the chat lists the release's highlights with a
  **Show me** button for each and a link to the full changelog; closing it hides it until the next
  release with highlights.
- **User — Reload configuration:** edits to `opencode.json`, `.opencode/` or the global OpenCode config
  apply without restarting: from the Tools & permissions panel, the view menu or the command palette.
  A banner offers the reload when one of those files changes, and the extension asks first when the
  reload would cancel pending permission requests.
- **User — Plugins:** the Tools & permissions panel lists installed plugins with their state and load
  errors, checks for updates and updates outdated ones.
- **User — Side questions:** `/btw <question>` answers from the conversation's context without adding
  anything to it; the answer shows in a card under the chat.
- **User — Tools & permissions:** a header panel lists the rules saved by **Always allow**, each with a
  **Revoke** button, and the folder's MCP servers with their state and error, with **Connect** /
  **Disconnect** until OpenCode restarts.
- **User — Stop a background job:** background job cards (subagent, shell, codemode, image, video)
  have a stop button.
- **User — Activity in the usage panel:** the last 7 or 30 days of local activity — cost, sessions,
  prompts, tokens, active days, tool failure rate and the most expensive models.
- **User — Faster long conversations:** only the newest 150 items are laid out; older ones are added as
  you scroll up, without moving what is on screen.
- **User — Usage panel:** the context meter opens a panel with the session's cost and token totals, the
  cost of the sessions in the list, and OpenCode Go allowance and Console budgets when signed in.

## Older releases

Releases before 0.6.0 are documented in [GitHub Releases](https://github.com/mattiamalonni/chat-for-opencode/releases).
At tag time each release's notes were generated from this file, so no history was lost when the
older sections were retired. The release workflow still needs the `## X.Y.Z — date` section of the
version being published; see [docs/RELEASING.md](docs/RELEASING.md).
