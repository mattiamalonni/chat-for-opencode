# Known limits

Honest list of what is **not** verified or not supported. "Verified" elsewhere means an automated
test or a manual probe actually ran.

## Not verified by me

- **Connect panel — provider coverage.** The panel is driven by `/api/integration` and
  `/api/credential`; its protocol, form rendering, key submission and account actions are covered by
  automated tests. A full live OAuth login was manually verified with **GitHub Copilot**; other
  providers' OAuth/command/external methods follow the same API but have not been tried one by one.
  Environment-variable methods are deliberately hidden from the panel because a webview cannot set
  a variable on the host process — configure those in your OpenCode config (or on a server you run
  yourself), then refresh.
- **Clicking the real sidebar with a real server.** `npm run test:integration:e2e` attaches to the
  real VS Code webview over CDP against the **mock** server (typing, streaming, permission approval).
  `npm run test:integration:real` runs the extension inside real VS Code against a real
  embedded SDK but drives the controller through its message API. `npm run test:integration:real:e2e`
  combines the two: real webview clicks plus a real host, waiting for the real streamed reply.
  A full VS Code quit/relaunch is still manual; see [MANUAL_TEST.md](MANUAL_TEST.md).
- **Windows and Linux.** Development and manual checks ran on macOS (arm64); CI runs lint, unit,
  integration and packaging on `ubuntu-latest`, `macos-latest` and `windows-latest`, so the
  Windows-specific paths (`.cmd` shims under `shell: true`, `taskkill /T`, AltGr handling) have
  automated coverage. The `ManagedServer` unit tests cover Windows as well. What is
  still unverified is real human interaction on those OSes (see IME below) and the author's own
  manual walkthrough.
- **Real IME / Caps Lock on Windows.** IME behaviour is tested with synthetic composition events
  (`isComposing`, `keyCode 229`, `compositionend` before `Enter`) in Chromium, not with a real
  Japanese/Chinese IME, and the Windows Caps Lock IME toggle was not reproduced.
- **Key isolation inside real VS Code.** Based on reading the VS Code webview preload source
  (`window` bubble-phase `keydown` forwarding) and tested in Playwright with an equivalent listener.
  Select All (`Cmd+A`) was also verified end to end in the real VS Code webview over CDP (the chord
  reaches the preload and the whole prompt is selected). Other chords such as Ctrl+J were not tested
  by pressing real keys in a real VS Code webview.
- **Screen readers.** ARIA roles/labels and live regions are present, and the UI suite checks
  the accessibility tree of the composer and permission cards; no test with NVDA/VoiceOver.
- **Long sessions / performance.** History shows the newest 2000 messages (older ones are not loaded); markdown is
  re-rendered per streaming frame (cached, batched with `requestAnimationFrame`). Reconnects fetch
  only the tail and merge it via `sessionDelta`. Every top-level conversation card (messages, tools,
  steps and turn summaries) is laid out until the first 150; older items are added a page at a time
  from the top (`content-visibility: auto` was removed earlier because its height estimate left a long
  conversation short of the real bottom). Items already added stay in the DOM, and search, a reveal or
  a restored reading position outside the window render the whole conversation, so those paths still
  cost as much as before. `conversationItems()` is still recomputed over the whole history on each
  update. The remote caches (auto-approved ids, virtual diffs, subagents and
  their metadata, touched files) and the webview's live-event queues are bounded to prevent unbounded
  growth, but a single conversation with very large messages or patches is still not profiled.
- **External server mode with a real remote server** — tested only against the mock server (unit).
- **Real OpenCode contract drift.** The `contract` job runs only on manual CI dispatch (never in Release, dry runs included) against a
  pinned SDK, with `continue-on-error`: it reports a regression but does not block a
  release, because it needs a real binary and provider credentials. A failure writes a
  run summary and opens (or comments on) a `contract-drift` issue, so it cannot pass unnoticed; all
  CI jobs also have explicit timeouts. The deterministic half is
  a blocking gate in release CI: `test:unit` checks that every recorded 2.2.7 SSE event
  normalizes and that the OpenAPI snapshot lists every endpoint the client calls. `test:host` runs
  turns, permissions and interruptions on the bundled OpenCode with a model scripted on localhost.
