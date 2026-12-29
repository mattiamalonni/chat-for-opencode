import { createContext, type ComponentChildren } from "preact";
import { useContext, useState } from "preact/hooks";

import type { ToolPart } from "../shared/chatReducer";
import type { ConversationItem } from "./conversationItem";
import { itemKey } from "./conversationModel";
import { useT } from "./i18n";
import { IconChevron } from "./icons";
import { ThoughtsOpenContext } from "./messages";
import { describeWork, editedFiles, failuresOf, liveTail, mergeRepeats, TAIL_CALLS, toolsOf } from "./work";

/** Per-turn fold overrides: a fold opened by hand stays open until the user closes it. */
export interface StepGroup {
  keys: string[];
  defaults: Map<string, boolean>;
}
export interface StepControl {
  expanded: (key: string, fallback: boolean) => boolean;
  toggle: (key: string, fallback: boolean) => void;
  toggleGroup: (group: StepGroup) => void;
}
export const StepControlContext = createContext<StepControl | undefined>(undefined);

/**
 * Whether a fold is open. A search match opens it even if it was folded by hand, or the search would
 * count what nobody can see; folding it again lasts for that search and leaves the user's choice alone.
 */
function useFold(key: string | undefined, fallback: boolean, matched: string): { expanded: boolean; toggle: () => void } {
  const control = useContext(StepControlContext);
  const [open, setOpen] = useState(false);
  const [foldedFor, setFoldedFor] = useState("");
  if (matched) return { expanded: foldedFor !== matched, toggle: () => setFoldedFor(foldedFor === matched ? "" : matched) };
  if (control && key) return { expanded: control.expanded(key, fallback), toggle: () => control.toggle(key, fallback) };
  return { expanded: open || fallback, toggle: () => setOpen(!open) };
}

/**
 * The thoughts and calls between two sentences of the model, on demand. While the turn runs, the last
 * one shows its latest calls below a line that sums up the rest, so it never grows with the work.
 */
export function StepBlock({
  index,
  lastIndex,
  details,
  live,
  waiting = () => false,
  controlKey,
  group,
  filteredOut = false,
  searchQuery = "",
  render,
}: {
  index: number;
  lastIndex: number;
  details: ConversationItem[];
  live: boolean;
  /** Whether a call waits for the user. */
  waiting?: (part: ToolPart) => boolean;
  controlKey?: string;
  group?: StepGroup;
  filteredOut?: boolean;
  searchQuery?: string;
  render: Render;
}) {
  const t = useT();
  const control = useContext(StepControlContext);
  const query = filteredOut ? "" : searchQuery;
  const { expanded, toggle } = useFold(controlKey, false, query);
  // A call opened among the latest ones does not go away while it is being read.
  const [held, setHeld] = useState<string[]>([]);
  const tail = live && !expanded ? liveTail(details, waiting, held) : [];
  // The search looks into every call.
  const rows = !expanded ? tail : query ? details : mergeRepeats(details);
  const step = lastIndex > index ? t("stepsRange", index + 1, lastIndex + 1) : t("stepLabel", index + 1);
  // Closed, what was done says more than its number, which stays in the tooltip. Open, the calls are
  // right below and would only be repeated; so would they in a running fold with a few of them.
  const calls = toolsOf(details).length;
  const listed = expanded || (live && calls <= Math.max(TAIL_CALLS, toolsOf(tail).length));
  const failures = listed ? { count: 0 } : failuresOf(details);
  // Next to the count of several steps there is no room for the name of a call; it is in the tooltip.
  const named = failures.call !== undefined && lastIndex === index;
  const work = listed ? "" : describeWork(details, t);
  const count = live || lastIndex > index ? `${stepCount(lastIndex - index + 1, t)} · ` : "";
  const done = work && count + work;
  // Opening a step that only holds thoughts is asking to read them.
  const onlyThoughts = !live && details.every((item) => item.kind === "assistant");
  const label = done || (failures.count === 0 ? step : "");
  const failure =
    failures.call !== undefined ? `${failures.call} ${t("workFailed")}` : failures.count > 0 ? errorCount(failures.count, t) : "";
  const hold = (e: MouseEvent) => {
    const header = (e.target as HTMLElement).closest("[aria-expanded]");
    const holder = header?.closest<HTMLElement>("[data-row]");
    const row = holder?.dataset.row;
    // Not the calls inside a repeated one.
    if (!row || holder?.querySelector("[aria-expanded]") !== header) return;
    const others = held.filter((key) => key !== row);
    setHeld(header?.getAttribute("aria-expanded") === "true" ? others : [...others, row]);
  };
  return (
    <section class={`step-block${filteredOut ? " filtered-out" : ""}`}>
      <div class="step-fold">
        <div class="step-fold-bar">
          <button
            type="button"
            class="step-fold-header"
            aria-expanded={expanded}
            title={label === step ? undefined : `${step}: ${[describeWork(details, t, true), failure].filter(Boolean).join(" · ")}`}
            onClick={toggle}
          >
            {label && <span class="step-fold-label">{label}</span>}
            {failure && (
              <span class="step-fold-failed">
                {label && " · "}
                {named ? (
                  <>
                    <span class="step-fold-label">{failures.call}</span> {t("workFailed")}
                  </>
                ) : (
                  errorCount(failures.count, t)
                )}
              </span>
            )}
            <IconChevron class="chevron" />
          </button>
          {group && control && group.keys.length > 1 && group.keys[0] === controlKey && (
            <button
              type="button"
              class="step-fold-all tooltip-host"
              aria-label={expanded ? t("collapseAllSteps") : t("expandAllSteps")}
              data-tooltip={expanded ? t("collapseAllSteps") : t("expandAllSteps")}
              onClick={() => control.toggleGroup(group)}
            >
              {expanded ? t("collapseAll") : t("expandAll")}
            </button>
          )}
        </div>
        {(expanded || tail.length > 0) && (
          <div class={expanded ? "step-fold-body" : "step-fold-body tail"} onClickCapture={expanded ? undefined : hold}>
            <ThoughtsOpenContext.Provider value={onlyThoughts}>
              <Rows items={rows} query={query} render={render} />
            </ThoughtsOpenContext.Provider>
          </div>
        )}
      </div>
    </section>
  );
}

