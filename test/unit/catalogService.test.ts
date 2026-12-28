import { describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";
import type { HostMessage } from "../../src/shared/protocol";

vi.mock("vscode", () => ({
  workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
}));

import { CatalogService } from "../../src/chat/catalogService";

function service(posted: HostMessage[]) {
  const globalState = { get: vi.fn(() => undefined), update: vi.fn(async () => {}) };
  const ctx = { globalState } as unknown as vscode.ExtensionContext;
  return {
    globalState,
    catalog: new CatalogService(
      ctx,
      (m) => posted.push(m),
      () => {},
      () => true,
    ),
  };
}

const models = [
  { id: "fast", modelID: "fast", providerID: "p", name: "Fast", enabled: true, variants: [] },
  { id: "old", modelID: "old", providerID: "p", name: "Old", enabled: false, variants: [] },
] as never;
const agents = [
  { id: "plan", name: "Plan", mode: "primary", hidden: false },
  { id: "build", name: "Build", mode: "primary", hidden: false },
  { id: "sub", name: "Sub", mode: "subagent", hidden: false },
] as never;

describe("CatalogService", () => {
  it("ignores the commands of a previous connection that answers late", async () => {
    const { catalog } = service([]);
    let answer = (_: unknown) => {};
    const old = { skills: async () => [], commands: () => new Promise((resolve) => (answer = resolve)) };
    const current = { skills: async () => [], commands: async () => [{ name: "current" }] };
    const late = catalog.refresh(old as never);
    await catalog.refresh(current as never);
    answer([{ name: "previous" }]);
    await late;
    expect(catalog.commands.map((c) => c.name)).toEqual(["current"]);
  });

  it("filters disabled models and subagents, defaulting to Build", () => {
    const { catalog } = service([]);
    catalog.setModelsAndAgents(models, null, agents);
    expect(catalog.models.map((m) => m.id)).toEqual(["fast"]);
    expect(catalog.agents.map((a) => a.id)).toEqual(["plan", "build"]);
    // Subagents leave the picker but stay available for `#name` mentions.
    expect(catalog.mentionAgents.map((a) => a.id)).toEqual(["sub"]);
    expect(catalog.selectedModel).toEqual({ id: "fast", providerID: "p" });
    expect(catalog.selectedAgent).toBe("build");
  });

  it("keeps a saved variant the model still offers and drops one it no longer does", () => {
    const thinking = [
      { id: "think", modelID: "think", providerID: "p", name: "Think", enabled: true, variants: [{ id: "low" }, { id: "high" }] },
    ] as never;
    const kept = service([]);
    kept.globalState.get.mockImplementation(((key: string) =>
      key === "opencode.lastModel" ? { id: "think", providerID: "p", variant: "high" } : undefined) as never);
    kept.catalog.setModelsAndAgents(thinking, null, agents);
    expect(kept.catalog.selectedModel).toEqual({ id: "think", providerID: "p", variant: "high" });

    const stale = service([]);
    stale.globalState.get.mockImplementation(((key: string) =>
      key === "opencode.lastModel" ? { id: "think", providerID: "p", variant: "max" } : undefined) as never);
    stale.catalog.setModelsAndAgents(thinking, null, agents);
    expect(stale.catalog.selectedModel).toEqual({ id: "think", providerID: "p" });
  });

  it('stores the server\'s "default" variant as no variant', () => {
    const thinking = [
      { id: "think", modelID: "think", providerID: "p", name: "Think", enabled: true, variants: [{ id: "low" }, { id: "high" }] },
    ] as never;
    const { catalog, globalState } = service([]);
    catalog.setModelsAndAgents(thinking, null, agents);
    catalog.selectModel({ id: "think", providerID: "p", variant: "default" });
    expect(catalog.selectedModel).toEqual({ id: "think", providerID: "p" });
    expect(globalState.update).toHaveBeenLastCalledWith("opencode.lastModel", { id: "think", providerID: "p" });
  });

  it("publishes the catalog with suggestions shaped for the webview", () => {
    const posted: HostMessage[] = [];
    const { catalog } = service(posted);
    catalog.setModelsAndAgents(models, null, agents);
    catalog.skills = [{ id: "s", name: "Skill", description: "d", path: "", content: "" }];
    catalog.commands = [{ name: "init", description: "cmd" }];
    catalog.publish();
    const message = posted.at(-1);
    expect(message?.type).toBe("catalog");
    if (message?.type !== "catalog") throw new Error("expected catalog");
    expect(message.skills).toEqual([{ id: "s", name: "Skill", description: "d" }]);
    expect(message.commands).toEqual([
      { name: "init", description: "cmd" },
      { name: "fork", description: "Fork the conversation, then send the rest of the prompt in the new branch" },
      { name: "compact", description: "Compact the conversation, then send the rest of the prompt" },
      { name: "btw", description: "Ask a side question that is not added to the conversation" },
      { name: "new", description: "Start a new session, then send the rest of the prompt there" },
      { name: "rename", description: "Rename the current session" },
      { name: "undo", description: "Roll back the last turn and put its prompt back in the composer" },
      { name: "sponsor", description: "Support the project: star it, review it or sponsor it" },
    ]);
  });

  it("lets local /fork and /compact shadow server commands with the same name", () => {
    const posted: HostMessage[] = [];
    const { catalog } = service(posted);
    catalog.commands = [
      { name: "fork", description: "server fork" },
      { name: "compact", description: "server compact" },
      { name: "init", description: "cmd" },
    ];
    catalog.publish();
    const message = posted.at(-1);
    if (message?.type !== "catalog") throw new Error("expected catalog");
    expect(message.commands).toEqual([
      { name: "init", description: "cmd" },
      { name: "fork", description: "Fork the conversation, then send the rest of the prompt in the new branch" },
      { name: "compact", description: "Compact the conversation, then send the rest of the prompt" },
      { name: "btw", description: "Ask a side question that is not added to the conversation" },
      { name: "new", description: "Start a new session, then send the rest of the prompt there" },
      { name: "rename", description: "Rename the current session" },
      { name: "undo", description: "Roll back the last turn and put its prompt back in the composer" },
      { name: "sponsor", description: "Support the project: star it, review it or sponsor it" },
    ]);
  });

  it("persists the selection in globalState", async () => {
    const { catalog, globalState } = service([]);
    await catalog.selectModel({ id: "fast", providerID: "p" });
    await catalog.selectAgent("plan");
    expect(globalState.update).toHaveBeenCalledWith("opencode.lastModel", { id: "fast", providerID: "p" });
    expect(globalState.update).toHaveBeenCalledWith("opencode.lastAgent", "plan");
  });
});
