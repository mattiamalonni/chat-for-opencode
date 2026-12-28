import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { FormField, FormRequest, FormValue, PermissionRequest } from "../shared/api";
import type { ChatState } from "../shared/chatReducer";
import type { ExternalAttentionItem } from "../shared/protocol";
import type { SubagentState } from "../shared/subagents";
import { fieldApplies, formAnswer, isMissing } from "../shared/formWhen";
import { isImeKey } from "../shared/keys";
import { useT } from "./i18n";
import { IconChevron, IconOpen } from "./icons";
import { initialValue, PermissionCard, QuestionCard } from "./messages";
import { clearReplyFailure } from "./replyFeedback";
import { useOpenSubagent } from "./subagents";
import { post } from "./vscode";

interface AttentionBase {
  id: string;
  requestId: string;
  index: number;
  /** Set when the request came from a subagent, so the card says who is waiting. */
  sourceLabel?: string;
  /** The subagent session the request came from, so its conversation can be opened from the card. */
  sourceSession?: { id: string; label?: string };
}

type AttentionItem =
  | (AttentionBase & { kind: "permission"; permission: PermissionRequest })
  | (AttentionBase & { kind: "question"; form: FormRequest; field?: FormField; last: boolean });

type Answers = Record<string, FormValue | undefined>;

function initialAnswers(form: FormRequest): Answers {
  return Object.fromEntries(form.fields.map((f) => [f.key, initialValue(f)]));
}

/** How long a card must be on screen before 1/2/3 answer it. */
const SHORTCUT_DELAY = 400;

/** A text field with something in it: the user is in the middle of a sentence. */
function isWriting(el: Element | null): boolean {
  return (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) && el.value.trim() !== "";
}

/**
 * Pending approvals and questions, docked just above the composer.
 *
 * The same request can be attached to a tool hidden inside a folded step, so rendering it inline
 * makes it easy to miss. Here every request that needs the user is collected in one place and shown
 * one at a time: the newest one takes the spotlight, older ones follow it and are reachable with
 * the previous/next buttons. A question tool can bundle several questions in a single server-side
 * form; each visible field becomes its own entry and the answers are collected before the one
 * `formReply` is posted. The cards themselves still own the reply protocol.
 */
