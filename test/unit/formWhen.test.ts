import { describe, expect, it } from "vitest";
import type { FormField } from "../../src/shared/api";
import { CUSTOM_ANSWER, fieldApplies, formAnswer, isMissing } from "../../src/shared/formWhen";

const field = (when?: FormField["when"]): FormField => ({ key: "f", type: "string", when });

// The expectations below mirror `validateAnswer` in OpenCode: it refuses the whole reply otherwise.
describe("fieldApplies", () => {
  it("applies a field without rules", () => {
    expect(fieldApplies(field(), {})).toBe(true);
  });

  it("requires every rule to hold, and none holds about an unanswered question", () => {
    const f = field([
      { key: "deploy", op: "eq", value: "yes" },
      { key: "region", op: "neq", value: "us" },
    ]);
    expect(fieldApplies(f, { deploy: "yes", region: "eu" })).toBe(true);
    expect(fieldApplies(f, { deploy: "yes" })).toBe(false);
    expect(fieldApplies(f, { deploy: "no", region: "eu" })).toBe(false);
  });

  it("compares booleans and numbers strictly", () => {
    expect(fieldApplies(field([{ key: "on", op: "eq", value: true }]), { on: true })).toBe(true);
    expect(fieldApplies(field([{ key: "on", op: "eq", value: true }]), { on: "true" })).toBe(false);
    expect(fieldApplies(field([{ key: "n", op: "eq", value: 3 }]), { n: 3 })).toBe(true);
  });

  it("looks for the value among the choices of a multiple choice", () => {
    expect(fieldApplies(field([{ key: "m", op: "eq", value: "a" }]), { m: ["a", "b"] })).toBe(true);
    expect(fieldApplies(field([{ key: "m", op: "neq", value: "a" }]), { m: ["a", "b"] })).toBe(false);
  });
});

describe("formAnswer", () => {
  it("leaves out what was left empty and acknowledges external steps", () => {
    const fields: FormField[] = [
      { key: "text", type: "string" },
      { key: "many", type: "multiselect" },
      { key: "count", type: "number" },
      { key: "ok", type: "boolean" },
      { key: "link", type: "external", url: "https://example.com" },
    ];
    expect(formAnswer(fields, { text: " ", many: [], count: Number.NaN, ok: false })).toEqual({ ok: false, link: true });
  });

  it("puts the typed answer in place of the custom choice", () => {
    const one: FormField = { key: "one", type: "string", custom: true, required: true, options: [{ value: "a", label: "A" }] };
    const many: FormField = { ...one, key: "many", type: "multiselect" };
    const values = { one: CUSTOM_ANSWER, many: ["a", CUSTOM_ANSWER] };
    expect(formAnswer([one, many], values, { one: "mine", many: " other " })).toEqual({ one: "mine", many: ["a", "other"] });
    const empty = formAnswer([one, many], values);
    expect(empty).toEqual({ many: ["a"] });
    expect(isMissing(one, empty)).toBe(true);
    expect(isMissing(many, empty)).toBe(false);
  });

  it("drops an answer, hidden or not, whose condition no longer holds, and those that depend on it", () => {
    const fields: FormField[] = [
      { key: "a", type: "string" },
      { key: "b", type: "string", when: [{ key: "a", op: "eq", value: "x" }] },
      { key: "c", type: "string", hidden: true, required: true, when: [{ key: "b", op: "eq", value: "y" }] },
    ];
    expect(formAnswer(fields, { a: "x", b: "y", c: "z" })).toEqual({ a: "x", b: "y", c: "z" });
    const changed = formAnswer(fields, { a: "other", b: "y", c: "z" });
    expect(changed).toEqual({ a: "other" });
    expect(isMissing(fields[2], changed)).toBe(false);
  });
});