- **Untrusting a workspace mid-session.** The VS Code API (still in 1.151) exposes only `onDidGrantWorkspaceTrust`;
  removing trust takes effect in VS Code after a window reload. The extension re-checks `isTrusted`
  on every connect/reconnect, so no process is started or secret read in the meantime.

## Architectural debt

- **The webview's `busy` flag is still derived from server events**, not from the host's execution
  status. This is deliberate: it renders per-step history and queued turns. The two state machines
  can still disagree briefly during a resync, but the host-side one (status bar, composer unlocking)
  has a single owner and generation guard.

## Behaviour limits

- **Free models without an account** have a limit decided by OpenCode, which the extension cannot read in advance.
  In a test without credentials on 2026-12-29 the first prompt was already refused (HTTP 429), with three
  different free models: whether a new user gets an answer before connecting a provider is not known.
- **External servers older than 2.4.1** lack some location-wide endpoints. Without
  `experimental.job.list`, jobs started while disconnected appear only with their next update. Without
  `GET /api/permission/request` and `GET /api/form`, the amber session-list dot is probed per session
  and only for sessions whose timestamps look busy.
- **Multi-root still has one active connection.** The chat talks to one folder's server at a time;
  files and sessions from other folders are available for context, navigation and switching, but
  there is no combined stream or single session spanning folders. Sessions from another folder are
  not shown until you switch to it — the folder label on a row tells you where it lives. Adding a
  folder rebuilds the file index; very large monorepos still share the 20 000-file scan cap.
- **Prompt variables are filled only for library prompts.** They are resolved when you send, from the
  editor active at that moment, so switching files before pressing Enter changes `$file` and
  `$selection`. A `$diff` typed by hand is never expanded. A prompt whose id matches a skill or command
  wins in the `/` picker; use a distinct id for custom prompts.
- **Applying a code block needs a target file.** The webview guesses the one referenced just above
  the block; when the guess is missing or wrong, a QuickPick of workspace files takes over. A
  full-file block replaces the entire file, so it is only appropriate when the reply really contains
  the whole file. The target must resolve inside the connected folder; files outside it cannot be
  written. The diff preview and Accept notification are native VS Code UI, so automated tests can
  assert the preview but cannot click Accept.

- **Queued prompts cannot be edited in place.** OpenCode's inbox `PATCH` only accepts `delivery`
  (`queue` or `steer`): the panel can promote an item to _send now_, but _Put back in composer to
  edit_ cancels the item and restores its text in the composer instead of patching it. The API also
  exposes no reordering, and non-`user` items (subagent reports, compaction, moves) have no edit
  action.
- **The subagent modal's composer is deliberately minimal.** It renders the child's steps, thoughts,
  tools and report and can send, queue or stop that child, but it has no attachments, model/agent
  picker or slash-command UI: the main composer owns those. A reply goes to the child only and never
  enters the parent conversation. Pending permissions and questions **can** be answered from the
  approval panel docked in the modal, or from the main chat's overlay: the reply carries the child's
  session id. The inline card stays the place to follow live progress.

- **External live updates are polled, not pushed.** A turn started in the TUI (or any other client
  that only shares the on-disk session storage) shows up in the open chat within ~2 seconds, while
  the chat is visible; when it is hidden, opening it re-syncs immediately. Only the **currently open
  session** is followed, and a session opened by another client is not auto-selected. A permission
  or question raised by another client **on the same server** is shown in the approval panel and can
  be answered here; a client using only the on-disk storage has no event stream to forward, so its
  requests still have to be answered where the turn was started.

- **Open Chat in Editor** is a second view of the same session, not an independent conversation:
  switching sessions in either view switches both. After a window reload (or when a hidden view is
  shown again) the chat returns to the message you were reading and keeps your unsent draft, the
  answered `/btw` cards and the steps you opened or folded in the open session. Text selection and
  expanded tool cards are not restored, and a side question still being answered during the reload
  is lost.

