import {
  selectTurnFileChanges,
  selectTurnFiles,
  type TextPart,
  type ToolPart,
  type TurnStats,
  type UiAssistantMessage,
  type UiMessage,
} from "../shared/chatReducer";

import { isQuestionTool, questionSearchText } from "../shared/questionTool";

import type { ConversationItem } from "./conversationItem";
import { messageSearchText, toolSearchText } from "./messages";
import { standingErrors } from "./work";

export type { ConversationItem };

/** The summary of a turn is emitted once, after the last assistant message it produced. */
function statsForTurn(turns: TurnStats[], msgs: UiAssistantMessage[]): TurnStats | undefined {
  const first = msgs[0]?.created;
  if (first === undefined) return undefined;
  const matches = turns.filter((t) => t.ended !== undefined && t.started <= first && first <= t.ended);
  if (matches.length === 0) return undefined;
  // A reconcile can add a history turn covering the same window whose tool metadata omits the
  // file counts. Prefer the turn that kept the counts captured live; fall back to whatever the
  // current tool parts still report (e.g. a turn first seen mid-stream).
  const kept =
    [...matches].reverse().find((t) => (t.additions ?? 0) > 0 || (t.deletions ?? 0) > 0 || (t.files?.length ?? 0) > 0) ??
    matches[matches.length - 1];
  const derived = selectTurnFileChanges(msgs);
  const files = selectTurnFiles(msgs);
  return {
    ...kept,
    additions: Math.max(kept.additions ?? 0, derived.additions),
    deletions: Math.max(kept.deletions ?? 0, derived.deletions),
    files: kept.files?.length ? kept.files : files,
  };
}

type StepPiece = { kind: "prose" | "details"; item: ConversationItem };

/**
 * Splits one step into always-visible prose and collapsible thoughts/tools, keeping their real
 * order. The model usually thinks before it speaks, but a reasoning part can also arrive *after*
 * a text part in the same assistant message; grouping all thoughts first moves that late
 * thought above the sentence it followed (visible until the next part re-rendered the step).
 */
function splitStep(items: ConversationItem[]): StepPiece[] {
  const out: StepPiece[] = [];
  for (const it of items) {
    // A question is the user's side of the exchange: like prose, it stays visible at the point
    // where the model asked it instead of disappearing into a folded step.
    if (it.kind === "question") {
      out.push({ kind: "prose", item: it });
      continue;
    }
    if (it.kind !== "assistant") {
      out.push({ kind: "details", item: it });
      continue;
    }
    let run: TextPart[] = [];
    let runKind: "text" | "reasoning" | undefined;
    let seq = 0;
    const flush = () => {
      if (run.length === 0) return;
      out.push({
        kind: runKind === "text" ? "prose" : "details",
        item: {
          ...it,
          key: `${it.key}:${runKind === "text" ? "text" : "thoughts"}:${seq++}`,
          parts: run,
        },
      });
      run = [];
    };
    for (const p of it.parts) {
      if (runKind !== undefined && runKind !== p.kind) flush();
      runKind = p.kind;
      run.push(p);
    }
    flush();
  }
  return out;
}

/**
 * Consecutive thoughts/tools collapse into one fold; prose breaks the run and stays where the
 * model produced it. This keeps the common "think then speak" order (details above the answer)
 * without reordering a thought that arrived after a sentence. The live step's fold stays expanded
 * while the turn streams; finished ones collapse.
 */
function stepBlocks(groups: ConversationItem[][], liveIndex: number, turnKey = ""): ConversationItem[] {
  const out: ConversationItem[] = [];
  let pending: ConversationItem[] = [];
  let pendingFrom = -1;
  let pendingTo = -1;
  let foldSeq = 0;

  const flushPending = () => {
    if (pendingFrom < 0) return;
    out.push({
      kind: "step",
      // `pendingFrom`/`pendingTo` restart at 0 for every turn: without the turn key, an override
      // made in one reply would silently drive the auto fold state of a later one.
      key: `steps:${turnKey}:${pendingFrom}:${pendingTo}:${foldSeq++}`,
      index: pendingFrom,
      lastIndex: pendingTo,
      details: pending,
      live: liveIndex >= pendingFrom && liveIndex <= pendingTo,
    });
    pending = [];
    pendingFrom = -1;
    pendingTo = -1;
  };

  for (let s = 0; s < groups.length; s++) {
    for (const piece of splitStep(groups[s])) {
      if (piece.kind === "details") {
        if (pendingFrom < 0) pendingFrom = s;
        pending.push(piece.item);
        pendingTo = s;
      } else {
        flushPending();
        out.push(piece.item);
      }
    }
  }
  // A trailing textless run (turn ended after tool calls) still needs a fold.
  flushPending();
  return out;
}

