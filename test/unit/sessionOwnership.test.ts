import { describe, expect, it, vi } from "vitest";
import { ApiError, type OpenCodeClient } from "../../src/client/http";
import type { SessionInfo } from "../../src/shared/api";
import { SessionOwnershipService } from "../../src/chat/sessionOwnership";

const asInfo = (id: string, directory: string, parentID?: string) => ({ id, parentID, location: { directory } }) as unknown as SessionInfo;

function setup(directory: string | undefined = "/work/a", sessionId: string | undefined = "s1") {
  const getSession = vi.fn(async (id: string) => asInfo(id, "/work/a"));
  const listSessions = vi.fn(async () => [asInfo("s2", "/work/a"), asInfo("other", "/work/b")]);
  const client = { getSession, listSessions } as unknown as OpenCodeClient;
  const service = new SessionOwnershipService(
    () => client,
    () => directory,
    () => sessionId,
    () => {},
  );
  return { service, getSession, listSessions };
}

describe("SessionOwnershipService", () => {
  it("owns the open session and children created from it", () => {
    const { service } = setup();
    service.learn(asInfo("s1", "/work/a"));
    service.learn({ sessionID: "child", parentID: "s1" });
    expect(service.owns("s1")).toBe(true);
    expect(service.owns("child")).toBe(true);
  });

  it("knows the same Windows folder with either slash", () => {
    const platform = vi.spyOn(process, "platform", "get").mockReturnValue("win32");
    try {
      const { service } = setup("c:\\Work\\a");
      service.learn(asInfo("s2", "C:/work/a/"));
      expect(service.owns("s2")).toBe(true);
    } finally {
      platform.mockRestore();
    }
  });

  it("rejects sessions belonging to another workspace", () => {
    const { service } = setup();
    service.learn(asInfo("foreign", "/work/b"));
    expect(service.owns("foreign")).toBe(false);
  });

  it("resolves unknown ids once and keeps them for later events", async () => {
    const { service, getSession } = setup();
    expect(service.owns("late")).toBe(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(getSession).toHaveBeenCalledWith("late");
    expect(service.owns("late")).toBe(true);
    expect(getSession).toHaveBeenCalledTimes(1);
  });

  it("primes from this folder's session list", async () => {
    const { service, listSessions } = setup();
    await service.prime();
    expect(listSessions).toHaveBeenCalledWith(undefined, 100);
    expect(service.owns("s2")).toBe(true);
    expect(service.owns("other")).toBe(false);
  });

  it("tells when an unknown session has been found, and stays silent when it cannot be", async () => {
    const { service, getSession } = setup();
    const found = vi.fn();
    service.owns("late");
    service.whenResolved("late", found);
    await new Promise((r) => setImmediate(r));
    expect(found).toHaveBeenCalledTimes(1);

    getSession.mockRejectedValueOnce(new Error("404"));
    const missing = vi.fn();
    service.owns("gone");
    service.whenResolved("gone", missing);
    await new Promise((r) => setImmediate(r));
    expect(missing).not.toHaveBeenCalled();
  });

  it("asks again after a failed lookup, so a request is not lost to one dropped call", async () => {
    vi.useFakeTimers();
    try {
      const { service, getSession } = setup();
      getSession.mockRejectedValueOnce(new Error("socket hang up"));
      const found = vi.fn();
      service.owns("late");
      service.whenResolved("late", found);
      await vi.advanceTimersByTimeAsync(5000);
      expect(found).toHaveBeenCalledTimes(1);

      // A session that does not exist is not asked for again.
      getSession.mockClear();
      getSession.mockRejectedValue(new ApiError("not found", 404));
      service.owns("gone");
      await vi.advanceTimersByTimeAsync(5000);
      expect(getSession).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
