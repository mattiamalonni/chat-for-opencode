# Decisions

## D4 — Reducer in the webview, server as source of truth

History is re-fetched on view creation and after every event-stream resubscribe; live events are
forwarded unchanged. This keeps the host stateless w.r.t. message content, avoids `retainContextWhenHidden`
(memory), and makes the reducer a pure function testable in Node.

## D5 — Preact + marked + DOMPurify + highlight.js (common subset)

Preact is ~4 KB; marked is fast and dependency-free; DOMPurify because model output may contain
HTML; highlight.js `lib/common` covers ~35 languages and works with VS Code theme colours via CSS
variables. Total webview bundle stays well under 1 MB.

## D6 — Diffs from patches

The server returns unified patches (tool `metadata.files[]`, `permission.asked.metadata.files[]`,
`GET /session/{id}/diff`). The extension reconstructs the other side by applying the patch to the
current file content (forward for proposed changes, reverse for applied ones) and opens
`vscode.diff` with virtual documents. If the patch doesn't apply cleanly we show the raw patch.

For a whole turn or session, `openDiffs` does **not** read the files: `hunksSides` builds the two
sides from the patches' changed hunks (plus context) with a `===== file =====` header per file. The
native diff editor then shows only the modified regions in a single read-only view, and no file is
created on disk. The per-turn counts are stored on `TurnStats` when edits complete and recomputed
from history on load, because the post-turn reconciling resync can replace the live tool metadata.

## D7 — Keyboard isolation

The VS Code webview preload forwards every `keydown` that reaches `window` (bubble phase) to the
workbench keybinding service (verified in `src/vs/workbench/contrib/webview/browser/pre/index.html`).
The composer calls `stopPropagation()` for keys it owns (plain keys, Ctrl/Alt combos such as
Ctrl+J, Ctrl+R, Ctrl+K, AltGr chars), and lets a small allowlist through (clipboard, undo/redo,
select all, Cmd/Ctrl+Shift+P, Cmd/Ctrl+P, F-keys, …) so the preload's Electron clipboard handling
keeps working — VS Code implements Select All for webviews via `webview.selectAll()` →
`execCommand('selectAll')`, so `Cmd/Ctrl+A` must reach the preload too. IME:
`isComposing`/`keyCode 229`/`key === "Process"` never trigger send.