- **OpenCode's base policy** allows every action without asking (observed with 2.2.7). Sessions
  created by the extension start with `edit`, `shell` and `external_directory` set to `ask` (the
  `opencode.sessionPermissions` default). Sessions created elsewhere, or after setting that option
  to `[]`, still follow OpenCode's permissive defaults. **Always allow** saves a project-scoped
  approval; use OpenCode's `permissions` config for stricter, global rules.
- **Session rules override `opencode.json` rules** (verified with 2.2.7: a config rule
  `shell echo * allow` was still prompted with the default `shell * ask` session rule). Users with
  an allowlist in their OpenCode config must copy it into `opencode.sessionPermissions` or set that
  option to `[]`.
- **Themed file icons are best-effort.** If `workbench.iconTheme` is disabled or the theme cannot be
  read/parsed, chips keep the extension's built-in fallback icons. The language id is inferred from
  file names/extensions in `contributes.languages` (plus `files.associations`); a language selected
  by its first line only, or an unusual theme structure, can resolve to the theme's default icon.
  Themes that reference remote `https:` assets are not supported: the extension never fetches them
  and the webview CSP does not allow remote images or fonts, so those icons stay empty.
- **File references open only inside the workspace.** Model output is untrusted: `data-file`
  attributes from raw HTML are stripped before prose is linkified, and the host refuses to open a
  reference that resolves outside the folder (including `../` escapes and absolute paths). The same
  containment rule applies to native diffs opened from tool metadata. Permission resources for files
  genuinely outside the workspace therefore cannot be opened by clicking them; open those from the
  explorer instead.

- **Inline attachment copies** (clipboard images, files pasted or dropped without a path) are written
  to the OS temp folder so their chips can be opened in the editor. The host keeps at most 50 of them,
  evicting the oldest when a new one arrives; the rest are removed on extension deactivation. A copy
  evicted this way is not openable from an old chip, though its bytes are still in that prompt.
- **Dependency advisories.** `package.json` overrides `cross-spawn` and `ws` to patched releases.
  Two high-severity sources remain, so `npm audit --audit-level=high` stays dirty: `tar` 7.x
  (patched only in 8.x, which breaks `pacote`, used by OpenCode to install plugins) and `zod` 3.x
  (pinned by `gitlab-ai-provider`). Both need a fix upstream. The release gate checks `critical`
  advisories and `npm run audit:high` prints the full list.
- **Version policy.** The extension ships a pinned SDK (2.6.7), so an installed release has exactly
  one OpenCode version and cannot drift at runtime. Upgrading OpenCode requires a new extension
  release; the embedded host does not read a CLI version from the machine. The contract smoke test,
  version banner and `src/shared/adapter.ts` normalisers apply to a server reached through
  `opencode.endpoint` and provide a safety net for the webview. Supporting a different SDK means
  bumping the dependency, regenerating types if needed, and re-running the full suite.
- **The Claude Agent provider does not work in the embedded host.** OpenCode's provider drives
  `@anthropic-ai/claude-agent-sdk`, whose JavaScript is bundled but whose native CLI binary is not:
  it is about 240 MB per platform, too large to ship in every VSIX. Choosing that provider fails with
  _Native CLI binary for … not found_. Other providers are unaffected. To use it, run an OpenCode
  server yourself from an installed CLI and point `opencode.endpoint` at it.
