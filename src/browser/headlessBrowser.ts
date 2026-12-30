import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { OpenCodeClient } from "../client/http";
import { describeError } from "../log/log";
import type { BrowserInfo, McpServerInfo } from "../shared/workspaceTools";
import { sessionLooksBusy } from "../shared/chatReducer/sessionStatus";
import { ANY_HOST, BROWSER_SERVER, browserConfig, browserServer, findBrowser, parseAllowedHosts, withBrowserRules } from "./browserConfig";

export interface HeadlessBrowserDeps {
  /** Where the configuration, screenshots and page snapshots go. */
  storageDir: string;
  settings(): { enabled: boolean; allowedHosts: unknown };
  getClient(): OpenCodeClient | undefined;
  getSessionId(): string | undefined;
  log(line: string): void;
  /** VS Code is connected to another machine (SSH, WSL, a container): the browser runs there. */
  remote?: boolean;
  t(message: string): string;
  /** Test seam. */
  find?: () => string | undefined;
}

/** Screenshots and page texts are of no use for longer: the chat keeps its own copy of the pictures. */
const KEEP_FILES_MS = 7 * 24 * 60 * 60 * 1000;

/** An open page can keep Chrome at 1 GB, and agents rarely close it. */
const IDLE_MS = 15 * 60 * 1000;

