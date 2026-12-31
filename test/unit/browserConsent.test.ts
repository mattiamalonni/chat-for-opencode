import { describe, expect, it, vi } from "vitest";
import { BrowserConsent } from "../../src/browser/browserConsent";
import { BROWSER_CONSENT_KEY } from "../../src/chat/storageKeys";

function setup(options: { setting?: boolean; given?: boolean; focused?: boolean; answer?: boolean } = {}) {
  const state = { setting: options.setting ?? false, given: options.given ?? false };
  const deps = {
    setting: () => state.setting,
    saveSetting: vi.fn(async (enabled: boolean) => void (state.setting = enabled)),
    given: () => state.given,
    saveGiven: vi.fn(async (given: boolean) => void (state.given = given)),
    focused: () => options.focused ?? true,
    ask: vi.fn(async () => options.answer ?? false),
  };
  return { consent: new BrowserConsent(deps), deps, state };
}

it("keeps one answer per machine, as the setting", () => {
  const local = BROWSER_CONSENT_KEY(undefined, "laptop");
  expect(BROWSER_CONSENT_KEY(undefined, "laptop.local")).toBe(local);
  const keys = [local, BROWSER_CONSENT_KEY("ssh-remote", "a"), BROWSER_CONSENT_KEY("ssh-remote", "b"), BROWSER_CONSENT_KEY("wsl", "a")];
  expect(new Set(keys).size).toBe(4);
});

describe("BrowserConsent", () => {
  it("is not on because the setting says so", async () => {
    const { consent, deps, state } = setup({ setting: true });
    expect(consent.enabled()).toBe(false);
    await consent.settingChanged();
    expect(deps.ask).toHaveBeenCalledTimes(1);
    expect(state).toEqual({ setting: false, given: false });
  });

  it("is on after a yes, and asks again once it was turned off", async () => {
    const { consent, deps, state } = setup({ setting: true, answer: true });
    await consent.settingChanged();
    expect(consent.enabled()).toBe(true);
    state.setting = false;
    await consent.settingChanged();
    state.setting = true;
    expect(consent.enabled()).toBe(false);
    await consent.settingChanged();
    expect(deps.ask).toHaveBeenCalledTimes(2);
  });

  it("does not ask twice for a choice made in the chat, nor in a window in the background", async () => {
    const chosen = setup();
    await chosen.consent.set(true);
    await chosen.consent.settingChanged();
    expect(chosen.consent.enabled()).toBe(true);
    const background = setup({ setting: true, focused: false });
    await background.consent.settingChanged();
    expect(background.consent.enabled()).toBe(false);
    for (const { deps } of [chosen, background]) expect(deps.ask).not.toHaveBeenCalled();
  });

  it("asks once while the question is open", async () => {
    const { consent, deps } = setup({ setting: true });
    let answer = (_yes: boolean) => {};
    deps.ask.mockImplementationOnce(() => new Promise<boolean>((resolve) => (answer = resolve)));
    const first = consent.settingChanged();
    await consent.settingChanged();
    answer(false);
    await first;
    expect(deps.ask).toHaveBeenCalledTimes(1);
  });

  it("forgets a yes given after the setting was turned off again, or left from before a restart", async () => {
    const late = setup({ setting: true });
    late.deps.ask.mockImplementationOnce(async () => {
      late.state.setting = false;
      return true;
    });
    await late.consent.settingChanged();
    expect(late.state.given).toBe(false);
    const restarted = setup({ given: true });
    await restarted.consent.start();
    expect(restarted.state.given).toBe(false);
    const on = setup({ setting: true, given: true });
    await on.consent.start();
    expect(on.consent.enabled()).toBe(true);
    const unasked = setup({ setting: true });
    await unasked.consent.start();
    expect(unasked.deps.ask).not.toHaveBeenCalled();
  });

  it("keeps no yes for a setting that could not be saved", async () => {
    const { consent, deps, state } = setup();
    deps.saveSetting.mockRejectedValueOnce(new Error("read-only"));
    await expect(consent.set(true)).rejects.toThrow("read-only");
    expect(state.given).toBe(false);
  });
});
