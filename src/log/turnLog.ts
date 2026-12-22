/**
 * Tells the story of each turn in the log: sent, started, what it waited for, how it ended and what
 * it cost. It reads only the event stream, so turns of subagents and of other clients on the same
 * workspace are covered too.
 *
 * It also breaks the silence. A model that never answers (a hung network, an overloaded provider)
 * produces no event and no error, so a turn that goes quiet while waiting for the model is reported.
 */
import type { ServerEvent } from "../shared/api";
import { clip, describeError, formatDuration, type Log } from "./log";

/** Silence reported while waiting for the model; later reports keep a long wait visible without flooding. */
const QUIET_AFTER_MS = [20_000, 60_000, 300_000];

interface Turn {
  start: number;
  child: boolean;
  running: boolean;
  model?: string;
  steps: number;
  tools: number;
  failedTools: number;
  input: number;
  cached: number;
  output: number;
  cost: number;
  replied: boolean;
  toolStarts: Map<string, { name: string; start: number }>;
  /** What the turn is waiting for, and since when; unset while a tool, the user or nothing is the reason. */
  waiting?: { what: string; since: number; reports: number };
  timer?: ReturnType<typeof setTimeout>;
}

export interface PromptInfo {
  model?: string;
  agent?: string;
  files: number;
  delivery?: "steer" | "queue";
  /** Name of a server command (`/name`), never its arguments. */
  command?: string;
}

type Data = Record<string, unknown>;
const str = (value: unknown): string => (typeof value === "string" ? value : "");
const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;

export class TurnLog {
  private readonly turns = new Map<string, Turn>();

  /** `quietHint` explains a silent model when the environment makes one cause likely. */
  constructor(
    private readonly log: Log,
    private readonly quietHint: () => string | undefined = () => undefined,
  ) {}

  /** Called before the request goes out: the turn's first events can arrive before its answer. */
  promptSent(sid: string, prompt: PromptInfo): void {
    const parts = [
      prompt.model ?? "default model",
      prompt.agent && `agent ${prompt.agent}`,
      prompt.command && `command /${prompt.command}`,
      prompt.files > 0 && count(prompt.files, "attachment"),
      prompt.delivery === "queue" && "queued",
      prompt.delivery === "steer" && "interrupts the current reply",
    ].filter(Boolean);
    this.log.info(`[turn] ${sid} prompt sent (${parts.join(", ")})`);
    if (prompt.delivery === "queue" || this.turns.get(sid)?.running) return;
    const turn = this.open(sid, false);
    turn.model = prompt.model;
    this.wait(sid, turn, "OpenCode to start the turn");
  }

  /** The prompt never reached OpenCode: there is no turn to follow. */
  promptFailed(sid: string): void {
    const turn = this.turns.get(sid);
    if (turn && !turn.running) this.close(sid, turn);
  }

  /** The user stopped the turn. The server may confirm it or say nothing, so silence is expected. */
  stopped(sid: string): void {
    const turn = this.turns.get(sid);
    if (turn) turn.waiting = undefined;
  }

  /** The connection is gone: nothing more will be heard about these turns. */
  reset(): void {
    for (const [sid, turn] of this.turns) this.close(sid, turn);
  }

