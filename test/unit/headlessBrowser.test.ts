import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { browserConfig, browserServer, findBrowser, parseAllowedHosts, withBrowserRules } from "../../src/browser/browserConfig";
import { HeadlessBrowser } from "../../src/browser/headlessBrowser";
import { DEFAULT_SESSION_PERMISSIONS } from "../../src/chat/permissions";
import type { McpServerInfo } from "../../src/shared/workspaceTools";

describe("parseAllowedHosts", () => {
  it("accepts hosts, wildcards, ports and pasted URLs", () => {
    const { hosts, invalid } = parseAllowedHosts([
      " Example.com ",
      "*.example.com",
      "https://fonts.gstatic.com/s/x?y#z",
      "10.0.0.5:8080",
      "[::1]:3000",
      "example.com",
      "",
    ]);
    expect(hosts).toEqual(["example.com", "*.example.com", "fonts.gstatic.com", "10.0.0.5:8080", "[::1]:3000"]);
    expect(invalid).toEqual([]);
  });

  it("rejects what Chrome would read as another rule or a wider one", () => {
    const bad = ["<local>", "a.com,b.com", "a.com;*", "*.*", "*com", "a b", "user@evil.com"];
    expect(parseAllowedHosts([...bad, 3, null])).toEqual({ hosts: [], invalid: bad });
    expect(parseAllowedHosts("example.com")).toEqual({ hosts: [], invalid: [] });
    expect(parseAllowedHosts(["*"]).hosts).toEqual(["*"]);
  });
});