/** A turn shorter than this reads well as it is. */
const MIN_FOLDED_STEPS = 3;
/** An intermediate text this long may be the real answer ("…full report…", runs a check, "Done."). */
const LONG_PROSE = 500;

const proseLength = (item: ConversationItem) =>
  item.kind === "assistant" ? item.parts.reduce((sum, part) => sum + part.text.trim().length, 0) : 0;

/**
 * Gathers what a finished turn did and said along the way, leaving its answer in sight. Questions
 * stay out, with the text that introduces them, so they split the work in more than one part. A turn
 * that ends without an answer (stopped, failed) keeps its last part open: there is nothing else to read.
 */
function foldWork(blocks: ConversationItem[], steps: number, turnKey: string): ConversationItem[] {
  if (steps < MIN_FOLDED_STEPS) return blocks;
  const out: ConversationItem[] = [];
  const parts = blocks.filter((item) => item.kind === "question").length + 1;
  let segment: ConversationItem[] = [];
  let seq = 0;
  const flush = (last: boolean, later: ConversationItem[] = []) => {
    let cut = segment.length;
    while (cut > 0 && segment[cut - 1].kind === "assistant") cut--;
    const work = segment.slice(0, cut);
    const answer = segment.slice(cut);
    const answerLength = answer.reduce((sum, item) => sum + proseLength(item), 0);
    const hidesAnswer = work.some((item) => proseLength(item) >= LONG_PROSE && proseLength(item) > answerLength);
    // A model that works without a word makes one step of it all, which already is a single line.
    const oneLine = work.length === 1 && work[0].kind === "step";
    if (cut === 0 || oneLine || hidesAnswer || (last && answer.length === 0)) out.push(...segment);
    else {
      const own = new Set(work.flatMap((item) => (item.kind === "step" ? range(item.index, item.lastIndex) : [])));
      out.push(
        {
          kind: "work",
          key: `work:${turnKey}:${seq}`,
          steps: parts === 1 ? steps : own.size,
          errors: standingErrors(work, later),
          items: work,
        },
        ...answer,
      );
    }
    seq++;
    segment = [];
  };
  for (const [i, item] of blocks.entries()) {
    if (item.kind === "question") {
      flush(false, blocks.slice(i + 1));
      out.push(item);
    } else segment.push(item);
  }
  flush(true);
  return out;
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/**
 * Renders a turn in the order the model produced it. OpenCode emits one assistant message per step;
 * each becomes a block with its prose visible and its thoughts/tools in a dedicated collapsible.
 */
export function conversationItems(messages: UiMessage[], turns: TurnStats[], collapseFinished = false): ConversationItem[] {
  const items: ConversationItem[] = [];
  let turn: UiAssistantMessage[] = [];
  /** The last summary emitted: a turn that goes on after a compaction or a notice moves it to its end. */
  let summary: { id: string; index: number; messages: UiAssistantMessage[] } | undefined;

  const flushTurn = () => {
    if (turn.length === 0) return;

    // One group per assistant message: OpenCode emits one message per step, so a group boundary
    // is a step boundary. Keeping the groups lets us fold past steps even while the turn streams.
    const groups: ConversationItem[][] = [];
    let stepItems: ConversationItem[] = [];
    let tools: ToolPart[] = [];
    let started = false;

    const flushTools = () => {
      if (tools.length === 0) return;
      if (tools.length === 1) stepItems.push({ kind: "tool", key: tools[0].key, part: tools[0] });
      else stepItems.push({ kind: "tools", key: `tools:${tools[0].key}`, parts: tools });
      tools = [];
      started = true;
    };

    for (const m of turn) {
      let texts: TextPart[] = [];
      const flushTexts = () => {
        if (texts.length === 0) return;
        stepItems.push({ kind: "assistant", key: `${m.id}:${texts[0].key}`, message: m, parts: texts, grouped: started });
        texts = [];
        started = true;
      };
      for (const p of m.parts) {
        if (p.kind === "tool" && isQuestionTool(p) && p.status !== "streaming" && p.status !== "running") {
          // Only a finished exchange becomes a read-only question/answer card. While pending, the
          // call keeps its ordinary tool card (with the attention marker pointing to the overlay).
          flushTexts();
          flushTools();
          stepItems.push({ kind: "question", key: `tool:${p.id}`, part: p });
          started = true;
        } else if (p.kind === "tool") {
          flushTexts();
          tools.push(p);
        } else {
          flushTools();
          texts.push(p);
        }
      }
      flushTexts();
      // Close the step here instead of at the end of the turn: adjacent tool calls from two
      // different steps must not merge into one accordion.
      flushTools();
      groups.push(stepItems);
      stepItems = [];
    }

    // Retry/error feedback belongs to the turn, after whatever content it managed to produce.
    for (const m of turn) {
      if (m.retry || m.error) {
        groups[groups.length - 1].push({ kind: "status", key: `status:${m.id}`, message: m, typing: false });
      }
    }
    const last = turn.at(-1);
    if (last && !last.done && last.parts.length === 0) {
      groups[groups.length - 1].push({ kind: "status", key: `typing:${last.id}`, message: last, typing: true });
    }

    let stats = statsForTurn(turns, turn);
    let summarized = turn;
    if (stats && summary?.id === stats.id) {
      items.splice(summary.index, 1);
      summarized = [...summary.messages, ...turn];
      stats = statsForTurn(turns, summarized);
    }
    // While the reply streams, its current step stays open so the work is visible. The moment the
    // turn ends, every fold closes — the answer itself is prose and stays on screen, while the
    // thoughts/tools of all steps, including the last one, are available on demand.
    const liveIndex = stats ? -1 : groups.length - 1;
    // The first assistant message id is stable for the whole turn, including while it streams.
    const blocks = stepBlocks(groups, liveIndex, turn[0]?.id);
    items.push(...(stats && collapseFinished ? foldWork(blocks, groups.length, turn[0].id) : blocks));
    if (stats) {
      summary = { id: stats.id, index: items.length, messages: summarized };
      items.push({ kind: "turnStats", key: `stats:${stats.id}`, stats });
    }
    turn = [];
  };

  for (const m of messages) {
    if (m.kind === "assistant") {
      turn.push(m);
      continue;
    }
    flushTurn();
    items.push({ kind: "message", message: m });
  }
  flushTurn();
  return items;
}

/** Stable identity of a conversation item; plain messages are keyed by their id. */
export function itemKey(item: ConversationItem): string {
  return item.kind === "message" ? item.message.id : item.key;
}

function sameList<T>(a: readonly T[] = [], b: readonly T[] = []): boolean {
  return a === b || (a.length === b.length && a.every((value, i) => value === b[i]));
}

/** Same fields with the same values; arrays are compared by their elements. */
function sameFields(a: object, b: object): boolean {
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => {
      const x = left[key];
      const y = right[key];
      return x === y || (Array.isArray(x) && Array.isArray(y) && sameList(x, y));
    })
  );
}

