import type { ModelInfo } from "./api";

/**
 * True when the only models are the free ones OpenCode offers without an account. They have a shared
 * usage limit, so the first message may be refused: the chat says so before it is written.
 */
export function onlyFreeModels(models: readonly ModelInfo[]): boolean {
  return models.length > 0 && models.every((m) => m.providerID === "opencode" && m.free === true);
}

/** A failure that another model may get past: a limit, no credit, a busy or missing model. */
export function anotherModelMayHelp(message: string): boolean {
  return /\blimit|quota|\b429\b|overloaded|credit|billing|insufficient|\bmodels?\b/i.test(message);
}