type Render = (item: ConversationItem, q: string) => ComponentChildren;

const Rows = ({ items, query, render }: { items: ConversationItem[]; query: string; render: Render }) => (
  <>
    {items.map((item) => (
      <div key={itemKey(item)} class={item.kind === "tool" ? "step-call" : undefined} data-row={itemKey(item)}>
        {render(item, query)}
      </div>
    ))}
  </>
);

const stepCount = (count: number, t: ReturnType<typeof useT>) => (count === 1 ? t("stepCountOne") : t("stepCount", count));
const errorCount = (count: number, t: ReturnType<typeof useT>) => (count === 1 ? t("workErrorsOne") : t("workErrors", count));

/**
 * What a turn did before its last comment or its answer: one line that opens on everything, in its
 * order. The comments head the calls that follow them, like the thoughts, with no step to open in turn.
 */
export function WorkBlock({
  item,
  filteredOut = false,
  searchQuery = "",
  render,
}: {
  item: Extract<ConversationItem, { kind: "work" }>;
  filteredOut?: boolean;
  searchQuery?: string;
  render: Render;
}) {
  const t = useT();
  const control = useContext(StepControlContext);
  // Steps opened by hand while the reply was streaming stay in sight.
  const fallback = item.items.some((it) => it.kind === "step" && !!control?.expanded(it.key, false));
  const { expanded, toggle } = useFold(item.key, fallback, filteredOut ? "" : searchQuery);
  const files = editedFiles(toolsOf(item.items)).length;
  const rows = item.items.flatMap((it) => (it.kind === "step" ? it.details : [it]));
  const label = [
    stepCount(item.steps, t),
    files === 0 ? "" : files === 1 ? t("workFilesOne") : t("workFiles", files),
    // Only counted, in the same quiet tone: the turn went on and got to its answer.
    item.errors === 0 ? "" : errorCount(item.errors, t),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div class="work-block">
      <div class={`work-fold${filteredOut ? " filtered-out" : ""}`}>
        <button type="button" class="step-fold-header" aria-expanded={expanded} onClick={toggle}>
          <span class="step-fold-label">{label}</span>
          <IconChevron class="chevron" />
        </button>
      </div>
      {expanded && (
        <div class="step-fold-body">
          <Rows items={searchQuery ? rows : mergeRepeats(rows)} query={searchQuery} render={render} />
        </div>
      )}
    </div>
  );
}