  observe(event: ServerEvent, sid: string | undefined, child = false): void {
    const { type } = event;
    if (!type.endsWith(".delta")) this.log.trace(`[event] ${type}${sid ? ` ${sid}` : ""}`);
    if (!sid) return;
    const data = (event.data ?? {}) as Data;
    if (type === "session.execution.started") return this.started(sid, child);
    if (type.startsWith("session.execution.")) return this.ended(sid, type.slice("session.execution.".length), data, child);
    if (type.startsWith("session.compaction.")) return this.compaction(sid, type, data);
    const turn = this.turns.get(sid);
    if (!turn) return;
    const label = this.label(sid, turn);
    switch (type) {
      case "session.step.started": {
        const model = data.model as { id?: unknown; providerID?: unknown } | undefined;
        if (model && str(model.id)) turn.model = `${str(model.providerID)}/${str(model.id)}`;
        turn.steps++;
        turn.replied = false;
        this.log.debug(`[turn] ${label} step ${turn.steps} (${turn.model ?? "unknown model"})`);
        return this.wait(sid, turn, turn.model ?? "the model");
      }
      case "session.step.first-token":
      case "session.text.started":
      case "session.text.delta":
      case "session.reasoning.started":
      case "session.reasoning.delta":
      case "session.tool.input.started":
      case "session.tool.input.delta": {
        // Data is flowing: only silence from here on counts.
        if (turn.waiting) turn.waiting = { ...turn.waiting, since: Date.now(), reports: 0 };
        if (!turn.replied && turn.steps === 1) {
          this.log.debug(`[turn] ${label} first reply after ${formatDuration(Date.now() - turn.start)}`);
        }
        turn.replied = true;
        if (type === "session.tool.input.started") turn.toolStarts.set(str(data.id), { name: str(data.name), start: Date.now() });
        return;
      }
      case "session.tool.called": {
        turn.waiting = undefined;
        const tool = turn.toolStarts.get(str(data.id));
        if (tool) tool.start = Date.now();
        return;
      }
      case "session.tool.success":
      case "session.tool.failed": {
        const tool = turn.toolStarts.get(str(data.id));
        turn.toolStarts.delete(str(data.id));
        turn.tools++;
        const what = `tool ${tool?.name || "call"}`;
        const took = tool ? ` ${formatDuration(Date.now() - tool.start)}` : "";
        if (type === "session.tool.success") return this.log.debug(`[turn] ${label} ${what}${took}`);
        turn.failedTools++;
        // Routine for a model that tries something and corrects itself, so not a warning.
        return this.log.debug(`[turn] ${label} ${what} failed${took}: ${clip(describeError(data.error))}`);
      }
      case "session.step.streamed":
        turn.waiting = undefined;
        return;
      case "session.step.ended": {
        // Either the turn ends right after this, or the next step is already asking the model.
        this.wait(sid, turn, turn.model ?? "the model");
        const tokens = data.tokens as { input?: unknown; output?: unknown; reasoning?: unknown; cache?: { read?: unknown } } | undefined;
        turn.input += num(tokens?.input);
        turn.output += num(tokens?.output) + num(tokens?.reasoning);
        turn.cached += num(tokens?.cache?.read);
        turn.cost += num(data.cost);
        if (str(data.finish) === "length") this.log.warn(`[turn] ${label} the reply was cut: the model reached its output limit`);
        return;
      }
      case "session.step.failed":
        turn.waiting = undefined;
        // `execution.failed` or `interrupted` follows and says how the turn ended.
        return this.log.debug(`[turn] ${label} step ${turn.steps} failed: ${describeError(data.error)}`);
      case "session.retry.scheduled": {
        turn.waiting = undefined;
        // The next attempt announces the same step again.
        turn.steps = Math.max(0, turn.steps - 1);
        const delay = num(data.at) - Date.now();
        const when = delay > 0 ? ` in ${formatDuration(delay)}` : "";
        return this.log.warn(
          `[turn] ${label} ${turn.model ?? "the model"} failed, attempt ${num(data.attempt)}${when}: ${describeError(data.error)}`,
        );
      }
      case "permission.asked":
        turn.waiting = undefined;
        return this.log.info(`[turn] ${label} asks permission: ${str(data.action) || "unknown action"}`);
      case "permission.replied":
        return this.log.info(`[turn] ${label} permission answered: ${str(data.reply) || str(data.decision) || "unknown"}`);
      case "form.created":
        turn.waiting = undefined;
        return this.log.info(`[turn] ${label} asks you a question`);
      case "form.replied":
      case "form.cancelled":
        return this.log.info(`[turn] ${label} question ${type === "form.replied" ? "answered" : "dismissed"}`);
      case "session.deleted":
        return this.close(sid, turn);
    }
  }

