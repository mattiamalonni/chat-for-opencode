import { describe, expect, it } from "vitest";

import type { CredentialSummary } from "../../src/shared/api";
import { STATUS_COMMANDS, statusTooltip, type StatusTooltipData } from "../../src/status/tooltip";

const anthropic: CredentialSummary = { id: "c1", integrationID: "anthropic", label: "Anthropic", active: true, type: "oauth" };
const openai: CredentialSummary = { id: "c2", integrationID: "openai", label: "OpenAI", active: false, type: "key" };
const t = (message: string, ...args: (string | number)[]): string =>
  `<${args.reduce<string>((text, arg, i) => text.replace(`{${i}}`, String(arg)), message)}>`;
const base = (overrides: Partial<StatusTooltipData> = {}): StatusTooltipData => ({
  trusted: true,
  loadFailed: false,
  credentials: [anthropic],
  ...overrides,
});

describe("statusTooltip", () => {
  it("shows only the account names as compact themed rows", () => {
    const tip = statusTooltip(base({ credentials: [anthropic, openai] }), t);
    expect(tip).toContain('**<span style="color:var(--vscode-foreground);">$(account) <OpenCode></span>**');
    expect(tip).toContain(
      '<span style="background-color:var(--vscode-list-activeSelectionBackground);display:inline-block;border-radius:4px;">&nbsp;$(pass-filled)&nbsp;<strong>Anthropic</strong>',
    );
    expect(tip).toContain(
      '<span style="color:var(--vscode-descriptionForeground);background-color:var(--vscode-list-hoverBackground);display:inline-block;border-radius:4px;">&nbsp;$(account)&nbsp;OpenAI',
    );
    // A single paragraph break between rows, no empty spacer paragraph.
    expect(tip).not.toContain("\n&nbsp;\n");
    expect(tip).not.toContain("oauth");
    expect(tip).not.toContain("key ·");
    expect(tip).not.toContain("active ·");
    expect(tip).not.toContain("Connected");
  });

  it("lists the active account first", () => {
    const tip = statusTooltip(base({ credentials: [{ ...openai }, { ...anthropic }] }), t);
    expect(tip.indexOf("Anthropic")).toBeLessThan(tip.indexOf("OpenAI"));
  });

  it("offers add-account and settings links under the accounts", () => {
    const tip = statusTooltip(base(), t);
    expect(tip).toContain('[$(add)&nbsp;<Add account>](command:opencode.connect "<Sign in or add an OpenCode login>")');
    expect(tip).toContain("](command:opencode.openSettings ");
  });

  it("shows a single hint with the matching action when there is no account, an error, or the workspace is untrusted", () => {
    const empty = statusTooltip(base({ credentials: [] }), t);
    expect(empty).toContain("> $(info) <No connected account>");
    expect(empty).toContain("[$(sign-in)&nbsp;<Sign in>](command:opencode.connect ");
    expect(statusTooltip(base({ credentials: undefined }), t)).toContain("> $(info) <No connected account>");

    const failed = statusTooltip(base({ loadFailed: true }), t);
    expect(failed).toContain("> $(alert) <Could not load OpenCode login information>");
    expect(failed).toContain("](command:opencode.showLogs ");

    const untrusted = statusTooltip(base({ trusted: false }), t);
    expect(untrusted).toContain("> $(shield) <Trust this workspace to use OpenCode>");
    expect(untrusted).toContain("](command:workbench.trust.manage ");
    expect(untrusted).not.toContain("command:opencode.");
  });

  it("shows a spinner while the first load is in flight", () => {
    expect(statusTooltip(base({ loading: true, credentials: undefined }), t)).toContain("$(loading~spin) <Loading accounts…>");
    // A reload keeps the known accounts on screen.
    expect(statusTooltip(base({ loading: true }), t)).toContain("Anthropic");
  });

  it("only links to the commands the hover trusts", () => {
    const states = [base(), base({ credentials: [] }), base({ loadFailed: true }), base({ trusted: false })];
    for (const state of states) {
      for (const [, command] of statusTooltip(state, t).matchAll(/\(command:([^ )]+)/g)) {
        expect(STATUS_COMMANDS).toContain(command);
      }
    }
  });

  it("escapes provider labels that contain markdown or HTML", () => {
    expect(statusTooltip(base({ credentials: [{ ...anthropic, label: "Acme | alpha" }] }), t)).toContain("Acme \\| alpha");
    const tip = statusTooltip(base({ credentials: [{ ...anthropic, label: "<img src=x> *bold*" }] }), t);
    expect(tip).toContain("&lt;img src=x&gt; \\*bold\\*");
    expect(tip).not.toContain("<img");
  });
});