describe("findBrowser", () => {
  it("prefers Chrome to Edge on each system", () => {
    const all = () => true;
    expect(findBrowser("darwin", {}, all)).toBe("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
    expect(findBrowser("linux", {}, (path) => path.startsWith("/usr/bin/chromium"))).toBe("/usr/bin/chromium");
    const env = { PROGRAMFILES: "C:\\Program Files", "PROGRAMFILES(X86)": "C:\\Program Files (x86)" };
    expect(findBrowser("win32", env, (path) => path.endsWith("msedge.exe") && path.includes("x86"))).toBe(
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    );
    expect(findBrowser("win32", {}, all)).toBeUndefined();
  });
});

describe("browser configuration", () => {
  const launch = (hosts: string[]) =>
    (
      browserConfig({ executablePath: "/chrome", hosts, outputDir: "/out" }) as {
        browser: { launchOptions: { proxy?: { bypass: string } } };
      }
    ).browser.launchOptions;

  it("reaches every site with *, else this computer and the listed hosts", () => {
    expect(launch([]).proxy?.bypass).toBe("<-loopback>,localhost,*.localhost,127.0.0.1,[::1]");
    expect(launch(["example.com"]).proxy?.bypass).toMatch(/,example\.com$/);
    expect(launch(["*"]).proxy).toBeUndefined();
  });

  it("starts npx through cmd on Windows only", () => {
    expect(browserServer("win32", "C:\\c.json", "C:\\run").command.slice(0, 3)).toEqual(["cmd", "/c", "npx"]);
    expect(browserServer("linux", "/c.json", "/run").command[0]).toBe("npx");
    // Together they would be one tool, and one permission for all of them.
    expect(browserServer("linux", "/c.json", "/run").codemode).toBe(false);
  });

  it("adds its rules once, before the user's own, and the readable folder last", () => {
    const rules = withBrowserRules(DEFAULT_SESSION_PERMISSIONS, "C:\\store\\output")!;
    expect(rules.filter((rule) => rule.effect === "ask" && rule.action.startsWith("headless_")).map((rule) => rule.action)).toEqual(
      ["navigate", "tabs", "evaluate", "file_upload", "drop"].map((tool) => `headless_browser_${tool}`),
    );
    expect(rules[0]).toEqual({ action: "headless_browser_navigate", resource: "*", effect: "ask" });
    expect(rules.at(-2)).toEqual({ action: "external_directory", resource: "C:/store/output/*", effect: "allow" });
    expect(withBrowserRules(rules, "C:\\store\\output")).toBeUndefined();
  });

  it("forbids code in Playwright's process, whatever the user's rules say", () => {
    const denied = { action: "headless_browser_run_code_unsafe", resource: "*", effect: "deny" };
    const rules = withBrowserRules([{ action: "*", resource: "*", effect: "allow" }], "/out")!;
    expect(rules.at(-1)).toEqual(denied);
    const overridden = withBrowserRules([...rules, { ...denied, effect: "allow" } as never], "/out")!;
    expect(overridden.at(-1)).toEqual(denied);
  });

  it("keeps Playwright out of the project", () => {
    expect(browserConfig({ executablePath: "/chrome", hosts: ["*"], outputDir: "/out" })).toMatchObject({ ignoreRoots: true });
    expect(browserServer("linux", "/runs/a.json", "/runs/a").cwd).toBe("/runs/a");
  });
});

describe("HeadlessBrowser", () => {
  function setup(options: { embedded?: boolean; enabled?: boolean; chrome?: string | null; remote?: boolean } = {}) {
    const settings = { enabled: options.enabled ?? true, allowedHosts: [] as unknown };
    let servers: McpServerInfo[] = [];
    const makeClient = () => ({
      conn: { embedded: options.embedded ?? true },
      addMcpServer: vi.fn(async (name: string, _config: { command: string[]; cwd: string }) => {
        servers = [{ name, status: "connected" }];
      }),
      removeMcpServer: vi.fn(async () => {
        servers = [];
      }),
      mcpServers: vi.fn(async () => servers),
      listSessions: vi.fn(async () => [] as unknown[]),
      listChildSessions: vi.fn(async () => [] as unknown[]),
      getSession: vi.fn(async (id: string) => ({ id, permissions: DEFAULT_SESSION_PERMISSIONS })),
      setSessionPermissions: vi.fn(async (_id: string, _rules: unknown[]) => undefined),
    });
    const state = { client: makeClient(), session: undefined as string | undefined };
    const storageDir = mkdtempSync(join(tmpdir(), "oc-browser-unit-"));
    const log = vi.fn();
    const browser = new HeadlessBrowser({
      storageDir,
      settings: () => settings,
      getClient: () => state.client as never,
      getSessionId: () => state.session,
      log,
      remote: options.remote,
      t: (message) => message,
      find: () => (options.chrome === null ? undefined : "/chrome"),
    });
    const setServers = (value: McpServerInfo[]) => (servers = value);
    return {
      browser,
      state,
      settings,
      storageDir,
      log,
      setServers,
      makeClient,
      prompt: (id = "s1") => browser.beforePrompt(state.client as never, id),
    };
  }

  it("does nothing while it is off or OpenCode runs elsewhere", async () => {
    const off = setup({ enabled: false });
    await off.browser.apply();
    await off.prompt();
    expect(off.state.client.addMcpServer).not.toHaveBeenCalled();
    expect(off.state.client.setSessionPermissions).not.toHaveBeenCalled();
    const remote = setup({ embedded: false });
    await remote.browser.apply();
    expect(remote.state.client.addMcpServer).not.toHaveBeenCalled();
    expect(remote.browser.info([])).toBeNull();
  });

  it("sets the rules of the open session before the tools appear, and once", async () => {
    const t = setup();
    t.state.session = "s1";
    await t.browser.apply();
    const { setSessionPermissions, addMcpServer } = t.state.client;
    expect(setSessionPermissions.mock.invocationCallOrder[0]).toBeLessThan(addMcpServer.mock.invocationCallOrder[0]);
    const config = addMcpServer.mock.calls[0][1].command.at(-1)!;
    expect(JSON.parse(readFileSync(config, "utf8"))).toMatchObject({
      browser: { isolated: true, launchOptions: { chromiumSandbox: true } },
      webmcp: false,
    });
    await t.prompt();
    expect(setSessionPermissions).toHaveBeenCalledTimes(1);
    await t.prompt("s2");
    expect(setSessionPermissions).toHaveBeenCalledTimes(2);
  });

  it("sets the rules of sessions at work in the background, and leaves idle ones alone", async () => {
    const t = setup();
    t.state.client.listSessions.mockResolvedValueOnce([
      { id: "busy", time: { created: 1, updated: 2, busy: 2 } },
      { id: "idle", time: { created: 1, updated: 3, busy: 2, idle: 3 } },
    ]);
    t.state.client.listChildSessions.mockResolvedValueOnce([{ id: "child", time: { created: 2, updated: 2 } }]);
    await t.browser.apply();
    expect(t.state.client.setSessionPermissions.mock.calls.map(([id]) => id)).toEqual(["busy", "child"]);
  });

  it("is added to a new connection and again after a reload dropped it", async () => {
    const t = setup();
    await t.browser.apply();
    await t.browser.apply();
    expect(t.state.client.addMcpServer).toHaveBeenCalledTimes(1);
    t.setServers([]);
    await t.prompt();
    expect(t.state.client.addMcpServer).toHaveBeenCalledTimes(2);
    t.state.client = t.makeClient();
    await t.browser.apply();
    expect(t.state.client.addMcpServer).toHaveBeenCalledTimes(1);
  });

  it("sets the rules of a session made without a message, only while it is on", async () => {
    const t = setup();
    await t.browser.apply();
    await t.browser.sessionCreated("automation");
    expect(t.state.client.setSessionPermissions.mock.calls.map(([id]) => id)).toEqual(["automation"]);
    const off = setup({ enabled: false });
    await off.browser.apply();
    await off.browser.sessionCreated("automation");
    expect(off.state.client.setSessionPermissions).not.toHaveBeenCalled();
  });

  it("is removed when a new session cannot get its rules, not when the session is gone", async () => {
    const t = setup();
    await t.browser.apply();
    t.state.client.getSession.mockRejectedValueOnce(new Error("Session not found: gone"));
    await t.browser.sessionCreated("gone");
    expect(t.state.client.removeMcpServer).not.toHaveBeenCalled();
    t.state.client.setSessionPermissions.mockRejectedValueOnce(new Error("no"));
    await t.browser.sessionCreated("s2");
    expect(t.state.client.removeMcpServer).toHaveBeenCalledTimes(1);
  });

  it("does not say it is starting when a reload dropped it: it adds it again", async () => {
    const t = setup();
    await t.browser.apply();
    t.setServers([]);
    expect(await t.browser.current()).toMatchObject({ status: "connected" });
    expect(t.state.client.addMcpServer).toHaveBeenCalledTimes(2);
  });

  it("is removed when a session cannot get its rules, and the prompt still goes", async () => {
    const t = setup();
    await t.browser.apply();
    t.state.client.setSessionPermissions.mockRejectedValueOnce(new Error("503"));
    await t.prompt();
    expect(t.state.client.removeMcpServer).toHaveBeenCalledTimes(1);
    expect(t.browser.info([])).toMatchObject({ status: "failed", error: "503" });
  });

  it("explains a missing browser and a missing Node.js", async () => {
    const noChrome = setup({ chrome: null });
    await noChrome.browser.apply();
    expect(noChrome.state.client.addMcpServer).not.toHaveBeenCalled();
    expect(noChrome.browser.info([])).toMatchObject({ status: "failed", error: expect.stringContaining("Chrome") });
    const remote = setup({ chrome: null, remote: true });
    await remote.browser.apply();
    expect(remote.browser.info([])?.error).toContain("remote machine");
    const noNode = setup();
    await noNode.browser.apply();
    expect(noNode.browser.info([{ name: "headless", status: "failed", error: "spawn npx ENOENT" }])?.error).toContain("Node.js");
  });

  it("starts each time in a new folder, which its configuration is not in", async () => {
    const t = setup();
    await t.browser.apply();
    await t.browser.apply(true);
    t.settings.allowedHosts = ["example.com"];
    await t.browser.apply(true);
    const configs = t.state.client.addMcpServer.mock.calls.map((call) => call[1]);
    expect(new Set(configs.map((config) => config.cwd)).size).toBe(3);
    for (const { command, cwd } of configs) expect(command.at(-1)!.startsWith(join(cwd, "/"))).toBe(false);
  });

  it("deletes the files of a week ago, not the recent ones", async () => {
    const t = setup();
    const [old, recent] = ["old", "recent"].map((name) => join(t.storageDir, "runs", name));
    for (const dir of [old, recent]) mkdirSync(join(dir, "output"), { recursive: true });
    const before = Date.now() / 1000 - 8 * 24 * 3600;
    utimesSync(old, before, before);
    await t.browser.apply();
    expect([existsSync(old), existsSync(recent)]).toEqual([false, true]);
  });

  it("says what to check when the process ends at once", async () => {
    const t = setup();
    await t.browser.apply();
    const failed = { name: "headless", status: "failed", error: "MCP error -32000: Connection closed" } as const;
    expect(t.browser.info([failed])?.error).toContain("npm can download");
  });

  it("closes the pages once the browser is left alone, not while a session works", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      await t.browser.apply();
      t.browser.used("read");
      await vi.advanceTimersByTimeAsync(16 * 60_000);
      expect(t.state.client.addMcpServer).toHaveBeenCalledTimes(1);
      t.browser.used("headless_browser_navigate");
      t.state.client.listSessions.mockResolvedValueOnce([{ id: "s", time: { created: 1, updated: 2, busy: 2 } }]);
      await vi.advanceTimersByTimeAsync(16 * 60_000);
      await t.browser.apply(); // after whatever the timer started
      expect(t.state.client.addMcpServer).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(15 * 60_000);
      await t.browser.apply();
      expect(t.state.client.addMcpServer).toHaveBeenCalledTimes(2);
      t.browser.used("headless_browser_click");
      t.browser.dispose();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("tries again to turn it off when that failed, unless it is gone already", async () => {
    const t = setup();
    await t.browser.apply();
    t.settings.enabled = false;
    t.state.client.removeMcpServer.mockRejectedValueOnce(new Error("busy"));
    await t.browser.apply();
    await t.browser.apply();
    expect(t.state.client.removeMcpServer).toHaveBeenCalledTimes(2);
    await t.browser.apply();
    expect(t.state.client.removeMcpServer).toHaveBeenCalledTimes(2);
  });

  it("is removed when turned off", async () => {
    const t = setup();
    await t.browser.apply();
    t.settings.enabled = false;
    await t.browser.apply(true);
    expect(t.state.client.removeMcpServer).toHaveBeenCalledWith("headless");
    expect(t.browser.info([])).toEqual({ enabled: false, hosts: [] });
  });
});
