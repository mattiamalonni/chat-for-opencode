/* End-to-end test against the real embedded OpenCode SDK host.
 * Individual model tests skip themselves when no provider is configured.
 * Model selection: OC_E2E_MODEL="provider/model" or the first free OpenCode model.
 * `test:host` sets OC_E2E_LOCAL to use a scripted model on localhost instead: see localModel.ts.
 */
import { longPath } from "../../src/chat/folderPath";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { OpenCodeClient } from "../../src/client/http";
import { EventStream } from "../../src/client/sse";
import { createHost, makeNetworkApi } from "../../src/sdk/bridge";
import { setSdkBridge } from "../../src/sdk/loader";
import { ManagedServer } from "../../src/server/server";
import { normalizeForm } from "../../src/shared/adapter";
import type { FormValue, ModelRef, ServerEvent } from "../../src/shared/api";
import { CUSTOM_ANSWER, formAnswer } from "../../src/shared/formWhen";
import { ExecutionStateService } from "../../src/chat/executionState";
import { Generation } from "../../src/chat/generation";
import { SessionListService } from "../../src/chat/sessionListService";
import {
  chatReducer,
  initialChatState,
  sessionIsBusy,
  type ChatState,
  type UiAssistantMessage,
  type UiNotice,
} from "../../src/shared/chatReducer";
import { applyPatch } from "../../src/shared/patch";
import { undoneContent } from "../../src/chat/undoFile";
import { fakeLog } from "../unit/fakeLog";
import { startLocalModel } from "./localModel";

