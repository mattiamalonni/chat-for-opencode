import { describe, expect, it, vi } from "vitest";
import { ApiError, toApiError } from "../../src/client/http";
import { logApiCalls } from "../../src/log/apiLog";
import { hostLogWriter } from "../../src/log/hostLog";
import { createLog, describeError, formatDuration, redact, warnIfPending } from "../../src/log/log";
import { ServerError } from "../../src/server/server";
import { fakeLog } from "./fakeLog";

function channel(logLevel: number) {
  const write = vi.fn();
  return { write, value: { logLevel, trace: write, debug: write, info: write, warn: write, error: write, show: vi.fn() } as never };
}

describe("redact", () => {
  it.each([
    ["https://me:hunter2@host/x", "https://***@host/x"],
    ["Authorization: Bearer abcdef123456", "Authorization: Bearer ***"],
    ['{"apiKey":"abcd1234efgh"}', '{"apiKey":"***"}'],
    ["x-api-key: abcd1234", "x-api-key: ***"],
    ["GET /v1?key=AIzaSyA1234567890abcdef&alt=sse", "GET /v1?key=***&alt=sse"],
    ["Incorrect API key provided: sk-proj-abcdefghijklmnop1234", "Incorrect API key provided: ***"],
    ["access_token=abcdef", "access_token=***"],
  ])("hides the secret in %s", (text, expected) => {
    expect(redact(text, "/home/me")).toBe(expected);
  });

  it("keeps ordinary figures and names, and shortens the home folder", () => {
    const line = "tokens 1200 in, 20 out; ses_e0d1a594affeRHT5ks6SqFzeKs";
    expect(redact(line, "/home/me")).toBe(line);
    expect(redact("/home/me/code/a.ts, /home/meredith/b.ts", "/home/me")).toBe("~/code/a.ts, /home/meredith/b.ts");
  });
});

describe("createLog", () => {
  it("writes only what the channel's level lets through, redacted", () => {
    const { value, write } = channel(3);
    const log = createLog(value);
    log.debug("hidden");
    log.info("password=hunter22");
    expect(write.mock.calls).toEqual([["password=***"]]);
    expect(log.enabled("debug")).toBe(false);
  });

  it("writes nothing when the channel is off, and survives a closed one", () => {
    expect(createLog(channel(0).value).enabled("error")).toBe(false);
    const { value, write } = channel(1);
    write.mockImplementation(() => {
      throw new Error("Channel has been closed");
    });
    expect(() => createLog(value).error("late")).not.toThrow();
  });
});

describe("describeError", () => {
  it("shows the cause a fetch failure hides", () => {
    const refused = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ECONNREFUSED" });
    const err = toApiError(new TypeError("fetch failed", { cause: refused }));
    expect(describeError(err)).toBe("fetch failed; cause: connect ECONNREFUSED 127.0.0.1:1");
  });

  it("reads HTTP errors, structured errors, grouped errors and missing ones", () => {
    expect(describeError(new ApiError("boom", 503, "Unavailable"))).toBe("HTTP 503 (Unavailable): boom");
    expect(describeError({ type: "provider.auth", message: "no key" })).toBe("provider.auth: no key");
    expect(describeError(new AggregateError([new Error("::1 refused")]))).toContain("::1 refused");
    expect(describeError(undefined)).toBe("no details");
    expect(describeError({ status: 500 })).toBe("HTTP 500");
    expect(describeError(new ServerError("unreachable", "Cannot reach x.", undefined, "HTTP 502: bad gateway"))).toContain("HTTP 502");
  });
});

it("formats durations for reading", () => {
  expect([12, 3400, 125_000].map(formatDuration)).toEqual(["12 ms", "3.4 s", "2 min 5 s"]);
});

it("warns about a call that never settles, and only about that one", async () => {
  vi.useFakeTimers();
  const lines: string[] = [];
  warnIfPending(new Promise(() => {}), "stuck", fakeLog(lines), 1000);
  warnIfPending(Promise.resolve(), "fine", fakeLog(lines), 1000);
  await vi.advanceTimersByTimeAsync(5000);
  vi.useRealTimers();
  expect(lines).toEqual(["warn stuck: still waiting after 1.0 s"]);
});

describe("logApiCalls", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("names nested calls, keeps `this`, results and properties of callable groups", async () => {
    const lines: string[] = [];
    const plugin = Object.assign(() => "registered", { list: async () => ["a"] });
    const api = Object.freeze({
      session: {
        prefix: "s",
        async get(id: string) {
          return this.prefix + id;
        },
      },
      plugin,
    });
    const logged = logApiCalls(api, fakeLog(lines));
    expect(await logged.session.get("1")).toBe("s1");
    expect(logged.plugin()).toBe("registered");
    expect(await logged.plugin.list()).toEqual(["a"]);
    expect((logged as { missing?: unknown }).missing).toBeUndefined();
    await settle();
    expect(lines.map((l) => l.replace(/\d+ ms/, "N ms"))).toEqual(["trace [api] session.get N ms", "trace [api] plugin.list N ms"]);
  });

  it("warns once for a repeated failure, says when it recovers and ignores cancelled calls", async () => {
    const lines: string[] = [];
    const list = vi.fn<(options?: { signal?: AbortSignal }) => Promise<number>>();
    const logged = logApiCalls({ session: { list } }, fakeLog(lines));
    list.mockRejectedValue({ status: 500, message: "down" });
    for (let i = 0; i < 2; i++) await logged.session.list().catch(() => undefined);
    list.mockResolvedValueOnce(1);
    await logged.session.list();
    await logged.session.list({ signal: AbortSignal.abort() }).catch(() => undefined);
    await settle();
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["warn", "debug", "info", "trace", "trace"]);
    expect(lines[0]).toMatch(/session\.list failed after \d+ ms: HTTP 500: down/);
  });
});

it("maps the embedded host's log to quieter levels and drops its copy of the event stream", () => {
  const lines: string[] = [];
  const write = hostLogWriter(fakeLog(lines, "debug"));
  write({ level: "info", message: "watcher started", attributes: { path: "/a" } });
  write({ level: "info", message: "event", attributes: { event: { data: "secret" } } });
  write({ level: "debug", message: "too detailed" });
  write({ level: "info", message: "spawning process", attributes: { command: "sh", args: ["-c", "deploy PRIVATE"] } });
  write({ level: "error", message: "plugin failed", cause: new Error("bad export") });
  expect(lines).toEqual([
    'debug [opencode] watcher started {"path":"/a"}',
    'debug [opencode] spawning process {"command":"sh"}',
    "error [opencode] plugin failed: bad export",
  ]);
});
