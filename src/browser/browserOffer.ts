import { siteUrl } from "../shared/fileRef";
import { describeError } from "../log/log";
import type { BrowserInfo } from "../shared/workspaceTools";

/** Where an order starts: "the link should open in the browser" is about code, "open it in the browser" is an order. */
const ORDER = String.raw`(?:^|[.,;:!?\n]\s*|\b(?:ed?|poi|ora|adesso|puoi|favore|and|then|now|please|can you|could you)\s+)`;
/** The browser as a thing to use, not the first half of "browser cache" or "browser tests". */
const BROWSER = String.raw`(?:headless\s+)?browser(?:\s+(?:headless|nascosto))?(?=\s*(?:$|[.,;:!?)\n])|\s+(?:su[li]?|sull[ao']|ed?|per|al?|un[ao]?|il|l[ao]|se|che|poi|and|to|on|at|for|then|if|that|whether|https?:)(?![a-z]))`;
/** Words up to the browser, in the same sentence: a dot or a colon inside an address does not end it. */
const SAME_SENTENCE = String.raw`(?:[^\n,;:!?.]|[.:?](?=\S)){0,120}?`;
const SHOT = String.raw`(?:scre+n?[ -]?shots?\b|screens?(?=\s*(?:$|[.,;:!?\n])|\s+(?:di\s+un|dell|del\s|of\s)))`;

const ORDERS = [
  // "use the browser to…"
  String.raw`${ORDER}(?:usa(?:re)?|apri(?:re)?|avvia|lancia|use|open|launch|start)\s+(?:(?:il|un|tuo|the|an?|your)\s+)*${BROWSER}`,
  // "open Google in the browser", "check in the browser that…"
  String.raw`${ORDER}(?:(?:apri(?:re)?|vai|naviga|visita|controlla(?:re)?|verifica(?:re)?|prova(?:re)?|guarda(?:re)?|testa(?:re)?|cerca(?:re)?|mostra)(?:mi|l[aoei])?|open|go to|visit|check|verify|view|look|test|show)\b${SAME_SENTENCE}\b(?:nel|col|con il|in (?:the|an?|your)|with (?:the|a|your))\s+${BROWSER}`,
  // "take a screenshot of the page"
  String.raw`(?:\b(?:fai|fammi|scatta(?:mi)?|cattura)|${ORDER}(?:fare|take|grab|capture))\s+(?:[^\s.,;:!?]+\s+){0,3}?${SHOT}`,
].map((order) => new RegExp(order, "i"));

/** In any language: a short message with an address and the word "screenshot". */
const SHORT = 300;
const END = 5_000;
const SCREENSHOT = /\bscre+n?[ -]?shots?\b/i;
const LOCAL_OR_URL = /\bhttps?:\/\/|\blocalhost\b|\b127\.0\.0\.1\b/i;

/** Whether a prompt plainly asks to look at a page. Pasted code and errors often name browsers and addresses. */
export function wantsBrowser(prompt: string): boolean {
  // An order is at one end of a long message; blanks are joined, or the patterns would take seconds on them.
  const blanks = prompt.replace(/\s+/g, (run) => (run.includes("\n") ? "\n" : " "));
  const text = (blanks.length > 2 * END ? `${blanks.slice(0, END)}\n${blanks.slice(-END)}` : blanks)
    .replace(/```[\s\S]*?(?:```|$)/g, "\n")
    .replace(/^ ?>.*$/gm, "")
    .replace(/`([^`\n]*)`/g, "$1");
  if (ORDERS.some((order) => order.test(text))) return true;
  if (text.length > SHORT || !SCREENSHOT.test(text)) return false;
  return LOCAL_OR_URL.test(text) || text.split(/\s+/).some((word) => !!siteUrl(word.replace(/^[("']+|[)"'.,;:!?]+$/g, "")));
}

type Translate = (message: string) => string;

/** What turning the browser on means, wherever it is asked. */
export function browserDetail(t: Translate, autoApprove: boolean): string {
  return [
    t(
      "OpenCode will be able to open pages in a hidden Chrome or Edge, take screenshots and read the console. It uses an empty profile, without your sign-ins, and can reach every site unless you limit it in the settings.",
    ),
    autoApprove ? t("Auto-approve is on: it will open pages without asking.") : t("It asks before opening a page."),
    t("The first time, npx downloads Playwright MCP from npm. Screenshots are sent to your model provider."),
  ].join(" ");
}

export interface BrowserOfferDeps {
  /** Connects when nothing is connected yet; `null` when the browser is not available with this server. */
  info(): Promise<BrowserInfo | null>;
  turnOn(): Promise<void>;
  /** Tries again after a failed start: what was missing may have been installed since. */
  restart(): Promise<void>;
  /** What the user agrees to; see `browserDetail`. */
  detail(): string;
  confirm(options: { title: string; detail: string; choices: string[] }): Promise<string | undefined>;
  /** Shows that something is going on while `task` runs; the signal is aborted when the user stops waiting. */
  waiting<T>(title: string, task: (signal: AbortSignal) => Promise<T>): Promise<T>;
  t: Translate;
}

const POLL_MS = 300;
/** A little longer than the first download may take, for OpenCode to say itself why it failed. */
const WAIT_MS = 125_000;

/** A prompt that needs the browser while it is off would only get "I have no browser" for an answer. */
export class BrowserOffer {
  /** Answered "without it": not asked again until the window is reloaded. */
  private declined = false;

  constructor(private readonly d: BrowserOfferDeps) {}

  /**
   * Called before a prompt is sent; false gives it back to the composer. `wait` is false for a prompt that
   * waits its turn: the one at work must not be left without Stop and answers to its requests meanwhile.
   */
  async before(text: string, wait = true): Promise<boolean> {
    if (!wantsBrowser(text)) return true;
    const info = await this.d.info().catch(() => null);
    if (!info || info.status === "connected") return true;
    if (info.enabled) {
      // Turned on a moment ago: a prompt sent now would find no tools.
      if (info.status !== "pending") {
        if (this.declined) return true;
        await this.d.restart();
      }
    } else {
      if (this.declined) return true;
      const { t } = this.d;
      const on = t("Turn On and Send");
      const answer = await this.ask(t("This message needs the headless browser, which is off. Turn it on?"), this.d.detail(), on);
      if (answer !== on) return answer !== undefined;
      try {
        await this.d.turnOn();
      } catch (err) {
        return await this.notStarted(describeError(err));
      }
    }
    return !wait || (await this.untilStarted());
  }

  /** Always with a way to send the message anyway; `undefined` when dismissed. */
  private async ask(title: string, detail: string, ...choices: string[]): Promise<string | undefined> {
    const without = this.d.t("Send Without It");
    const answer = await this.d.confirm({ title, detail, choices: [...choices, without] });
    if (answer === without) this.declined = true;
    return answer;
  }

  private async untilStarted(): Promise<boolean> {
    const { t } = this.d;
    const result = await this.d.waiting(t("Starting the headless browser…"), async (signal) => {
      let info: BrowserInfo | null = null;
      for (const until = Date.now() + WAIT_MS; Date.now() < until;) {
        if (signal.aborted) return "stopped";
        info = await this.d.info().catch(() => null);
        if (info?.status !== "pending") return info;
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
      return info;
    });
    if (result === "stopped") return false;
    // Not available any more, or turned off from another window meanwhile.
    if (!result?.enabled || result.status === "connected") return true;
    return await this.notStarted(result.error ?? "");
  }

  private async notStarted(reason: string): Promise<boolean> {
    return (await this.ask(this.d.t("The headless browser did not start."), reason)) !== undefined;
  }
}
