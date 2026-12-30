import { describe, expect, it, vi } from "vitest";
import { browserDetail, BrowserOffer, type BrowserOfferDeps, wantsBrowser } from "../../src/browser/browserOffer";
import { VERIFY_CHANGES_PROMPT } from "../../src/chat/commandHandler";
import type { BrowserInfo } from "../../src/shared/workspaceTools";

const ASK = "Apri https://example.com nel browser e fammi uno screenshot";

describe("wantsBrowser", () => {
  it("recognises a prompt that asks to look at a page", () => {
    for (const text of [
      ASK,
      "take a screenshot of localhost:3000",
      'Usa il browser: cerca "lampada" su ikea',
      "Fammi uno screenshot di www.ikea.com.",
      "Use the browser to check the page",
      "apri il browser su google e fai uno screenshot",
      "apri nel browser un sito a caso, e vedi se nel source c'è qualcosa",
      "Apri amazon.it nel browser e fai lo screen di una pagina prodotto a caso",
      "ora apri google e fai una ricerca. arrivato alla fine fai uno screeshot della pagina",
      "Open the page in the browser.",
      "Please take a screenshot of the page",
      "controlla localhost:3000 nel browser",
      "check http://localhost:5173 in the browser",
      "vai su https://www.libraccio.it e fai uno screenshot",
      "Mach einen Screenshot von https://example.com",
      "verifica nel browser che il bottone funzioni",
      "guarda la pagina nel browser",
      "puoi aprire il browser e vedere se la pagina funziona?",
      "can you open localhost:3000 in the browser and check the console?",
      "Open `http://localhost:3000` in a browser, then click Login",
      "fammi vedere uno screenshot dell'app",
      "use the headless browser to look at it",
    ])
      expect(wantsBrowser(text), text).toBe(true);
  });

  it("leaves alone what only talks about browsers, screenshots or sites", () => {
    for (const text of [
      "fix the browser cache bug in src/cache.ts",
      "the screenshot I attached shows the bug",
      "read https://example.com/docs and summarise it",
      "add a screenshot button to README.md",
      "the link should open in the browser",
      "use the browser cache for these requests",
      "Open src/browser/start.ts and explain it",
      "lo screenshot che ho allegato mostra il problema",
      "fai lo screen più grande nel layout",
      "The browser console shows: GET http://localhost:3000/api 500 (Internal Server Error)",
      "Uncaught TypeError at http://localhost:5173/main.js in the browser, fix it",
      "Open app.ts. The bug only appears in the browser.",
      "use fetch so that it works in the browser",
      "Use React hooks, it crashes in the browser",
      "Start by reading the docs, then explain how caching works in a browser",
      "fix the headless browser tests in CI",
      "go through the code that runs in the browser",
      "aggiungi un pulsante che apra il link nel browser",
      "la schermata di login su example.com ha un bug nel css",
      "fammi la schermata di login, usa https://ui.example.com come riferimento",
      "explain this\n```js\n// open the browser and take a screenshot of http://localhost\n```",
      "> take a screenshot of the page\nwhat did you mean?",
      VERIFY_CHANGES_PROMPT,
    ])
      expect(wantsBrowser(text), text).toBe(false);
  });
});

describe("wantsBrowser on huge messages", () => {
  it("answers at once, and finds the order at either end", () => {
    const start = performance.now();
    for (const text of ["\n".repeat(100_000), " ".repeat(100_000), "> \n".repeat(50_000), "`".repeat(100_001), "open a ".repeat(50_000)])
      expect(wantsBrowser(`x${text}x`)).toBe(false);
    expect(performance.now() - start).toBeLessThan(1_000);
    const log = "GET http://localhost:3000/main.js 500\n\n".repeat(5_000);
    expect(wantsBrowser(`${log}open the page in the browser`)).toBe(true);
    expect(wantsBrowser(`Open the page in the browser.\n${log}`)).toBe(true);
  });
});

it("says that pages open without asking only while Auto-approve is on", () => {
  const detail = (autoApprove: boolean) => browserDetail((message) => message, autoApprove);
  expect(detail(false)).toContain("It asks before opening a page.");
  expect(detail(true)).toContain("open pages without asking");
  expect(detail(true)).not.toContain("It asks before");
});

