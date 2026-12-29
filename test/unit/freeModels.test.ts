import { describe, expect, it } from "vitest";
import { normalizeModel } from "../../src/shared/adapter";
import type { ModelInfo } from "../../src/shared/api";
import { anotherModelMayHelp, onlyFreeModels } from "../../src/shared/freeModels";

const model = (providerID: string, cost?: unknown) => normalizeModel({ id: "m", providerID, cost }) as ModelInfo;
const ZERO = [{ input: 0, output: 0, cache: { read: 0, write: 0 } }];

describe("onlyFreeModels", () => {
  it("is true only while every model is one OpenCode gives without an account", () => {
    expect(onlyFreeModels([model("opencode", ZERO), model("opencode", ZERO)])).toBe(true);
    expect(onlyFreeModels([model("opencode", ZERO), model("opencode", [{ input: 1, output: 2 }])])).toBe(false);
    // A local model costs nothing either, but somebody configured it.
    expect(onlyFreeModels([model("opencode", ZERO), model("ollama", ZERO)])).toBe(false);
  });

  it("claims nothing without models or prices", () => {
    expect(onlyFreeModels([])).toBe(false);
    expect(onlyFreeModels([model("opencode")])).toBe(false);
    expect(onlyFreeModels([model("opencode", [])])).toBe(false);
    expect(onlyFreeModels([model("opencode", [null])])).toBe(false);
  });
});

describe("anotherModelMayHelp", () => {
  it("recognises limits, missing credit and unavailable models, not every failure", () => {
    for (const text of [
      "Free usage limit reached. Connect a provider or subscribe to OpenCode Go to keep going, or switch models.",
      "429 Too Many Requests",
      "insufficient_quota",
      "Your credit balance is too low",
      "Overloaded",
      "The model `x` does not exist",
    ])
      expect(anotherModelMayHelp(text), text).toBe(true);
    for (const text of ["", "socket hang up", "Unable to read attachment: a.txt", "Invalid API key"])
      expect(anotherModelMayHelp(text), text).toBe(false);
  });
});