- **Platform coverage.** Native modules ship per platform (see
  [RELEASING.md](RELEASING.md#platform-packages)): Linux, Alpine, macOS and Windows on x64 and
  arm64. 32-bit ARM and VS Code for the Web have no package and cannot install the extension. On
  Alpine, node-pty has no musl binary: OpenCode's terminal features need the `gcompat` package.
  OpenCode publishes no `@number0/iroh` binary for macOS Intel, so iroh-backed features are missing
  on `darwin-x64`.
- **The usage panel** adds up the cost of the sessions **loaded in the session list**, so sessions on pages
  not yet loaded (and archived ones) are not counted.
- **Mermaid diagrams are images.** They cannot be selected, searched or clicked (links in a diagram do
  nothing). While Mermaid lays a diagram out, the webview's CSP blocks its inline styles, which logs
  CSP warnings in the webview developer tools; the finished image keeps its styles. The diagram bundle
  (`dist/mermaid.js`, about 5.5 MB) ships in the VSIX but is loaded only for the first diagram.
- **Activity stats** (`/api/experimental/session/stats`, experimental) cover every project that uses
  the same OpenCode database, not only the open folder; with an external server they come from that
  server's database.
- **Reloading the configuration** rebuilds every location the OpenCode host has loaded (with an
  external server, every client's), not only the open folder, and cancels pending permission requests
  and questions. The change banner watches `opencode.json`, `opencode.jsonc`, `.opencode/` and the
  global config folder; other files OpenCode reads (for example instructions referenced from the
  config) do not raise it.
- **Side questions** are answered by OpenCode's `session.generate`, which returns text only: `/btw`
  is for questions about the conversation, not for work that needs files or commands. Answers live
  in the webview's saved state, not on the server: another window or a new install does not see them,
  and only the five most recent are kept.
- **`!command` output** is the merged stdout/stderr that OpenCode returns when the command ends; it
  is not streamed while the command runs. There is no interactive input, so a command that waits for
  a prompt hangs until OpenCode's shell timeout or until you stop it from its card, and OpenCode does
  not keep the output of a command you stop. `/new`, `/rename` and `/undo` are local to the
  extension: a server command or skill with the same name is shadowed in the `/` picker.
- **Translations** cover the extension's own UI. Text that comes from OpenCode (tool output, error
  messages, agent and model names) and the release notes in What's New stay as OpenCode and the
  changelog write them.
- **MCP connect/disconnect** uses experimental endpoints and lasts until OpenCode restarts. Servers are
  added or removed in your OpenCode config; a server that needs sign-in is authorised outside the
  extension.
- **The headless browser** is added through experimental MCP endpoints. It works with the bundled OpenCode only, needs Node.js and an
  installed Chrome or Edge (on Linux also Chromium). Clicks on a page you allowed do not ask, and may lead to other sites. With a list
  of allowed hosts, those are reached directly, without the system proxy; every local port stays within reach.
  Files of the project cannot be uploaded to a page. The version of Playwright MCP is pinned in `src/browser/browserConfig.ts`:
  before raising it, compare its tools with `ASK_TOOLS` and `DENIED_TOOL`, then run `npm run test:browser`, which checks the limits
  against the real browser.
- **OpenCode Console limits** come from an experimental endpoint (`/api/experimental/usage/limits`)
  and are shown only when the connected folder is signed in to OpenCode Console. Other providers'
  quotas are not available through OpenCode.
- **Context meter is an estimate** from the last step's token usage (see API_NOTES). It is unknown
  until the first reply and after a compaction, it is computed against the _selected_ model (the
  one the next message will use), and whether reasoning tokens stay in context depends on the
  provider.
- **The todo list setting needs a window reload.** `opencode.todoList` turns on OpenCode's opt-in
  `todo` flag through `OPENCODE_FLAGS`, which the SDK reads once per process. The variable is set in
  the extension host, so child processes started there inherit it. A server reached through
  `opencode.endpoint` ignores the setting and needs its own `experimental.todo: true`.
- **Session diff** (`GET /session/{id}/diff`) is empty outside git repositories. The webview
  fills the changed-files panel from completed tools' patch metadata as a fallback, but the panel
  can miss a change whose tool did not record `metadata.files`.
- **Undoing one file** needs the server's session diff, so outside git the button is not there. It is refused when the
  same lines changed after the last reply. The server keeps reporting an undone change until the next turn: the panel
  leaves it out, but a window reload shows it again (undoing it twice does nothing and says so). The agent is not told.
- **Terminal text** is read through the clipboard, because VS Code has no API for a terminal's selection. Text that was
  in the clipboard is put back; an image or files copied before are replaced by the terminal text.
- **Diff reconstruction** applies the server's patch to the current file for a single-file diff. If
  the file changed again afterwards and the patch does not apply, the fallback shows the hunk-only
  before/after. The combined turn/session diff always uses that hunk-only form, so it shows only the
  recorded changes and never the full file content.
