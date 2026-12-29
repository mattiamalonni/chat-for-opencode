# Changelog

Legend: **`User — …`** entries change something you can see or use. **`Internal — …`** entries are
build, CI or architecture work, condensed to one line; the reasoning lives in
[DECISIONS.md](docs/DECISIONS.md) and [SPEC.md](SPEC.md).

## Unreleased

- **User — Long turns stay short:** while the agent works, the chat shows a summary line and its latest three calls
  instead of every step. Calls still running, waiting for you or opened by you stay in sight.
- **User — Comments gathered as the turn goes:** from the third step on, the comments between one step and the next join
  the summary line right away, not only when the turn ends; the latest one stays below it with the work that follows.
  Long texts and questions stay out, and nothing moves while you are scrolled up. `opencode.collapseFinishedTurns` turns this off too.
- **User — Repeated calls:** the same call made several times in a row is one row (`gh run view ×4`) that opens on every attempt.
- **User — Live row:** it no longer repeats the command shown right above it, only how long it has been running.
- **User — Steps as a flat list:** an open step has one line per call, headed by the first sentence of the thought
  that led to it, instead of rows of "Thoughts" and "3 tool calls".
- **User — Quieter conversation:** rows start with an icon for the kind of work instead of an arrow and a green tick;
  the arrow appears on the row you point at, and colour marks only what is running, waiting or failed. A command opens as in a
  terminal, without its JSON; an edit shows just its diff, a read or a write just the text. Compactions and agent or model switches are a thin rule, questions and
  prompts have lighter frames, and a reply you stopped is no longer shown as a warning.
- **User — Compaction:** a turn compacted halfway is no longer split in two, with the first half left open and the
  steps counted again from 1. The live row says when the conversation is being compacted.
- **User — Open steps:** a step opened while the agent works no longer closes when the next one starts.

## 0.8.0 — 2026-12-28

- **User — Turn state:** a chat opened while its turn is already running elsewhere, or a turn that started or
  ended while the connection was down, now shows the right state everywhere: Stop, `/compact`, `/fork` and
  `/undo` are no longer allowed or refused by mistake.
- **User — After a reconnection:** subagents and the requests of other chats are read again, instead of
  staying on what they showed before the connection dropped.
- **User — Diffs:** the header of a second file no longer shows up as a changed line when a patch has wrong counts.
- **User — Requests stay visible:** when a read fails for a moment, an open permission request, question, queued
  prompt or list of changed files stays on screen instead of disappearing while OpenCode still waits. A request
  from an older chat this window did not know yet is no longer lost.
- **User — Chat list:** chats deleted or archived from another client leave the list, a turn that ended no longer
  looks as if it were running, archived chats no longer take up its pages, and a chat is never listed twice.
- **User — Search:** searching all conversations looks at what you can read; words such as "build" or "assistant"
  no longer match every chat.
- **User — Links and files:** links in a reply to files with spaces or accents, or to a section of a file, now
  open. The `@` file list is always up to date, follows `files.exclude` and `search.exclude` as they change, and
  recovers after a failed scan. Accented file names reach the model as they are in `$diff`.
- **User — `!commands`:** a command that keeps running, such as `!npm run dev`, no longer blocks the chat until it
  ends: you can go on writing, and its card has a button to stop it.
- **User — Stop does not wait:** starting an MCP server, reading usage limits or statistics and the first scan of the
  `@` file list no longer hold back Stop, permission replies and new prompts. `@` also works while OpenCode starts.
- **User — Chat in a tab:** with the chat open in an editor tab, the file beside it and its selection are offered as
  context again, and fill `$file`, `$selection` and `$problems`.
- **User — Apply to file:** the proposal starts from the file with its unsaved edits, instead of discarding them.
- **User — Web links:** addresses with an encoded `&`, `+` or `#` open as written, sign-in pages included.
- **User — Sign-in:** a sign-in in progress is still there when you come back to the Accounts tab.
- **User — Lighter list:** the history of a chat that has not changed is read once instead of at every refresh.
- **User — File icons:** files show the icons of your theme again, VS Code's default one included.
- **User — Questions:** `Enter` in a text answer goes to the next question instead of sending them all, multiple
  choices take an answer of your own, a skipped required question is shown again, and forms with conditional
  questions, empty optional answers or a link to open are no longer refused by OpenCode. Same in **Accounts**,
  where multiple choices, default choices and decimal numbers now work.
- **User — `!commands` in the history:** after a reload a finished command shows its output and how it ended,
  instead of looking as if it were running; a failed compaction no longer looks completed.