  private started(sid: string, child: boolean): void {
    const known = this.turns.get(sid);
    // Opened by `promptSent`: keep its start, which is what the user waited from.
    const turn = known && !known.running ? known : this.open(sid, child);
    turn.running = true;
    turn.child = child;
    this.log.info(`[turn] ${this.label(sid, turn)} started`);
    // OpenCode announces a step only when the model starts answering, so the wait begins here.
    this.wait(sid, turn, turn.model ?? "the model");
  }

  private ended(sid: string, outcome: string, data: Data, child: boolean): void {
    const turn = this.turns.get(sid);
    if (turn) this.close(sid, turn);
    const label = turn ? this.label(sid, turn) : `${child ? "subagent " : ""}${sid}`;
    // No turn: it started before this window connected, or was already closed here.
    const took = turn ? ` after ${formatDuration(Date.now() - turn.start)}` : "";
    const summary = turn ? this.summary(turn) : "";
    if (outcome === "failed") this.log.error(`[turn] ${label} failed${took}${summary}: ${describeError(data.error)}`);
    else this.log.info(`[turn] ${label} ${outcome === "succeeded" ? "finished" : outcome}${took}${summary}`);
  }

  private compaction(sid: string, type: string, data: Data): void {
    if (type === "session.compaction.failed") this.log.warn(`[turn] ${sid} compaction failed: ${describeError(data.error)}`);
    else if (type === "session.compaction.ended") this.log.info(`[turn] ${sid} compacted (${str(data.reason) || "manual"})`);
  }

  private summary(turn: Turn): string {
    const tools = turn.tools > 0 && `${count(turn.tools, "tool")}${turn.failedTools ? ` (${turn.failedTools} failed)` : ""}`;
    const cached = turn.cached ? ` (+${turn.cached} cached)` : "";
    const parts = [
      turn.model,
      turn.steps > 0 && count(turn.steps, "step"),
      tools,
      (turn.input || turn.output) && `tokens ${turn.input}${cached} in, ${turn.output} out`,
      turn.cost > 0 && `$${turn.cost.toFixed(4)}`,
    ].filter(Boolean);
    return parts.length > 0 ? ` (${parts.join(", ")})` : "";
  }

  private label(sid: string, turn: Turn): string {
    return turn.child ? `subagent ${sid}` : sid;
  }

  private open(sid: string, child: boolean): Turn {
    const previous = this.turns.get(sid);
    if (previous) this.close(sid, previous);
    const turn: Turn = {
      start: Date.now(),
      child,
      running: false,
      steps: 0,
      tools: 0,
      failedTools: 0,
      input: 0,
      cached: 0,
      output: 0,
      cost: 0,
      replied: false,
      toolStarts: new Map(),
    };
    this.turns.set(sid, turn);
    return turn;
  }

  private close(sid: string, turn: Turn): void {
    clearTimeout(turn.timer);
    turn.waiting = undefined;
    this.turns.delete(sid);
  }

  private wait(sid: string, turn: Turn, what: string): void {
    turn.waiting = { what, since: Date.now(), reports: 0 };
    this.arm(sid, turn);
  }

  /**
   * One timer per turn, moved only when it fires: a streamed reply updates `since` many times a
   * second and must not reset a timer each time.
   */
  private arm(sid: string, turn: Turn): void {
    clearTimeout(turn.timer);
    const waiting = turn.waiting;
    const limit = waiting && QUIET_AFTER_MS[waiting.reports];
    if (!waiting || limit === undefined) return;
    turn.timer = setTimeout(
      () => {
        const current = turn.waiting;
        const due = current && QUIET_AFTER_MS[current.reports];
        if (!current || due === undefined) return;
        const quiet = Date.now() - current.since;
        if (quiet >= due) {
          const hint = current.reports === 0 ? this.quietHint() : undefined;
          current.reports++;
          this.log.warn(
            `[turn] ${this.label(sid, turn)} nothing received for ${formatDuration(quiet)}, waiting for ${current.what}${hint ? `. ${hint}` : ""}`,
          );
        }
        this.arm(sid, turn);
      },
      Math.max(0, waiting.since + limit - Date.now()),
    );
    turn.timer.unref?.();
  }
}