export function AttentionOverlay({
  state,
  subagents,
  external,
  onAnswered,
}: {
  state: ChatState;
  subagents?: SubagentState;
  external?: ExternalAttentionItem[];
  /** The last request was answered from here: the focus it held goes back to the composer. */
  onAnswered?: () => void;
}) {
  const t = useT();
  const openSubagent = useOpenSubagent();
  const subagentLabel = t("subagent");
  const otherLabel = t("otherSession");
  const items = useMemo<AttentionItem[]>(() => {
    const out: AttentionItem[] = [];
    const seen = new Set<string>();
    const pushForm = (f: FormRequest, sourceLabel?: string, sourceSession?: AttentionBase["sourceSession"]) => {
      if (seen.has(f.id)) return;
      seen.add(f.id);
      const visible = f.fields.filter((field) => !field.hidden);
      // A form whose fields are all hidden still needs a card so it can be submitted or cancelled.
      const fields = visible.length > 0 ? visible : [undefined];
      fields.forEach((field, index) =>
        out.push({
          id: `${f.id}:${index}`,
          requestId: f.id,
          index,
          kind: "question",
          form: f,
          field,
          last: index === fields.length - 1,
          sourceLabel,
          sourceSession,
        }),
      );
    };
    const collect = (chat: ChatState, sourceLabel?: string, sourceSession?: AttentionBase["sourceSession"]) => {
      for (const p of chat.permissions) {
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        out.push({ id: p.id, requestId: p.id, index: 0, kind: "permission", permission: p, sourceLabel, sourceSession });
      }
      for (const f of chat.forms) pushForm(f, sourceLabel, sourceSession);
    };
    collect(state);
    // Subagents are headless: their `ask` requests would otherwise have no card to answer and the
    // child turn would hang forever. The reply itself uses `request.sessionID`, so it reaches the
    // child session even though the card is shown here, in the parent chat.
    for (const id of subagents?.order ?? []) {
      const child = subagents?.byId[id];
      if (!child || (child.permissions.length === 0 && child.forms.length === 0)) continue;
      const name = subagents?.meta[id]?.title || subagents?.meta[id]?.agent;
      collect(child, name ? `${subagentLabel}: ${name}` : subagentLabel, { id, label: subagents?.meta[id]?.agent || name });
    }
    // A turn started in the TUI (or another client on the same server) has no view here, but its
    // request still belongs to the user. The card replies to the request's own session id.
    for (const item of external ?? []) {
      const sourceLabel = item.label ? `${otherLabel}: ${item.label}` : otherLabel;
      if (item.permission) {
        const p = item.permission;
        if (!seen.has(p.id)) {
          seen.add(p.id);
          out.push({ id: p.id, requestId: p.id, index: 0, kind: "permission", permission: p, sourceLabel });
        }
      }
      if (item.question) pushForm(item.question, sourceLabel);
    }
    return out;
  }, [state.permissions, state.forms, subagents, external, subagentLabel, otherLabel]);

  // One entry per form, including the ones that came from subagents. Field cards share a form id.
  const allForms = useMemo<FormRequest[]>(() => {
    const byId = new Map<string, FormRequest>();
    for (const item of items) if (item.kind === "question") byId.set(item.form.id, item.form);
    return [...byId.values()];
  }, [items]);

  // Answers belong to the form, not to the field card: navigating between questions must not lose
  // them, and a single reply carries every field (including hidden ones with their defaults).
  const [answers, setAnswers] = useState<Record<string, Answers>>(() => Object.fromEntries(allForms.map((f) => [f.id, initialAnswers(f)])));
  const [customs, setCustoms] = useState<Record<string, Record<string, string>>>({});
  const [busyForms, setBusyForms] = useState<Record<string, boolean>>({});
  const seenForms = useRef(new Map(allForms.map((f) => [f.id, f])));
  useEffect(() => {
    const ids = new Set(allForms.map((f) => f.id));
    setAnswers((prev) => {
      const next: typeof prev = {};
      let changed = false;
      for (const f of allForms) {
        if (prev[f.id]) next[f.id] = prev[f.id];
        else {
          next[f.id] = initialAnswers(f);
          changed = true;
        }
      }
      for (const id of Object.keys(prev)) if (!ids.has(id)) changed = true;
      return changed ? next : prev;
    });
    setCustoms((prev) => {
      const next: typeof prev = {};
      let changed = false;
      for (const id of ids) {
        if (prev[id]) next[id] = prev[id];
        else {
          next[id] = {};
          changed = true;
        }
      }
      for (const id of Object.keys(prev)) if (!ids.has(id)) changed = true;
      return changed ? next : prev;
    });
    // A resync re-posts the same pending form as a fresh object: re-enable its buttons.
    const resets: string[] = [];
    for (const f of allForms) {
      if (seenForms.current.get(f.id) !== f) resets.push(f.id);
      seenForms.current.set(f.id, f);
    }
    for (const id of [...seenForms.current.keys()]) if (!ids.has(id)) seenForms.current.delete(id);
    if (resets.length > 0) {
      setBusyForms((prev) => ({ ...prev, ...Object.fromEntries(resets.map((id) => [id, false])) }));
    }
  }, [allForms]);

  // Live events append requests and a resync re-posts the same objects. Keep the arrival order by
  // request id so a new request becomes current even when another one is already pending.
  const requestIds = useMemo(() => [...new Set(items.map((i) => i.requestId))], [items]);
  const signature = requestIds.join("\u0001");
  const [order, setOrder] = useState<string[]>(() => requestIds);
  useEffect(() => {
    const ids = signature === "" ? [] : signature.split("\u0001");
    setOrder((prev) => {
      const kept = prev.filter((id) => ids.includes(id));
      const added = ids.filter((id) => !kept.includes(id));
      const next = [...kept, ...added];
      return next.length === prev.length && next.every((id, i) => id === prev[i]) ? prev : next;
    });
  }, [signature]);

  // Newest request first, but the questions of one form stay in the order the tool asked them.
  const allOrdered = useMemo(() => {
    const groups = new Map<string, AttentionItem[]>();
    for (const item of items) {
      const group = groups.get(item.requestId) ?? [];
      group.push(item);
      groups.set(item.requestId, group);
    }
    return [...order].reverse().flatMap((id) => (groups.get(id) ?? []).sort((a, b) => a.index - b.index));
  }, [items, order]);
  // A question whose `when` rules do not hold for the answers given so far is skipped, and comes
  // back as soon as an earlier answer makes it relevant.
  const replies = useMemo(
    () => new Map(allForms.map((f) => [f.id, formAnswer(f.fields, answers[f.id] ?? {}, customs[f.id])])),
    [allForms, answers, customs],
  );
  const ordered = useMemo(
    () => allOrdered.filter((item) => item.kind !== "question" || !item.field || fieldApplies(item.field, replies.get(item.form.id) ?? {})),
    [allOrdered, replies],
  );

  const sectionRef = useRef<HTMLElement | null>(null);
  const shownAt = useRef(0);
  // The card on screen, by id: a request added before it must not push it away on its own.
  const [currentId, setCurrentId] = useState<string>();
  const lastIndex = useRef(0);
  const found = ordered.findIndex((item) => item.id === currentId);
  // An answered card leaves its place to the one after it.
  const activeIndex = found !== -1 ? found : Math.min(lastIndex.current, ordered.length - 1);
  const active = ordered[activeIndex];
  const setIndex = (index: number) => setCurrentId(ordered[index]?.id);
  const shownRequests = useRef<string[]>([]);
  useEffect(() => {
    const ids = [...new Set(ordered.map((i) => i.requestId))];
    const added = ids.some((id) => !shownRequests.current.includes(id));
    shownRequests.current = ids;
    const el = document.activeElement;
    const answering = isWriting(el) && !!sectionRef.current?.contains(el);
    // A new request takes the spotlight, unless an answer is being written: its keys would reach the
    // new card. Answering one just shifts the queue.
    if (added && !answering) setCurrentId(ordered[0]?.id);
    // Runs after the paint: a move to another card made meanwhile stays.
    else setCurrentId((id) => (ordered.some((item) => item.id === id) ? id : active?.id));
  }, [ordered]);
  useEffect(() => {
    lastIndex.current = Math.max(0, activeIndex);
  }, [activeIndex]);

  // Keyboard users should land on the request instead of tabbing through the whole transcript while
  // the turn is blocked. Focus moves only when a *new* card takes the spotlight (or after answering
  // one), never on every streamed token that re-renders the same card. Text being typed keeps the
  // focus: moving it would turn a "1" or a "3" of that text into an approval or a rejection.
  useEffect(() => {
    if (!active?.id) return;
    shownAt.current = Date.now();
    if (!isWriting(document.activeElement)) sectionRef.current?.focus();
  }, [active?.id]);
  const hadRequests = useRef(false);
  useEffect(() => {
    const has = ordered.length > 0;
    // The answered card takes the focus down with it; leave it alone when it is somewhere else.
    if (hadRequests.current && !has && (!document.activeElement || document.activeElement === document.body)) onAnswered?.();
    hadRequests.current = has;
  }, [ordered.length]);

  // 1/2/3 answer the visible permission from anywhere in the chat except a control or a text field.
  // They press the card's own button, so a request that was already answered ignores them.
  const activePermission = active?.kind === "permission" ? active.permission : undefined;
  useEffect(() => {
    if (!activePermission) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || isImeKey(e) || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, input, a, textarea, select")) return;
      const button = sectionRef.current?.querySelector<HTMLButtonElement>(`[data-shortcut="${e.key}"]`);
      // A key already on its way when the card appeared was meant for something else.
      if (!button || Date.now() - shownAt.current < SHORTCUT_DELAY) return;
      e.preventDefault();
      button.click();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activePermission]);

  const setAnswer = (formId: string, key: string, value: FormValue | undefined) =>
    setAnswers((prev) => ({ ...prev, [formId]: { ...(prev[formId] ?? {}), [key]: value } }));
  const setCustom = (formId: string, key: string, value: string) =>
    setCustoms((prev) => ({ ...prev, [formId]: { ...(prev[formId] ?? {}), [key]: value } }));
  const submitForm = (form: FormRequest) => {
    const answer = replies.get(form.id) ?? {};
    // The arrows can walk past a required question: go back to it, the server would refuse the reply.
    const skipped = ordered.findIndex(
      (item) => item.kind === "question" && item.form.id === form.id && !!item.field && isMissing(item.field, answer),
    );
    if (skipped !== -1) {
      setIndex(skipped);
      return;
    }
    clearReplyFailure({ kind: "form", id: form.id });
    setBusyForms((prev) => ({ ...prev, [form.id]: true }));
    post({
      type: "formReply",
      sessionId: form.sessionID,
      formId: form.id,
      answer,
    });
  };
  const cancelForm = (form: FormRequest) => {
    clearReplyFailure({ kind: "form", id: form.id });
    setBusyForms((prev) => ({ ...prev, [form.id]: true }));
    post({ type: "formCancel", sessionId: form.sessionID, formId: form.id });
  };

  if (ordered.length === 0) return null;
  const currentIndex = activeIndex;
  const current = active!;
  return (
    <section ref={sectionRef} tabIndex={-1} class="attention-overlay" role="group" aria-label={t("needsInput")}>
      <div class="attention-head">
        <span class="attention-title">{t("needsInput")}</span>
        {current.sourceLabel && <span class="attention-source">{current.sourceLabel}</span>}
        {current.sourceSession && (
          <button
            type="button"
            class="icon-button attention-open tooltip-host"
            data-tooltip={t("openSubagent")}
            aria-label={t("openSubagent")}
            onClick={() => openSubagent(current.sourceSession!.id, current.sourceSession!.label)}
          >
            <IconOpen />
          </button>
        )}
        <span class="attention-count" aria-live="polite">
          {ordered.length > 1 ? t("attentionCount", currentIndex + 1, ordered.length) : ""}
        </span>
        {ordered.length > 1 && (
          <span class="attention-nav">
            <button
              type="button"
              class="icon-button attention-prev"
              aria-label={t("attentionPrevious")}
              disabled={currentIndex === 0}
              onClick={() => setIndex(currentIndex - 1)}
            >
              <IconChevron />
            </button>
            <button
              type="button"
              class="icon-button attention-next"
              aria-label={t("attentionNext")}
              disabled={currentIndex === ordered.length - 1}
              onClick={() => setIndex(currentIndex + 1)}
            >
              <IconChevron />
            </button>
          </span>
        )}
      </div>
      <div class="attention-body">
        {current.kind === "permission" ? (
          <PermissionCard key={current.id} request={current.permission} />
        ) : (
          <QuestionCard
            key={current.id}
            form={current.form}
            field={current.field}
            value={answers[current.form.id]?.[current.field?.key ?? ""]}
            custom={customs[current.form.id]?.[current.field?.key ?? ""] ?? ""}
            missing={!!current.field && isMissing(current.field, replies.get(current.form.id) ?? {})}
            busy={busyForms[current.form.id] ?? false}
            last={!ordered.slice(currentIndex + 1).some((item) => item.requestId === current.requestId)}
            onChange={(value) => current.field && setAnswer(current.form.id, current.field.key, value)}
            onCustom={(value) => current.field && setCustom(current.form.id, current.field.key, value)}
            onNext={() => setIndex(currentIndex + 1)}
            onSubmit={() => submitForm(current.form)}
            onCancel={() => cancelForm(current.form)}
          />
        )}
      </div>
    </section>
  );
}
