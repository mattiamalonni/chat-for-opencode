import { mentionableAgents } from "../shared/agentMentions";
import * as vscode from "vscode";
import type { OpenCodeClient } from "../client/http";
import { normalizeAgent, normalizeCommand, normalizeList, normalizeModel, normalizeSkill } from "../shared/adapter";
import type { AgentInfo, CommandInfo, ModelInfo, ModelRef, SkillInfo } from "../shared/api";
import type { HostMessage } from "../shared/protocol";
import { STRINGS } from "../shared/strings";
import { chosenVariant } from "../shared/variants";
import { describeError } from "../log/log";

/** Slash commands the extension resolves itself, advertised like server commands for discovery. */
const LOCAL_COMMANDS: CommandInfo[] = [
  { name: "fork", description: STRINGS.forkCommand },
  { name: "compact", description: STRINGS.compactCommand },
  { name: "btw", description: STRINGS.btwCommand },
  { name: "new", description: STRINGS.newCommand },
  { name: "rename", description: STRINGS.renameCommand },
  { name: "undo", description: STRINGS.undoCommand },
  { name: "sponsor", description: STRINGS.sponsorCommand },
];

const MODEL_KEY = "opencode.lastModel";
const AGENT_KEY = "opencode.lastAgent";

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Owns the server-provided catalog: models, agents, skills, slash commands and the user's
 * selection. Keeping it separate from the controller makes the chat glue easier to reason about
 * and lets catalog refresh logic be tested without a server.
 */
export class CatalogService {
  models: ModelInfo[] = [];
  /** Primary agents for the agent picker; subagents cannot run a session on their own. */
  agents: AgentInfo[] = [];
  /** Subagents a prompt can delegate to with `#name` (see `mentionableAgents`). */
  mentionAgents: AgentInfo[] = [];
  skills: SkillInfo[] = [];
  commands: CommandInfo[] = [];
  selectedModel: ModelRef | undefined;
  selectedAgent: string | undefined;
  /** Plugin skills/commands are registered only once a session exists. */
  private warmedUp = false;
  /** The connection read last: an answer of the one before it is about another folder. */
  private source: OpenCodeClient | undefined;

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly post: (msg: HostMessage) => void,
    private readonly log: (line: string) => void,
    private readonly canPost: () => boolean,
  ) {}

  get isWarmedUp(): boolean {
    return this.warmedUp;
  }

  markWarmedUp(): void {
    this.warmedUp = true;
  }

  resetWarmUp(): void {
    this.warmedUp = false;
  }

  /** Rebuild models/agents and restore the remembered selection from globalState. */
  setModelsAndAgents(rawModels: ModelInfo[], defaultModel: ModelInfo | null, rawAgents: AgentInfo[]): void {
    this.models = normalizeList(rawModels, normalizeModel).filter((m) => m.enabled !== false);
    const agents = normalizeList(rawAgents, normalizeAgent);
    this.agents = agents.filter((a) => a.mode !== "subagent" && !a.hidden);
    this.mentionAgents = mentionableAgents(agents);

    const saved = this.ctx.globalState.get<ModelRef>(MODEL_KEY);
    const find = (ref?: ModelRef) => (ref ? this.models.find((m) => m.id === ref.id && m.providerID === ref.providerID) : undefined);
    const savedModel = find(saved);
    const fallback = defaultModel ?? this.models[0];
    // The saved choice is a local preference: a variant the model no longer offers (the server's list
    // changed since it was picked) falls back to the default instead of leaving the picker blank.
    const savedVariantGone = !!saved?.variant && !savedModel?.variants.some((v) => v.id === saved.variant);
    this.selectedModel =
      savedModel && saved
        ? savedVariantGone
          ? { id: saved.id, providerID: saved.providerID }
          : saved
        : fallback
          ? { id: fallback.id, providerID: fallback.providerID }
          : undefined;
    if (this.selectedModel) this.selectedModel = this.withoutServerDefault(this.selectedModel);

    const savedAgent = this.ctx.globalState.get<string>(AGENT_KEY);
    // Even when the server exposes no agents, build/plan are built in: keep Build as the default.
    const fallbackAgent = (this.agents.find((a) => a.id === "build") ?? this.agents[0])?.id ?? "build";
    this.selectedAgent =
      this.agents.length === 0 ? (savedAgent ?? "build") : this.agents.some((a) => a.id === savedAgent) ? savedAgent : fallbackAgent;
  }

  /** The server's `"default"` variant means "no variant" (see `chosenVariant`): store it that way. */
  private withoutServerDefault(model: ModelRef): ModelRef {
    if (!model.variant) return model;
    const info = this.models.find((m) => m.id === model.id && m.providerID === model.providerID);
    if (chosenVariant(model.variant, info?.variants ?? []) !== undefined) return model;
    return { id: model.id, providerID: model.providerID };
  }

  selectModel(model: ModelRef): void {
    model = this.withoutServerDefault(model);
    this.selectedModel = model;
    void this.ctx.globalState.update(MODEL_KEY, model);
    this.publish();
  }

  selectAgent(agent: string): void {
    this.selectedAgent = agent;
    void this.ctx.globalState.update(AGENT_KEY, agent);
    this.publish();
  }

  /** Re-fetch skills and commands; OpenCode registers plugin items only after a session exists. */
  async refresh(client: OpenCodeClient): Promise<void> {
    this.source = client;
    const [skills, commands] = await Promise.all([
      client.skills().catch((err: unknown) => {
        this.log(`[chat] failed to load skills: ${describeError(err)}`);
        return undefined;
      }),
      client.commands().catch((err: unknown) => {
        this.log(`[chat] failed to load commands: ${describeError(err)}`);
        return undefined;
      }),
    ]);
    if (this.source !== client) return;
    const safeSkills = skills ? normalizeList(skills, normalizeSkill) : undefined;
    const safeCommands = commands ? normalizeList(commands, normalizeCommand) : undefined;
    let changed = false;
    if (
      safeSkills &&
      !sameList(
        safeSkills.map((s) => `${s.id}\u0000${s.name}\u0000${s.description ?? ""}`),
        this.skills.map((s) => `${s.id}\u0000${s.name}\u0000${s.description ?? ""}`),
      )
    ) {
      this.skills = safeSkills;
      changed = true;
    }
    if (
      safeCommands &&
      !sameList(
        safeCommands.map((c) => `${c.name}\u0000${c.description ?? ""}`),
        this.commands.map((c) => `${c.name}\u0000${c.description ?? ""}`),
      )
    ) {
      this.commands = safeCommands;
      changed = true;
    }
    if (changed && this.canPost()) this.publish();
  }

  /** Local commands shadow server commands with the same name, so `/fork` and `/compact` keep our semantics. */
  private publishedCommands(): CommandInfo[] {
    const localNames = new Set(LOCAL_COMMANDS.map((c) => c.name));
    const server = this.commands.filter((c) => !localNames.has(c.name));
    return [
      ...server.map(({ name, description }) => ({ name, description })),
      ...LOCAL_COMMANDS.map(({ name, description }) => ({ name, description })),
    ];
  }

  publish(): void {
    this.post({
      type: "catalog",
      models: this.models,
      agents: this.agents,
      mentionAgents: this.mentionAgents,
      skills: this.skills.map(({ id, name, description }) => ({ id, name, description })),
      commands: this.publishedCommands(),
      selectedModel: this.selectedModel,
      selectedAgent: this.selectedAgent,
    });
  }
}
