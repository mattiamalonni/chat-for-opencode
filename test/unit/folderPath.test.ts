import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { longPath } from "../../src/chat/folderPath";

describe("folder path given to OpenCode", () => {
  const expand = (dir: string) => dir.replace("RUNNER~1", "runneradmin");

  it("expands a Windows short name, which makes Node abort when it watches the folder", () => {
    expect(longPath("c:\\Users\\RUNNER~1\\work", "win32", expand)).toBe("c:\\Users\\runneradmin\\work");
  });

  it("leaves every other path as the user opened it", () => {
    const never = vi.fn(expand);
    expect(longPath("c:\\Users\\me\\link~", "win32", never)).toBe("c:\\Users\\me\\link~");
    expect(longPath("/work/RUNNER~1", "linux", never)).toBe("/work/RUNNER~1");
    expect(never).not.toHaveBeenCalled();
  });

  it("keeps a folder that cannot be read", () => {
    const fail = () => {
      throw new Error("ENOENT");
    };
    expect(longPath("c:\\GONE~1", "win32", fail)).toBe("c:\\GONE~1");
  });

  it.runIf(process.platform === "win32")("really expands the temporary folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "oc-long-"));
    try {
      expect(longPath(dir)).not.toMatch(/~\d/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
