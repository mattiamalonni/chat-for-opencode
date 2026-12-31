# Changelog

Legend: **`User — …`** entries change something you can see or use. **`Internal — …`** entries are
build, CI or architecture work, condensed to one line; the reasoning lives in
[DECISIONS.md](docs/DECISIONS.md) and [SPEC.md](SPEC.md).

## 0.9.0 — 2026-12-31

- **User — Headless browser:** turn it on in _Tools & permissions_ and the agent can open your local app in a hidden Chrome or Edge, take
  screenshots, click through it and read the console, so it can check its own work. Off by default. It has an empty profile and asks before
  opening a page; `opencode.headlessBrowserAllowedHosts` can limit the sites it reaches. Needs Node.js. A message that
  asks for it while it is off offers to turn it on. Only you can turn it on: Auto-approve never does, though with it on
  pages open without asking.
- **User — Checked in the browser:** a look at the page after an edit counts as a check, so the chat no longer says that nothing was checked.
- **User — Pictures from tools:** a screenshot or an image the agent read is shown under its call; click it to open it in the editor,
  a screenshot in the size it was taken. When the turn ends its screenshots stay in sight right before the answer, instead of
  closing with the steps.
- **User — Sites in replies:** a site named without `https://`, such as `example.com`, opens in your browser instead of failing as a missing file.
- **User — Clearer approvals:** a request from an MCP tool shows what it is about to do, such as the address to open, instead of `*`.
- **User — Undo one file:** each row of _Changed files_ has a button that takes that file back to how it was before the
  conversation, without touching the others. Until now the only way was to roll back a whole turn.
- **User — Changed files:** the panel and its diffs now cover the whole conversation. A file edited in more than one turn showed the last turn only.
- **User — Right file in the message:** on VS Code versions up to at least 1.134, after closing _View all changes_ the chat could keep
  offering a file of that diff instead of the one you were working on.
- **User — Requests in sight:** while the chat is hidden, its icon shows how many approvals and questions wait for you.
- **User — More editors:** VS Code 1.128 is enough now (it was 1.134).
- **User — Tidier menu:** logs, setup check, restart and stop are together under **… → Troubleshooting**.
- **User — Add to Chat:** right-click in the editor, on files and folders in the Explorer or on text selected in the terminal, and pick _Add to OpenCode Chat_
  (`Cmd/Ctrl+Alt+Shift+O` in the editor). The selected lines, or the whole file, join your message and the chat opens
  with the cursor in it. They stay there while you select something else, so one message can hold several pieces of code. Nothing is sent.
- **User — Starting without a provider:** the welcome screen now says when only OpenCode's free models are available, with their
  usage limit, and has a button to connect a provider, instead of letting the first message fail without warning.
- **User — Reply refused:** when a reply fails for a usage limit, missing credit or an unavailable model, **Change model** opens the
  model picker right from the error, next to **Connect a provider** and **Retry**.
- **User — Fewer interruptions:** the invitation to support the project appears at most once every 30 days, no longer up to three times a day.
- **User — Connect a provider:** the first characters typed in a field right after the form opens no longer end up in the API key.
- **User — Shorter texts:** the message box hint fits one line again, and the welcome text no longer repeats what is below it.
- **User — Folders:** `@` finds folders too; the agent gets the list of what is in them.
- **Internal — Release:** optional publishing to Open VSX with trusted publishing, off until the repository variable `OPEN_VSX` is `true`.
- **Internal — Contract check:** a usage limit of the free models no longer counts as a change in OpenCode.
- **Internal — Tests:** every VS Code suite runs in its own fresh profile, so suites can run side by side; the opt-in webview
  test no longer waits for a call that a finished turn folds.

## 0.8.1 — 2026-12-29

- **User — Long turns stay short:** while the agent works, the chat shows a summary line and its latest three calls
  instead of every step. Calls still running, waiting for you or opened by you stay in sight.
- **User — Comments gathered as the turn goes:** from the third step on, the comments between one step and the next join
  the summary line right away, not only when the turn ends; the latest one stays below it with the work that follows.
  Long texts and questions stay out, and nothing moves while you are scrolled up. `opencode.collapseFinishedTurns` turns this off too.
- **User — Repeated calls:** the same call made several times in a row is one row (`gh run view ×4`) that opens on every attempt and says how many failed.
- **User — Live row:** it no longer repeats the command shown right above it, only how long it has been running.
- **User — Steps as a flat list:** an open step has one line per call, headed by the first sentence of the thought
  that led to it, instead of rows of "Thoughts" and "3 tool calls".
- **User — Quieter conversation:** rows start with an icon for the kind of work instead of an arrow and a green tick;
  the arrow appears on the row you point at, and colour marks only what is running, waiting or failed. A command opens as in a
  terminal, without its JSON; an edit shows just its diff, a read or a write just the text. Compactions and agent or model switches are a thin rule, questions and
  prompts have lighter frames, and a reply you stopped is no longer shown as a warning.
- **User — Compaction:** a turn compacted halfway is no longer split in two, with the first half left open and the
  steps counted again from 1. The live row says when the conversation is being compacted.
- **User — Reading position:** after a window reload the chat goes back to the comment you were reading even if it has been gathered since.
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

## Older releases

Releases before 0.8.0 are documented in [GitHub Releases](https://github.com/mattiamalonni/chat-for-opencode/releases).
At tag time each release's notes were generated from this file, so no history was lost when the
older sections were retired. The release workflow still needs the `## X.Y.Z — date` section of the
version being published; see [docs/RELEASING.md](docs/RELEASING.md).
