export interface BrowserConsentDeps {
  /** The setting, which anything that can write the user's settings file can change, the agent included. */
  setting(): boolean;
  saveSetting(enabled: boolean): Promise<void>;
  /** The user's own answer, kept by VS Code outside the settings. */
  given(): boolean;
  saveGiven(given: boolean): Promise<void>;
  /** Only one window asks. */
  focused(): boolean;
  ask(): Promise<boolean>;
}

/** The browser is on only after a yes of the user: with Auto-approve the agent could turn the setting on by itself. */
export class BrowserConsent {
  private asking = false;

  constructor(private readonly d: BrowserConsentDeps) {}

  enabled(): boolean {
    return this.d.setting() && this.d.given();
  }

  /** The user chose, in the panel or in the offer. */
  async set(enabled: boolean): Promise<void> {
    // The answer first: other windows learn of the change from the setting.
    await this.d.saveGiven(enabled);
    try {
      await this.d.saveSetting(enabled);
    } catch (err) {
      if (enabled) await this.d.saveGiven(false);
      throw err;
    }
  }

  /** A yes does not outlive a setting turned off while VS Code was closed. */
  async start(): Promise<void> {
    if (!this.d.setting()) await this.settingChanged();
  }

  /** The setting changed, by whoever: turned on, it waits for a yes; turned off, the next time asks again. */
  async settingChanged(): Promise<void> {
    if (!this.d.setting()) {
      if (this.d.given()) await this.d.saveGiven(false);
      return;
    }
    if (this.d.given() || this.asking || !this.d.focused()) return;
    this.asking = true;
    try {
      const yes = await this.d.ask();
      // Turned off while the question was open: a yes kept for later would turn it on without asking.
      if (!this.d.setting()) return;
      if (yes) await this.d.saveGiven(true);
      else await this.d.saveSetting(false);
    } finally {
      this.asking = false;
    }
  }
}
