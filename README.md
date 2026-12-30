<div align="center">

<img src="media/icon.png" alt="Chat for OpenCode" width="96">

# Chat for OpenCode

**The open-source coding agent, right in your VS Code sidebar.**<br>
Any model. No CLI to install. No telemetry.

[![Install from the Marketplace](https://img.shields.io/badge/Install-VS_Code_Marketplace-007ACC?style=for-the-badge&logo=visualstudiocode&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=mattiamalonni.chat-for-opencode)
[![Download the latest release](https://img.shields.io/github/v/release/mattiamalonni/chat-for-opencode?style=for-the-badge&label=Download&color=6e40c9)](https://github.com/mattiamalonni/chat-for-opencode/releases/latest)
[![Star on GitHub](https://img.shields.io/github/stars/mattiamalonni/chat-for-opencode?style=for-the-badge&logo=github&label=Star)](https://github.com/mattiamalonni/chat-for-opencode)

[![CI](https://github.com/mattiamalonni/chat-for-opencode/actions/workflows/ci.yml/badge.svg)](https://github.com/mattiamalonni/chat-for-opencode/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/mattiamalonni/chat-for-opencode)](LICENSE)
[![Telemetry: none](https://img.shields.io/badge/telemetry-none-brightgreen)](#private-by-design)
[![OpenCode SDK 2.6.7](https://img.shields.io/badge/OpenCode_SDK-2.6.7-blueviolet)](https://opencode.ai/docs/sdk/)

![Chat for OpenCode: ask about the selected code, approve the proposed edit, see the fix applied](docs/images/demo.gif)

</div>

## Why you'll love it

|                                                            |                                                                                                                                                      |
| :--------------------------------------------------------: | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
|  <img src="docs/images/icons/zap.png" width="28" alt="">   | **Install and chat. That's it.** OpenCode is bundled inside the extension: no CLI, no server, no ports, nothing else to install.                     |
| <img src="docs/images/icons/models.png" width="28" alt=""> | **Bring any model.** Connect the provider you already use and switch models, agents (_Build_, _Plan_, …) and reasoning effort from the toolbar.      |
| <img src="docs/images/icons/shield.png" width="28" alt=""> | **You stay in control.** Every edit and shell command waits for your **Allow** / **Reject**. Review changes in a native diff and roll back any turn. |
|  <img src="docs/images/icons/lock.png" width="28" alt="">  | **Private by design.** No telemetry, no API keys stored by the extension.                                                                            |
|  <img src="docs/images/icons/sync.png" width="28" alt="">  | **Same sessions everywhere.** Conversations are shared with the OpenCode CLI/TUI and survive window reloads.                                         |

<div align="center">

### [Get it free on the VS Code Marketplace →](https://marketplace.visualstudio.com/items?itemName=mattiamalonni.chat-for-opencode)

</div>

## Get started in 60 seconds

1. **[Install the extension](https://marketplace.visualstudio.com/items?itemName=mattiamalonni.chat-for-opencode)**
   (VS Code 1.128+).
2. **Open a folder and trust it.** The chat opens by itself on first run.
3. **Connect a provider** from the _OpenCode: Connect Provider…_ panel.
4. **Ask anything.** Right-click your code → _Add to OpenCode Chat_, `@` attaches files, `/` runs skills and prompts, `Enter` sends, `Esc` stops.

Need a hand? **Help → Welcome → Get started with OpenCode** walks you through it.

## Features

Everything you'd expect from a top-tier AI chat, and then some. Full details in
[docs/FEATURES.md](docs/FEATURES.md).

|                                                               |                                                              |                                                                                                                        |
| :-----------------------------------------------------------: | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
|   <img src="docs/images/icons/chat.png" width="28" alt="">    | **[Rich chat](docs/FEATURES.md#chat-and-sessions)**          | Streaming Markdown, Mermaid diagrams, collapsible reasoning and tool cards, searchable history                         |
|  <img src="docs/images/icons/context.png" width="28" alt="">  | **[Smart context](docs/FEATURES.md#context-and-files)**      | Right-click code, files, folders or terminal output to add them, `@` search, prompt library, clickable file references |
|   <img src="docs/images/icons/diff.png" width="28" alt="">    | **[Safe edits](docs/FEATURES.md#diffs-and-permissions)**     | Native diffs, permission cards, every changed file in one panel where you can undo each one                            |
|   <img src="docs/images/icons/plan.png" width="28" alt="">    | **Plan → Build**                                             | Let the _Plan_ agent think it through, then hand off to _Build_ with one click                                         |
| <img src="docs/images/icons/subagents.png" width="28" alt=""> | **Subagents & background jobs**                              | Follow, steer or stop subagents and shell jobs without leaving the chat                                                |
| <img src="docs/images/icons/rollback.png" width="28" alt="">  | **Rollback & fork**                                          | Undo a turn (files included) or branch the conversation to try another idea                                            |
|   <img src="docs/images/icons/idea.png" width="28" alt="">    | **`/btw` side questions**                                    | Ask a quick question without derailing the agent's work                                                                |
|   <img src="docs/images/icons/plug.png" width="28" alt="">    | **[MCP & skills](docs/FEATURES.md#skills)**                  | Connect or disconnect MCP servers and run skills straight from `/`                                                     |
|    <img src="docs/images/icons/zap.png" width="28" alt="">    | **[Headless browser](docs/FEATURES.md#permission-defaults)** | Optional: the agent opens your local app, takes screenshots and reads the console to check its own work                |
|   <img src="docs/images/icons/stats.png" width="28" alt="">   | **[Context & cost at a glance](docs/FEATURES.md#interface)** | Context meter, usage stats and cost under the message box                                                              |

### Keyboard first

| Action                        | Key                    |
| ----------------------------- | ---------------------- |
| Add selection or file to chat | `Cmd/Ctrl+Alt+Shift+O` |
| Search all conversations      | `Cmd/Ctrl+Alt+Shift+F` |
| New session                   | `Cmd/Ctrl+N`           |
| Switch model                  | `Cmd/Ctrl+M`           |
| Session timeline              | `Cmd/Ctrl+G`           |

All commands, keys and settings: [docs/REFERENCE.md](docs/REFERENCE.md).

## Private by design

- **No telemetry**, and no network calls beyond your model provider or the server you configure.
  The optional headless browser, off by default, also downloads Playwright MCP from npm and opens the pages the agent asks for.
- **Your keys stay in OpenCode.** The Connect panel hands them over once and never stores or logs them.
- **Workspace Trust** gates everything: nothing starts in a folder you haven't trusted.
- **Locked-down webviews** with a strict CSP, sanitised Markdown and file paths confined to the workspace.

Already running your own OpenCode server? Point `opencode.endpoint` at it.

## Contributing

Bug reports, ideas and PRs are welcome! Start from [CONTRIBUTING.md](CONTRIBUTING.md); the
architecture lives in [SPEC.md](SPEC.md) and [docs/](docs/README.md).

```sh
npm ci && npm test
```

<div align="center">

---

**Like it? [Install it](https://marketplace.visualstudio.com/items?itemName=mattiamalonni.chat-for-opencode),
[leave a review](https://marketplace.visualstudio.com/items?itemName=mattiamalonni.chat-for-opencode&ssr=false#review-details)
and [star the repo](https://github.com/mattiamalonni/chat-for-opencode) — it really helps!**

<sub>Unofficial community project, not affiliated with or endorsed by the OpenCode team. [MIT](LICENSE) licensed.</sub>

</div>
