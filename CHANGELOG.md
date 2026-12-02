# Changelog

Legend: **`User — …`** entries change something you can see or use. **`Internal — …`** entries are
build, CI or architecture work, condensed to one line; the reasoning lives in
[DECISIONS.md](docs/DECISIONS.md) and [SPEC.md](SPEC.md).

## Unreleased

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

## 0.5.4 — 2026-11-30

- **User — Arrow keys in a multi-line prompt:** `↑`/`↓` in the composer move between the lines of the
  prompt and only recall the previous prompt from the first line (`↓`, the next one from the last
  line), instead of jumping to history on every press.
- **User — Turn summary after a queued prompt:** when a queued prompt starts right after the previous
  reply, that reply now gets its closing summary (time, steps, tokens, cost) instead of none, and the
  new reply's steps are no longer counted into it. The queued prompt appears after every step of the
  previous reply instead of in the middle of them.
- **User — Live turn timer:** while the agent works, a footer at the end of the chat shows when the
  turn started, how long it has been running and how many steps it has taken so far.
- **User — Background jobs you can follow:** the _Background subagent_ card has the **Open subagent
  conversation** button, and background job cards show how long the job has been running. Each
  command in the _Waiting for background command_ card shows its running time and a **Show in chat**
  button that unfolds the step holding the call and points at it.
- **User — Open a subagent from its request:** a permission or question raised by a subagent has the
  **Open subagent conversation** button next to its name, so you can see what it is doing before
  answering.
