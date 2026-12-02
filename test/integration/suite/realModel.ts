import type { ChatController } from "../../../src/chat/controller";

/**
 * Picks the model named by `OC_E2E_MODEL="provider/model"`, as `npm run test:e2e` does. Without it
 * the suites use the server's default, which is not always usable: with `OPENCODE_API_KEY` set,
 * OpenCode also activates `opencode-go` and makes one of its (subscription-only) models the default.
 */
export async function useRealModel(controller: ChatController): Promise<void> {
  const wanted = process.env.OC_E2E_MODEL;
  if (!wanted) return;
  const slash = wanted.indexOf("/");
  if (slash <= 0) throw new Error(`OC_E2E_MODEL must be "provider/model", got "${wanted}"`);
  await controller.receive({ type: "setModel", model: { providerID: wanted.slice(0, slash), id: wanted.slice(slash + 1) } });
}
