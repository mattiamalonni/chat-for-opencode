# Features

The detailed behaviour behind the short list in [README.md](../README.md#features). For commands and
settings, see [REFERENCE.md](REFERENCE.md).

## Chat and sessions

- **Streaming Markdown** with syntax highlighting and copy buttons on code blocks. While a reply
  streams its work takes a few lines: a summary (_21 steps · 58 commands_) with the latest three calls below, plus
  any still running or waiting for you. When the turn ends the calls fold too, leaving the
  answer visible. Steps you open or fold by hand stay that way after a window reload. **Expand all
  steps in this turn** and the header of each step reopen them; choices
  are keyed per turn and never leak into another reply. A `mermaid` code block is drawn as a diagram
  (as an image, so it runs no script); **Source** in its header shows the code again, and a block that
  does not parse stays as code. The diagram library is loaded only for the first reply that needs it.
- **Side questions**: `/btw <question>` answers from the open conversation's context without adding
  the question or the answer to it, so the agent's work is not disturbed. The answer appears in a
  dashed card under the conversation, with its cost (counted in the session's totals by OpenCode),
  until you dismiss it; it belongs to its session and survives a window reload.
- **What a turn did**: the header of a step says what happened in it (_Edited cart.ts · npm test failed_), so an
  error shows without opening anything; its number and what was only read or searched are in the tooltip; the number takes its place once the step is open. From the third step of a turn on, its
  steps and comments are gathered in one line above the latest comment, and at the end above the answer (_5 steps · 1 file changed · 1 error_, where a call that failed and later went well is not an error): a click
  opens them in their order. Nothing is gathered while you are scrolled up, not even when the turn ends, and the line opens by itself if you had opened a step.
  Questions, your replies and comments long enough to be the real answer stay out of it. The same call made several times in a row is one row (_gh run view ×4_), with how many attempts failed. Turn the gathering off with
  `opencode.collapseFinishedTurns`.
- **Unchecked changes**: when a turn that changed code ends and no test, type check, linter or build ran after its
  last edit, a line under the reply says so; **Verify** asks the agent to run the project's own checks and report,
  without changing files. If a check ran and failed, the line names it. It recognises the usual tools and script
  names (`npm test`, `cargo clippy`, `make lint`…), ignores edits to text and images, and stays silent when a
  subagent or a command still running may have done the check.
- **Stuck on the same error**: when the same call fails three times in a row, a line above the live footer offers to
  stop the agent and give it a hint. A command counts as failed by its exit code, also in its card.
- **Shell commands**: `!command` runs one command in the session's folder, as in OpenCode's TUI,
  without starting a turn. A card follows it while it runs and then shows its exit code (red when it
  failed, timed out or was stopped) with the output behind an **Output** expander. The command and
  its output join the session, so the agent sees them in its context on the next prompt. The chat
  stays usable while it runs, and the card has a button to stop it. Without an open session, one is
  created first.
- **Session commands**: `/new [prompt]` opens a new session and sends the optional prompt there,
  `/rename <title>` renames the open session, and `/undo` rolls back its last turn with the same
  confirmation as the turn's rollback button (its prompt and files return to the composer). A command that
  cannot run (no session, no title, a response still running) gives the text back with a notice.
- **Plan hand-off**: when a turn answered by the _Plan_ agent ends cleanly, a card under it offers
  **Implement this plan**, which switches the session to _Build_ and asks it to carry the plan out.
- **Collapsible reasoning** and **tool cards**, one line per call: in an open step the first sentence of a thought
  heads the calls that follow it (_Thoughts_ when it says too little), and a compaction is a line among them. The icon of a row tells the kind of work, in colour only while it runs, waits or has failed. Cards that work with any tool name (input,
  output, errors). A **Todo list** appears when the agent uses OpenCode's `todowrite` tool; turn on `opencode.todoList`
  to enable that tool in the embedded host.
- **Rollback to any turn**: OpenCode restores the files changed after it and removes that prompt,
  its reply and all later turns, while the prompt returns to the composer, above anything already
  written there, so you can edit and resend it. A native confirmation lets you keep the current files (_Messages only_). **Fork conversation**
  in the composer copies the full history into a new sibling session and opens it, leaving the current
  conversation untouched. It is available once the session is idle. `/fork [prompt]` does the same and
  sends the optional prompt in the new branch right away.
- **Queued messages**: plain `Enter`, or the send button, queues while the agent works (`delivery: queue`);
  `Ctrl/Cmd+Enter` interrupts and sends now (`delivery: steer`). The **Queued messages** panel can
  promote a prompt to _send now_, return it to the composer with its files or remove it. A queued prompt joins the
  conversation only when the agent starts working on it. OpenCode's built-in fork notice is filtered
  out of this panel (it stays in the model's context). Composer drafts and attached files are per session;
  drafts also survive a window reload. A message that could not be sent comes back with its files.
- **Retry**: the last reply, when it failed or was interrupted, has a **Retry** link that sends its prompt
  again, with the same confirmation as **Try again**.
- **Subagents**: live progress stays inline. **Open subagent conversation** shows the child session
  in a modal with the same chat view; breadcrumbs navigate nested subagents and `Esc` or a backdrop
  click closes it. Its compact composer replies to the child (`Enter` queues while it works,
  `Ctrl/Cmd+Enter` sends now) and **Stop** interrupts that child without leaving the modal. The same
  button sits on a _Background subagent_ card and on a permission or question raised by a subagent.
- **Stop a background job**: every background job card (subagent, shell, codemode, image or video)
  has a stop button that cancels that job on the server.
- **Background shells**: when the agent starts a long shell command in the background and ends its
  turn, the chat does not look finished. A spinner card with the command stays at the end of the
  conversation, the composer explains that the chat resumes automatically, and the session row gets
  an amber _Waiting for background command_ dot (_Background subagent_, or the job's kind, when a
  live job is behind it). Each waiting command shows its running time and a **Show in chat** button
  that unfolds the step holding the call and points at it. When OpenCode delivers the `<background-result>`
  notification, the card is replaced by a compact notice with the command and its last output line
  (never the raw XML), the badge clears and the agent continues on its own. The same live registry
  covers subagent, codemode, image and video jobs (`experimental.job.updated`). Plain synthetic
  messages — goal/watch wake-ups, plan reminders, injected instructions — appear as one-line notices
  with a _Details_ expander holding the original payload, which also holds a background job's full
  output. Shells you start yourself show a _User shell_ card until they exit, and switching an inbox
  prompt from queue to steer removes it from the queued panel at once. A running compaction says
  _Compacting conversation…_; a failed one says _Compaction failed_ with the error instead of
  reporting success.
- **Attention while hidden**: with the chat view hidden, a permission or question from this session
  or a subagent, an interrupted turn and a finished background command each raise a VS Code
  notification with an **Open chat** action. Successful turns still follow `notifyOnComplete` (off
  by default); failures and interruptions follow `notifyOnFailure`. The chat's icon also shows how many requests
  wait for you, so one is not lost with its notification.
- **Turn stats**: while the agent works, a live footer says what it is doing (_Running npm test · 12s_)
  and the time elapsed since the prompt; scrolled up, the button that goes back to the latest message says the
  same. When the agent finishes, one badge shows start/end clock times, time to the last step, cost and
  insertions/deletions; click the time and cost for the model, steps and tokens. Click **+N / -N** to open all that turn's
  changes in one read-only diff. **Stop** a response from the composer or the command palette, and
  **compact** a long session from the header's **…** menu, the usage panel or the command palette.
  `/compact [prompt]` does the same from the composer and sends the optional prompt in the same
  conversation right away (with attachments and context); like the buttons, it is only available
  once the session is idle.
- **Usage panel**: clicking the context meter (or the session cost) in the composer opens a panel with
  the context window, the open session's cost and token totals (input, output, reasoning, cache), the
  summed cost of the sessions loaded in the session list, and — when the folder is signed in to
  OpenCode Console — the OpenCode Go allowance (rolling, weekly, monthly) and workspace budgets, each
  with its reset time and a link to the Console usage page. **Compact now** in its Context section
  compacts the open session once it has a first reply. **Activity** sums the last 7 or 30 days
  from the local OpenCode database: cost, sessions and prompts, tokens, active days, tool calls with
  their failure rate, and the most expensive models.
- **Long conversations** lay out only their newest items. Scrolling to the top (or **Show N earlier
  items**) adds older ones without moving what is on screen; search, the session timeline, a restored
  reading position and **Show in chat** render the whole conversation when they need an older item.
- **Session timeline**: `Cmd/Ctrl+G` opens a searchable list of the current session's turns,
  newest first, with the prompt text, time, step count, tokens and changed-line count. Selecting a
  turn scrolls to its prompt, highlights it and puts the focus back in the composer; `Esc` closes the
  picker. The list is built from the same turn data as the per-turn stats, so it also follows live
  turns, and only real prompts are shown (not the synthetic turns used while a reply streams).
- **Session list as a menu or a column**: by default the list drops from the chat's title in the header,
  with the filter on top and the archive, layout and delete-all commands at the bottom. The layout
  button (or `opencode.sessionListLayout`) turns it into a column beside the conversation, with its commands in the same places. Both group
  the sessions under _In progress_ (running or waiting, the ones that need you first), _Today_,
  _Yesterday_, _Previous 7 days_ and _Older_, and show row actions on hover or keyboard focus. Drag
  the column's edge to resize it (or focus the edge and use `←`/`→`; double-click resets it) and use the header's
  session button to hide it; each chat view remembers its own width and visibility. A view narrower than
  640px has no room for a column, so the same list opens as a full-height drawer.
- **Search and export**: `Cmd/Ctrl+Alt+Shift+F` searches titles and message bodies across every session, opens the
  hit and highlights its message, and the header's **…** menu exports the conversation as Markdown. In-chat search
  (`Cmd/Ctrl+F`) highlights matches in prompts, replies and tool cards with `F3`/`Shift+F3` navigation
  and an "N of M" counter. `Cmd/Ctrl+L` opens the session list (with its own title filter) while the chat has focus: `↑`/`↓`
  walk the sessions, `Enter` selects one and puts focus back in the composer. A dot marks the state of
  each row: green _Running_ for a turn in progress, amber _Needs your input_ for a pending approval or
  question, amber _Waiting for background command_ for an idle turn with a shell still running, and
  red _Failed_ / _Interrupted_ when the last turn ended badly. **Archive** on a row moves a session out
  of the list without deleting it; _Archived sessions_ in the list shows them, to
  open, restore or delete. These states come from the session
  history (except the pending request, which only exists in the server's live state), and the red one
  clears when you send the next prompt. Clear **error states** with the action buttons
  (OpenCode missing, no provider, connection lost, interrupted response…).

## Context and files

- **Editor context**: the active file and selection are attached automatically as removable chips,
  with your active file icon theme's icons (including dark/light/high-contrast and glyph fonts).
- **Add to Chat**: _Add to OpenCode Chat_ in the editor's context menu (or `Cmd/Ctrl+Alt+Shift+O`) adds the selected
  lines to the message, or the whole file when nothing is selected; in the Explorer it adds every selected file or
  folder (the agent gets the list of what is in a folder), and in the terminal the selected text. The chat opens with the cursor in the message box and nothing is sent. Unlike the automatic
  selection chip, what you add stays while you select something else.
- **`@` mentions** are reserved for files and folders, with fuzzy workspace search: picking one attaches it as
  a chip and removes the `@query` from the input.
- **`#` mentions** name a subagent (`#explore`, `#general`, your own agents with `mode: subagent` or
  `all`; hidden and primary agents are left out) to suggest the model delegate to it. Known names are
  highlighted; when the prompt is sent each becomes OpenCode's `@agent` (with the matching `agents`
  entry), so the session's own agent does not change. `#` opens suggestions only while an agent
  matches, so `#123` or a Markdown heading stays plain text.
- **Attach external files** by dragging them into the chat (hold **Shift**: VS Code otherwise opens
  the file), pasting a file into the prompt, or with the paperclip in the composer, which opens the
  native picker. Files outside the workspace — and all local files when using an external endpoint —
  are sent inline.
- **Clickable file references**: `src/app.ts:42` in a reply, a tool's input path, a permission
  resource or a changed-file row opens the file at that line. A site named without `https://`
  (`example.com`) opens in your browser, unless the project has a file with that name.
- **Reusable prompt library**: `/` offers eight curated prompts (explain, tests, bugs, optimize,
  document, review, problems, commit) plus your `opencode.promptLibrary` entries. Picking one puts the
  prompt in the composer with its `$selection`, `$file`, `$diff` and `$problems` variables marked;
  they are filled from the editor and working tree **when you send**, so they are never stale. Only
  library prompts are filled: `$diff` typed by hand is sent as written. Nothing is sent automatically.
  Diagnostics and git diffs enter the chat only from here, and nothing is sent until you press Enter.

## Diffs and permissions

- **Apply a reply's code to a file**: each code block has an **Apply to file** button. It targets the
  file referenced just above the block (or asks you to pick one), opens a native diff of the
  proposal and writes only after **Accept**. Full-file blocks replace the file; unified diff blocks
  are applied as patches. Paths are confined to the connected workspace.
- **Native diffs**: the **Changed files** panel lists the session's files with per-file counts and
  totals (`+N / -N`) in its header. Click the totals for all of the session's changes in a single
  read-only diff, or a row for that file alone; combined views contain only the changed hunks and
  create nothing on disk. Rows lead with the file name, then its parent folder in smaller text;
  hover for the full path. In a file step the file name opens the same per-file diff as its `+N / -N`
  button; tools without a patch still open the plain file.
- **Undo one file**: the arrow on a row of _Changed files_ takes that file back to how it was before the conversation,
  after a confirmation, and leaves the others alone. A file the agent created goes to the trash. It needs a git
  repository, waits for the agent to finish, and refuses when the same lines changed since.
- **Diffs in place**: a permission request to edit files shows the changed lines under each file name,
  and an edit step unfolds to the same view (its raw input and output show only when it failed, or the output says more than a confirmation). Long lines wrap; a
  long diff starts folded, with **Show all N lines** to open it. The file name still opens the
  native diff.
- **Permissions and questions** live in a panel docked above the message box and are never
  auto-approved by default. The newest request is shown first and **Previous / Next** cycle through
  the queue; `1`/`2`/`3` mean Allow once / Always allow / Reject (`2` only when the rule can be
  saved; the buttons show the keys). A request never takes the keyboard from a message you are writing,
  and the keys are ignored in the first instants after the card appears. Reject or Cancel stops the reply; the two allow options continue it. Several questions
  appear one at a time with **Next question** and a single reply collects all answers. Once answered,
  a question stays in the conversation as a read-only card with its answer, outside the step folds —
  also after a reload or when the session is opened from another workspace.
- A turn started in another client on the same server (for example the TUI) has no approval UI here,
  so its pending permissions and questions are collected in the **same panel** when it belongs to this
  workspace, labelled with the session title; answering one targets that session, not the open chat.

- A **contract smoke test** on connect names the features a non-2.6.7 server cannot support, instead
  of only warning about the version number. A single **status bar item**, "$(account) OpenCode",
  keeps the account reachable from anywhere. Hovering it opens a compact panel listing the connected
  accounts, the active one first and highlighted, followed by **Add account** and **Settings** links;
  when there is no account, the accounts cannot be read or the workspace is untrusted, the panel says
  so with the matching action instead. Clicking pins that same panel open and Escape closes it.

### Permission defaults

New sessions ask before editing files, running shell commands or accessing files outside the
workspace — OpenCode's own base policy would otherwise approve them silently. **Always allow** on a
permission card saves the rule for the project. These session rules take precedence over the
`permissions` in your `opencode.json`; copy the rules into `opencode.sessionPermissions` (the last
matching rule wins) or set it to `[]` and rely on your OpenCode config only.

**Tools & permissions** (the tools icon in the view's title bar) lists the rules **Always allow** saved for the
project, each with a **Revoke** button, and the folder's MCP servers with their state (connected,
connecting, disabled, failed or needs sign-in, with the error). **Connect** / **Disconnect** apply until
OpenCode restarts and leave your OpenCode config unchanged. The panel also lists installed plugins
(package and local; OpenCode's built-in ones are left out) with their state and any load error,
**Check for updates**, and **Update** / **Update all** for outdated packages.

**Headless browser** (same panel, off by default) lets the agent look at what it built: open your local app in a hidden Chrome
or Edge, take screenshots, click, fill in forms and read the console and the network requests. It runs
[Playwright MCP](https://github.com/microsoft/playwright-mcp) at a pinned version, which `npx` downloads from npm the first time, so
Node.js is needed. The choice applies to every folder and is kept across restarts. A message that asks for the browser or
a screenshot while it is off offers to turn it on, and is sent once it is ready. Turning it on is always up to you: neither **Auto-approve**
nor a change of the setting made by an agent does it without your yes. The offer goes by the words, in English and Italian:
other ways to ask are sent as they are. A session started by an automation or a subagent asks before opening a page like any other.

- It starts with an empty in-memory profile: none of your cookies or sign-ins.
- It can reach every site, so a page looks as it does to you, with its fonts and remote APIs. `opencode.headlessBrowserAllowedHosts`
  limits it to the hosts you list, or to this computer when the list is empty; redirects and scripts are held to it too.
- A page can contain text written to mislead the agent: check the address before you allow it.
- Opening a page, managing tabs, running code in the page and uploading files ask first; clicks and screenshots on a page you
  allowed do not. Rules for `headless_browser_*` in `opencode.sessionPermissions` override this, and **Auto-approve** answers
  these requests too. Running code outside the page is always refused.
- It never writes to the project nor starts from it: its files stay in the extension's own storage and are deleted after a week.
- In a remote window (SSH, WSL, a container) it runs where the project is, so Chrome or Edge and Node.js are needed there.
  Each machine asks for its own yes.
- Chrome always runs in its sandbox. Where that cannot work, as for the root user of many containers, the browser does not open.
- While it is on, its tools add about 5,000 tokens to each request. An open page can take 1 GB of memory: after
  15 minutes without use its pages are closed.
- Many sites, shops above all, refuse automated browsers; the extension does not work around that. Their terms of use apply.
- Screenshots go to your model provider. A model that does not accept images still gets the page as text.

**Pictures returned by a tool**, such as screenshots, are shown under the call and, once the turn is over, right before its answer.
Click one to open it in an editor tab, at full size and with zoom. Images the agent only read stay with their call.

**Reload configuration** (in the same panel, the view's **…** menu and the command palette) applies
edits to `opencode.json`, `.opencode/` (agents, commands, skills, plugins) and the global OpenCode
config folder without restarting. When one of those files changes on disk the chat shows a banner
offering the reload. OpenCode cancels pending permission requests and questions on reload, so the
extension asks first when there are any; running conversations continue at their next step.

`opencode.autoApprovePermissions`, or the **Auto-approve** toggle at the bottom of the composer,
bypasses the panel: every request is granted once, so saved rules are untouched. The toggle is
per workspace and remembered across reloads; the setting is the default for workspaces where it
was never changed. Both permission settings are read from User or Remote settings only, so a
repository's `.vscode/settings.json` cannot loosen them. Auto-approval is off by default — only enable it when you trust unattended edits
and shell commands. Questions still always require your answer.

When several windows share one `opencode.endpoint`, each chat receives the server's whole event
stream but processes only sessions owned by its own workspace. Approval cards from another
project are therefore not shown here.

## Interface

- **Where the buttons are**: the title bar holds what concerns the extension — **Tools & permissions**,
  **Connect provider**, **Open chat in editor** and **Settings** as icons; the **…** menu groups
  _Reload configuration_ and _Troubleshooting_ (_Show logs_, _Check setup_, _Restart server_, _Stop server_); _Move chat
  view_; and _What's New_ and _About_. An editor tab with the chat has the same bar except the side-bar-only
  entries. The chat itself holds what concerns the session: the header has search, a
  **…** menu with the timeline, sync, compact and export, then **New session** set apart; the composer has files, agent, model and send inside the box, with
  auto-approve, fork and the usage meter under it.
  The command palette offers Stop only while a response runs, Compact only when the session is idle,
  and Set Server Password only with an external endpoint.
- **Your theme's colours**: the chat, _Accounts & providers_ and _What's New_ have no palette of their
  own. Surfaces and borders are tints of the theme's text colour, highlights use its link colour, and
  states its success, warning and error colours; high contrast themes get borders instead of tints.
- **Multi-root workspaces**: `@` searches files in every open folder (qualifying ambiguous names),
  attachments and file references work across folders, and session rows show their folder. One
  folder is actively connected at a time; the folder picker in the header switches while each
  folder keeps its own last session.
- **One chat, several views**: opens on the right in the Secondary Side Bar like Copilot Chat,
  movable anywhere with _OpenCode: Move Chat View…_ or drag and drop.
  _OpenCode: Open Chat in Editor_ opens a second, wider view of the same session.
- **Custom, searchable pickers** for models and agents, grouped by provider and filled with what your
  server actually returns (e.g. _Build_ / _Plan_). A model's reasoning effort is a side menu of its row
  in the model picker (hover the model or press `→`; a plain click uses the default effort), with what the
  model accepts (e.g. _Text, Image, Tools_) under the efforts; closed,
  the picker shows the context window and effort after the model name (e.g. _Hy4 flash Free 1M · High_).
  `Cmd/Ctrl+M` opens the model picker while the chat has focus and returns focus to the composer after
  a selection.
- **Without a provider**: while only OpenCode's free models are available, the welcome screen says that their use is
  limited and offers to connect a provider. A reply refused for a limit, missing credit or an unavailable model has
  **Change model** and **Connect a provider** in its error.
- **Onboarding**: the welcome screen offers starter prompts that the current editor context can
  satisfy (one about the active file or the selection attaches it; with no editor open they are about the
  whole project), or a short checklist — trust the workspace, check the bundled setup, sign in to a provider —
  with the missing action one click away.
- **What's New**: after an update, the user-facing changes of the latest three releases (the
  `User` entries of the bundled CHANGELOG) open once in the extension's own editor tab, with the releases
  added since your previous version marked _New for you_. A checkbox at the bottom, _Show this page
  after the next update_, turns it off (it is the `opencode.showWhatsNew` setting); reopen the page
  any time from the **…** menu of the OpenCode view or with _OpenCode: What's New_. A fresh install
  does not open it (the walkthrough covers that).
- **About**: the second tab of the same page (_OpenCode: About_, or the **…** menu) lists the
  extension version, the bundled OpenCode version, the editor and the platform, with **Copy details**
  to paste them into a bug report, and links to the Marketplace, the source code, the issue tracker
  and the licenses. A small **Support the project** card links to GitHub Sponsors (the same link as
  the **Sponsor** button VS Code shows on the extension page), a Marketplace review and a GitHub star.
- **An invitation to support the project**: after 50 completed replies, and then at most once every 30 days
  (and 50 more replies), a small dialog over the chat suggests a GitHub star, a review or a sponsorship.
  It appears when a reply has finished, never while the agent works, and
  only in a visible chat. Only _Don't ask again_ ends it for good; its buttons just open the link.
  The extension is free and stays free: nothing is ever locked behind it. `/sponsor` opens the same
  dialog whenever you like.
- Keyboard friendly and screen-reader labelled; works with IMEs. The UI follows VS Code's display
  language: English and Italian today (chat, Connect panel, notifications, commands, settings and
  walkthrough), English for any other locale.

### Logs

_OpenCode: Show Logs_ (also in the **…** menu and on error cards) opens the _OpenCode_ output channel. It
tells what happened: start-up and versions, connection, each turn with its duration, tokens and cost,
permissions, and the cause of every error. When a model stays silent for 20 seconds, it says so. For
more, set the channel's level with the gear of the Output panel: _Debug_ adds your actions, tools and
OpenCode's own messages, _Trace_ every request and event. Prompts, replies and tool input are never
written, and keys are hidden.

## Skills

The `/` suggestions come from OpenCode's `GET /api/skill` catalog. OpenCode discovers project and
global skills from its [supported skill locations](https://opencode.ai/docs/skills/#discovery),
including `~/.config/opencode/skills`, `~/.agents/skills` and `~/.claude/skills`. The extension
queries the server's default location so its global skills are included. A skill directory must
contain a `SKILL.md` file (or be a root-level `.md` skill) for OpenCode to discover it.

Selecting a suggestion inserts `/skill-id`; when sending, the extension converts it to `@skill-id`,
which is OpenCode's syntax for loading a skill. Other slash commands are sent unchanged. Only skill
IDs, names and descriptions reach the webview; OpenCode loads the skill content. Known `/command`
and `/skill` tokens are underlined like links in the input, so you can spot at a glance what
OpenCode will interpret; an unknown `/nope` stays plain text.
