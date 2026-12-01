import { describe, expect, it } from "vitest";
import { TODO_FLAG, withFlag } from "../../src/sdk/flags";

describe("withFlag", () => {
  it("leaves the environment untouched when disabled", () => {
    expect(withFlag(undefined, TODO_FLAG, false)).toBeUndefined();
    expect(withFlag("artifacts,-todo", TODO_FLAG, false)).toBe("artifacts,-todo");
  });

  it("enables the flag on an empty environment", () => {
    expect(withFlag(undefined, TODO_FLAG, true)).toBe("todo");
    expect(withFlag("", TODO_FLAG, true)).toBe("todo");
  });

  it("keeps the user's other flags and replaces an explicit opt-out", () => {
    expect(withFlag("all, -media_blob,-todo", TODO_FLAG, true)).toBe("all,-media_blob,todo");
  });

  it("does not duplicate a flag that is already on", () => {
    expect(withFlag("todo,artifacts", TODO_FLAG, true)).toBe("artifacts,todo");
  });
});