- **User — Files stay with their prompt:** regenerating sends a prompt with all its files, and rolling back or
  editing a queued prompt puts them back in the composer. Files up to 20 MB can be dropped again.
- **User — Search in the chat:** text found inside a folded step or in what a tool printed is unfolded and marked.
- **User — Opening files:** steps on files with very long paths, images and other binary files now open.
- **User — Background results:** a command containing quotes no longer shows raw XML.
- **User — Skills:** every `/skill` in a prompt is recognised, not only the first one.
- **User — The same chat after a reload:** background results and notices that arrive close together are all kept,
  the files changed by a shell command stay in the list of changes, a retry in progress is shown, an interrupted
  turn says so once, and a compaction whose end was missed no longer stays "in progress".
- **User — Failed steps:** what a failed step spent now counts in the turn's tokens and cost.
- **User — Rolled back elsewhere:** messages removed by another client leave the open chat at once.
- **User — Typing with an input method:** in a subagent's window, Escape and Enter while choosing a word no longer
  close the window or send the text.
- **User — Attached files stay:** files attached to a prompt not sent yet no longer disappear when you open another
  view of the side bar. Two different files with the same name can be dropped together.
- **User — Subagents:** one that works in the background no longer looks completed as soon as it starts, its time
  includes the last step, and what it asks stays on screen when a read fails.
- **User — Diffs of a turn:** deleted files, and files changed again since, are no longer left out.
- **User — Apply to file:** the file keeps its final line break.
- **User — `$diff`:** the names of untracked files are kept when the diff is too long.
- **User — `/undo`:** works after a turn of more than 200 messages too.
- **User — Windows:** a folder opened through a short path (such as `C:\Users\RUNNER~1\…`) no longer closes the
  extensions of the window, and requests from its other chats are recognised whichever slash the path uses.
- **User — Typing with an input method:** in Japanese, Chinese or Korean, confirming or cancelling a word with Enter or
  Escape no longer saves a chat's title, picks a model, closes the search or stops the reply.
- **User — Messages from another client:** they no longer stay hidden when you send a prompt while the chat is being
  read again.
- **User — Library prompts:** `$selection`, `$diff` and the others are still filled in after you look at another chat
  or another view of the side bar before sending, and with `/new`. A diff git cannot read no longer loses the prompt.
- **User — Unsaved edits:** the lines you selected reach the model as the editor shows them, not as last saved.
- **User — No lost prompts:** the first prompt of a chat is sent even if you open another chat right after it, and
  so is a regenerated or rolled back prompt.
- **User — `@` and `/` suggestions:** moving the caret elsewhere closes them, instead of replacing text around it.
- **User — Reading a reply:** an approval request, a long prompt or a diagram no longer hides the end of the reply.
- **User — Finding a session:** the filter reads more pages until one matches, not just one.
- **User — Answering a question:** an approval request that arrives while you write an answer waits for it, instead
  of taking its place and the keys you were typing.
- **User — Apply to file:** with several folders open, the picker lists the files of the chat's folder only: a file
  picked from another one was looked for in the wrong place.
- **User — `$problems` and `$diff`:** errors come first, and the text says how many problems or new files are left out.
- **User — Commands with the chat hidden:** **Tools & permissions** opens, and a conversation found by the search scrolls
  to its message, also when the side bar had been closed.
- **User — Requests of other conversations:** an approval request is no longer lost when reading its conversation fails
  once.
- **User — Reconnect:** the chat is loaded once, not twice, after a manual reconnect.
- **User — Turn summary:** a turn that was compacted halfway shows its summary once, at its end.
- **User — Accounts:** a saved API key takes you back to the list of accounts.
- **User — Attaching files:** a file that cannot be read says so instead of not appearing.
- **User — Smaller fixes:** a failed plugin check no longer leaves its buttons disabled, the password box no longer
  holds back Stop, and an endpoint password may contain `%`.
- **User — Renaming a chat:** Escape cancels the new title only, instead of closing the whole list.
- **User — External server:** a late answer no longer leaves the chat on "reconnecting" after the connection is back.
- **User — Search in all conversations:** works before the chat is opened, and says when it failed instead of
  reporting no match.
- **User — Send button:** while the agent works, a click on the send button queues the message, as `Enter` does. It
  used to interrupt the reply; `Ctrl/Cmd+Enter` and _send now_ in the queue still do.