describe("BrowserOffer", () => {
  function setup(infos: (BrowserInfo | null)[], answer?: string) {
    const deps = {
      info: vi.fn(async () => (infos.length > 1 ? infos.shift()! : infos[0])),
      turnOn: vi.fn(async () => undefined),
      restart: vi.fn(async () => undefined),
      detail: () => "detail",
      confirm: vi.fn(async (_options: { choices: string[] }) => answer),
      waiting: vi.fn(async (_title: string, task: (signal: AbortSignal) => Promise<unknown>) => task(new AbortController().signal)),
      t: (message: string) => message,
    };
    return { offer: new BrowserOffer(deps as unknown as BrowserOfferDeps), deps };
  }
  const off: BrowserInfo = { enabled: false, hosts: [] };
  const on = (status: "pending" | "connected" | "failed", error?: string): BrowserInfo => ({ enabled: true, hosts: [], status, error });

  it("turns it on and holds the prompt until the tools are there", async () => {
    const { offer, deps } = setup([off, on("pending"), on("connected")], "Turn On and Send");
    expect(await offer.before(ASK)).toBe(true);
    expect(deps.turnOn).toHaveBeenCalledTimes(1);
    expect(deps.info).toHaveBeenCalledTimes(3);
  });

  it("sends without it, and does not ask again", async () => {
    const { offer, deps } = setup([off], "Send Without It");
    expect(await offer.before(ASK)).toBe(true);
    expect(await offer.before(ASK)).toBe(true);
    expect(deps.confirm).toHaveBeenCalledTimes(1);
    expect(deps.turnOn).not.toHaveBeenCalled();
  });

  it("gives the prompt back when dismissed, or when the user stops waiting", async () => {
    const dismissed = setup([off]);
    expect(await dismissed.offer.before(ASK)).toBe(false);
    const stopped = setup([off, on("pending")], "Turn On and Send");
    stopped.deps.waiting.mockImplementation((_title, task) => task(AbortSignal.abort()));
    expect(await stopped.offer.before(ASK)).toBe(false);
  });

  it("says why it did not start, and lets the message go anyway", async () => {
    const { offer, deps } = setup([off, on("failed", "no Chrome")], "Turn On and Send");
    deps.confirm.mockResolvedValueOnce("Turn On and Send").mockResolvedValueOnce("Send Without It");
    expect(await offer.before(ASK)).toBe(true);
    expect(deps.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ detail: "no Chrome", choices: ["Send Without It"] }));
  });

  it("tries again when it had failed to start", async () => {
    const { offer, deps } = setup([on("failed", "no Node.js"), on("pending"), on("connected")]);
    expect(await offer.before(ASK)).toBe(true);
    expect(deps.restart).toHaveBeenCalledTimes(1);
    expect(deps.confirm).not.toHaveBeenCalled();
  });

  it("does not lose the message when the setting cannot be saved", async () => {
    const { offer, deps } = setup([off], "Turn On and Send");
    deps.turnOn.mockRejectedValueOnce(new Error("settings.json is read-only"));
    deps.confirm.mockResolvedValueOnce("Turn On and Send").mockResolvedValueOnce(undefined);
    expect(await offer.before(ASK)).toBe(false);
    expect(deps.confirm).toHaveBeenLastCalledWith(expect.objectContaining({ detail: "settings.json is read-only" }));
  });

  it("still waits for a browser turned on after a message was sent without it", async () => {
    const { offer, deps } = setup([off, on("pending"), on("connected")], "Send Without It");
    await offer.before(ASK);
    expect(await offer.before(ASK)).toBe(true);
    expect(deps.waiting).toHaveBeenCalledTimes(1);
  });

  it("does not wait for a prompt that waits its turn", async () => {
    const { offer, deps } = setup([off], "Turn On and Send");
    expect(await offer.before(ASK, false)).toBe(true);
    expect(deps.turnOn).toHaveBeenCalledTimes(1);
    expect(deps.waiting).not.toHaveBeenCalled();
  });

  it("asks nothing when it is on, unavailable or not needed", async () => {
    const ready = setup([on("connected")]);
    expect(await ready.offer.before(ASK)).toBe(true);
    expect(ready.deps.waiting).not.toHaveBeenCalled();
    const elsewhere = setup([null]);
    expect(await elsewhere.offer.before(ASK)).toBe(true);
    const plain = setup([off]);
    expect(await plain.offer.before("hello")).toBe(true);
    expect(plain.deps.info).not.toHaveBeenCalled();
    for (const { deps } of [ready, elsewhere, plain]) expect(deps.confirm).not.toHaveBeenCalled();
  });
});
