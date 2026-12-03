import type * as vscode from "vscode";
import type { ExecutionState, ExecutionStatus } from "./executionState";
import { SUPPORT_PROMPT_KEY } from "./storageKeys";
import type { ProjectLinks } from "../shared/projectLinks";
import type { HostMessage } from "../shared/protocol";
import {
  applyAction,
  initialSupportPromptState,
  markAsked,
  recordReply,
  shouldAsk,
  type SupportPromptAction,
  type SupportPromptState,
} from "../shared/supportPrompt";

export interface SupportPromptDeps {
  globalState: vscode.Memento;
  links: ProjectLinks;
  post(msg: HostMessage): void;
  /** Only ask in a chat the user can see; a hidden view would swallow the ask. */
  isVisible(): boolean;
  openExternal(url: string): Promise<void>;
  now?(): number;
}

/**
 * Counts completed replies and, when `shouldAsk` allows it, asks the chat to show the support
 * prompt. The count and the answers live in global state, so they span windows and workspaces.
 */
export class SupportPromptService {
  private previous: ExecutionStatus = "idle";

  constructor(private readonly d: SupportPromptDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  private get state(): SupportPromptState {
    return this.d.globalState.get<SupportPromptState>(SUPPORT_PROMPT_KEY) ?? initialSupportPromptState();
  }

  private save(state: SupportPromptState): Thenable<void> {
    return this.d.globalState.update(SUPPORT_PROMPT_KEY, state);
  }

  /** Execution listener: a reply counts when a running turn ends successfully. */
  onExecution(execution: ExecutionState): void {
    const wasRunning = this.previous === "running" || this.previous === "needsInput";
    this.previous = execution.status;
    if (!wasRunning || execution.status !== "succeeded") return;
    let state = this.state;
    if (state.done) return;
    state = recordReply(state, this.now());
    if (this.d.isVisible() && shouldAsk(state, this.now())) {
      state = markAsked(state, this.now());
      this.d.post({ type: "supportPrompt" });
    }
    void this.save(state);
  }

  /** Opens the chosen link. Only "Don't ask again" (`never`) changes the schedule. */
  async act(action: SupportPromptAction, never = false): Promise<void> {
    await this.save(applyAction(this.state, action, never));
    const url =
      action === "star"
        ? this.d.links.repository
        : action === "sponsor"
          ? this.d.links.sponsor
          : action === "review"
            ? this.d.links.review
            : undefined;
    if (url) await this.d.openExternal(url);
  }
}
