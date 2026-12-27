import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, mergeConfig } from "vitest/config";
import e2e from "./vitest.e2e.config.mts";

// The same tests as `test:e2e`, against the real embedded OpenCode but with a model scripted on
// localhost: no provider, no cost, and nothing read from or written to the user's OpenCode.
// `.native` also expands a Windows short name (`RUNNER~1`): Node aborts when it watches such a folder.
const home = realpathSync.native(mkdtempSync(join(tmpdir(), "oc-host-")));

export default mergeConfig(
  e2e,
  defineConfig({
    test: {
      testTimeout: 60_000,
      env: {
        OC_E2E_LOCAL: "1",
        OPENCODE_DATABASE_PATH: join(home, "opencode.db"),
        XDG_DATA_HOME: join(home, "data"),
        XDG_CONFIG_HOME: join(home, "config"),
        XDG_STATE_HOME: join(home, "state"),
        XDG_CACHE_HOME: join(home, "cache"),
      },
    },
  }),
);
