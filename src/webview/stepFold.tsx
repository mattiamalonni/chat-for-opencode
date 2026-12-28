import { createContext, type ComponentChildren } from "preact";
import { useContext, useState } from "preact/hooks";

import type { ConversationItem } from "./conversationItem";
import { useT } from "./i18n";
import { IconChevron } from "./icons";
import { ThoughtsOpenContext } from "./messages";
import { describeWork, editedFiles, failuresOf, toolsOf } from "./work";

/** Per-turn fold overrides: a finished turn keeps its steps open until the user folds them. */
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

/** One step: its prose is always visible, its thoughts/tools expand on demand. */
export function StepBlock({
  index,
  lastIndex,
  details,
  live,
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
  controlKey?: string;
  group?: StepGroup;
  filteredOut?: boolean;
  searchQuery?: string;
  render: (item: ConversationItem, q: string) => ComponentChildren;
}) {
  const t = useT();
  const control = useContext(StepControlContext);
  const query = filteredOut ? "" : searchQuery;
  const { expanded, toggle } = useFold(controlKey, live, query);
  const step = lastIndex > index ? t("stepsRange", index + 1, lastIndex + 1) : t("stepLabel", index + 1);
  // Closed, what was done says more than its number, which stays in the tooltip. Open, the calls are
  // right below and would only be repeated.
  const failures = expanded ? { count: 0 } : failuresOf(details);
  const done = expanded ? "" : describeWork(details, t);
  // Opening a step that only holds thoughts is asking to read them.
  const onlyThoughts = !live && details.every((item) => item.kind === "assistant");
  const label = done || (failures.count === 0 ? step : "");
  const failure =
    failures.call !== undefined ? `${failures.call} ${t("workFailed")}` : failures.count > 0 ? errorCount(failures.count, t) : "";
  return (
    <section class={`step-block${filteredOut ? " filtered-out" : ""}`}>
      <div class="step-fold">
        <div class="step-fold-bar">
          <button
            type="button"
            class="step-fold-header"
            aria-expanded={expanded}
            title={label === step ? undefined : `${step}: ${[label, failure].filter(Boolean).join(" · ")}`}
            onClick={toggle}
          >
            <IconChevron class="chevron" />
            {label && <span class="step-fold-label">{label}</span>}
            {failure && (
              <span class="step-fold-failed">
                {label && " · "}
                {failures.call !== undefined ? (
                  <>
                    <span class="step-fold-label">{failures.call}</span> {t("workFailed")}
                  </>
                ) : (
                  failure
                )}
              </span>
            )}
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
        {expanded && (
          <div class="step-fold-body">
            <ThoughtsOpenContext.Provider value={onlyThoughts}>
              {details.map((d, i) => (
                <div key={`${(d as { key?: string }).key ?? i}`}>{render(d, query)}</div>
              ))}
            </ThoughtsOpenContext.Provider>
          </div>
        )}
      </div>
    </section>
  );
}

const errorCount = (count: number, t: ReturnType<typeof useT>) => (count === 1 ? t("workErrorsOne") : t("workErrors", count));

/** What a finished turn did before its answer: one line that opens on the steps, in their order. */
export function WorkBlock({
  item,
  filteredOut = false,
  searchQuery = "",
  render,
}: {
  item: Extract<ConversationItem, { kind: "work" }>;
  filteredOut?: boolean;
  searchQuery?: string;
  render: (item: ConversationItem, q: string) => ComponentChildren;
}) {
  const t = useT();
  const control = useContext(StepControlContext);
  // Steps opened by hand while the reply was streaming stay in sight.
  const fallback = item.items.some((it) => it.kind === "step" && !!control?.expanded(it.key, false));
  const { expanded, toggle } = useFold(item.key, fallback, filteredOut ? "" : searchQuery);
  const files = editedFiles(toolsOf(item.items)).length;
  const label = [
    item.steps === 1 ? t("stepCountOne") : t("stepCount", item.steps),
    files === 0 ? "" : files === 1 ? t("workFilesOne") : t("workFiles", files),
    // Only counted, in the same quiet tone: the turn went on and got to its answer.
    item.errors === 0 ? "" : errorCount(item.errors, t),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <div class={`work-fold${filteredOut ? " filtered-out" : ""}`}>
        <button type="button" class="step-fold-header" aria-expanded={expanded} onClick={toggle}>
          <IconChevron class="chevron" />
          <span class="step-fold-label">{label}</span>
        </button>
      </div>
      {expanded && item.items.map((it) => render(it, searchQuery))}
    </>
  );
}
