import { posix, win32 } from "node:path";
import type { PermissionRule } from "../client/http";

/**
 * The optional headless browser: Playwright's MCP server, added to the embedded OpenCode at runtime
 * and driving the Chrome or Edge already on this computer. Everything here is pure; the lifecycle is
 * in `headlessBrowser.ts`.
 */

/** Name of the MCP server; OpenCode prefixes its tools with it (`headless_browser_navigate`). */
export const BROWSER_SERVER = "headless";
/** Pinned: `npx` downloads exactly this version, and the limits below were checked against it. */
export const PLAYWRIGHT_MCP = "@playwright/mcp@0.0.88";

/** Nothing listens on port 1: whatever is not in the bypass list fails to connect. */
const DEAD_PROXY = "http://127.0.0.1:1";
/** `<-loopback>` drops Chrome's own exceptions, which would also let link-local addresses through. */
const LOCAL_HOSTS = ["<-loopback>", "localhost", "*.localhost", "127.0.0.1", "[::1]"];

/** The first download can be slow; later starts take a second or two. */
const STARTUP_TIMEOUT_MS = 120_000;
const OUTPUT_MAX_BYTES = 50_000_000;

/** Tools that choose where the browser goes, run code in the page or hand it a file. */
const ASK_TOOLS = ["navigate", "tabs", "evaluate", "file_upload", "drop"];

/** Runs code in Playwright's own process, with the user's files and environment in reach: never allowed. */
const DENIED_TOOL = "run_code_unsafe";

/** Every site is allowed. */
export const ANY_HOST = "*";

/** `example.com`, `*.example.com`, `10.0.0.5:8080`, `[::1]:3000`, or `*` for every site. */
const HOST =
  /^(?:\*|(?:\*\.)?[a-z\d_](?:[a-z\d_-]*[a-z\d_])?(?:\.[a-z\d_](?:[a-z\d_-]*[a-z\d_])?)*(?::\d{1,5})?|\[[\da-f:.]+\](?::\d{1,5})?)$/i;

/** The hosts of the setting; a pasted URL counts as its host. Anything else is returned as invalid. */
export function parseAllowedHosts(raw: unknown): { hosts: string[]; invalid: string[] } {
  const hosts = new Set<string>();
  const invalid: string[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    if (typeof item !== "string" || !item.trim()) continue;
    const host = item
      .trim()
      .replace(/^[a-z][a-z\d+.-]*:\/\//i, "")
      .replace(/[/?#].*$/, "")
      .toLowerCase();
    if (HOST.test(host)) hosts.add(host);
    else invalid.push(item);
  }
  return { hosts: [...hosts], invalid };
}

/** Chrome, else Edge, else Chromium (Linux only), at the places their installers use. */
export function findBrowser(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, exists: (path: string) => boolean): string | undefined {
  return browserPaths(platform, env).find(exists);
}

function browserPaths(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((root): root is string => !!root);
    return ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe"].flatMap((app) =>
      roots.map((root) => win32.join(root, app)),
    );
  }
  if (platform === "darwin") {
    const roots = ["/Applications", ...(env.HOME ? [posix.join(env.HOME, "Applications")] : [])];
    return ["Google Chrome", "Microsoft Edge"].flatMap((app) => roots.map((root) => `${root}/${app}.app/Contents/MacOS/${app}`));
  }
  return [
    "/opt/google/chrome/chrome",
    "/usr/bin/google-chrome",
    "/opt/microsoft/msedge/msedge",
    "/usr/bin/microsoft-edge",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
}

/** Playwright MCP's configuration file. */
export function browserConfig(options: { executablePath: string; hosts: string[]; outputDir: string }): Record<string, unknown> {
  const { executablePath, hosts, outputDir } = options;
  return {
    browser: {
      browserName: "chromium",
      // In memory: none of the user's cookies or sign-ins, and nothing kept afterwards.
      isolated: true,
      launchOptions: {
        headless: true,
        // Playwright leaves it off on Linux, where any page visited would then be one bug away from the user's files.
        chromiumSandbox: true,
        executablePath,
        // Enforced by Chrome's network stack, so redirects, scripts and sockets are covered too;
        // Playwright's own `allowedOrigins` says it is no security boundary.
        ...(hosts.includes(ANY_HOST) ? {} : { proxy: { server: DEAD_PROXY, bypass: [...LOCAL_HOSTS, ...hosts].join(",") } }),
      },
    },
    // Tools offered by the visited page itself would be untrusted text posing as tools.
    webmcp: false,
    // Outside the project, or screenshots and page snapshots would end up in its git status.
    outputDir,
    // OpenCode announces the project as a folder Playwright may use: a screenshot with a file name could
    // then overwrite the code without the approval of edits. Only the folder it starts in is left.
    ignoreRoots: true,
    outputMaxSize: OUTPUT_MAX_BYTES,
    filePaths: "absolute",
  };
}

export interface LocalMcpConfig {
  type: "local";
  command: string[];
  cwd: string;
  codemode: boolean;
  timeout: { startup: number };
}

export function browserServer(platform: NodeJS.Platform, configPath: string, cwd: string): LocalMcpConfig {
  const npx = ["npx", "-y", PLAYWRIGHT_MCP, "--config", configPath];
  return {
    type: "local",
    // `npx` is a .cmd script on Windows, which cannot be started without a shell.
    command: platform === "win32" ? ["cmd", "/c", ...npx] : npx,
    // Not the project: npx would run a package planted in its `node_modules` (or an `npx.cmd`) and npm
    // would obey its `.npmrc`.
    cwd,
    // Each tool on its own, so that permissions apply to it by name.
    codemode: false,
    timeout: { startup: STARTUP_TIMEOUT_MS },
  };
}

/** Rules a session needs before it can use the browser. The last matching rule wins: `last` cannot be overridden. */
export function browserRules(filesDir: string): { ask: PermissionRule[]; last: PermissionRule[] } {
  return {
    ask: ASK_TOOLS.map((tool) => ({ action: `${BROWSER_SERVER}_browser_${tool}`, resource: "*", effect: "ask" })),
    last: [
      // Playwright writes long page snapshots to files the agent then reads.
      { action: "external_directory", resource: `${filesDir.replaceAll("\\", "/")}/*`, effect: "allow" },
      { action: `${BROWSER_SERVER}_browser_${DENIED_TOOL}`, resource: "*", effect: "deny" },
    ],
  };
}

/** `rules` with the browser's own; `undefined` when they are already there. The user's rules win over `ask`. */
export function withBrowserRules(rules: readonly PermissionRule[], filesDir: string): PermissionRule[] | undefined {
  const { ask, last } = browserRules(filesDir);
  const has = (rule: PermissionRule) => rules.some((r) => r.action === rule.action && r.resource === rule.resource);
  // Always at the end, also when the user has a rule of their own for the same tool.
  const closed = last.every((rule, i) => {
    const there = rules[rules.length - last.length + i];
    return there?.action === rule.action && there.resource === rule.resource && there.effect === rule.effect;
  });
  const missing = ask.filter((rule) => !has(rule));
  if (missing.length === 0 && closed) return undefined;
  return [...missing, ...rules, ...(closed ? [] : last)];
}