- **User — Session list names the job:** a session waiting on a background subagent says _Background
  subagent_ (or the job's kind) instead of _Waiting for background command_.

## 0.5.3 — 2026-11-30

- **User — A richer status bar panel:** the account rows of the `$(account) OpenCode` hover now really
  render as themed rounded rows (VS Code was stripping their styling), with the active account first and
  the others muted. The panel ends with **Add account** and **Settings** links, shows a spinner while
  the accounts load, and each hint carries its fix: **Sign in** when no account is connected, **Logs**
  when they could not be read, **Manage workspace trust** in an untrusted workspace. The trust hint
  clears as soon as trust is granted.
- **User — Status bar accounts stay accurate:** the hover no longer keeps the accounts of a stopped,
  failed or replaced server (it shows a spinner while the new one starts), an older account read that
  finishes late can no longer overwrite a newer one, and a failed read from the **OpenCode login**
  command shows the "could not load" hint with its **Logs** link instead of "No connected account".
- **User — Notices in time order:** failure, interruption and compaction notices are placed by the
  time of their event instead of always at the bottom of the conversation.
- **User — A failed history read no longer empties the chat:** when reloading the open conversation
  (after a reconnect, a live poll or a manual sync) cannot read its messages, the conversation stays
  as it was and live updates from other clients keep arriving. A failed live-poll request is retried on
  the next tick instead of rebuilding the whole session.
- **User — Source files sent as text to an external server:** files outside the workspace that are
  inlined for an `opencode.endpoint` server, such as `.ts`, `.py` or `.go`, are sent as `text/plain`
  when their content is text, instead of as an opaque binary.
- **User — Models kept after a sign-in hiccup:** if the model list cannot be re-read after you connect,
  switch or remove an account, the chat keeps its current models instead of showing none, and the
  Connect panel says the account was saved but the list could not be refreshed (a completed OAuth
  sign-in used to end with no message at all in that case).
- **User — Workspace at a filesystem root:** with `/` or a drive root opened as the folder, files from
  the chat are no longer all treated as outside the workspace.

## 0.5.2 — 2026-11-27

- **User — Prompt variables filled when you send:** a library prompt goes into the composer as written,
  with `$selection`, `$file`, `$diff` and `$problems` marked, and they are filled from the editor and
  working tree at the moment you press Enter — no stale snapshot, no huge diff in the input box. A
  `$diff` typed by hand is sent as written.
- **User — The chat remembers where you were:** after a window reload, or when a hidden chat view is
  shown again, it returns to the message you were reading instead of jumping to the end.
- **User — Conditional questions:** questions whose `when` rules depend on an earlier answer appear
  only when that answer calls for them, and are left out of the reply otherwise.
- **User — Background jobs after a reconnect:** jobs that started or finished while the chat was
  disconnected are picked up from the server's job list on connect and after every reconnect.
- **Internal — Known limits refreshed:** entries made obsolete by OpenCode 2.4.1 and VS Code 1.134
  were removed or rewritten.
- **User — Long sessions open at the end:** a session with more than 2000 messages now shows its
  newest messages instead of its oldest, and the live poll no longer reloads the whole chat every two
  seconds; search and session-list badges also read the newest messages.
- **User — Apply to file saves and no longer blocks the chat:** the accepted change is saved, so the
  agent sees it on disk, a refused edit is reported instead of "Change applied", and sending, stopping
  or answering a permission works while the review is open.
- **User — Smaller fixes:** `file.ts:0` opens the file instead of failing; a failed auto-approval shows
  the request as waiting and notifies like a manual one; an unreachable server no longer flaps between
  connected and reconnecting; remote images in a reply appear as links instead of broken icons.
- **Internal — OpenAPI snapshot 2.4.1:** the contract snapshot now matches the bundled SDK; the unused
  2.2.7 and 2.3.0 snapshots were removed.

## 0.5.1 — 2026-11-27

- **User — Tidier chat UI:** one agent picker instead of two "Build" menus when custom agents exist; a
  permission card lists each file once, next to its diff; the 1/2/3 shortcut hint shows only while the
  card has focus (when the keys work); rollback/regenerate on your prompts appear on hover or focus;
  the composer hint fits one line; the setup screen no longer repeats the error three times and only
  mentions Retry when the banner offers it; "1 step" instead of "1 steps".
- **User — Friendlier first screen and clearer state:** the empty chat shows the OpenCode mark and
  starters with icons; Auto-approve, when on, keeps its label and the theme's warning colour even in a
  narrow side bar; the turn footer keeps the cost visible by dropping the start time in typical side
  bars; the export button uses a download icon.
- **Internal — README demo:** an animated hero shows a real turn (question, edit approval, applied fix);
  `npm run demo:record` re-records it from the chat webview, so it stays in sync with the UI. The
  welcome tile gets a border in high-contrast themes.
- **User — No sideways scrolling in a narrow side bar:** hidden tooltips no longer widen the view, and
  tooltips pick their side again after the bar is resized.

## 0.5.0 — 2026-11-27

- **User — Free OpenCode models work again:** the embedded host now reports its OpenCode version to
  providers. Without it the OpenCode gateway treated the extension as an anonymous client and answered
  "Free usage limit reached" for free models such as `hy4-flash-free`, even with a signed-in account.
- **User — Native binaries on every platform:** the extension now ships one package per platform
  (Linux, Alpine, macOS and Windows on x64 and arm64), each with its own native modules. Previously the single
  package carried only the binaries of the machine that built it, and never the terminal (pty) one.
- **User — Calmer reconnects:** with an unreachable external server the event stream now backs off up
  to 10 s instead of retrying every half second.
- **User — Safer restricted mode:** prompts using `$diff` no longer run git before the workspace is
  trusted, and `opencode.autoApprovePermissions` / `opencode.sessionPermissions` are restricted settings.
- **User — Alpine support:** `alpine-x64` and `alpine-arm64` packages, for example for dev containers.
  OpenCode now loads the musl variant of its file watcher there instead of the glibc one.
- **User — Cancelled requests stop:** closing the Connect panel, switching folders or reconnecting now
  cancels the requests still in flight, and links, files and diffs open at once even while a
  connection or a session load is running.
- **User — Faster startup:** the ~20 MB OpenCode SDK is a separate bundle loaded on the first
  connection, so VS Code no longer parses it at startup in windows that never open the chat.
- **User — Shortcut no longer hides Replace:** _Search All Session Conversations_ moved to
  `Cmd/Ctrl+Alt+Shift+F`; `Cmd+Alt+F` (Replace on macOS) and list find work again.
- **User — Permission settings are user-level:** `opencode.autoApprovePermissions` and
  `opencode.sessionPermissions` are read from User or Remote settings only, so a repository cannot
  loosen them. The per-workspace Auto-approve toggle is unchanged.
- **User — Sign-in commands on Windows:** provider commands are quoted for the shell the terminal
  really runs (PowerShell by default), so they start there and cannot expand `$(…)`.
- **Internal — Lifecycle and packaging:** the embedded host is closed when a stop races its startup or
  its first request fails; webview HTML comes from one helper; `npm run verify:vsix` gates every package.

## Older releases

Releases before 0.5.0 are documented in [GitHub Releases](https://github.com/mattiamalonni/chat-for-opencode/releases).
At tag time each release's notes were generated from this file, so no history was lost when the
older sections were retired. The release workflow still needs the `## X.Y.Z — date` section of the
version being published; see [docs/RELEASING.md](docs/RELEASING.md).
