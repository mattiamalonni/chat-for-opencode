import { ApiError, type OpenCodeClient } from "../client/http";
import type { FormRequest, PermissionRequest, ServerEvent, SessionInfo, SessionMessage } from "../shared/api";
import { sessionIsBusy, sessionLooksBusy } from "../shared/chatReducer";
import type { HostMessage } from "../shared/protocol";
import { normalizeForm, normalizeList, normalizePermission, normalizeSessionInfo, normalizeSessionMessage } from "../shared/adapter";
import type { Generation } from "./generation";
import { describeError } from "../log/log";

export interface SubagentCreated {
  parentId?: string;
  title?: string;
  agent?: string;
}

/**
 * Follows the child sessions spawned by the open chat: discovery, live-event routing and one-shot
 * history snapshots. The controller keeps only one-liners that delegate to it, so its `onEvent`
 * keeps subagent bookkeeping separate from session/permission logic.
 */
export class SubagentTracker {
  private readonly childSessions = new Set<string>();
  private readonly parents = new Map<string, string>();
  private readonly pending = new Map<string, ServerEvent[]>();
  /** Children already shown, and whether their turn was still open when last heard of. */
  private readonly shown = new Map<string, boolean>();
  private readonly latest = new Map<string, number>();
  private reads = 0;
  private static readonly MAX_CHILDREN = 30;

  constructor(
    private readonly client: () => OpenCodeClient | undefined,
    private readonly sessionId: () => string | undefined,
    private readonly folder: () => string | undefined,
    private readonly generation: Generation,
    private readonly post: (msg: HostMessage) => void,
    private readonly log: (line: string) => void,
    private readonly filterPending: (
      client: OpenCodeClient,
      childId: string,
      requests: PermissionRequest[],
      autoApprove: boolean,
    ) => Promise<PermissionRequest[]>,
    private readonly autoApproveEnabled: () => boolean,
  ) {}

  ids(): string[] {
    return [...this.childSessions];
  }

  hasChild(id: string): boolean {
    return this.childSessions.has(id);
  }

  /** Whether an id is the current session or one of its (possibly nested) child sessions. */
  isTracked(id: string): boolean {
    if (id === this.sessionId()) return true;
    let parent = this.parents.get(id);
    const seen = new Set<string>();
    while (parent && !seen.has(parent)) {
      if (parent === this.sessionId()) return true;
      seen.add(parent);
      parent = this.parents.get(parent);
    }
    return false;
  }

  reset(): void {
    this.generation.bump();
    this.childSessions.clear();
    this.parents.clear();
    this.pending.clear();
    this.shown.clear();
    this.latest.clear();
  }

  setParent(id: string, parentId: string): void {
    this.parents.set(id, parentId);
  }

  forget(id: string): void {
    this.childSessions.delete(id);
    this.parents.delete(id);
    this.pending.delete(id);
    this.shown.delete(id);
    this.latest.delete(id);
  }

  /** Route a live event to the chat or to a child view, buffering it until its snapshot arrives. */
  postEvent(sid: string, event: ServerEvent): void {
    if (sid === this.sessionId()) {
      this.post({ type: "event", event });
      return;
    }
    if (this.shown.has(sid)) {
      if (event.type === "session.execution.started") this.shown.set(sid, true);
      else if (/^session\.execution\.(?:succeeded|failed|interrupted)$/.test(event.type)) this.shown.set(sid, false);
    }
    const buffered = this.pending.get(sid);
    if (buffered) {
      if (buffered.length < 500) buffered.push(event);
    } else if (this.childSessions.has(sid)) {
      this.post({ type: "subagentEvent", sessionId: sid, event });
    }
  }

  /** Begin following a child id seen in tool metadata or in a `session.created` event. */
  track(childId: string, created?: SubagentCreated): void {
    const parent = this.sessionId();
    if (!parent || childId === parent || this.childSessions.has(childId)) return;
    if (this.childSessions.size >= SubagentTracker.MAX_CHILDREN) {
      const oldest = this.childSessions.values().next().value;
      if (oldest) this.forget(oldest);
    }
    this.childSessions.add(childId);
    this.pending.set(childId, []);
    if (created?.parentId) this.parents.set(childId, created.parentId);
    void this.snapshot(childId, created);
  }