/**
 * `conversationItems` builds every item anew. Hand back the previous object for each one that did not
 * change, so a streamed token gives a new identity only to the item it belongs to.
 */
export function reuseItems(previous: ConversationItem[], next: ConversationItem[]): ConversationItem[] {
  const byKey = new Map(previous.map((item) => [itemKey(item), item]));
  return next.map((item) => {
    const before = byKey.get(itemKey(item));
    if (!before || before.kind !== item.kind) return item;
    if (item.kind === "step" && before.kind === "step") {
      const step = { ...item, details: reuseItems(before.details, item.details) };
      return sameFields(before, step) ? before : step;
    }
    if (item.kind === "work" && before.kind === "work") {
      const work = { ...item, items: reuseItems(before.items, item.items) };
      return sameFields(before, work) ? before : work;
    }
    if (item.kind === "turnStats" && before.kind === "turnStats") return sameFields(before.stats, item.stats) ? before : item;
    return sameFields(before, item) ? before : item;
  });
}

/** Text of a rendered conversation item, for the header's filter. */
export function itemSearchText(item: ConversationItem): string {
  switch (item.kind) {
    case "message":
      return messageSearchText(item.message);
    case "assistant":
      return item.parts.map((p) => p.text).join(" ");
    case "question":
      return questionSearchText(item.part);
    case "tool":
      return toolSearchText(item.part);
    case "tools":
      return item.parts.map(toolSearchText).join(" ");
    case "status":
      return [item.message.error?.message ?? "", item.message.retry?.message ?? ""].join(" ");
    case "step":
      return item.details.map(itemSearchText).join(" ");
    case "work":
      return item.items.map(itemSearchText).join(" ");
    case "turnStats":
      return "";
  }
}
