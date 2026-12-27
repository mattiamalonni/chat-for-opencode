import type { FormField, FormValue } from "./api";

/** Stands for "type your own answer" among the options of a field; its text is kept apart. */
export const CUSTOM_ANSWER = "__custom__";

type Values = Readonly<Record<string, FormValue | undefined>>;

/**
 * True when every `when` rule of a form field holds for the answers given, read the way the server
 * reads them: a rule about a question without an answer never holds, whatever its operator, and a
 * multiple choice matches when the value is one of those picked. A field without rules always applies.
 */
export function fieldApplies(field: FormField, answer: Values): boolean {
  return (field.when ?? []).every((rule) => {
    const actual = answer[rule.key];
    if (actual === undefined) return false;
    const hit = Array.isArray(actual) ? actual.some((item) => item === rule.value) : actual === rule.value;
    return rule.op === "eq" ? hit : !hit;
  });
}

/** What a field contributes to the reply, or `undefined` when it was left empty. */
function answerOf(field: FormField, value: FormValue | undefined, custom: string): FormValue | undefined {
  // Only rewrite our marker when it is not a legitimate option value.
  const marker = !field.options?.some((o) => o.value === CUSTOM_ANSWER);
  if (Array.isArray(value)) {
    const typed = custom.trim();
    const picked = marker ? value.flatMap((v) => (v !== CUSTOM_ANSWER ? [v] : typed ? [typed] : [])) : value;
    return picked.length > 0 ? [...new Set(picked)] : undefined;
  }
  const text = marker && value === CUSTOM_ANSWER ? custom : value;
  if (typeof text === "string") return text.trim() === "" ? undefined : text;
  return typeof text === "number" && !Number.isFinite(text) ? undefined : text;
}

/**
 * The reply to a form, for the chat's question cards and the Connect panel alike. The server refuses
 * the whole reply over a single wrong entry, so a field left empty or that does not apply is left out
 * (hidden ones included), and an external step is acknowledged. Fields are read in order because a
 * rule can only look back, at what is actually being answered.
 */
export function formAnswer(
  fields: readonly FormField[],
  values: Values,
  custom: Readonly<Record<string, string>> = {},
): Record<string, FormValue> {
  const answer: Record<string, FormValue> = {};
  for (const field of fields) {
    if (field.type === "external") {
      answer[field.key] = true;
      continue;
    }
    if (!fieldApplies(field, answer)) continue;
    const value = answerOf(field, values[field.key], custom[field.key] ?? "");
    if (value !== undefined) answer[field.key] = value;
  }
  return answer;
}

/** Whether a field still needs an answer before the form can be sent. */
export function isMissing(field: FormField, answer: Values): boolean {
  return !!field.required && field.type !== "external" && fieldApplies(field, answer) && answer[field.key] === undefined;
}