Cmd/Ctrl+N, Cmd/Ctrl+F, Cmd/Ctrl+R, Cmd/Ctrl+L and Cmd/Ctrl+M are the chords the webview claims from
VS Code: a `window` **capture-phase** listener stops them before the preload's bubble listener can
forward `did-keydown` to the workbench (where they would be "New Untitled File" / "Find" /
"Open Recent" / "Expand Line Selection" / "Toggle Tab Focus Mode") and respectively posts
`newSession`, opens and focuses the chat's message search, posts `sync` to reload the session from
the server (with the same busy guard as the header's sync button), toggles the in-chat session list,
or opens the model picker. Because key events only reach the webview while it is focused, this
applies only when the chat has focus.
Shift/Alt/Ctrl-on-mac variants are left alone (e.g. Cmd/Ctrl+Shift+F still runs VS Code's
"Find in Files").

## D8 — Todo list from `todowrite`

No todo endpoint/event exists; with `experimental.todo` the agent uses a `todowrite` tool whose
input contains `todos[]`. The UI shows the latest call's list.

## D9 — Permission requests are rendered in the attention overlay, not in the tool card

`permission.asked.source.id` equals the tool call id, so the request is attached to that tool card
_as a marker_; requests without a source are shown at the end of the conversation. The actionable
`PermissionCard` is rendered once in the attention overlay above the composer, where it cannot be
hidden inside a folded step or duplicated across cards. The tool card keeps only the `attention`
marker pointing to it. A completed `question` call is different: it is reclassified as prose in
`conversationModel.ts` and shown in the transcript as a read-only question/answer card. Questions
come from `input.questions` and answers from `metadata.answers` (or the tool's text result), both
stored by the server in session history. Until then the call stays an ordinary tool card with the
attention marker; only the pending form is actionable in the overlay, so there is exactly one place
to answer.

## D10 — Secondary Side Bar container

`contributes.viewsContainers.secondarySidebar` exists only from VS Code 1.104 (checked in
`viewsExtensionPoint.ts` at tags 1.103.0 / 1.104.0). The extension contributes only that container.
It used to support `engines.vscode ^1.99.0`, where VS Code logged a warning and placed the view in the
Explorer. Embedding the OpenCode SDK raised the floor to `^1.128.0` (at first `^1.134.0`) (the SDK needs the Node 24
runtime of recent extension hosts), so every supported version shows the view in the Secondary Side
Bar. _OpenCode: Move Chat View…_ (`workbench.action.moveView`) moves it elsewhere. An extra Activity
Bar container was rejected because it would create a duplicate, empty icon.

## D11 — Custom pickers instead of `<select>`

Native selects render with OS chrome inside webviews and cannot show descriptions, groups or a
search box. `Picker` (button + `listbox` popup) follows the ARIA listbox pattern (ArrowUp/Down,
Home/End, Enter, Escape, type-to-search for the model list) and is styled with `--vscode-quickInput*`
variables so it looks like VS Code's own quick picks.

## D12 — Incremental resync via a descending history page

The event stream is live-only (no `Last-Event-ID` replay), and the history cursor is opaque and can be
invalidated by compaction. We therefore store the newest history message id and, on reconnect,
request `order=desc` once: finding the known id gives an exact tail with **one** small request.
Anything else (id missing, request failed) falls back to the full load, so correctness never depends
on the optimisation. The webview merges the tail by message id (`sessionDelta`) instead of rebuilding
the state, keeping conversation-scoped UI state intact.

## D13 — Adapter + generated raw types instead of trusting the snapshot

`checkContract` reports raw shape drift; `src/shared/adapter.ts` converts raw payloads to the
canonical types used by the reducer, filling optional fields and dropping malformed entries. Raw
wire types are generated from the checked-in OpenAPI snapshot (`npm run gen:types`, verified in CI).
The two are deliberately separate: the adapter keeps the UI usable, the contract report keeps the
version warning honest. Supporting a new server version should extend the adapter, not the reducer.

## D14 — File icons are resolved from the user's icon theme, inlined as data URIs

VS Code has no API returning "the themed icon for this path": `ThemeIcon.File` only works in views
VS Code renders itself (tree, quick pick, timeline), and codicons cover only a handful of file types.
To make file chips and changed-file rows match the Explorer we therefore read `workbench.iconTheme`,
find the contributing extension in `vscode.extensions.all` (built-in Seti included), parse its JSON
with `vscode.workspace.fs.readFile`, and apply the documented association order: file name with a
parent path segment → file name → extension with parent → extension → language id → default. The
`light` / `highContrast` sections and `extends` are merged, and `files.associations` overrides the
language inferred from the path. The language id is reconstructed from installed extensions'
`contributes.languages` because the webview only knows a path — Seti, for example, maps TypeScript
only through `languageIds`, not `fileExtensions`.

Icons are requested lazily by the webview (one batch per frame), cached by the host and invalidated
when the icon theme, color theme, associations or installed extensions change. SVG and glyph-font
assets are inlined as data URIs rather than exposed with `asWebviewUri`: that avoids changing
`localResourceRoots` dynamically (the webview view can be recreated) and keeps the standalone UI
harness — which has no `asWebviewUri` — working unchanged. The cost is a base64 payload (Seti's
font is ~37 KB → ~50 KB), sent only with icon responses.

## D15 — Subagent input is surfaced in the parent chat, with the child's session id

A subagent has no composer and no approval UI of its own. Its `permission.asked` / `form.created`
events are stored in the child's `ChatState`, then collected into the parent's attention overlay
(labelled with the child's name). The cards reply with `request.sessionID` / `form.sessionID`, so the
existing protocol reaches the child without any new host message. The modal docks its own overlay
because its backdrop covers the chat's one; the main overlay drops child requests while the modal is
open so the same request is never rendered twice. Auto-approve is a property of the chat, not of the
session, so children inherit the parent's toggle. To keep the thread honest, the inline subagent card
shows an amber waiting marker while its child is blocked — the actionable card still lives only in
the overlay.

## D16 — Workspace Trust gates host creation and secret access

`untrustedWorkspaces.supported: "limited"` restricts `opencode.endpoint`.
The `isTrusted` check therefore sits before host creation and before any
credential listing (`ChatController.credentials()` / `GET /api/credential`), and publishes an error
card with a _Trust workspace_ action. The API
exposes `onDidGrantWorkspaceTrust`, so gaining trust reconnects without a reload while losing trust
takes effect on the next reload (all entry points re-check `isTrusted` in the meantime).

## D17 — One chat, several views; generation guards for async state

Host messages fan out to a `Set` of live webviews (sidebar + editor tabs) instead of a single view,
with per-view subscriptions and a `WebviewPanelSerializer` for restore. All views show the same
session; the composer state stays in each webview. Async work is invalidated by generation tokens
per concern (`connectGen`, `loadGen`, `childGen`, `executionGen`) plus client identity in `resync`;
`loadedConnection` records that `loadAll()` actually completed, so a failed first load on an external
server cannot make later reconnects no-ops. The first prompt uses a `fast` load path that skips the
catalog/session-list/diff round-trips on the critical path and runs them fire-and-forget instead.

## D18 — Applying a code block is a reviewable proposal, never a direct write

The webview sends only the block text plus the nearest file reference it saw in the reply. The host
validates that path against the workspace (including the real-path check), reads the current file,
and computes a proposal: full-file blocks are used verbatim, unified diffs go through the existing
`applyPatch`. A patch that does not apply is rejected before any UI is shown. The proposal opens as
a native diff through `DiffService.openProposal`, and the file is written with a `WorkspaceEdit`
only after a separate **Accept** in a notification; **Reject** or dismissing it writes nothing.
This keeps the "nothing without review" policy of the permission cards, and lets the whole flow be
unit-tested behind injected hooks (`ApplyCodeService`) rather than driving native notifications.

## D19 — Prompt variables are resolved in the host, not the webview

A `/` prompt can refer to the selection, the active file, the working-tree diff or the editor
diagnostics. The webview has no access to git or to diagnostics, so selecting a prompt posts only its
`id` and the host answers with the prompt text as written (`prefillDraft` with `template: true`). The
variables are filled when the message is sent: the webview flags that `send` (`resolveVariables`) and
the host resolves `$selection` / `$file` from the active editor and formats the working-tree diff and
diagnostics at that moment. Filling at send time keeps the values current and the composer short;
filling only flagged sends keeps a `$diff` typed by hand (e.g. in a shell snippet) untouched. User
prompts (`opencode.promptLibrary`) follow the same path, and the resolution is a pure, unit-tested
`resolvePromptVariables` function.

## D21 — Multi-root is a scope widening, not a second connection

`ServerRegistry` already keeps one handle per folder and the controller already persists the last
session per folder, so a full multi-connection chat was unnecessary for the main monorepo pain
point: not seeing the rest of the repository. `FileIndex` scans every workspace folder and
qualifies ambiguous paths with the folder name; path validation accepts any folder the user
explicitly opened (still after real-path resolution, so `../` and symlink escapes remain blocked);
session summaries carry their folder name. The active folder stays the single join root for
relative paths and the only one bound to a client/stream. Switching folders keeps the existing,
well-tested teardown path and restores that folder's last session via its own storage key. Adding
or removing a folder rebuilds the index instead of silently leaving stale results.

## D22 — Session list status is derived from history, not from server events

The three dots in the session list are produced by one classification of the last `user`/`assistant`/
`idle` message (`sessionTurnStatus`): an `idle` outcome, an unfinished assistant, or a completed
assistant carrying an `error`. Bookkeeping messages (compaction, notices, …) must not hide that
terminal message, and timestamps are kept only as a fallback when history is unavailable. This keeps
the red _Failed_ / _Interrupted_ indicator correct after a VS Code reload and when the turn ended on a
server that never wrote its `idle` marker, and it clears naturally when the next prompt arrives — no
separate event-driven flag can go stale. `needsInput` is the deliberate exception: pending permissions
and forms are not messages, have ids that never appear in history, and cannot be distinguished from a
tool that is merely running, so the amber dot comes from the live endpoints. `SessionListService`
reads the location-wide lists (`GET /api/permission/request`, `GET /api/form`) once per refresh, so
every listed session is covered, including after a reload. A server without those lists falls back to
the per-session endpoints, probed only when the session can have a pending request.

## D23 — No `@opencode` chat participant

The official docs mark the Chat Participant API as deprecated and "not supported in the Copilot
harness" (https://code.visualstudio.com/api/extension-guides/ai/chat, checked 2026-11-16), and the
native Chat view depends on the Copilot Chat extension. The extension keeps its own webview chat
instead of registering a participant.

## D24 — One log, three depths, no conversation content

Everything goes through `src/log/log.ts` into the _OpenCode_ output channel. `info` tells the story
(start-up, connection, each turn with duration, tokens and cost, permissions), `debug` adds user
actions, tools and the embedded host's messages, `trace` adds every request and event; `warn` and
`error` always carry the cause. The levels are VS Code's own, so there is no setting.

- **API calls are logged in one wrapper** (`apiLog.ts`), not at the call sites: many reads fail soft on
  purpose, and those failures were invisible. A repeated failure warns once, until the call works again.
- **Silence is reported.** A model that never answers sends no event and no error, so `turnLog.ts` warns
  when a turn waiting for the model receives nothing for 20 s, 1 min and 5 min. OpenCode announces a step only when the
  answer begins, so the wait starts with the turn, and again after each step.
- **The embedded host's log is off by default in the SDK**; `hostLog.ts` turns it on, one level quieter,
  because its `info` is mostly file watchers.
- **Never logged:** prompts, replies, tool input, process arguments, sign-in addresses. Credentials
  inside third-party error messages are masked by `redact`, the home folder becomes `~`.

## D25 — A running turn shows its latest calls, not its log

The fold of the current step used to be open while it streamed. A model that works without prose makes one
fold of the whole turn, so it stayed open in full: a column of "Thoughts" and "3 tool calls". The protocol's
units (step, thought, call) are not what the reader looks for, which is what is going on, what went wrong
and the outcome.

- **Live:** a summary and the latest three calls. Less history is in sight without a click; the summary and the
  live row are enough to tell that the work goes on.
- **Open:** one flat list. Groups of adjacent calls are gone: they cost a click and only told a count.
- **Titles** come from the thoughts themselves, not from a model call. When the first sentences are too short
  to say anything, the row falls back to "Thoughts".
- **Marks:** the icon of a row says what kind of work it is and colour is kept for what needs a look (running,
  waiting, failed). Success is the norm and has no tick; the chevron takes the place of the icon only under the
  pointer, on focus and while the row is open. Repeated on every row, both were noise.
- **Comments:** a model that comments on each step used to leave a sentence and a summary per step until the turn
  ended. Past comments now join the summary as they are overtaken. A short but important one is a click away; one
  of 500 characters or more stays out. The point where the summary ends is frozen while the reader is scrolled up.
- **Repeats** merge only when adjacent and equal, so the order of the work is never rearranged. Runs of different
  reads and searches are not grouped: it would bring back the nesting removed above. A failure followed by the
  same call going well reads as gone well, with the attempts inside.

## D26 — One way in from the editor

Quick Fixes, selection commands, the editor title button and the review/commit commands were removed in favour of
a chat-only interaction. That left no path from the code to the chat: someone who has just installed the
extension looks for it where the code is, and the automatic selection chip holds one selection at a time.

_Add to OpenCode Chat_ is the only one that came back, in the editor and the Explorer. It adds and never sends, has no
prompt of its own, and takes one row per menu. Commands with a built-in prompt stay in the `/` library. It is two
commands because VS Code passes the file to both menus, and only in the editor does the selection count.

The same command is in the terminal's menu, for its selected text, and the Explorer takes folders too: OpenCode reads
one as the list of what is in it.

The support invitation follows the same measure: once every 30 days at most, because a dialog over the chat
several times a day costs more users than the stars it brings.

## D27 — The oldest VS Code is the one that runs, not the one at hand

The floor was 1.134 because that was the version checked when the SDK was embedded; what it needs is Node 24, which
1.128 has. Editors built on VS Code follow it months later, so a floor higher than needed shuts out their users
without a reason. CI runs the integration suite on the floor; raise it only when a test there fails for a cause that
cannot be fixed here. `@types/vscode` has no 1.128 release: the newest one before it keeps later APIs out of the code.

## D28 — _Changed files_ covers the session, and undoes one file at a time

`GET /session/{id}/diff` without a range is the turn of the newest prompt alone, while the panel promises the whole
session: a file edited in two turns showed the last edit only. The client now asks from the first prompt to the newest.

Rolling back a turn is all or nothing, so one bad file out of five meant losing the other four. **Undo** reverses the
session's patch on the file as it is now: edits elsewhere in it stay, and when the same lines changed since it refuses
instead of guessing. It asks first, moves files the agent created to the trash, and is off while the agent works.

## D29 — The headless browser is Playwright MCP, kept out of the project

A browser of our own would add some 150 MB to every package and its security updates to ours. Playwright MCP drives the Chrome
or Edge the user already has and updates. It is off by default, pinned, and downloaded by `npx` only when turned on.

- **Reach.** Limiting it to localhost broke pages with remote fonts and APIs, and the agent would have "fixed" errors that are
  not there. `webfetch` reaches the internet anyway. The limit is a setting now; what stays is the empty profile, so no
  sign-in of the user is in reach, and the request before a page is opened, with its address.
- **Not from the project.** `npx` prefers a package found in the folder it starts from and npm obeys its `.npmrc`: a hostile
  repository could have run its own code. It starts in a new folder each time, because a page can make the browser save files.
- **Not into the project.** OpenCode announces the project to MCP servers, and a screenshot with a file name overwrote
  the code without the approval of edits. `ignoreRoots` closes that; uploading project files is the price.
- **`run_code_unsafe` is denied**, by the last rule: it runs in Playwright's process, not in the page.
- **A yes of the user.** The setting is in a file that an agent can edit, without a word with Auto-approve: it counts only together
  with an answer kept in VS Code's own storage, given in a dialog.
  One answer per machine, as the setting: VS Code shares that storage between local and remote windows.
- **Chrome's sandbox stays on.** Playwright leaves it off on Linux unless told otherwise. Without it a hostile page needs one
  bug less to reach the files of the user, so where it cannot work, as for root in a container, the browser does not open.
- **Fail closed.** OpenCode allows what no rule names, so a session gets its rules before the tools, and when that fails the
  browser is removed.

Its pictures stand right before the answer, since they are often what was asked for, and open in an editor tab: the
sidebar is too narrow to enlarge them.