- **User — Short and narrow views:** tasks, changed files, queue and a permission request together no longer push the
  message box and Stop off the screen, and the buttons of a long question stay in reach. The welcome screen opens from
  its top, a draft keeps its height when the view narrows, the plan card, the setup steps and the hints are readable,
  and the cost and changed lines of a turn are no longer cut off by the model name. With the chat in the bottom
  panel, a request or a long draft leaves Send and Stop on screen, and long tooltips stay inside a narrow view.
- **User — Clearer feedback:** copying a message shows a tick, checklists in a reply show what is done, the setup
  steps no longer tick what was not checked yet, and the welcome screen offers starters about the project when no file
  is open.
- **User — What a turn did:** each step says what happened in it, errors included, instead of _Step 2_. When a turn of
  three or more steps ends, its steps and comments are gathered in one line above the answer; a click opens them, and
  `opencode.collapseFinishedTurns` turns this off. The search opens only the steps that hold the
  text, thoughts and error messages included, even if you had closed them.
- **User — While the agent works:** the last line says what is running and for how long, and so does the button that
  brings you back to the latest message. At the end it shows time, cost and changed lines; click it for the model,
  steps and tokens.
- **User — Chat:** the chat no longer stops short of its last line when the composer grows, as with context chips on
  two rows in a narrow panel.
- **User — Unchecked changes:** when the agent changes code and ends without running any test or check, a line under the
  reply says so and **Verify** asks it to run them.
- **User — Stuck agent:** when the same command fails three times in a row, the chat offers to stop it and give a hint.
- **User — Commands:** a command that returned an error is now marked as failed instead of completed.
- **User — First start:** the chat no longer says that the OpenCode configuration changed when OpenCode creates its
  own empty folder.
- **Internal — Tests:** CI now runs turns, permissions and interruptions on the real embedded OpenCode with a
  local scripted model, and the provider-backed tests say why a turn failed.

## 0.7.3 — 2026-12-27

- **User — Export:** the heading above the model's reasoning in an exported conversation now follows
  the display language of VS Code.
- **User — Stop always works:** a `/btw` question or a plugin check or update no longer holds back Stop,
  permission replies and new prompts until it finishes.
- **User — Nothing you wrote is lost:** files attached to `/compact`, `/fork`, `/btw`, `/rename` or `/undo`
  stay in the composer, and a prompt that fails after you opened another chat returns to its own chat.
- **User — Turns waiting for you:** `/compact`, `/fork` and `/undo` are refused while a permission request or
  a question is open, and the status keeps saying so until the last one is answered.
- **User — Apply to file:** Markdown and SQL with a `--- ` line are no longer mistaken for a patch, a patch
  that cannot be read is refused, the file list goes past 200 files, and a broken link that points outside
  the workspace is blocked.
- **User — Diffs and patches:** patches for files with Windows line endings now apply and open as full
  diffs, a file that mixes line endings keeps them, a patch with wrong line numbers or counts still applies, and a
  patch that covers several files is refused instead of being tried on one of them.
- **User — Accounts:** a sign-in that expires now closes with a message; the panel used to wait for it forever.
- **User — Connection:** a server that stops while the chat is loading is reported instead of shown as connected.
- **User — Support prompt:** pressing Escape as soon as the prompt appears now always closes it.
- **User — Faster streaming:** long replies and long conversations stay smooth while a reply is being written
  (a 40 KB reply went from about 24 to 7 ms of work per frame in our benchmark), and a diagram or a text
  selection above the new text stays in place.
- **Internal — Robustness and tests:** every session refresh now ignores answers from a replaced
  connection, a restarted event stream starts with a fresh backoff, the coverage floors are higher, and pull requests run CI on Linux.
- **Internal — Message checks:** the runtime checks between the chat and the extension are tied to the message
  types, so a field or value missing from either side no longer compiles.
- **Internal — Dependencies:** updated dompurify, highlight.js, marked and preact.

## 0.7.2 — 2026-12-25

- **Internal — Dependencies:** updated bundled libraries with security advisories (domutils, glob, minimatch, hono).

## 0.7.1 — 2026-12-25

- **Internal — Release:** the extension is now published with Marketplace trusted publishing instead of a Personal Access Token.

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

## Older releases

Releases before 0.7.0 are documented in [GitHub Releases](https://github.com/mattiamalonni/chat-for-opencode/releases).
At tag time each release's notes were generated from this file, so no history was lost when the
older sections were retired. The release workflow still needs the `## X.Y.Z — date` section of the
version being published; see [docs/RELEASING.md](docs/RELEASING.md).