/** Adds the browser to the embedded OpenCode, keeps it across reloads and guards the sessions that use it. */
export class HeadlessBrowser {
  /** The client the browser was added to: a new connection starts without it. */
  private attached: OpenCodeClient | undefined;
  /** The hosts it was started with. */
  private startedWith = "";
  private problem: string | undefined;
  private readonly prepared = new Set<string>();
  private work: Promise<void> = Promise.resolve();
  private idle: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly d: HeadlessBrowserDeps) {}

  /** One folder per start, with its configuration next to it. */
  get filesDir(): string {
    return join(this.d.storageDir, "runs");
  }

  /** Brings the connected OpenCode in line with the settings. `again` also when nothing changed (after a reload). */
  apply(again = false): Promise<void> {
    this.work = this.work.then(() =>
      this.sync(again).catch((err) => {
        this.problem = describeError(err);
        this.d.log(`[browser] ${this.problem}`);
      }),
    );
    return this.work;
  }

  private async sync(again: boolean): Promise<void> {
    const client = this.d.getClient();
    // A server the user runs elsewhere would start the browser there, not here.
    if (!client?.conn.embedded) return;
    const { enabled, allowedHosts } = this.d.settings();
    if (!enabled) {
      this.problem = undefined;
      if (this.attached !== client) return;
      // Still attached when it fails, for the next time to try again; one that a reload dropped is gone anyway.
      await client.removeMcpServer(BROWSER_SERVER).catch(async (err: unknown) => {
        if ((await client.mcpServers()).some((server) => server.name === BROWSER_SERVER)) throw err;
      });
      this.attached = undefined;
      this.d.log("[browser] turned off");
      return;
    }
    const sites = JSON.stringify(allowedHosts);
    if (this.attached === client && this.startedWith === sites && !again) return;
    this.problem = undefined;
    const executablePath = (this.d.find ?? (() => findBrowser(process.platform, process.env, existsSync)))();
    if (!executablePath) {
      this.problem = this.d.remote
        ? this.d.t("Google Chrome or Microsoft Edge was not found on the remote machine, where the project runs.")
        : this.d.t("Google Chrome or Microsoft Edge was not found on this computer.");
      this.d.log("[browser] no Chrome or Edge found");
      return;
    }
    const { hosts, invalid } = parseAllowedHosts(allowedHosts);
    if (invalid.length > 0) this.d.log(`[browser] ignored in opencode.headlessBrowserAllowedHosts: ${invalid.join(", ")}`);
    await this.removeOldFiles();
    // Never a folder already used: what a page made the browser save there, such as an `.npmrc`, would
    // be obeyed at the next start. The configuration stays out of its reach.
    const dir = join(this.filesDir, randomUUID());
    const outputDir = join(dir, "output");
    await mkdir(outputDir, { recursive: true });
    const config = JSON.stringify(browserConfig({ executablePath, hosts, outputDir }), null, 2);
    const configPath = `${dir}.json`;
    await writeFile(configPath, config);
    // The rules first: a turn that is running gets the tools at its next step.
    this.attached = client;
    this.startedWith = sites;
    for (const id of await this.openSessions(client)) await this.prepareSession(client, id);
    await client.addMcpServer(BROWSER_SERVER, browserServer(process.platform, configPath, dir));
    this.d.log(`[browser] added (${hosts.includes(ANY_HOST) ? "every site" : ["localhost", ...hosts].join(", ")})`);
  }

  /**
   * Called before a prompt. A session has no rules for the browser at first, and OpenCode allows what
   * no rule names; a reload of the configuration elsewhere drops the browser without a word.
   */
  async beforePrompt(client: OpenCodeClient, sessionId: string): Promise<void> {
    // Also what another window turned on or off meanwhile.
    await this.apply();
    if (!this.active()) return;
    try {
      await this.prepareSession(client, sessionId);
      await this.current();
    } catch (err) {
      await this.giveUp(client, err);
    }
  }

  /** Never leave the browser in a session that would not ask: better without it. */
  private async giveUp(client: OpenCodeClient, err: unknown): Promise<void> {
    this.problem = describeError(err);
    this.d.log(`[browser] removed, the session could not be prepared: ${this.problem}`);
    this.attached = undefined;
    await client.removeMcpServer(BROWSER_SERVER).catch(() => undefined);
  }

  /**
   * A session nobody writes to from the chat, such as one of an automation: without rules it would open
   * pages without asking.
   */
  async sessionCreated(sessionId: string): Promise<void> {
    await this.work;
    const client = this.d.getClient();
    if (!client || !this.active()) return;
    try {
      await this.prepareSession(client, sessionId);
    } catch (err) {
      // Deleted meanwhile: nothing to guard. The embedded server says it in words only, without a status.
      if (!/^Session not found/i.test(describeError(err))) await this.giveUp(client, err);
    }
  }

  /** What `info` says now, after adding the browser again when a reload of the configuration dropped it. */
  async current(): Promise<BrowserInfo | null> {
    await this.apply();
    const client = this.d.getClient();
    if (!client) return null;
    const servers = await client.mcpServers();
    if (!this.active() || servers.some((server) => server.name === BROWSER_SERVER)) return this.info(servers);
    await this.apply(true);
    return this.info(await client.mcpServers());
  }

  /** A tool was called: once the browser is left alone, a new process takes the place of the one with the pages open. */
  used(toolName: string): void {
    if (!toolName.startsWith(`${BROWSER_SERVER}_browser_`)) return;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.closeIdle(), IDLE_MS);
  }

  private async closeIdle(): Promise<void> {
    const client = this.d.getClient();
    if (!client || !this.active()) return;
    // A turn at work, or waiting for the user, may still want its page.
    const busy = await client.listSessions(client.conn.directory).then(
      (sessions) => sessions.some((session) => sessionLooksBusy(session.time)),
      () => true,
    );
    if (busy) return this.used(`${BROWSER_SERVER}_browser_`);
    this.d.log("[browser] closed, not used for a while");
    await this.apply(true);
  }

  dispose(): void {
    clearTimeout(this.idle);
  }

  private async removeOldFiles(): Promise<void> {
    for (const name of await readdir(this.filesDir).catch(() => [])) {
      const path = join(this.filesDir, name);
      const modified = await stat(path).then(
        (s) => s.mtimeMs,
        () => Date.now(),
      );
      if (Date.now() - modified > KEEP_FILES_MS) await rm(path, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** The session on screen and those at work in the background, subagents included: they get the tools at once. */
  private async openSessions(client: OpenCodeClient): Promise<Set<string>> {
    const busy = (await client.listSessions(client.conn.directory)).filter((session) => sessionLooksBusy(session.time));
    const children = await Promise.all(busy.map((session) => client.listChildSessions(session.id)));
    const current = this.d.getSessionId();
    return new Set([...(current ? [current] : []), ...busy.map((s) => s.id), ...children.flat().map((s) => s.id)]);
  }

  private async prepareSession(client: OpenCodeClient, sessionId: string): Promise<void> {
    if (this.prepared.has(sessionId)) return;
    const info = await client.getSession(sessionId);
    const rules = withBrowserRules(info.permissions ?? [], this.filesDir);
    if (rules) await client.setSessionPermissions(sessionId, rules);
    this.prepared.add(sessionId);
  }

  private active(): boolean {
    return this.attached !== undefined && this.attached === this.d.getClient();
  }

  /** What the panel shows; `null` when the browser is not available with this server. */
  info(servers: McpServerInfo[] | null): BrowserInfo | null {
    if (!this.d.getClient()?.conn.embedded) return null;
    const { enabled, allowedHosts } = this.d.settings();
    const hosts = parseAllowedHosts(allowedHosts).hosts;
    if (!enabled) return { enabled, hosts };
    const server = servers?.find((s) => s.name === BROWSER_SERVER);
    if (this.problem) return { enabled, hosts, status: "failed", error: this.problem };
    const noNode = server?.status === "failed" && /ENOENT|not recognized|command not found/i.test(server.error ?? "");
    // A `cmd` that finds no npx, like an npm that cannot download, only leaves a closed connection.
    const closed = server?.status === "failed" && /closed/i.test(server.error ?? "");
    const error = noNode
      ? this.d.t("Node.js is needed to start the browser: npx was not found.")
      : closed
        ? this.d.t("The browser did not start. Check that Node.js is installed and that npm can download packages.")
        : server?.error;
    return { enabled, hosts, status: server?.status ?? "pending", ...(error ? { error } : {}) };
  }
}