  /**
   * The event stream was down: read again every child that may have moved on meanwhile, or its card
   * would keep running (or asking) forever, and find the ones that started.
   */
  async refresh(): Promise<void> {
    const open = this.ids().filter((id) => this.shown.get(id) !== false);
    await Promise.all([this.discover(open), ...open.map((id) => this.snapshot(id))]);
  }

  /** A running child has no id in its tool state yet; discover it from the session list. */
  async discover(alreadyRead: readonly string[] = []): Promise<void> {
    const client = this.client();
    const sid = this.sessionId();
    const directory = this.folder();
    if (!client || !sid || !directory) return;
    const token = this.generation.current();
    const children = await client.listChildSessions(sid, directory).catch(() => [] as SessionInfo[]);
    if (!this.generation.is(token) || sid !== this.sessionId()) return;
    for (const info of children) {
      if (info.time.archived) continue;
      if (this.childSessions.has(info.id)) {
        // Known as finished, but resumed while nobody was listening.
        if (this.shown.get(info.id) === false && sessionLooksBusy(info.time) && !alreadyRead.includes(info.id)) void this.snapshot(info.id);
        continue;
      }
      this.track(info.id, { parentId: sid, title: info.title, agent: info.agent });
    }
  }

  /** One history fetch on discovery makes the child view complete even after a reconnect. */
  async snapshot(childId: string, created?: SubagentCreated): Promise<void> {
    const client = this.client();
    const parent = this.sessionId();
    if (!client || !parent) return;
    const token = this.generation.current();
    // Two reads can overlap: only the latest is shown. Live events wait for it, because it replaces
    // the child's state and would erase the ones that arrived while it was being fetched.
    const read = ++this.reads;
    this.latest.set(childId, read);
    if (this.childSessions.has(childId) && !this.pending.has(childId)) this.pending.set(childId, []);
    let historyFailed = false;
    let requestsFailed = false;
    const bestEffort = <T>(label: string, promise: Promise<T>, fallback: T): Promise<T> =>
      promise.catch((err) => {
        this.log(`[chat] ${label} failed: ${describeError(err)}`);
        return fallback;
      });
    const requests = <T>(read: Promise<T[]>): Promise<T[]> =>
      read.catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 404) return [];
        requestsFailed = true;
        throw err;
      });
    const [info, rawMessages, rawPermissions, rawForms] = await Promise.all([
      bestEffort("subagent session", client.getSession(childId), undefined as SessionInfo | undefined),
      bestEffort(
        "subagent history",
        client.messages(childId).catch((err: unknown) => {
          historyFailed = true;
          throw err;
        }),
        [] as SessionMessage[],
      ),
      bestEffort("subagent permissions", requests(client.permissions(childId)), [] as PermissionRequest[]),
      bestEffort("subagent forms", requests(client.forms(childId)), [] as FormRequest[]),
    ]);
    const superseded = () => !this.generation.is(token) || parent !== this.sessionId() || this.latest.get(childId) !== read;
    if (superseded()) return;
    // An empty list from a failed read is not the child's conversation, nor does it answer what the
    // child is asking: keep what is on screen.
    if ((historyFailed || requestsFailed || !info) && this.shown.has(childId)) return this.replay(childId);
    const safe = normalizeSessionInfo(info) ?? info;
    const messages = normalizeList(rawMessages, normalizeSessionMessage);
    // A live event may have been granted while this snapshot was in flight: pass the decision
    // explicitly so a child (which has no override) cannot resurrect an already-granted card.
    const permissions = await this.filterPending(
      client,
      childId,
      normalizeList(rawPermissions, normalizePermission),
      this.autoApproveEnabled(),
    );
    if (superseded()) return;
    const busy = safe ? sessionIsBusy(safe.time, messages) : true;
    if (this.childSessions.has(childId)) this.shown.set(childId, busy);
    this.post({
      type: "subagent",
      snapshot: {
        sessionId: childId,
        parentId: safe?.parentID ?? created?.parentId ?? this.parents.get(childId),
        title: created?.title ?? safe?.title,
        agent: created?.agent ?? safe?.agent,
        messages,
        permissions,
        forms: normalizeList(rawForms, normalizeForm),
        busy,
      },
    });
    this.replay(childId);
  }

  /** Everything received while a snapshot loaded, which has just replaced the child's state. */
  private replay(childId: string): void {
    const buffered = this.pending.get(childId) ?? [];
    this.pending.delete(childId);
    for (const event of buffered) this.post({ type: "subagentEvent", sessionId: childId, event });
  }
}
