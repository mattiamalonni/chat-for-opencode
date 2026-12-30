import {
  selectTurnFileChanges,
  selectTurnFiles,
  type TextPart,
  type TurnStats,
  type UiAssistantMessage,
  type UiMessage,
  type UiNotice,
} from "../shared/chatReducer";

import { toolImage } from "../shared/toolOutput";
import { isQuestionTool, questionSearchText } from "../shared/questionTool";

import type { ConversationItem } from "./conversationItem";
import { messageSearchText, toolSearchText } from "./messages";
import { kindOf, standingErrors, toolsOf } from "./work";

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
 * without reordering a thought that arrived after a sentence. Only the last fold can be live: a silent
 * model makes a single one of all its steps, and it shows its latest calls instead of every one.
 */
function stepBlocks(groups: ConversationItem[][], liveIndex: number, turnKey = ""): ConversationItem[] {
  const out: ConversationItem[] = [];
  let pending: ConversationItem[] = [];
  let pendingFrom = -1;
  let pendingTo = -1;
  let foldSeq = 0;

  const flushPending = () => {
    if (pendingFrom < 0) return;
    // Nothing to fold in a compaction between two sentences: it already is a single line.
    if (pending.every((item) => item.kind === "message")) out.push(...pending);
    else
      out.push({
        kind: "step",
        // `pendingFrom` restarts at 0 for every turn: without the turn key, an override made in one
        // reply would silently drive the auto fold state of a later one. The last step is left out:
        // it moves while the fold grows, and a fold opened by hand has to stay open.
        key: `steps:${turnKey}:${pendingFrom}:${foldSeq++}`,
        index: pendingFrom,
        lastIndex: pendingTo,
        details: pending,
        live: false,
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
  const last = out.map((item) => item.kind).lastIndexOf("step");
  const fold = out[last];
  if (fold?.kind === "step" && fold.lastIndex === liveIndex) out[last] = { ...fold, live: true };
  return out;
}

export const isCompaction = (message: UiMessage): message is UiNotice =>
  message.kind === "notice" && (message.code === "compaction" || message.code === "compacting");

/** A turn shorter than this reads well as it is. */
const MIN_FOLDED_STEPS = 3;
/** An intermediate text this long may be the real answer ("…full report…", runs a check, "Done."). */
const LONG_PROSE = 500;

const proseLength = (item: ConversationItem) =>
  item.kind === "assistant" ? item.parts.reduce((sum, part) => sum + part.text.trim().length, 0) : 0;

/**
 * Gathers what a turn did and said along the way in one line, leaving in sight its last comment, which
 * is the answer once the turn is over, and the work that follows it. What the user has to find again
 * stays out and splits the work in more than one part: questions, with the text that introduces them,
 * and a text long enough to be the real answer.
 *
 * `keepFrom` is the first block that was in sight when the user scrolled up in the last turn: what they
 * are reading is not taken away, not even when the turn ends ("" when nothing was gathered yet).
 */
function foldWork(blocks: ConversationItem[], steps: number, turnKey: string, running: boolean, keepFrom?: string): ConversationItem[] {
  if (steps < MIN_FOLDED_STEPS) return blocks;
  let answerFrom = blocks.length;
  while (answerFrom > 0 && blocks[answerFrom - 1].kind === "assistant") answerFrom--;
  const answerLength = blocks.slice(answerFrom).reduce((sum, item) => sum + proseLength(item), 0);
  const staysOut = (item: ConversationItem, at: number) =>
    item.kind === "question" || (at < answerFrom && proseLength(item) >= LONG_PROSE && (running || proseLength(item) > answerLength));
  const kept = keepFrom ? blocks.findIndex((item) => itemKey(item) === keepFrom) : -1;
  const limit = keepFrom === "" ? 0 : kept < 0 ? blocks.length : kept;
  // The count of the whole turn, when a single line stands for all of it.
  const whole = !running && answerFrom < blocks.length && !blocks.some(staysOut);

  const out: ConversationItem[] = [];
  let seq = 0;
  const flush = (from: number, to: number) => {
    let cut = to;
    // At the end of the turn the work after the last comment stays with it.
    if (to === blocks.length) while (cut > from && blocks[cut - 1].kind !== "assistant") cut--;
    while (cut > from && blocks[cut - 1].kind === "assistant") cut--;
    const held = cut > limit;
    cut = Math.max(from, Math.min(cut, limit));
    const work = blocks.slice(from, cut);
    // A model that works without a word makes one step of it all, which already is a single line.
    if (work.length === 0 || (work.length === 1 && work[0].kind === "step")) out.push(...work);
    else {
      const own = new Set(work.flatMap((item) => (item.kind === "step" ? range(item.index, item.lastIndex) : [])));
      out.push({
        kind: "work",
        key: `work:${turnKey}:${seq}`,
        steps: whole && !held ? steps : own.size,
        errors: standingErrors(work, blocks.slice(cut)),
        items: work,
      });
    }
    out.push(...blocks.slice(cut, to));
    seq++;
  };
  let from = 0;
  for (const [i, item] of blocks.entries()) {
    if (!staysOut(item, i)) continue;
    flush(from, i);
    out.push(item);
    from = i + 1;
  }
  flush(from, blocks.length);
  return out;
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/**
 * Renders a turn in the order the model produced it. OpenCode emits one assistant message per step;
 * each becomes a block with its prose visible and its thoughts/tools in a dedicated collapsible.
 */
export function conversationItems(messages: UiMessage[], turns: TurnStats[], gather = false, keepFrom?: string): ConversationItem[] {
  const items: ConversationItem[] = [];
  let turn: UiAssistantMessage[] = [];
  /** Compactions that happened during the turn, by the assistant message they came after. */
  let compactions = new Map<string, UiNotice[]>();
  const lastReply = messages.filter((message) => message.kind === "assistant").at(-1);
  /** The last summary emitted: a turn that goes on after a compaction or a notice moves it to its end. */
  let summary: { id: string; index: number; messages: UiAssistantMessage[] } | undefined;

  const flushTurn = () => {
    if (turn.length === 0) return;

    // One group per assistant message: OpenCode emits one message per step, so a group boundary
    // is a step boundary. Keeping the groups lets us fold past steps even while the turn streams.
    const groups: ConversationItem[][] = [];
    let stepItems: ConversationItem[] = [];
    let started = false;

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
          stepItems.push({ kind: "question", key: `tool:${p.id}`, part: p });
          started = true;
        } else if (p.kind === "tool") {
          flushTexts();
          stepItems.push({ kind: "tool", key: p.key, part: p });
          started = true;
        } else {
          texts.push(p);
        }
      }
      flushTexts();
      for (const notice of compactions.get(m.id) ?? []) stepItems.push({ kind: "message", message: notice });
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
    // While the reply streams, its last fold shows the latest calls. The moment the turn ends it
    // closes like the others — the answer itself is prose and stays on screen, while the
    // thoughts/tools of all steps are available on demand. What a prompt or a notice has cut off
    // from the rest of its turn is over as well.
    const liveIndex = stats || last !== lastReply ? -1 : groups.length - 1;
    // The first assistant message id is stable for the whole turn, including while it streams.
    const blocks = stepBlocks(groups, liveIndex, turn[0]?.id);
    const shown = gather ? foldWork(blocks, groups.length, turn[0].id, !stats, last === lastReply ? keepFrom : undefined) : [...blocks];
    // Not the pictures it read: those are files the user already has.
    const pictures =
      liveIndex < 0 ? toolsOf(groups.flat()).filter((part) => kindOf(part) !== "read" && part.output.some((c) => toolImage(c))) : [];
    if (pictures.length > 0) {
      let at = shown.map((item) => item.kind).lastIndexOf("assistant");
      while (at > 0 && shown[at - 1].kind === "assistant") at--;
      shown.splice(at < 0 ? shown.length : at, 0, { kind: "pictures", key: `pictures:${turn[0].id}`, parts: pictures });
    }
    items.push(...shown);
    if (stats) {
      summary = { id: stats.id, index: items.length, messages: summarized };
      items.push({ kind: "turnStats", key: `stats:${stats.id}`, stats });
    }
    turn = [];
    compactions = new Map();
  };

  /** Whether the turn goes on after `messages[at]`, a compaction: it is then a line of its work. */
  const compactedMidTurn = (at: number): boolean => {
    if (turn.length === 0) return false;
    const ended = statsForTurn(turns, turn)?.ended;
    if (ended === undefined) return true;
    return messages[at].created <= ended && messages.slice(at + 1).find((next) => !isCompaction(next))?.kind === "assistant";
  };

  for (const [i, m] of messages.entries()) {
    if (m.kind === "assistant") {
      turn.push(m);
      continue;
    }
    if (isCompaction(m) && compactedMidTurn(i)) {
      const after = turn[turn.length - 1].id;
      compactions.set(after, [...(compactions.get(after) ?? []), m]);
      continue;
    }
    flushTurn();
    items.push({ kind: "message", message: m });
  }
  flushTurn();
  return items;
}

/** The first block of the last turn that is not gathered in a line, "" when nothing is; see `foldWork`. */
export function firstInSight(all: ConversationItem[]): string {
  const items = all.filter((item) => item.kind !== "pictures");
  const outside = (item: ConversationItem) => item.kind === "turnStats" || (item.kind === "message" && !isCompaction(item.message));
  let end = items.length;
  while (end > 0 && outside(items[end - 1])) end--;
  for (let i = end - 1; i >= 0 && !outside(items[i]); i--) if (items[i].kind === "work") return i + 1 < end ? itemKey(items[i + 1]) : "";
  return "";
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
    case "status":
      return [item.message.error?.message ?? "", item.message.retry?.message ?? ""].join(" ");
    case "step":
      return item.details.map(itemSearchText).join(" ");
    case "work":
      return item.items.map(itemSearchText).join(" ");
    case "pictures":
    case "turnStats":
      return "";
  }
}
