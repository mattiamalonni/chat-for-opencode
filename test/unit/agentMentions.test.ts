import { describe, expect, it } from "vitest";
import { AGENT_MENTION_RE, agentTokenRanges, mentionableAgents, resolveAgentMentions } from "../../src/shared/agentMentions";
import type { AgentInfo } from "../../src/shared/api";

const agent = (id: string, mode: AgentInfo["mode"], hidden = false): AgentInfo => ({ id, name: id, mode, hidden });
const names = new Set(["explore", "general", "code-reviewer"]);

describe("agent mentions", () => {
  it("offers subagents and all-mode agents, never primary or hidden ones", () => {
    const agents = [agent("build", "primary"), agent("explore", "subagent"), agent("general", "all"), agent("title", "subagent", true)];
    expect(mentionableAgents(agents).map((a) => a.id)).toEqual(["explore", "general"]);
  });

  it("opens on a #query typed after whitespace or at the start", () => {
    expect(AGENT_MENTION_RE.exec("ask #exp")?.[2]).toBe("exp");
    expect(AGENT_MENTION_RE.exec("#")?.[2]).toBe("");
    expect(AGENT_MENTION_RE.exec("issue#12")).toBeNull();
    expect(AGENT_MENTION_RE.exec("## Title")).toBeNull();
  });

  it("highlights only known agents, without trailing punctuation", () => {
    expect(agentTokenRanges("#explore. then #nope and #code-reviewer", names)).toEqual([
      { start: 0, end: 8 },
      { start: 25, end: 39 },
    ]);
    expect(agentTokenRanges("a#explore", names)).toEqual([]);
  });

  it("rewrites #agent to @agent and records each mention at the same offsets", () => {
    const resolved = resolveAgentMentions("Use #explore, then #general. Keep #123", names);
    expect(resolved.text).toBe("Use @explore, then @general. Keep #123");
    expect(resolved.agents).toEqual([
      { name: "explore", mention: { start: 4, end: 12, text: "@explore" } },
      { name: "general", mention: { start: 19, end: 27, text: "@general" } },
    ]);
    for (const { mention } of resolved.agents) expect(resolved.text.slice(mention.start, mention.end)).toBe(mention.text);
  });

  it("leaves text without known agents untouched", () => {
    expect(resolveAgentMentions("# Heading\n#include <x>", names)).toEqual({ text: "# Heading\n#include <x>", agents: [] });
  });
});
