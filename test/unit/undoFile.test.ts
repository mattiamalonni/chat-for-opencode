import { describe, expect, it, vi } from "vitest";
import { UndoFileService, undoneContent, type UndoFileHooks } from "../../src/chat/undoFile";

const modified = { file: "a.ts", status: "modified" as const, patch: "@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n" };
const added = { file: "n.ts", status: "added" as const, patch: "@@ -0,0 +1 @@\n+new\n" };
const deleted = { file: "d.ts", status: "deleted" as const, patch: "@@ -1 +0,0 @@\n-old\n" };

function setup(current: string | undefined, overrides: Partial<UndoFileHooks<string>> = {}) {
  const hooks = {
    t: (text: string, ...args: (string | number)[]) => text.replace("{0}", String(args[0])),
    resolve: vi.fn(async (p: string) => ({ uri: p, path: p })),
    read: vi.fn(async () => current),
    confirm: vi.fn(async () => true),
    write: vi.fn(async () => true),
    remove: vi.fn(async () => true),
    warn: vi.fn(),
    ...overrides,
  };
  return { hooks, service: new UndoFileService<string>(hooks) };
}

describe("undoneContent", () => {
  it("reverses the patch and keeps edits made elsewhere in the file", () => {
    expect(undoneContent("zero\none\nTWO\nthree\nfour\n", modified)).toBe("zero\none\ntwo\nthree\nfour\n");
  });

  it("removes a new file only when nothing else was added to it", () => {
    expect(undoneContent("new\n", added)).toBeNull();
    expect(undoneContent("new\nmine\n", added)).toBe("mine\n");
  });

  it("brings a deleted file back, unless it is there again", () => {
    expect(undoneContent(undefined, deleted)).toBe("old\n");
    expect(undoneContent("other\n", deleted)).toBeUndefined();
  });

  it("refuses when the same lines changed since, the file is gone or the patch has no text", () => {
    expect(undoneContent("one\nmine\nthree\n", modified)).toBeUndefined();
    expect(undoneContent(undefined, modified)).toBeUndefined();
    expect(undoneContent("x", { ...modified, patch: "Binary files differ\n" })).toBeUndefined();
  });
});

describe("UndoFileService", () => {
  it("writes the old text after a confirmation", async () => {
    const { hooks, service } = setup("one\nTWO\nthree\n");
    expect(await service.undo(modified)).toBe(true);
    expect(hooks.write).toHaveBeenCalledWith("a.ts", "one\ntwo\nthree\n");
  });

  it("moves a new file to the trash and says so first", async () => {
    const { hooks, service } = setup("new\n");
    expect(await service.undo(added)).toBe(true);
    expect(hooks.confirm).toHaveBeenCalledWith(expect.any(String), expect.stringContaining("trash"), expect.any(String));
    expect(hooks.remove).toHaveBeenCalledWith("n.ts");
    expect(hooks.write).not.toHaveBeenCalled();
  });

  it.each([
    ["the user says no", { confirm: vi.fn(async () => false) }],
    ["the path escapes the workspace", { resolve: vi.fn(async () => undefined) }],
    ["the file changes while the question is open", { read: vi.fn().mockResolvedValueOnce("one\nTWO\nthree\n").mockResolvedValue("x\n") }],
  ])("touches nothing when %s", async (_name, overrides) => {
    const { hooks, service } = setup("one\nTWO\nthree\n", overrides);
    expect(await service.undo(modified)).toBe(false);
    expect(hooks.write).not.toHaveBeenCalled();
    expect(hooks.remove).not.toHaveBeenCalled();
  });
});