describe("embedded OpenCode SDK", () => {
  let dir: string;
  let server: ManagedServer;
  let client: OpenCodeClient;
  let stream: EventStream;
  let model: ModelRef | undefined;
  let local: Awaited<ReturnType<typeof startLocalModel>> | undefined;
  const events: ServerEvent[] = [];

  beforeAll(async () => {
    // On Windows runners the temporary folder has a short name (`RUNNER~1`): expand it like the extension does.
    dir = longPath(realpathSync(mkdtempSync(join(tmpdir(), "oc-e2e-"))));
    execFileSync("git", ["init", "-q"], { cwd: dir });
    if (process.env.OC_E2E_LOCAL) {
      local = await startLocalModel();
      writeFileSync(join(dir, "opencode.json"), local.config);
    }
    writeFileSync(join(dir, "a.txt"), "a\n");
    writeFileSync(join(dir, "lines.txt"), "alpha\nbravo\ncharlie\n");
    execFileSync("git", ["add", "."], { cwd: dir });
    execFileSync("git", ["-c", "user.email=e2e@test", "-c", "user.name=e2e", "commit", "-qm", "init"], { cwd: dir });
    setSdkBridge({ createHost, makeNetworkApi });
    server = new ManagedServer({ folder: dir, log: fakeLog() });
    const conn = await server.ensure();
    client = OpenCodeClient.create(conn);
    stream = new EventStream({
      subscribe: (onEvent, onClose, signal) => client.subscribe(onEvent, onClose, signal),
      onEvent: (e) => events.push(e),
    });
    stream.start();
    // The embedded host loads the model catalog shortly after start: the first list is empty.
    let models = await client.models();
    const ready = () => (local ? models.some((m) => m.providerID === "local") : models.length > 0);
    for (const until = Date.now() + 15_000; !ready() && Date.now() < until; models = await client.models()) {
      await new Promise((r) => setTimeout(r, 250));
    }
    const wanted = local ? "local/scripted" : process.env.OC_E2E_MODEL;
    const pick = wanted
      ? models.find((m) => `${m.providerID}/${m.id}` === wanted)
      : (models.find((m) => m.providerID === "opencode" && m.id === "hy4-flash-free") ??
        models.find((m) => m.providerID === "opencode" && /free/.test(m.id)));
    model = pick ? { id: pick.id, providerID: pick.providerID } : undefined;
    // Without an account the free models may refuse the first prompt: no provider, not a changed contract.
    if (model && !local && !process.env.OC_E2E_MODEL) {
      const probe = await client.createSession({ directory: dir, agent: "build", model });
      const mark = events.length;
      await client.prompt(probe.id, "Reply with exactly the single word: pong. Do not use any tools.");
      await waitForEvent(probe.id, ["session.execution.succeeded"], mark, 60_000).catch((err: unknown) => {
        if (!String(err).includes("provider.free-limit")) throw err;
        console.warn("The free models refused the request (usage limit): the tests that need a model are skipped.");
        model = undefined;
      });
    }
    // Skipping is for a missing provider only: the local model must always be there.
    if (local) expect(model).toBeDefined();
  });

  afterAll(async () => {
    stream?.close();
    await server?.dispose();
    await local?.close();
    setSdkBridge(undefined);
  });

  async function waitForEvent(sessionId: string, types: string[], from: number, timeoutMs = 120_000): Promise<ServerEvent> {
    const start = Date.now();
    for (;;) {
      const hit = events.slice(from).find((e) => types.includes(e.type) && (e.data as { sessionID?: string }).sessionID === sessionId);
      if (hit) return hit;
      // A refused request explains itself here; waiting for the timeout would hide the reason.
      const failed = events
        .slice(from)
        .find((e) => e.type === "session.execution.failed" && (e.data as { sessionID?: string }).sessionID === sessionId);
      if (failed) throw new Error(`the turn failed: ${JSON.stringify((failed.data as { error?: unknown }).error)}`);
      if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${types.join("|")}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** Only a plugin or a tool creates forms: the extension has no call for it. */
  async function createForm(sessionID: string, fields: unknown[]): Promise<void> {
    const { api } = client as unknown as { api: { session: { form: { create(input: unknown): Promise<unknown> } } } };
    await api.session.form.create({ sessionID, title: "Questions", fields });
  }

  function fold(sessionId: string, from: number): ChatState {
    const start = chatReducer(initialChatState, { type: "load", sessionId, messages: [], permissions: [], forms: [] });
    return chatReducer(start, { type: "events", events: events.slice(from) });
  }

  function text(state: ChatState): string {
    return state.messages
      .filter((m): m is UiAssistantMessage => m.kind === "assistant")
      .flatMap((m) => m.parts)
      .map((p) => (p.kind === "text" ? p.text : ""))
      .join("");
  }

  it("streams a reply and the live state matches the stored history", async (ctx) => {
    if (!model) ctx.skip();
    const session = await client.createSession({ directory: dir, agent: "build", model });
    const mark = events.length;
    await client.prompt(session.id, "Reply with exactly the single word: pong. Do not use any tools.");
    const end = await waitForEvent(session.id, ["session.execution.succeeded"], mark);
    expect(end.type).toBe("session.execution.succeeded");
    expect(events.slice(mark).filter((e) => e.type === "session.text.delta").length).toBeGreaterThan(0);
    const live = fold(session.id, mark);
    expect(text(live).toLowerCase()).toContain("pong");
    expect(live.busy).toBe(false);

    const history = await client.messages(session.id);
    const restored = chatReducer(initialChatState, { type: "load", sessionId: session.id, messages: history, permissions: [], forms: [] });
    expect(text(restored)).toBe(text(live));
    expect(restored.messages.filter((m) => m.kind === "user").length).toBe(1);
  });

  it("accepts a line-range file attachment", async (ctx) => {
    if (!model) ctx.skip();
    const session = await client.createSession({ directory: dir, agent: "build", model });
    const mark = events.length;
    const uri = `${pathToFileURL(join(dir, "lines.txt")).toString()}?start=2&end=2`;
    await client.prompt(session.id, "Reply with only the word contained in the attached file excerpt. No tools.", [
      { uri, name: "lines.txt" },
    ]);
    const end = await waitForEvent(session.id, ["session.execution.succeeded"], mark);
    expect(end.type).toBe("session.execution.succeeded");
    expect(text(fold(session.id, mark)).toLowerCase()).toContain("bravo");
    const history = await client.messages(session.id);
    const user = history.find((m) => m.type === "user");
    expect(user && user.type === "user" && user.files?.length).toBe(1);
  });

  it("waits for a permission reply, applies the edit and exposes a reversible diff", async (ctx) => {
    if (!model) ctx.skip();
    const session = await client.createSession({
      directory: dir,
      agent: "build",
      model,
      permissions: [{ action: "edit", resource: "*", effect: "ask" }],
    });
    const mark = events.length;
    await client.prompt(session.id, "Edit the file a.txt so that its only line is b instead of a. Use the edit tool. Do nothing else.");
    const asked = await waitForEvent(session.id, ["permission.asked"], mark);
    const req = asked.data as { id: string; action: string; metadata?: { files?: { patch: string }[] } };
    expect(req.action).toBe("edit");
    expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe("a\n");
    const proposed = req.metadata?.files?.[0]?.patch;
    if (proposed) expect(applyPatch("a\n", proposed)).toBe("b\n");
    await client.replyPermission(session.id, req.id, "once");
    const end = await waitForEvent(session.id, ["session.execution.succeeded"], mark);
    expect(end.type).toBe("session.execution.succeeded");
    expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe("b\n");
    const diff = await client.diff(session.id);
    const file = diff.find((d) => d.file === "a.txt");
    expect(file).toBeDefined();
    expect(applyPatch("b\n", file!.patch, { reverse: true })).toBe("a\n");
  });

  // The server's own default is the newest turn alone.
  it("lists what every turn of the session changed, and can undo a file", async (ctx) => {
    if (!model) ctx.skip();
    writeFileSync(join(dir, "a.txt"), "a\n");
    const session = await client.createSession({ directory: dir, agent: "build", model });
    for (const [to, from] of ["ba", "cb"]) {
      const mark = events.length;
      await client.prompt(
        session.id,
        `Edit the file a.txt so that its only line is ${to} instead of ${from}. Use the edit tool. Do nothing else.`,
      );
      await waitForEvent(session.id, ["session.execution.succeeded"], mark);
      expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe(`${to}\n`);
    }
    const file = (await client.diff(session.id)).find((d) => d.file === "a.txt");
    expect(file).toMatchObject({ status: "modified", additions: 1, deletions: 1 });
    expect(undoneContent("c\n", file!)).toBe("a\n");
    writeFileSync(join(dir, "a.txt"), "a\n");
  });

  it("takes a folder as the list of what is in it", async (ctx) => {
    if (!model) ctx.skip();
    const session = await client.createSession({ directory: dir, agent: "build", model });
    const mark = events.length;
    const { id } = await client.prompt(session.id, "Reply with exactly the single word: pong. Do not use any tools.", [
      { uri: pathToFileURL(dir).toString(), name: "project" },
    ]);
    await waitForEvent(session.id, ["session.execution.succeeded"], mark);
    const [file] = await client.promptFiles(session.id, id);
    expect(file).toMatchObject({ name: "project", mime: "application/x-directory" });
    expect(Buffer.from(file.data ?? "", "base64").toString()).toContain("lines.txt");
  });

  it("interrupts a long response", async (ctx) => {
    if (!model) ctx.skip();
    const session = await client.createSession({ directory: dir, agent: "build", model });
    const mark = events.length;
    await client.prompt(session.id, "Write a 1500 word essay about the history of the transistor. Do not use tools.");
    await waitForEvent(session.id, ["session.text.delta", "session.reasoning.delta"], mark);
    expect(await client.interrupt(session.id)).toBe(true);
    const end = await waitForEvent(session.id, ["session.execution.interrupted", "session.execution.succeeded"], mark, 30_000);
    expect(end.type).toBe("session.execution.interrupted");
    expect(fold(session.id, mark).busy).toBe(false);
  });

  it("shows a finished shell command the same way live and after a reload", async () => {
    const session = await client.createSession({ directory: dir });
    const mark = events.length;
    await client.shell(session.id, `echo "it's done"`);
    await waitForEvent(session.id, ["session.shell.ended"], mark, 30_000);
    const card = (state: ChatState) => state.messages.find((m) => m.kind === "notice" && m.code === "shell");
    const messages = await client.messages(session.id);
    const restored = chatReducer(initialChatState, { type: "load", sessionId: session.id, messages, permissions: [], forms: [] });
    expect(card(restored)).toMatchObject({ command: `echo "it's done"`, detail: expect.stringContaining("it's done") });
    const { command, detail, shellId, text } = card(fold(session.id, mark)) as UiNotice;
    expect(card(restored)).toMatchObject({ command, detail, shellId, text });
  });

  it("answers a form in a way the server accepts", async () => {
    const session = await client.createSession({ directory: dir });
    const option = (value: string) => ({ value, label: value });
    const fields = [
      { key: "name", type: "string", required: true },
      { key: "note", type: "string", minLength: 3 },
      { key: "count", type: "integer", minimum: 1 },
      { key: "many", type: "multiselect", custom: true, minItems: 1, options: [option("a"), option("b")] },
      { key: "why", type: "string", required: true, when: [{ key: "many", op: "eq", value: "a" }] },
      { key: "secret", type: "string", hidden: true, default: "x", when: [{ key: "why", op: "eq", value: "z" }] },
      { key: "link", type: "external", url: "https://example.com" },
    ];
    const answers: Array<[Record<string, FormValue>, Record<string, FormValue>]> = [
      [
        { name: "Ada", note: "", many: [], why: "left over", secret: "x" },
        { name: "Ada", link: true },
      ],
      [
        { name: "Ada", many: ["a", CUSTOM_ANSWER], why: "z", secret: "x" },
        { name: "Ada", many: ["a", "typed"], why: "z", secret: "x", link: true },
      ],
    ];
    for (const [values, expected] of answers) {
      await createForm(session.id, fields);
      const form = normalizeForm((await client.forms(session.id))[0])!;
      const answer = formAnswer(form.fields, values, { many: "typed" });
      expect(answer).toEqual(expected);
      await client.replyForm(session.id, form.id, answer);
      expect(await client.forms(session.id)).toEqual([]);
    }
  });

  it("gives back the files of a prompt, those sent inline included", async (ctx) => {
    if (!model) ctx.skip();
    const session = await client.createSession({ directory: dir, agent: "build", model });
    const mark = events.length;
    const data = Buffer.from("inline text").toString("base64");
    const uri = pathToFileURL(join(dir, "lines.txt")).toString();
    const { id } = await client.prompt(session.id, "Reply with exactly the single word: pong. Do not use any tools.", [
      { uri, name: "lines.txt" },
      { uri: `data:text/plain;base64,${data}`, name: "inline.txt" },
    ]);
    await waitForEvent(session.id, ["session.execution.succeeded"], mark);
    const files = await client.promptFiles(session.id, id);
    expect(files).toEqual([
      expect.objectContaining({ name: "lines.txt", source: { type: "uri", uri } }),
      expect.objectContaining({ name: "inline.txt", source: { type: "inline" }, data }),
    ]);
  });

  // The event stream has no replay: after a disconnection the turn's state comes from here alone.
  it("tells the turn's state from the stored session, without events", async (ctx) => {
    if (!model) ctx.skip();
    const session = await client.createSession({
      directory: dir,
      agent: "build",
      model,
      permissions: [{ action: "edit", resource: "*", effect: "ask" }],
    });
    const execution = new ExecutionStateService();
    execution.ensureSession(session.id);
    const read = async () => {
      const mark = execution.mark();
      const [info, messages, permissions] = await Promise.all([
        client.getSession(session.id),
        client.messages(session.id),
        client.permissions(session.id),
      ]);
      const requests = permissions.map((request) => request.id);
      execution.sync(session.id, mark, { busy: sessionIsBusy(info.time, messages), idleAt: info.time.idle, requests });
      return execution.state.status;
    };
    writeFileSync(join(dir, "a.txt"), "a\n");
    let mark = events.length;
    await client.prompt(session.id, "Edit the file a.txt so that its only line is b instead of a. Use the edit tool. Do nothing else.");
    const asked = await waitForEvent(session.id, ["permission.asked"], mark);
    const { id } = asked.data as { id: string };
    expect(await read()).toBe("needsInput");
    expect((await client.pendingRequests()).permissions).toContainEqual(expect.objectContaining({ id, sessionID: session.id }));
    await client.replyPermission(session.id, id, "once");
    await waitForEvent(session.id, ["session.execution.succeeded"], mark);
    expect(await read()).toBe("idle");

    mark = events.length;
    await client.prompt(session.id, "Write a 1500 word essay about the history of the transistor. Do not use tools.");
    await waitForEvent(session.id, ["session.text.delta", "session.reasoning.delta"], mark);
    expect(await read()).toBe("running");
    await client.interrupt(session.id);
    await waitForEvent(session.id, ["session.execution.interrupted"], mark, 30_000);
    expect(await read()).toBe("idle");
  });

  it("lists sessions for the folder and deletes one", async () => {
    const session = await client.createSession({ directory: dir });
    expect((await client.listSessions(dir)).some((s) => s.id === session.id)).toBe(true);
    await client.deleteSession(session.id);
    expect((await client.listSessions(dir)).some((s) => s.id === session.id)).toBe(false);
  });

  it("keeps sessions when the host is closed and recreated with the same database", async () => {
    const db = join(mkdtempSync(join(tmpdir(), "oc-e2e-db-")), "opencode.db");
    const id = "ses_e2e_persist";
    const first = await createHost({ databasePath: db });
    try {
      await first.session.create({ id, location: { directory: dir } });
    } finally {
      await first.close?.();
    }
    const second = await createHost({ databasePath: db });
    try {
      const list = await second.session.list({ directory: dir, limit: 50 });
      expect(list.data.map((s) => s.id)).toContain(id);
    } finally {
      await second.close?.();
    }
  });

  it("lists the chats in use, and reads a settled history once", async (ctx) => {
    if (!model) ctx.skip();
    const kept = await client.createSession({ directory: dir, agent: "build", model });
    const archived = await client.createSession({ directory: dir, agent: "build", model });
    const mark = events.length;
    await client.prompt(kept.id, "Reply pong");
    await waitForEvent(kept.id, ["session.execution.succeeded"], mark);
    await client.archiveSession(archived.id, true);
    // The router takes the row of a chat archived elsewhere off the list when it sees this event.
    await waitForEvent(archived.id, ["session.archived"], mark);

    const page = await client.listSessionsPage(dir, 50, undefined, undefined, false);
    expect(page.items.map((s) => s.id)).toContain(kept.id);
    expect(page.items.map((s) => s.id)).not.toContain(archived.id);

    const reads = vi.spyOn(client, "messages");
    const list = new SessionListService(
      () => client,
      () => dir,
      () => kept.id,
      new Generation(),
      () => {},
      () => {},
      () => 50,
    );
    await list.refresh();
    const first = reads.mock.calls.length;
    await list.refresh();
    expect(first).toBeGreaterThan(0);
    expect(reads.mock.calls.length).toBe(first);
    reads.mockRestore();
  });

  it("stops a shell command that would run forever, and the chat goes on meanwhile", async (ctx) => {
    if (!model) ctx.skip();
    const session = await client.createSession({ directory: dir, agent: "build", model });
    const mark = events.length;
    const running = client.shell(session.id, "echo up; sleep 30");
    const started = await waitForEvent(session.id, ["session.shell.started"], mark);
    await client.prompt(session.id, "hello");
    await waitForEvent(session.id, ["session.execution.succeeded"], mark);
    await client.stopShell((started.data as { shell: { id: string } }).shell.id);
    await running;
    const ended = await waitForEvent(session.id, ["session.shell.ended"], mark);
    expect((ended.data as { shell: { status: string } }).shell.status).toBe("killed");
  });
});
