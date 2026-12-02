# Security Policy

Chat for OpenCode runs an AI coding agent inside your editor, with access to your files and shell
behind permission prompts. Security reports are taken seriously and handled with priority.

## Supported versions

Only the latest release published on the
[VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=mattiamalonni.chat-for-opencode)
and on [GitHub Releases](https://github.com/mattiamalonni/chat-for-opencode/releases/latest) receives
security fixes. Please update before reporting.

## Reporting a vulnerability

**Please do not open a public issue, discussion or pull request for security problems.**

Report it privately through GitHub:
**[Report a vulnerability →](https://github.com/mattiamalonni/chat-for-opencode/security/advisories/new)**

A useful report includes:

- the extension version, VS Code version and operating system;
- what an attacker can do and under which conditions (for example, a malicious workspace, a crafted
  model response or a hostile file);
- steps to reproduce, ideally with a minimal workspace or proof of concept.

## What to expect

- An acknowledgement within **3 business days**.
- An initial assessment and, if confirmed, a fix plan within **10 business days**.
- A coordinated release with a GitHub Security Advisory, crediting you unless you prefer otherwise.

## Scope

In scope: this extension's code — the webview, the extension host, workspace-trust handling,
permission prompts, rendering of model output and anything that could bypass **Allow** / **Reject**.

Out of scope: vulnerabilities in OpenCode itself, in model providers or in VS Code. Please report
those to their own maintainers; if the extension makes one of them worse, it is in scope here.
