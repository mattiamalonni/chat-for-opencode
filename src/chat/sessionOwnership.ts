import { ApiError, type OpenCodeClient } from "../client/http";
import type { SessionInfo } from "../shared/api";
import { describeError } from "../log/log";

/**
 * Maps session ids to the workspace directory that owns them.
 *
 * The extension shares one OpenCode endpoint across windows, so the event stream carries sessions
 * from every project. Each chat must process only the sessions of its own workspace: without this
 * gate, a permission asked in another window is rendered as an approval card here as well.
 */
const MAX_SESSIONS = 1000;
const PRIME_TTL_MS = 5000;
const RETRY_MS = 1000;

interface SessionLike {
  id?: string;
  sessionID?: string;
  parentID?: string;
  directory?: string;
  location?: { directory?: string };
}

function asSessionLike(raw: unknown): SessionLike | undefined {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as SessionLike) : undefined;
}

export class SessionOwnershipService {
  private readonly dirById = new Map<string, string>();
  private readonly resolving = new Map<string, Promise<void>>();
  private lastPrime = 0;
  private priming: Promise<void> | undefined;

  constructor(
    private readonly client: () => OpenCodeClient | undefined,
    private readonly directory: () => string | undefined,
    private readonly sessionId: () => string | undefined,
    private readonly log: (line: string) => void,
  ) {}

  private normalize(dir: string): string {
    // Windows writes the same folder with either slash and either case.
    const path = process.platform === "win32" ? dir.replace(/\\/g, "/").toLowerCase() : dir;
    return path.replace(/\/+$/, "");
  }

  /**
   * Learn a session's directory. A child inherits it from its parent (including the open session,
   * whose directory is the current folder), so `session.created` events register children before
   * their first permission request arrives.
   */
  learn(raw: unknown): void {
    const o = asSessionLike(raw);
    if (!o) return;
    const id = typeof o.id === "string" ? o.id : typeof o.sessionID === "string" ? o.sessionID : undefined;
    if (!id) return;
    const directory =
      typeof o.directory === "string" ? o.directory : typeof o.location?.directory === "string" ? o.location.directory : undefined;
    const parentID = typeof o.parentID === "string" ? o.parentID : undefined;
    const inherited = parentID === this.sessionId() ? this.directory() : parentID ? this.dirById.get(parentID) : undefined;
    const dir = directory ?? inherited ?? (id === this.sessionId() ? this.directory() : undefined);
    if (!dir) return;
    this.dirById.set(id, this.normalize(dir));
    if (this.dirById.size > MAX_SESSIONS) this.dirById.delete(this.dirById.keys().next().value as string);
  }

  forget(id: string): void {
    this.dirById.delete(id);
  }

  reset(): void {
    this.dirById.clear();
    this.resolving.clear();
    this.lastPrime = 0;
  }

  /** Whether an event for `id` belongs to this workspace. Unknown ids are resolved asynchronously. */
  owns(id: string): boolean {
    if (id === this.sessionId()) return true;
    const current = this.directory();
    // No folder means no workspace-scoped server; keep the previous pass-through behaviour.
    if (!current) return true;
    const known = this.dirById.get(id);
    if (known !== undefined) return known === this.normalize(current);
    this.resolve(id);
    return false;
  }

  private resolve(id: string): void {
    if (this.resolving.has(id)) return;
    const client = this.client();
    if (!client) return;
    const lookup = client
      .getSession(id)
      .catch(async (err: unknown) => {
        if (err instanceof ApiError && err.status === 404) throw err;
        // The events waiting for this answer are not sent again: one dropped call must not lose them.
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
        if (client !== this.client()) throw err;
        return client.getSession(id);
      })
      .then((info) => this.learn(info))
      .catch((err: unknown) => this.log(`[chat] session ownership lookup failed for ${id}: ${describeError(err)}`))
      .finally(() => {
        if (this.resolving.get(id) === lookup) this.resolving.delete(id);
      });
    this.resolving.set(id, lookup);
  }

  /**
   * Runs `then` once the lookup started by `owns(id)` has found the session's directory. The stream
   * has no replay, so an event that arrived meanwhile would otherwise be lost.
   */
  whenResolved(id: string, then: () => void): void {
    const client = this.client();
    void this.resolving.get(id)?.then(() => {
      if (client === this.client() && this.dirById.has(id)) then();
    });
  }

  /**
   * Learn every session the server knows, including sessions of other workspaces: those must be
   * recognised as foreign before their first event is routed.
   */
  async prime(): Promise<void> {
    const now = Date.now();
    if (this.priming) return this.priming;
    if (now - this.lastPrime < PRIME_TTL_MS) return;
    const client = this.client();
    if (!client) return;
    this.lastPrime = now;
    const task = (async () => {
      const sessions = await client.listSessions(undefined, 100).catch(() => [] as SessionInfo[]);
      for (const info of sessions) this.learn(info);
    })();
    this.priming = task;
    try {
      await task;
    } finally {
      this.priming = undefined;
    }
  }
}
